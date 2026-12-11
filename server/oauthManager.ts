import crypto from "crypto";
import fs from "fs";
import http from "http";
import os from "os";
import path from "path";
import { GatewayDB } from "./db";
import { ProviderChannel } from "./types";

// Official Public Installed/CLI OAuth Credentials (verified from @google/gemini-cli & @openai/codex)
export const GEMINI_CLI_CLIENT_ID =
  "681255809395-oo8ft2oprdrnp9e3aqf6av3hmdib135j.apps.googleusercontent.com";
export const GEMINI_CLI_CLIENT_SECRET = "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";
export const GEMINI_CLI_SCOPES =
  "https://www.googleapis.com/auth/cloud-platform https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/userinfo.profile openid";

export const OPENAI_CODEX_CLIENT_ID = "app_EMoamEEZ73f0CkXaXp7hrann";
export const OPENAI_CODEX_SCOPES = "openid profile email offline_access";
export const OPENAI_CODEX_CALLBACK_PORT = 1455;

interface PendingPkceSession {
  state: string;
  codeVerifier: string;
  vendor: "gemini" | "openai";
  providerName: string;
  clientId: string;
  clientSecret?: string;
  tokenUrl: string;
  redirectUri: string;
  isOfficialDefaultFlow: boolean;
  quotaLimitUsd: number | null;
  createdAt: number;
  loopbackServer?: http.Server;
}

export interface CompletedPkceResult {
  status: "pending" | "completed" | "error";
  provider?: ProviderChannel;
  error?: string;
  redirectUri?: string;
  authorizeUrl?: string;
}

const pendingSessions = new Map<string, PendingPkceSession>();
const completedResults = new Map<string, CompletedPkceResult>();
let activeOpenAi1455Server: http.Server | null = null;

function base64UrlEncode(buf: Buffer): string {
  return buf
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

export function extractOpenAIJwtClaims(jwtToken: string): {
  accountId?: string;
  email?: string;
} {
  try {
    const parts = String(jwtToken || "").split(".");
    if (parts.length < 2) return {};
    let payloadB64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    while (payloadB64.length % 4 !== 0) payloadB64 += "=";
    const claims = JSON.parse(Buffer.from(payloadB64, "base64").toString("utf-8"));
    const authClaim = claims["https://api.openai.com/auth"] || {};
    const profileClaim = claims["https://api.openai.com/profile"] || {};
    const accountId =
      authClaim.chatgpt_account_id ||
      claims.chatgpt_account_id ||
      authClaim.account_id ||
      undefined;
    const email = claims.email || profileClaim.email || undefined;
    return { accountId, email };
  } catch {
    return {};
  }
}

export async function discoverGoogleCloudCodeProject(
  accessToken: string
): Promise<{ email?: string; projectId?: string }> {
  let email: string | undefined;
  let projectId: string | undefined;

  try {
    const uRes = await fetch("https://www.googleapis.com/oauth2/v2/userinfo", {
      headers: { Authorization: `Bearer ${accessToken}` }
    });
    if (uRes.ok) {
      const uData: any = await uRes.json();
      if (uData?.email) email = String(uData.email);
    }
  } catch {}

  try {
    const cRes = await fetch(
      "https://cloudcode-pa.googleapis.com/v1internal:loadCodeAssist",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`,
          "User-Agent": "GeminiCLI/0.35.3 (darwin; arm64)"
        },
        body: JSON.stringify({
          metadata: {
            ideType: "IDE_UNSPECIFIED",
            platform: "PLATFORM_UNSPECIFIED",
            pluginType: "GEMINI"
          }
        })
      }
    );
    if (cRes.ok) {
      const cData: any = await cRes.json();
      const proj =
        typeof cData?.cloudaicompanionProject === "string"
          ? cData.cloudaicompanionProject
          : cData?.cloudaicompanionProject?.id;
      if (proj) projectId = String(proj);
    }
  } catch {}

  return { email, projectId };
}

function renderCallbackHtml(ok: boolean, title: string, detail: string): string {
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"/><title>${title}</title>
<style>
  body{font-family:-apple-system,BlinkMacSystemFont,"Inter","PingFang SC",sans-serif;background:#F9F9F9;color:#0D0D0D;display:flex;align-items:center;justify-content:center;height:100vh;margin:0}
  .card{background:#FFF;border:1px solid #E5E5E7;border-radius:14px;padding:30px 34px;max-width:440px;text-align:center;box-shadow:0 12px 32px rgba(0,0,0,.07)}
  .badge{display:inline-flex;align-items:center;justify-content:center;width:40px;height:40px;border-radius:50%;background:${
    ok ? "rgba(16,163,127,.12)" : "rgba(225,29,72,.10)"
  };color:${ok ? "#10A37F" : "#E11D48"};font-size:20px;font-weight:700;margin-bottom:12px}
  h2{margin:0 0 8px;font-size:17px;font-weight:600}
  p{margin:0;font-size:13.5px;color:#5A5A60;line-height:1.6}
</style></head>
<body><div class="card">
  <div class="badge">${ok ? "✓" : "!"}</div>
  <h2>${title}</h2>
  <p>${detail}</p>
</div>
<script>setTimeout(()=>{try{window.close();}catch(e){}},1800);</script>
</body></html>`;
}

async function startDedicatedLoopbackServer(params: {
  db: GatewayDB;
  vendor: "gemini" | "openai";
  expectedPath: string;
  fixedPort: number; // 1455 for OpenAI Codex, 0 (ephemeral) for Gemini CLI
  state: string;
}): Promise<{ port: number; server: http.Server } | null> {
  const { db, vendor, expectedPath, fixedPort, state } = params;

  if (vendor === "openai" && activeOpenAi1455Server) {
    try {
      activeOpenAi1455Server.close();
    } catch {}
    activeOpenAi1455Server = null;
  }

  const srv = http.createServer(async (req, res) => {
    try {
      const u = new URL(req.url || "/", "http://localhost");
      if (u.pathname !== expectedPath && !u.pathname.includes("callback")) {
        res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("Not Found");
        return;
      }
      const errParam = u.searchParams.get("error");
      const errDesc = u.searchParams.get("error_description");
      const cbState = u.searchParams.get("state") || state;
      const code = u.searchParams.get("code") || "";

      if (errParam) {
        const msg = `${errParam}${errDesc ? `: ${errDesc}` : ""}`;
        completedResults.set(cbState, { status: "error", error: msg });
        res.writeHead(400, { "Content-Type": "text/html; charset=utf-8", Connection: "close" });
        res.end(renderCallbackHtml(false, "授权未完成", msg));
        setTimeout(() => srv.close(), 300);
        return;
      }

      if (!code) {
        res.writeHead(400, { "Content-Type": "text/html; charset=utf-8", Connection: "close" });
        res.end(renderCallbackHtml(false, "缺少授权码 (code)", "未在回调地址中检测到有效 code 参数。"));
        return;
      }

      const provider = await completePkceCallback(db, cbState, code);
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", Connection: "close" });
      res.end(
        renderCallbackHtml(
          true,
          "ModelGate 浏览器授权成功",
          `已成功连接 <strong>${provider.name}</strong>${
            provider.account_label ? ` (${provider.account_label})` : ""
          } 并开启到期前 5 分钟自动静默续期。现在可直接关闭此页面返回 ModelGate 客户端。`
        )
      );
      setTimeout(() => {
        try {
          srv.close();
        } catch {}
      }, 300);
    } catch (e: any) {
      const msg = e?.message || "OAuth 回调换取 Token 失败";
      completedResults.set(state, { status: "error", error: msg });
      res.writeHead(500, { "Content-Type": "text/html; charset=utf-8", Connection: "close" });
      res.end(renderCallbackHtml(false, "换取 Token 失败", msg));
      setTimeout(() => {
        try {
          srv.close();
        } catch {}
      }, 300);
    }
  });

  // Listen without restricting to IPv4-only 127.0.0.1 so macOS `localhost` (::1 and 127.0.0.1) both work!
  try {
    const boundPort = await new Promise<number>((resolve, reject) => {
      const onErr = (err: Error) => {
        srv.removeListener("error", onErr);
        reject(err);
      };
      srv.once("error", onErr);
      srv.listen(fixedPort, () => {
        srv.removeListener("error", onErr);
        const addr = srv.address();
        resolve(addr && typeof addr === "object" ? addr.port : fixedPort);
      });
    });

    // Unref ephemeral OAuth callback server so an unfinished browser tab never blocks app shutdown
    srv.unref();

    if (vendor === "openai") {
      activeOpenAi1455Server = srv;
    }

    // Auto-close abandoned OAuth callback listener after 10 minutes
    const timer = setTimeout(() => {
      try {
        srv.close();
      } catch {}
    }, 10 * 60 * 1000);
    timer.unref?.();

    return { port: boundPort, server: srv };
  } catch {
    // Port (e.g. 1455) may be held by another CLI; user can still complete via manual callback URL paste!
    return null;
  }
}

export async function createPkceAuthorizationSession(params: {
  db?: GatewayDB;
  vendor: "gemini" | "openai";
  providerName: string;
  clientId?: string;
  clientSecret?: string;
  authUrl?: string;
  tokenUrl?: string;
  scopes?: string;
  redirectUri?: string;
  quotaLimitUsd?: number | null;
}): Promise<{ state: string; authorizeUrl: string; redirectUri: string; loopbackListening: boolean }> {
  const state = crypto.randomBytes(16).toString("hex");
  const codeVerifier = base64UrlEncode(crypto.randomBytes(32));
  const codeChallenge = base64UrlEncode(
    crypto.createHash("sha256").update(codeVerifier).digest()
  );

  const isGemini = params.vendor === "gemini";
  const hasCustomAuthOrToken = Boolean(params.authUrl || params.tokenUrl || params.clientId);

  const clientId =
    params.clientId?.trim() ||
    (isGemini ? GEMINI_CLI_CLIENT_ID : OPENAI_CODEX_CLIENT_ID);
  const clientSecret =
    params.clientSecret?.trim() ||
    (isGemini && clientId === GEMINI_CLI_CLIENT_ID ? GEMINI_CLI_CLIENT_SECRET : undefined);

  const authBase =
    params.authUrl ||
    (isGemini
      ? "https://accounts.google.com/o/oauth2/v2/auth"
      : "https://auth.openai.com/oauth/authorize");
  const tokenUrl =
    params.tokenUrl ||
    (isGemini
      ? "https://oauth2.googleapis.com/token"
      : "https://auth.openai.com/oauth/token");
  const scopes =
    params.scopes || (isGemini ? GEMINI_CLI_SCOPES : OPENAI_CODEX_SCOPES);

  let redirectUri = params.redirectUri?.trim() || "";
  let loopbackServer: http.Server | undefined;
  let loopbackListening = false;

  if (!redirectUri && params.db) {
    if (isGemini) {
      const lb = await startDedicatedLoopbackServer({
        db: params.db,
        vendor: "gemini",
        expectedPath: "/oauth2callback",
        fixedPort: 0,
        state
      });
      if (lb) {
        redirectUri = `http://localhost:${lb.port}/oauth2callback`;
        loopbackServer = lb.server;
        loopbackListening = true;
      }
    } else {
      // OpenAI's official Codex client_id strictly requires http://localhost:1455/auth/callback
      redirectUri = `http://localhost:${OPENAI_CODEX_CALLBACK_PORT}/auth/callback`;
      const lb = await startDedicatedLoopbackServer({
        db: params.db,
        vendor: "openai",
        expectedPath: "/auth/callback",
        fixedPort: OPENAI_CODEX_CALLBACK_PORT,
        state
      });
      if (lb) {
        loopbackServer = lb.server;
        loopbackListening = true;
      }
    }
  }

  if (!redirectUri) {
    redirectUri = isGemini
      ? "http://localhost:8787/admin/oauth/callback"
      : `http://localhost:${OPENAI_CODEX_CALLBACK_PORT}/auth/callback`;
  }

  pendingSessions.set(state, {
    state,
    codeVerifier,
    vendor: params.vendor,
    providerName: params.providerName,
    clientId,
    clientSecret,
    tokenUrl,
    redirectUri,
    isOfficialDefaultFlow: !hasCustomAuthOrToken,
    quotaLimitUsd: params.quotaLimitUsd ?? null,
    createdAt: Date.now(),
    loopbackServer
  });

  const url = new URL(authBase);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("scope", scopes);
  url.searchParams.set("state", state);
  url.searchParams.set("code_challenge", codeChallenge);
  url.searchParams.set("code_challenge_method", "S256");
  if (isGemini) {
    url.searchParams.set("access_type", "offline");
    url.searchParams.set("prompt", "consent");
  } else if (clientId === OPENAI_CODEX_CLIENT_ID) {
    url.searchParams.set("id_token_add_organizations", "true");
    url.searchParams.set("codex_cli_simplified_flow", "true");
  }

  const authorizeUrl = url.toString();
  completedResults.set(state, {
    status: "pending",
    redirectUri,
    authorizeUrl
  });

  return { state, authorizeUrl, redirectUri, loopbackListening };
}

export function getOAuthSessionStatus(state: string): CompletedPkceResult {
  return completedResults.get(state) || { status: "pending" };
}

export async function completePkceCallback(
  db: GatewayDB,
  state: string,
  code: string
): Promise<ProviderChannel> {
  const existingDone = completedResults.get(state);
  if (existingDone?.status === "completed" && existingDone.provider) {
    return existingDone.provider;
  }

  const session = pendingSessions.get(state);
  if (!session) {
    throw new Error("OAuth2 会话不存在或已过期，请重新点击发起浏览器授权");
  }
  pendingSessions.delete(state);
  if (session.loopbackServer) {
    setTimeout(() => {
      try {
        session.loopbackServer?.close();
      } catch {}
    }, 300);
  }

  const form = new URLSearchParams();
  form.set("grant_type", "authorization_code");
  form.set("code", code);
  form.set("client_id", session.clientId);
  if (session.clientSecret) form.set("client_secret", session.clientSecret);
  form.set("redirect_uri", session.redirectUri);
  form.set("code_verifier", session.codeVerifier);

  const res = await fetch(session.tokenUrl, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: form.toString()
  });

  if (!res.ok) {
    const errTxt = await res.text();
    const err = new Error(`OAuth Token 换取失败 (${res.status}): ${errTxt}`);
    completedResults.set(state, { status: "error", error: err.message });
    throw err;
  }

  const data: any = await res.json();
  const accessToken = String(data.access_token || "");
  const refreshToken = data.refresh_token ? String(data.refresh_token) : null;
  const idToken = data.id_token ? String(data.id_token) : "";
  const expiresInSec = Number(data.expires_in || 3600);
  const expiresAt = Date.now() + expiresInSec * 1000;

  let baseUrl =
    session.vendor === "gemini"
      ? "https://generativelanguage.googleapis.com"
      : "https://api.openai.com/v1";
  let accountLabel = String(data.email || "");
  const modelMap: Record<string, string> = {};

  if (session.isOfficialDefaultFlow) {
    if (session.vendor === "gemini") {
      // Google Gemini CLI OAuth works against Cloud Code Assist v1internal endpoint
      baseUrl = "https://cloudcode-pa.googleapis.com/v1internal";
      const discovered = await discoverGoogleCloudCodeProject(accessToken);
      if (discovered.email) accountLabel = discovered.email;
      if (discovered.projectId) modelMap.__cloudcode_project = discovered.projectId;
    } else {
      // OpenAI ChatGPT Plus/Pro OAuth works against chatgpt.com/backend-api/codex
      baseUrl = "https://chatgpt.com/backend-api/codex";
      const idClaims = extractOpenAIJwtClaims(idToken);
      const accClaims = extractOpenAIJwtClaims(accessToken);
      const accountId = idClaims.accountId || accClaims.accountId;
      const email = idClaims.email || accClaims.email;
      if (email) accountLabel = email;
      if (accountId) modelMap.__chatgpt_account_id = accountId;
    }
  }

  const saved = db.upsertProvider({
    name: session.providerName,
    kind: session.vendor === "gemini" ? "gemini" : "openai_responses",
    category: "official_oauth",
    auth_mode: "oauth_bearer",
    base_url: baseUrl,
    api_key: accessToken,
    refresh_token: refreshToken,
    token_expires_at: expiresAt,
    oauth_client_id: session.clientId,
    oauth_client_secret: session.clientSecret || null,
    oauth_token_url: session.tokenUrl,
    account_label: accountLabel || "OAuth PKCE 已授权自动续期",
    quota_info: "PKCE 自动静默续期已激活",
    quota_limit_usd: session.quotaLimitUsd,
    model_patterns: session.vendor === "gemini" ? "gemini-*" : "gpt-*,o3*,o4*",
    model_map: modelMap,
    priority: 1,
    enabled: true
  });

  completedResults.set(state, { status: "completed", provider: saved });
  return saved;
}

/**
 * Detects local ~/.gemini/oauth_creds.json and ~/.codex/auth.json credentials already logged in on user's machine
 */
export function detectLocalCliCredentials(): {
  gemini_cli_found: boolean;
  gemini_path: string;
  codex_cli_found: boolean;
  codex_path: string;
} {
  const home = process.env.MODELGATE_HOME_DIR || os.homedir();
  const geminiPath = path.join(home, ".gemini", "oauth_creds.json");
  const codexPath = path.join(home, ".codex", "auth.json");
  return {
    gemini_cli_found: fs.existsSync(geminiPath),
    gemini_path: geminiPath,
    codex_cli_found: fs.existsSync(codexPath),
    codex_path: codexPath
  };
}

export async function importLocalCliCredential(
  db: GatewayDB,
  vendor: "gemini" | "openai",
  quotaLimitUsd: number | null = null
): Promise<ProviderChannel> {
  const info = detectLocalCliCredentials();

  if (vendor === "gemini") {
    if (!info.gemini_cli_found) {
      throw new Error(`未在 ${info.gemini_path} 找到本机 Gemini CLI 登录凭证`);
    }
    const raw = JSON.parse(fs.readFileSync(info.gemini_path, "utf-8"));
    const accessToken = String(raw.access_token || "");
    const refreshToken = raw.refresh_token ? String(raw.refresh_token) : null;
    if (!accessToken && !refreshToken) {
      throw new Error("~/.gemini/oauth_creds.json 中缺少有效 access_token / refresh_token");
    }
    const expiresAt = raw.expiry_date ? Number(raw.expiry_date) : Date.now() + 30 * 60 * 1000;
    const discovered = accessToken
      ? await discoverGoogleCloudCodeProject(accessToken)
      : {};
    const modelMap: Record<string, string> = {};
    if (discovered.projectId) modelMap.__cloudcode_project = discovered.projectId;

    const created = db.upsertProvider({
      name: "Google Gemini 官方 OAuth (本机 CLI 导入)",
      kind: "gemini",
      category: "official_oauth",
      auth_mode: "oauth_bearer",
      base_url: "https://cloudcode-pa.googleapis.com/v1internal",
      api_key: accessToken || "pending-refresh",
      refresh_token: refreshToken,
      token_expires_at: expiresAt,
      oauth_client_id: GEMINI_CLI_CLIENT_ID,
      oauth_client_secret: GEMINI_CLI_CLIENT_SECRET,
      oauth_token_url: "https://oauth2.googleapis.com/token",
      account_label: discovered.email || "Gemini CLI 已授权账号",
      quota_info: "自动静默续期已激活",
      quota_limit_usd: quotaLimitUsd,
      model_patterns: "gemini-*",
      model_map: modelMap,
      priority: 1,
      enabled: true
    });
    return ensureFreshProviderToken(db, created);
  } else {
    if (!info.codex_cli_found) {
      throw new Error(`未在 ${info.codex_path} 找到本机 Codex CLI 登录凭证`);
    }
    const raw = JSON.parse(fs.readFileSync(info.codex_path, "utf-8"));
    const tokens = raw.tokens || raw;
    const accessToken = String(tokens.access_token || "");
    const refreshToken = tokens.refresh_token ? String(tokens.refresh_token) : null;
    const idToken = String(tokens.id_token || "");
    if (!accessToken && !refreshToken) {
      throw new Error("~/.codex/auth.json 中未包含 ChatGPT OAuth 登录凭证");
    }
    const claims = extractOpenAIJwtClaims(idToken || accessToken);
    const accountId = tokens.account_id || claims.accountId;
    const modelMap: Record<string, string> = {};
    if (accountId) modelMap.__chatgpt_account_id = String(accountId);

    const created = db.upsertProvider({
      name: "ChatGPT Plus / Pro 官方 OAuth (本机 Codex 导入)",
      kind: "openai_responses",
      category: "official_oauth",
      auth_mode: "oauth_bearer",
      base_url: "https://chatgpt.com/backend-api/codex",
      api_key: accessToken || "pending-refresh",
      refresh_token: refreshToken,
      token_expires_at: Date.now() + 45 * 60 * 1000,
      oauth_client_id: OPENAI_CODEX_CLIENT_ID,
      oauth_client_secret: null,
      oauth_token_url: "https://auth.openai.com/oauth/token",
      account_label: claims.email || "ChatGPT 已授权订阅",
      quota_info: "自动静默续期已激活",
      quota_limit_usd: quotaLimitUsd,
      model_patterns: "gpt-*,o3*,o4*",
      model_map: modelMap,
      priority: 1,
      enabled: true
    });
    return created;
  }
}

/**
 * Ensures an OAuth provider's `access_token` is fresh before dispatching an upstream call.
 * Automatically exchanges `refresh_token` when remaining lifetime <= 5 minutes.
 */
export async function ensureFreshProviderToken(
  db: GatewayDB,
  provider: ProviderChannel
): Promise<ProviderChannel> {
  if (
    provider.auth_mode !== "oauth_bearer" ||
    !provider.refresh_token ||
    !provider.oauth_token_url
  ) {
    return provider;
  }

  const REFRESH_BUFFER_MS = 5 * 60 * 1000; // 5 minutes before expiry
  if (
    provider.token_expires_at &&
    provider.token_expires_at > Date.now() + REFRESH_BUFFER_MS &&
    provider.api_key !== "pending-refresh"
  ) {
    return provider;
  }

  return forceRefreshProviderToken(db, provider);
}

export async function forceRefreshProviderToken(
  db: GatewayDB,
  provider: ProviderChannel
): Promise<ProviderChannel> {
  if (!provider.refresh_token || !provider.oauth_token_url) {
    throw new Error("该供应商未配置 refresh_token 或 oauth_token_url");
  }

  const form = new URLSearchParams();
  form.set("grant_type", "refresh_token");
  form.set("refresh_token", provider.refresh_token);
  if (provider.oauth_client_id) form.set("client_id", provider.oauth_client_id);
  if (provider.oauth_client_secret) {
    form.set("client_secret", provider.oauth_client_secret);
  }

  const res = await fetch(provider.oauth_token_url, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: form.toString()
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`OAuth Token 续期失败 (${res.status}): ${errText}`);
  }

  const data: any = await res.json();
  const nextAccess = String(data.access_token || provider.api_key);
  const nextRefresh = data.refresh_token
    ? String(data.refresh_token)
    : provider.refresh_token;
  const expiresInSec = Number(data.expires_in || 3600);
  const nextExpiresAt = Date.now() + expiresInSec * 1000;

  const nextModelMap = { ...(provider.model_map || {}) };
  if (provider.base_url.includes("chatgpt.com/backend-api/codex")) {
    const claims = extractOpenAIJwtClaims(data.id_token || nextAccess);
    if (claims.accountId) nextModelMap.__chatgpt_account_id = claims.accountId;
  } else if (
    provider.base_url.includes("cloudcode-pa.googleapis.com") &&
    !nextModelMap.__cloudcode_project
  ) {
    const disc = await discoverGoogleCloudCodeProject(nextAccess);
    if (disc.projectId) nextModelMap.__cloudcode_project = disc.projectId;
  }

  return db.upsertProvider({
    ...provider,
    api_key: nextAccess,
    refresh_token: nextRefresh,
    token_expires_at: nextExpiresAt,
    model_map: nextModelMap
  });
}

export function closeAllPendingOAuthServers(): void {
  if (activeOpenAi1455Server) {
    try {
      activeOpenAi1455Server.close();
    } catch {}
    activeOpenAi1455Server = null;
  }
  for (const s of pendingSessions.values()) {
    if (s.loopbackServer) {
      try {
        s.loopbackServer.close();
      } catch {}
    }
  }
  pendingSessions.clear();
}
