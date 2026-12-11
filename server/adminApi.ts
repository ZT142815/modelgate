import { resolveProviderCandidates, getProviderCooldownUntil } from "./router";
import net from "net";
import { IncomingMessage, ServerResponse } from "http";
import { GatewayDB } from "./db";
import { thoughtSignatureCache } from "./signatureCache";
import { calculateCostAndSavings } from "./usage";
import {
  completePkceCallback,
  createPkceAuthorizationSession,
  detectLocalCliCredentials,
  extractOpenAIJwtClaims,
  forceRefreshProviderToken,
  getOAuthSessionStatus,
  importLocalCliCredential
} from "./oauthManager";
import {
  enableClaudeTakeover,
  enableCodexTakeover,
  getTakeoverStatus,
  restoreClaudeTakeover,
  restoreCodexTakeover
} from "./clientTakeover";

function probeBindAvailable(host: string, port: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const tester = net.createServer();
    tester.once("error", (err) => reject(err));
    tester.listen(port, host, () => {
      tester.close(() => resolve());
    });
  });
}

export async function handleAdminRequest(
  req: IncomingMessage,
  res: ServerResponse,
  urlObj: URL,
  db: GatewayDB,
  readJsonBody: (req: IncomingMessage) => Promise<any>,
  getListenerInfo: () => { host: string; port: number },
  rebindListener?: (host: string, port: number) => Promise<void>
): Promise<boolean> {
  const pathname = urlObj.pathname;
  if (!pathname.startsWith("/admin")) return false;

  const sendJson = (status: number, data: unknown) => {
    res.writeHead(status, {
      "Content-Type": "application/json; charset=utf-8",
      Connection: "close"
    });
    res.end(JSON.stringify(data));
  };

  try {
    const info = getListenerInfo();
    const settings = db.getSettings();
    const effectiveUrl =
      settings.public_base_url && settings.public_base_url.trim()
        ? settings.public_base_url.trim().replace(/\/+$/, "")
        : `http://${info.host === "0.0.0.0" ? "127.0.0.1" : info.host}:${info.port}`;

    if (pathname === "/admin/health" && req.method === "GET") {
      sendJson(200, {
        status: "ok",
        listen_host: info.host,
        listen_port: info.port,
        gateway_url: effectiveUrl,
        signature_cache_size: thoughtSignatureCache.size(),
        uptime_sec: Math.floor(process.uptime()),
        takeover: getTakeoverStatus(),
        settings
      });
      return true;
    }

    // ---------------- Local Client Config Takeover & Restore ----------------
    if (pathname === "/admin/takeover" && req.method === "GET") {
      sendJson(200, {
        takeover: getTakeoverStatus(),
        auto_restore_takeover_on_exit: settings.auto_restore_takeover_on_exit
      });
      return true;
    }

    if (pathname === "/admin/takeover" && req.method === "POST") {
      const body = await readJsonBody(req);
      const target = String(body.target || "all");
      const enabled = Boolean(body.enabled);
      const defaultModel = String(body.default_model || "gpt-5-codex");
      const keys = db.listVirtualKeys();
      const activeKey =
        String(body.virtual_key || "") ||
        keys.find((k) => k.enabled)?.key_value ||
        "sk-mg-default-local-dev";

      if (target === "codex" || target === "all") {
        if (enabled) {
          enableCodexTakeover(effectiveUrl, activeKey, defaultModel);
        } else {
          restoreCodexTakeover();
        }
      }
      if (target === "claude" || target === "all") {
        if (enabled) {
          enableClaudeTakeover(effectiveUrl, activeKey);
        } else {
          restoreClaudeTakeover();
        }
      }
      if (body.auto_restore_takeover_on_exit !== undefined) {
        db.updateSettings({
          auto_restore_takeover_on_exit: Boolean(body.auto_restore_takeover_on_exit)
        });
      }
      sendJson(200, {
        takeover: getTakeoverStatus(),
        auto_restore_takeover_on_exit: db.getSettings().auto_restore_takeover_on_exit
      });
      return true;
    }

    // ---------------- OAuth2 PKCE Browser Flow, Status Polling & Local CLI Import ----------------
    if (pathname === "/admin/oauth/detect-local" && req.method === "GET") {
      sendJson(200, detectLocalCliCredentials());
      return true;
    }

    if (pathname === "/admin/oauth/import-local" && req.method === "POST") {
      const body = await readJsonBody(req);
      const vendor = body.vendor === "openai" ? "openai" : "gemini";
      const quota =
        body.quota_limit_usd !== undefined &&
        body.quota_limit_usd !== null &&
        String(body.quota_limit_usd) !== ""
          ? Number(body.quota_limit_usd)
          : null;
      const imported = await importLocalCliCredential(db, vendor, quota);
      sendJson(200, { ok: true, provider: imported });
      return true;
    }

    if (pathname === "/admin/oauth/status" && req.method === "GET") {
      const state = String(urlObj.searchParams.get("state") || "");
      if (!state) {
        sendJson(400, { error: "Missing state parameter" });
        return true;
      }
      sendJson(200, getOAuthSessionStatus(state));
      return true;
    }

    if (pathname === "/admin/oauth/manual-callback" && req.method === "POST") {
      const body = await readJsonBody(req);
      const rawInput = String(body.callback_url_or_code || "").trim();
      let state = String(body.state || "").trim();
      let code = rawInput;

      if (rawInput.startsWith("http://") || rawInput.startsWith("https://") || rawInput.includes("code=")) {
        try {
          const parsedUrl = rawInput.startsWith("http")
            ? new URL(rawInput)
            : new URL(rawInput.startsWith("?") ? `http://localhost/${rawInput}` : `http://localhost/?${rawInput}`);
          code = parsedUrl.searchParams.get("code") || "";
          state = parsedUrl.searchParams.get("state") || state;
        } catch {}
      }

      if (!state || !code) {
        sendJson(400, { error: "无法从粘贴内容中解析出有效的授权码 (code) 与 state" });
        return true;
      }
      const provider = await completePkceCallback(db, state, code);
      sendJson(200, { ok: true, provider });
      return true;
    }

    if (pathname === "/admin/oauth/start" && req.method === "POST") {
      const body = await readJsonBody(req);
      const vendor = body.vendor === "openai" ? "openai" : "gemini";
      const explicitRedirect = body.redirect_uri ? String(body.redirect_uri).trim() : undefined;
      const explicitClient = body.client_id ? String(body.client_id).trim() : undefined;
      // When custom test auth_url/token_url is passed without explicit redirect_uri, default to gateway /admin/oauth/callback
      const fallbackTestRedirect =
        !explicitRedirect && (body.auth_url || body.token_url)
          ? `${effectiveUrl}/admin/oauth/callback`
          : explicitRedirect;

      const session = await createPkceAuthorizationSession({
        db,
        vendor,
        providerName:
          String(body.provider_name || "").trim() ||
          (vendor === "gemini"
            ? "Google Gemini 官方账号配额 (OAuth)"
            : "ChatGPT Plus / Pro 官方配额 (OAuth)"),
        clientId: explicitClient,
        clientSecret: body.client_secret ? String(body.client_secret) : undefined,
        authUrl: body.auth_url ? String(body.auth_url) : undefined,
        tokenUrl: body.token_url ? String(body.token_url) : undefined,
        scopes: body.scopes ? String(body.scopes) : undefined,
        redirectUri: fallbackTestRedirect,
        quotaLimitUsd:
          body.quota_limit_usd !== undefined &&
          body.quota_limit_usd !== null &&
          String(body.quota_limit_usd) !== ""
            ? Number(body.quota_limit_usd)
            : null
      });

      sendJson(200, {
        state: session.state,
        authorize_url: session.authorizeUrl,
        redirect_uri: session.redirectUri,
        loopback_listening: session.loopbackListening
      });
      return true;
    }

    if (pathname === "/admin/oauth/callback" && req.method === "GET") {
      const state = String(urlObj.searchParams.get("state") || "");
      const code = String(urlObj.searchParams.get("code") || "");
      const wantsJson =
        urlObj.searchParams.get("format") === "json" ||
        (req.headers.accept || "").includes("application/json");

      if (!state || !code) {
        sendJson(400, { error: "Missing OAuth2 state or code" });
        return true;
      }

      const provider = await completePkceCallback(db, state, code);
      if (wantsJson) {
        sendJson(200, { ok: true, provider });
        return true;
      }

      const html = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"/><title>ModelGate OAuth 授权成功</title>
<style>body{font-family:-apple-system,BlinkMacSystemFont,"Inter",sans-serif;background:#F9F9F9;color:#0D0D0D;display:flex;align-items:center;justify-content:center;height:100vh;margin:0}
.card{background:#FFF;border:1px solid #E5E5E7;border-radius:12px;padding:28px 32px;max-width:420px;text-align:center;box-shadow:0 8px 24px rgba(0,0,0,.06)}
h2{margin:0 0 8px;font-size:16px}p{margin:0 0 18px;font-size:13px;color:#5D5D5D;line-height:1.6}
a{display:inline-block;background:#0D0D0D;color:#FFF;text-decoration:none;padding:8px 18px;border-radius:8px;font-size:13px;font-weight:500}</style></head>
<body><div class="card"><h2>OAuth2 PKCE 授权已完成</h2>
<p>已成功接入 <strong>${provider.name}</strong> 并开启 Refresh Token 到期前 5 分钟自动静默续期。</p>
<a href="/">返回 ModelGate 控制台</a></div>
<script>if(window.opener){window.opener.postMessage({type:"MODELGATE_OAUTH_DONE",providerId:${JSON.stringify(
        provider.id
      )}},"*");setTimeout(()=>window.close(),1200);}</script></body></html>`;
      res.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        Connection: "close"
      });
      res.end(html);
      return true;
    }

    if (pathname === "/admin/stats" && req.method === "GET") {
      const range = urlObj.searchParams.get("range") || "all";
      let sinceMs: number | undefined;
      const now = Date.now();
      if (range === "24h") sinceMs = now - 24 * 3600 * 1000;
      else if (range === "7d") sinceMs = now - 7 * 24 * 3600 * 1000;
      else if (range === "30d") sinceMs = now - 30 * 24 * 3600 * 1000;
      sendJson(200, db.getDashboardStats(sinceMs));
      return true;
    }

    if (pathname === "/admin/calculate" && req.method === "POST") {
      const body = await readJsonBody(req);
      const model = String(body.model || "gpt-5");
      const inputNonCached = Math.max(0, Number(body.input_non_cached ?? 0));
      const cacheRead = Math.max(0, Number(body.cache_read_tokens ?? 0));
      const cacheWrite = Math.max(0, Number(body.cache_write_tokens ?? 0));
      const outputTokens = Math.max(0, Number(body.output_tokens ?? 0));
      const reasoningTokens = Math.max(0, Number(body.reasoning_tokens ?? 0));
      const discountRate = Number(body.discount_rate ?? 1.0);
      const quotaUsd = Number(body.quota_usd ?? 50);

      const usage = {
        input_non_cached: inputNonCached,
        cache_read_tokens: cacheRead,
        cache_write_tokens: cacheWrite,
        input_total: inputNonCached + cacheRead + cacheWrite,
        output_tokens: outputTokens,
        reasoning_tokens: reasoningTokens,
        total_tokens:
          inputNonCached + cacheRead + cacheWrite + outputTokens + reasoningTokens,
        is_estimated: false
      };

      const calc = calculateCostAndSavings({
        model,
        providerKind: null,
        usage,
        discountRate,
        customRules: db.listPricingRules()
      });

      const estimatedRequestsForQuota =
        calc.officialCostUsd > 0
          ? Math.floor(quotaUsd / calc.officialCostUsd)
          : null;

      sendJson(200, {
        model,
        usage,
        ...calc,
        quota_usd: quotaUsd,
        estimated_requests_for_quota: estimatedRequestsForQuota
      });
      return true;
    }

    if (pathname === "/admin/logs" && req.method === "GET") {
      const limit = Math.min(200, Number(urlObj.searchParams.get("limit") || 80));
      const offset = Math.max(0, Number(urlObj.searchParams.get("offset") || 0));
      sendJson(200, { logs: db.listRequestLogs(limit, offset) });
      return true;
    }

    if (pathname === "/admin/logs" && req.method === "DELETE") {
      db.clearRequestLogs();
      sendJson(200, { cleared: true });
      return true;
    }

    if (pathname === "/admin/providers" && req.method === "GET") {
      sendJson(200, { providers: db.listProviders() });
      return true;
    }

    if (pathname === "/admin/providers" && req.method === "POST") {
      const body = await readJsonBody(req);
      if (!body.name || !body.kind || !body.base_url || !body.api_key) {
        sendJson(400, { error: "name, kind, base_url, and api_key are required" });
        return true;
      }
      const saved = db.upsertProvider({
        id: body.id,
        name: String(body.name),
        kind: body.kind,
        category: body.category || "relay",
        auth_mode: body.auth_mode || "api_key",
        base_url: String(body.base_url),
        api_key: String(body.api_key),
        refresh_token: body.refresh_token !== undefined ? body.refresh_token : undefined,
        token_expires_at:
          body.token_expires_at !== undefined && body.token_expires_at !== null
            ? Number(body.token_expires_at)
            : undefined,
        oauth_client_id: body.oauth_client_id !== undefined ? body.oauth_client_id : undefined,
        oauth_client_secret:
          body.oauth_client_secret !== undefined ? body.oauth_client_secret : undefined,
        oauth_token_url: body.oauth_token_url !== undefined ? body.oauth_token_url : undefined,
        account_label: body.account_label || "",
        quota_info: body.quota_info || "",
        quota_limit_usd:
          body.quota_limit_usd !== undefined &&
          body.quota_limit_usd !== null &&
          String(body.quota_limit_usd) !== ""
            ? Number(body.quota_limit_usd)
            : null,
        initial_spent_usd: Number(body.initial_spent_usd ?? 0),
        discount_rate: Number(body.discount_rate ?? 1.0),
        model_patterns: String(body.model_patterns || "*"),
        model_map: typeof body.model_map === "object" && body.model_map ? body.model_map : {},
        priority: Number(body.priority ?? 10),
        failover_enabled: body.failover_enabled !== false,
        enabled: body.enabled !== false
      });
      sendJson(200, { provider: saved });
      return true;
    }

    if (
      pathname.endsWith("/refresh-token") &&
      pathname.startsWith("/admin/providers/") &&
      req.method === "POST"
    ) {
      const id = pathname.split("/")[3];
      const provider = db.listProviders().find((p) => p.id === id);
      if (!provider) {
        sendJson(404, { error: "Provider not found" });
        return true;
      }
      const refreshed = await forceRefreshProviderToken(db, provider);
      sendJson(200, { ok: true, provider: refreshed });
      return true;
    }

    if (
      pathname.endsWith("/quota") &&
      pathname.startsWith("/admin/providers/") &&
      req.method === "POST"
    ) {
      const id = pathname.split("/")[3];
      const body = await readJsonBody(req);
      const limit =
        body.quota_limit_usd !== null &&
        body.quota_limit_usd !== undefined &&
        String(body.quota_limit_usd) !== ""
          ? Number(body.quota_limit_usd)
          : null;
      const updated = db.topUpOrResetProviderQuota(
        id,
        limit,
        Boolean(body.clear_logs)
      );
      if (!updated) {
        sendJson(404, { error: "Provider not found" });
        return true;
      }
      sendJson(200, { provider: updated });
      return true;
    }

    if (
      pathname.endsWith("/ping") &&
      pathname.startsWith("/admin/providers/") &&
      req.method === "POST"
    ) {
      const id = pathname.split("/")[3];
      const provider = db.listProviders().find((p) => p.id === id);
      if (!provider) {
        sendJson(404, { error: "Provider not found" });
        return true;
      }
      const start = Date.now();
      let latency: number | null = null;
      let ok = false;
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 5000);
        const base = provider.base_url.replace(/\/+$/, "");
        const isCloudCode = base.includes("cloudcode-pa.googleapis.com");
        const isCodexBackend = base.includes("chatgpt.com/backend-api/codex");

        let probeUrl = "";
        let probeMethod: "GET" | "POST" = "GET";
        let probeBody: string | undefined;
        const headers: Record<string, string> = {};

        if (isCloudCode) {
          const v1int = base.endsWith("/v1internal") ? base : `${base}/v1internal`;
          probeUrl = `${v1int}:loadCodeAssist`;
          probeMethod = "POST";
          headers["Content-Type"] = "application/json";
          headers["Authorization"] = `Bearer ${provider.api_key}`;
          headers["User-Agent"] = "GeminiCLI/0.35.3 (darwin; arm64)";
          probeBody = JSON.stringify({
            metadata: { ideType: "IDE_UNSPECIFIED", platform: "PLATFORM_UNSPECIFIED", pluginType: "GEMINI" }
          });
        } else if (isCodexBackend) {
          probeUrl = `${base}/models`;
          headers["Authorization"] = `Bearer ${provider.api_key}`;
          headers["originator"] = "codex_cli_rs";
          headers["User-Agent"] = "codex_cli_rs/0.155.0";
          const acct =
            provider.model_map?.__chatgpt_account_id ||
            extractOpenAIJwtClaims(provider.api_key).accountId;
          if (acct) headers["ChatGPT-Account-Id"] = acct;
        } else {
          probeUrl =
            provider.kind === "gemini"
              ? `${base}/v1beta/models`
              : base.endsWith("/v1")
              ? `${base}/models`
              : `${base}/v1/models`;
          if (provider.kind === "gemini" && provider.auth_mode === "api_key") {
            headers["x-goog-api-key"] = provider.api_key;
          } else if (provider.kind === "anthropic" && provider.auth_mode === "api_key") {
            headers["x-api-key"] = provider.api_key;
            headers["anthropic-version"] = "2023-06-01";
          } else {
            headers["Authorization"] = `Bearer ${provider.api_key}`;
          }
        }
        const r = await fetch(probeUrl, {
          method: probeMethod,
          headers,
          body: probeBody,
          signal: controller.signal
        });
        clearTimeout(timer);
        latency = Date.now() - start;
        ok = r.status < 500;
      } catch {
        latency = null;
        ok = false;
      }
      db.updateProviderPing(id, latency);
      sendJson(200, { ok, latency_ms: latency });
      return true;
    }

    if (pathname.startsWith("/admin/providers/") && req.method === "PATCH") {
      const id = pathname.split("/")[3];
      const body = await readJsonBody(req);
      const resToggle = db.toggleProvider(id, Boolean(body.enabled));
      if (!resToggle.ok) {
        sendJson(409, { error: resToggle.reason });
        return true;
      }
      sendJson(200, { updated: true });
      return true;
    }

    if (pathname.startsWith("/admin/providers/") && req.method === "DELETE") {
      const id = pathname.split("/")[3];
      db.deleteProvider(id);
      sendJson(200, { deleted: true });
      return true;
    }

    if (pathname === "/admin/routes/test" && req.method === "GET") {
      const model = String(urlObj.searchParams.get("model") || "gpt-5-codex");
      const chain = resolveProviderCandidates(db, model).map((c, idx) => ({
        order: idx + 1,
        role: idx === 0 ? "primary" : "fallback",
        provider_id: c.provider.id,
        provider_name: c.provider.name,
        provider_kind: c.provider.kind,
        upstream_model: c.upstreamModel,
        matched_rule_id: c.matchedRuleId || null,
        cooldown_until: getProviderCooldownUntil(c.provider.id)
      }));
      sendJson(200, { requested_model: model, candidates: chain });
      return true;
    }

    if (pathname === "/admin/routes" && req.method === "GET") {
      sendJson(200, { routes: db.listRouteRules() });
      return true;
    }

    if (pathname === "/admin/routes" && req.method === "POST") {
      const body = await readJsonBody(req);
      if (!body.source_model || !body.target_model) {
        sendJson(400, { error: "source_model and target_model are required" });
        return true;
      }
      const rule = db.upsertRouteRule({
        id: body.id,
        source_model: String(body.source_model),
        target_model: String(body.target_model),
        provider_id: body.provider_id || null,
        reasoning_effort_override: body.reasoning_effort_override || null,
        note: String(body.note || ""),
        enabled: body.enabled !== false
      });
      sendJson(200, { route: rule });
      return true;
    }

    if (pathname.startsWith("/admin/routes/") && req.method === "DELETE") {
      const id = pathname.split("/")[3];
      db.deleteRouteRule(id);
      sendJson(200, { deleted: true });
      return true;
    }

    if (pathname === "/admin/keys" && req.method === "GET") {
      sendJson(200, { keys: db.listVirtualKeys() });
      return true;
    }

    if (pathname === "/admin/keys" && req.method === "POST") {
      const body = await readJsonBody(req);
      const name = String(body.name || "New Key").trim();
      const allowedModels = String(body.allowed_models || "*").trim();
      const quota =
        body.quota_limit_usd !== undefined &&
        body.quota_limit_usd !== null &&
        body.quota_limit_usd !== ""
          ? Number(body.quota_limit_usd)
          : null;
      const created = db.createVirtualKey(name, allowedModels, quota);
      sendJson(200, { key: created });
      return true;
    }

    if (pathname.startsWith("/admin/keys/") && req.method === "PATCH") {
      const id = pathname.split("/")[3];
      const body = await readJsonBody(req);
      db.updateVirtualKey(id, {
        name: body.name,
        allowed_models: body.allowed_models,
        quota_limit_usd:
          body.quota_limit_usd === undefined
            ? undefined
            : body.quota_limit_usd === null || body.quota_limit_usd === ""
            ? null
            : Number(body.quota_limit_usd),
        enabled: body.enabled
      });
      sendJson(200, { updated: true });
      return true;
    }

    if (pathname.startsWith("/admin/keys/") && req.method === "DELETE") {
      const id = pathname.split("/")[3];
      db.deleteVirtualKey(id);
      sendJson(200, { deleted: true });
      return true;
    }

    if (pathname === "/admin/pricing/reset" && req.method === "POST") {
      const list = db.resetDefaultPricingRules();
      sendJson(200, { pricing: list });
      return true;
    }

    if (pathname.startsWith("/admin/pricing/") && req.method === "DELETE") {
      const prefix = decodeURIComponent(pathname.slice("/admin/pricing/".length));
      db.deletePricingRule(prefix);
      sendJson(200, { deleted: true });
      return true;
    }

    if (pathname === "/admin/pricing" && req.method === "GET") {
      sendJson(200, { pricing: db.listPricingRules() });
      return true;
    }

    if (pathname === "/admin/pricing" && req.method === "POST") {
      const body = await readJsonBody(req);
      if (!body.model_prefix) {
        sendJson(400, { error: "model_prefix is required" });
        return true;
      }
      const saved = db.upsertPricingRule({
        model_prefix: String(body.model_prefix),
        vendor: String(body.vendor || "openai"),
        input_price: Number(body.input_price ?? 0),
        cache_read_price: Number(body.cache_read_price ?? 0),
        cache_write_price: Number(body.cache_write_price ?? 0),
        output_price: Number(body.output_price ?? 0)
      });
      sendJson(200, { pricing: saved });
      return true;
    }

    if (pathname === "/admin/backup" && req.method === "GET") {
      sendJson(200, db.exportFullBackup());
      return true;
    }

    if (pathname === "/admin/backup" && req.method === "POST") {
      const body = await readJsonBody(req);
      db.importFullBackup(body);
      sendJson(200, { ok: true });
      return true;
    }

    if (pathname === "/admin/settings" && req.method === "GET") {
      sendJson(200, { settings: db.getSettings() });
      return true;
    }

    if (pathname === "/admin/settings" && req.method === "PATCH") {
      const body = await readJsonBody(req);
      const prev = db.getSettings();
      const nextHost = body.listen_host ? String(body.listen_host).trim() : prev.listen_host;
      const nextPort =
        body.listen_port !== undefined ? Number(body.listen_port) : prev.listen_port;

      const needRebind =
        Boolean(rebindListener) &&
        (nextHost !== info.host || (nextPort > 0 && nextPort !== info.port));

      // Pre-flight port availability probe before closing existing listener
      if (needRebind && nextPort !== info.port) {
        try {
          await probeBindAvailable(nextHost, nextPort);
        } catch (e: any) {
          sendJson(409, {
            error: `无法绑定地址 ${nextHost}:${nextPort} (${e?.message || "端口已被占用"})`
          });
          return true;
        }
      }

      const updated = db.updateSettings({
        ...body,
        listen_host: nextHost,
        listen_port: nextPort
      });

      if (updated.max_log_records) {
        db.pruneExcessLogsPreservingLedger(Math.max(5, Number(updated.max_log_records)));
      }

      if (needRebind && rebindListener) {
        res.once("finish", () => {
          setImmediate(() => {
            rebindListener(nextHost, nextPort).catch((err) => {
              console.error("[ModelGate] Rebind failed:", err);
            });
          });
        });
      }

      sendJson(200, {
        settings: updated,
        rebound: needRebind,
        gateway_url:
          updated.public_base_url && updated.public_base_url.trim()
            ? updated.public_base_url.trim().replace(/\/+$/, "")
            : `http://${nextHost === "0.0.0.0" ? "127.0.0.1" : nextHost}:${nextPort}`
      });
      return true;
    }

    sendJson(404, { error: "Admin endpoint not found" });
    return true;
  } catch (err: any) {
    sendJson(500, { error: err?.message || "Internal admin error" });
    return true;
  }
}
