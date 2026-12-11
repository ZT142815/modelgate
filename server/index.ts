import http, { IncomingMessage, Server, ServerResponse } from "http";
import fs from "fs";
import path from "path";
import crypto from "crypto";
import { GatewayDB } from "./db";
import {
  authenticateVirtualKey,
  clearProviderCooldown,
  markProviderCooldown,
  reserveInFlightQuota,
  resolveProviderCandidates
} from "./router";
import { dispatchToUpstream } from "./upstream";
import { handleAdminRequest } from "./adminApi";
import { ClientProtocol } from "./types";
import { calculateCostAndSavings, emptyUsage, estimateTokensAccurate } from "./usage";
import { thoughtSignatureCache } from "./signatureCache";
import { closeAllPendingOAuthServers, ensureFreshProviderToken } from "./oauthManager";
import { restoreAllClientTakeovers } from "./clientTakeover";

export interface GatewayServerOptions {
  port?: number;
  host?: string;
  dbPath?: string;
  staticDir?: string;
  /** Automatically fall back to next available port (e.g. 8788) if target port returns EADDRINUSE */
  autoFallbackPort?: boolean;
}

export interface RunningGateway {
  server: Server;
  db: GatewayDB;
  readonly port: number;
  readonly host: string;
  rebind: (newHost: string, newPort: number) => Promise<void>;
  close: () => Promise<void>;
}

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon"
};

function readJsonBody(req: IncomingMessage): Promise<any> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf-8").trim();
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error("Invalid JSON request body"));
      }
    });
    req.on("error", reject);
  });
}

function serveStaticAsset(
  staticDir: string,
  pathname: string,
  res: ServerResponse
): boolean {
  if (!fs.existsSync(staticDir)) return false;
  const relPath = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
  let target = path.join(staticDir, relPath);
  if (
    !target.startsWith(staticDir) ||
    !fs.existsSync(target) ||
    fs.statSync(target).isDirectory()
  ) {
    target = path.join(staticDir, "index.html");
    if (!fs.existsSync(target)) return false;
  }
  const ext = path.extname(target).toLowerCase();
  res.writeHead(200, { "Content-Type": MIME_TYPES[ext] || "application/octet-stream" });
  fs.createReadStream(target).pipe(res);
  return true;
}

function buildTranslationPathLabel(
  protocol: ClientProtocol,
  effectiveProviderKind: string,
  failedOverFrom?: string,
  clientAborted?: boolean
): string {
  const inLabel =
    protocol === "openai_responses"
      ? "Codex (/v1/responses)"
      : protocol === "anthropic_messages"
      ? "Claude (/v1/messages)"
      : "OpenAI Chat (/v1/chat/completions)";

  const isNative =
    (protocol === "openai_responses" &&
      (effectiveProviderKind === "openai_responses" || effectiveProviderKind === "openai")) ||
    (protocol === "openai_chat" &&
      (effectiveProviderKind === "openai_chat" || effectiveProviderKind === "openai")) ||
    (protocol === "anthropic_messages" && effectiveProviderKind === "anthropic");

  const base = isNative
    ? `${inLabel} → 原生流式透传 (${effectiveProviderKind})`
    : `${inLabel} → Canonical IR → ${
        effectiveProviderKind === "gemini"
          ? "Gemini Native SSE"
          : effectiveProviderKind === "anthropic"
          ? "Anthropic Messages SSE"
          : effectiveProviderKind === "openai_responses"
          ? "OpenAI Responses SSE"
          : "OpenAI Chat Completions SSE"
      }`;

  const prefixes: string[] = [];
  if (failedOverFrom) prefixes.push(`[自动容灾切流自 ${failedOverFrom}]`);
  if (clientAborted) prefixes.push(`[客户端中断 499 止损]`);
  return prefixes.length > 0 ? `${prefixes.join(" ")} ${base}` : base;
}

export async function startGatewayServer(
  options: GatewayServerOptions = {}
): Promise<RunningGateway> {
  const db = new GatewayDB(options.dbPath);
  await db.init();
  const savedSettings = db.getSettings();

  let currentHost =
    options.host || process.env.MODELGATE_HOST || savedSettings.listen_host || "127.0.0.1";
  let actualPort =
    options.port ??
    (process.env.MODELGATE_PORT
      ? Number(process.env.MODELGATE_PORT)
      : savedSettings.listen_port || 8787);

  const staticDir = options.staticDir || path.resolve(__dirname, "..", "dist-web");

  const rebind = async (newHost: string, newPort: number): Promise<void> => {
    const prevHost = currentHost;
    const prevPort = actualPort;
    if (typeof (server as any).closeAllConnections === "function") {
      (server as any).closeAllConnections();
    }
    await new Promise<void>((resolve) => server.close(() => resolve()));
    try {
      await new Promise<void>((resolve, reject) => {
        const onError = (err: Error) => {
          server.removeListener("error", onError);
          reject(err);
        };
        server.once("error", onError);
        server.listen(newPort, newHost, () => {
          server.removeListener("error", onError);
          currentHost = newHost;
          const addr = server.address();
          actualPort = addr && typeof addr === "object" ? addr.port : newPort;
          resolve();
        });
      });
    } catch (err) {
      await new Promise<void>((resolve) => {
        server.listen(prevPort, prevHost, () => resolve());
      });
      throw err;
    }
  };

  const server = http.createServer(async (req, res) => {
    const settings = db.getSettings();
    if (settings.cors_enabled) {
      res.setHeader("Access-Control-Allow-Origin", "*");
      res.setHeader(
        "Access-Control-Allow-Headers",
        "Content-Type, Authorization, x-api-key, x-goog-api-key, anthropic-version, anthropic-beta"
      );
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, PATCH, DELETE, OPTIONS");
    }

    if (req.method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }

    const urlObj = new URL(req.url || "/", `http://${currentHost}:${actualPort}`);
    const pathname = urlObj.pathname;

    if (pathname.startsWith("/admin")) {
      await handleAdminRequest(
        req,
        res,
        urlObj,
        db,
        readJsonBody,
        () => ({ host: currentHost, port: actualPort }),
        options.port === 0 ? undefined : rebind
      );
      return;
    }

    // Claude Code Context Pre-flight Token Counter (/v1/messages/count_tokens)
    if (pathname === "/v1/messages/count_tokens" && req.method === "POST") {
      try {
        const body = await readJsonBody(req);
        const requestedModel = String(body.model || "");
        const auth = authenticateVirtualKey(db, req.headers, requestedModel);
        if (!auth.ok) {
          res.writeHead(auth.status, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: { message: auth.message } }));
          return;
        }
        const estimated = estimateTokensAccurate(
          JSON.stringify({
            system: body.system,
            messages: body.messages,
            tools: body.tools
          })
        );
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ input_tokens: estimated }));
      } catch (e: any) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: { message: e?.message || "Invalid body" } }));
      }
      return;
    }

    if (pathname === "/v1/models" && req.method === "GET") {
      const providers = db.listProviders().filter((p) => p.enabled);
      const routes = db.listRouteRules().filter((r) => r.enabled);
      const data = [
        ...routes.map((r) => ({
          id: r.source_model,
          object: "model",
          owned_by: "modelgate-route"
        })),
        ...providers.flatMap((p) => {
          const mapped = Object.keys(p.model_map || {}).filter((k) => !k.startsWith("__"));
          const baseList =
            mapped.length > 0 ? mapped : p.model_patterns.split(",").map((s) => s.trim());
          return baseList.map((id) => ({ id, object: "model", owned_by: p.name }));
        })
      ];
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ object: "list", data }));
      return;
    }

    let protocol: ClientProtocol | null = null;
    if (pathname === "/v1/responses" && req.method === "POST") {
      protocol = "openai_responses";
    } else if (pathname === "/v1/messages" && req.method === "POST") {
      protocol = "anthropic_messages";
    } else if (pathname === "/v1/chat/completions" && req.method === "POST") {
      protocol = "openai_chat";
    }

    if (protocol) {
      const startedAt = Date.now();
      let rawBody: any;
      try {
        rawBody = await readJsonBody(req);
      } catch (e: any) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: { message: e.message } }));
        return;
      }

      // Propagate client Esc / Ctrl+C TCP close immediately to upstream fetch
      const clientAbortController = new AbortController();
      req.on("aborted", () => {
        if (!clientAbortController.signal.aborted) {
          clientAbortController.abort(new Error("CLIENT_DISCONNECTED"));
        }
      });
      res.on("close", () => {
        if (!res.writableEnded && !clientAbortController.signal.aborted) {
          clientAbortController.abort(new Error("CLIENT_DISCONNECTED"));
        }
      });

      const requestedModel = String(rawBody.model || "");
      const auth = authenticateVirtualKey(db, req.headers, requestedModel);
      if (!auth.ok) {
        res.writeHead(auth.status, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: { message: auth.message } }));
        return;
      }

      const candidates = resolveProviderCandidates(db, requestedModel);
      const reqPreview = JSON.stringify(rawBody).slice(0, 800);

      if (candidates.length === 0) {
        const errMsg = `No active provider with remaining quota matched model '${requestedModel}'`;
        res.writeHead(404, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: { message: errMsg } }));
        db.insertRequestLog({
          id: crypto.randomUUID(),
          created_at: startedAt,
          virtual_key_id: auth.key.id,
          virtual_key_name: auth.key.name,
          client_protocol: protocol,
          requested_model: requestedModel,
          upstream_model: "",
          provider_id: null,
          provider_name: null,
          provider_kind: null,
          status_code: 404,
          stream: Boolean(rawBody.stream),
          ttft_ms: null,
          duration_ms: Date.now() - startedAt,
          ...emptyUsage(false),
          official_cost_usd: 0,
          cost_usd: 0,
          saved_cost_usd: 0,
          signature_action: "none",
          translation_path: "未命中可用供应商（无匹配或额度已耗尽）",
          request_preview: reqPreview,
          response_preview: errMsg,
          error_message: errMsg
        });
        return;
      }

      const firstByteTimeoutMs = Math.max(
        50,
        Number(settings.first_byte_timeout_sec ?? 15) * 1000
      );
      const sseHeartbeatMs = Math.max(
        30,
        Number(settings.sse_heartbeat_sec ?? 12) * 1000
      );

      let failedOverFrom: string | undefined;

      for (let i = 0; i < candidates.length; i++) {
        const route = candidates[i];
        const hasFallbackCandidate = i < candidates.length - 1 && route.provider.failover_enabled;
        const releaseInFlight = reserveInFlightQuota(route.provider.id);

        const attemptBody = { ...rawBody };
        if (route.reasoningEffortOverride && protocol === "openai_responses") {
          attemptBody.reasoning = {
            ...(attemptBody.reasoning || {}),
            effort: route.reasoningEffortOverride
          };
        }

        const sigCountBefore = thoughtSignatureCache.size();
        const hadInputToolOutput =
          Array.isArray(attemptBody.input) &&
          attemptBody.input.some(
            (it: any) =>
              it?.type === "function_call_output" ||
              it?.type === "custom_tool_call_output"
          );

        try {
          // Silent pre-flight OAuth2 refresh_token renewal when within 5 min of expiry
          let activeProvider = route.provider;
          try {
            activeProvider = await ensureFreshProviderToken(db, route.provider);
          } catch (oauthErr: any) {
            if (hasFallbackCandidate && !res.headersSent) {
              releaseInFlight();
              markProviderCooldown(route.provider.id, 30_000);
              failedOverFrom = failedOverFrom || route.provider.name;
              continue;
            }
            throw oauthErr;
          }

          const result = await dispatchToUpstream({
            protocol,
            rawBody: attemptBody,
            provider: activeProvider,
            upstreamModel: route.upstreamModel,
            res,
            hasFallbackCandidate,
            clientSignal: clientAbortController.signal,
            firstByteTimeoutMs,
            sseHeartbeatMs
          });

          releaseInFlight();

          // Transparent Runtime Failover if upstream timed out (504) or returned 402/429/5xx before flushing headers!
          if (!result.clientAborted && result.canFailoverRetry && hasFallbackCandidate) {
            markProviderCooldown(activeProvider.id, 30_000);
            failedOverFrom = failedOverFrom || activeProvider.name;
            continue;
          }

          if (result.statusCode >= 200 && result.statusCode < 300) {
            clearProviderCooldown(activeProvider.id);
          }

          const sigCountAfter = thoughtSignatureCache.size();
          const sigAction: "none" | "saved" | "reattached" =
            activeProvider.kind === "gemini" && sigCountAfter > sigCountBefore
              ? "saved"
              : activeProvider.kind === "gemini" && hadInputToolOutput
              ? "reattached"
              : "none";

          const { officialCostUsd, costUsd, savedCostUsd } = calculateCostAndSavings({
            model: route.upstreamModel,
            providerKind: activeProvider.kind,
            usage: result.usage,
            discountRate: activeProvider.discount_rate,
            customRules: db.listPricingRules()
          });

          db.insertRequestLog({
            id: crypto.randomUUID(),
            created_at: startedAt,
            virtual_key_id: auth.key.id,
            virtual_key_name: auth.key.name,
            client_protocol: protocol,
            requested_model: requestedModel,
            upstream_model: route.upstreamModel,
            provider_id: activeProvider.id,
            provider_name: activeProvider.name,
            provider_kind: activeProvider.kind,
            status_code: result.statusCode,
            stream: Boolean(rawBody.stream),
            ttft_ms: result.ttftMs,
            duration_ms: Date.now() - startedAt,
            input_non_cached: result.usage.input_non_cached,
            cache_read_tokens: result.usage.cache_read_tokens,
            cache_write_tokens: result.usage.cache_write_tokens,
            input_total: result.usage.input_total,
            output_tokens: result.usage.output_tokens,
            reasoning_tokens: result.usage.reasoning_tokens,
            total_tokens: result.usage.total_tokens,
            official_cost_usd: officialCostUsd,
            cost_usd: costUsd,
            saved_cost_usd: savedCostUsd,
            is_estimated: result.usage.is_estimated,
            signature_action: sigAction,
            translation_path: buildTranslationPathLabel(
              protocol,
              result.effectiveProviderKind,
              failedOverFrom,
              result.clientAborted
            ),
            request_preview: reqPreview,
            response_preview:
              result.errorMessage || "HTTP 200 Stream/JSON Completed",
            error_message: result.errorMessage
          });
          return;
        } catch (err: any) {
          releaseInFlight();
          if (
            !clientAbortController.signal.aborted &&
            hasFallbackCandidate &&
            !res.headersSent
          ) {
            markProviderCooldown(route.provider.id, 30_000);
            failedOverFrom = failedOverFrom || route.provider.name;
            continue;
          }
          const isAborted = clientAbortController.signal.aborted;
          const status = isAborted ? 499 : 502;
          const errMsg = isAborted
            ? "Client closed connection"
            : err?.message || "Upstream request failed";
          if (!isAborted) {
            if (!res.headersSent) {
              res.writeHead(502, { "Content-Type": "application/json" });
              res.end(JSON.stringify({ error: { message: errMsg } }));
            } else if (!res.writableEnded) {
              res.end();
            }
          }
          db.insertRequestLog({
            id: crypto.randomUUID(),
            created_at: startedAt,
            virtual_key_id: auth.key.id,
            virtual_key_name: auth.key.name,
            client_protocol: protocol,
            requested_model: requestedModel,
            upstream_model: route.upstreamModel,
            provider_id: route.provider.id,
            provider_name: route.provider.name,
            provider_kind: route.provider.kind,
            status_code: status,
            stream: Boolean(rawBody.stream),
            ttft_ms: null,
            duration_ms: Date.now() - startedAt,
            ...emptyUsage(false),
            official_cost_usd: 0,
            cost_usd: 0,
            saved_cost_usd: 0,
            signature_action: "none",
            translation_path: buildTranslationPathLabel(
              protocol,
              route.provider.kind,
              failedOverFrom,
              isAborted
            ),
            request_preview: reqPreview,
            response_preview: errMsg,
            error_message: errMsg
          });
          return;
        }
      }
      return;
    }

    if (req.method === "GET" && serveStaticAsset(staticDir, pathname, res)) {
      return;
    }

    res.writeHead(404, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: { message: "Not found" } }));
  });

  const allowPortFallback = options.autoFallbackPort !== false && actualPort > 0;
  const maxPortAttempts = allowPortFallback ? 20 : 1;
  const initialPort = actualPort;
  let boundOk = false;

  for (let attempt = 0; attempt < maxPortAttempts; attempt++) {
    const candidatePort = initialPort + attempt;
    try {
      await new Promise<void>((resolve, reject) => {
        const onError = (err: NodeJS.ErrnoException) => {
          server.removeListener("error", onError);
          reject(err);
        };
        server.once("error", onError);
        server.listen(candidatePort, currentHost, () => {
          server.removeListener("error", onError);
          const addr = server.address();
          actualPort = addr && typeof addr === "object" ? addr.port : candidatePort;
          resolve();
        });
      });
      if (attempt > 0) {
        console.warn(
          `[ModelGate] Port ${initialPort} is already in use; automatically switched to http://${currentHost}:${actualPort}`
        );
      }
      boundOk = true;
      break;
    } catch (err: any) {
      if (allowPortFallback && err?.code === "EADDRINUSE" && attempt < maxPortAttempts - 1) {
        continue;
      }
      throw err;
    }
  }

  if (!boundOk) {
    throw new Error(`Failed to bind gateway listener starting from ${currentHost}:${initialPort}`);
  }

  return {
    server,
    db,
    get port() {
      return actualPort;
    },
    get host() {
      return currentHost;
    },
    rebind,
    close: async () => {
      closeAllPendingOAuthServers();
      if (db.getSettings().auto_restore_takeover_on_exit) {
        restoreAllClientTakeovers();
      }
      db.flushSync();
      if (typeof (server as any).closeAllConnections === "function") {
        (server as any).closeAllConnections();
      }
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    }
  };
}

if (require.main === module) {
  startGatewayServer()
    .then((gw) => {
      const { host, port, db } = gw;
      const keys = db.listVirtualKeys();
      console.log(`[ModelGate] Gateway listening on http://${host}:${port}`);
      console.log(`[ModelGate] Codex endpoint:  http://${host}:${port}/v1/responses`);
      console.log(`[ModelGate] Claude endpoint: http://${host}:${port}/v1/messages`);
      if (keys[0]) {
        console.log(`[ModelGate] Default API Key: ${keys[0].key_value}`);
      }
      const gracefulExit = async () => {
        try {
          await gw.close();
        } finally {
          process.exit(0);
        }
      };
      process.once("SIGINT", gracefulExit);
      process.once("SIGTERM", gracefulExit);
    })
    .catch((err) => {
      console.error("[ModelGate] Failed to start:", err);
      process.exit(1);
    });
}
