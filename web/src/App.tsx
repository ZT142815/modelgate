import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  LayoutGrid,
  Layers,
  GitBranch,
  KeyRound,
  Activity,
  Settings as SettingsIcon,
  PanelLeft,
  Sun,
  Moon,
  Monitor,
  SunMoon,
  Copy,
  Check,
  Plus,
  Code2,
  X,
  Sigma,
  ArrowDownRight,
  Zap,
  Database,
  Sparkles,
  Receipt,
  Palette,
  Radio,
  Calculator,
  HardDrive,
  UserCheck,
  PlugZap,
  Eye,
  EyeOff,
  ExternalLink,
  Search,
  Terminal,
  Play,
  Square,
  Download,
  Upload,
  Trash2,
  CheckCircle2,
  ArrowRight
} from "lucide-react";

type ViewId = "overview" | "providers" | "routing" | "calculator" | "keys" | "logs" | "settings";
type ThemeMode = "light" | "dark" | "system";

function fmt(n: number | undefined | null): string {
  return Number(n || 0).toLocaleString("en-US");
}

function formatKindLabel(kind: string): string {
  if (kind === "openai_chat") return "OpenAI Chat 兼容";
  if (kind === "openai_responses" || kind === "openai") return "OpenAI Responses";
  if (kind === "gemini") return "Gemini Native";
  if (kind === "anthropic") return "Anthropic Messages";
  return kind || "-";
}

function VendorMark({ kind }: { kind: string }) {
  if (kind === "gemini") {
    return (
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
        <path d="M12 2.5c.6 5.2 4.3 8.9 9.5 9.5-5.2.6-8.9 4.3-9.5 9.5-.6-5.2-4.3-8.9-9.5-9.5 5.2-.6 8.9-4.3 9.5-9.5Z" />
      </svg>
    );
  }
  if (kind === "anthropic") {
    return (
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M8.5 19 13 5l4.5 14" />
        <path d="M5 19 9.5 5" />
        <path d="M10.2 14.5h5.6" />
      </svg>
    );
  }
  if (kind === "openai_responses" || kind === "openai") {
    return (
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="12" cy="12" r="4.2" />
        <path d="M12 3v3.5M12 17.5V21M3 12h3.5M17.5 12H21M5.6 5.6l2.5 2.5M15.9 15.9l2.5 2.5M18.4 5.6l-2.5 2.5M8.1 15.9l-2.5 2.5" />
      </svg>
    );
  }
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="4" width="18" height="6" rx="1.8" />
      <rect x="3" y="14" width="18" height="6" rx="1.8" />
      <circle cx="7" cy="7" r="0.9" fill="currentColor" />
      <circle cx="7" cy="17" r="0.9" fill="currentColor" />
    </svg>
  );
}

export default function App() {
  const [view, setView] = useState<ViewId>("overview");
  const [range, setRange] = useState<"24h" | "7d" | "30d" | "all">("7d");
  const [groupBy, setGroupBy] = useState<"provider" | "model" | "protocol">("provider");
  const [settingsTab, setSettingsTab] = useState<"gateway" | "appearance" | "pricing" | "data">("gateway");
  const [collapsed, setCollapsed] = useState(false);
  const [logProtocol, setLogProtocol] = useState("all");
  const [logStatusFilter, setLogStatusFilter] = useState<"all" | "200" | "failover" | "499" | "err">("all");
  const [logSearch, setLogSearch] = useState("");
  const [routeTestModel, setRouteTestModel] = useState("gpt-5-codex");
  const [routeChain, setRouteChain] = useState<any[]>([]);
  const [toast, setToast] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [showPwd, setShowPwd] = useState(false);
  const [snippetTab, setSnippetTab] = useState<"codex" | "claude" | "curl">("codex");
  const [hideLaunchpad, setHideLaunchpad] = useState(false);
  const [hoveredBar, setHoveredBar] = useState<any | null>(null);

  const [health, setHealth] = useState<any>(null);
  const [takeover, setTakeover] = useState<any>({ codex_active: false, claude_active: false });
  const [stats, setStats] = useState<any>(null);
  const [providers, setProviders] = useState<any[]>([]);
  const [routes, setRoutes] = useState<any[]>([]);
  const [keys, setKeys] = useState<any[]>([]);
  const [logs, setLogs] = useState<any[]>([]);
  const [pricing, setPricing] = useState<any[]>([]);
  const [settings, setSettings] = useState<any>({
    theme_mode: "light",
    density: "comfortable",
    listen_host: "127.0.0.1",
    listen_port: 8787,
    public_base_url: "",
    lan_access: false,
    cors_enabled: true,
    force_include_usage: true,
    signature_cache_enabled: true,
    signature_ttl_hours: 6,
    schema_sanitize_enabled: true,
    first_byte_timeout_sec: 15,
    sse_heartbeat_sec: 12,
    auto_restore_takeover_on_exit: true,
    max_log_records: 10000
  });

  // Gateway host/port draft inputs
  const [draftHost, setDraftHost] = useState("127.0.0.1");
  const [draftPort, setDraftPort] = useState(8787);
  const [draftPublicUrl, setDraftPublicUrl] = useState("");

  // Official Calculator state
  const [calcInput, setCalcInput] = useState({
    model: "gpt-5",
    total_input: 25000,
    cache_hit_pct: 75,
    cache_write: 0,
    output_tokens: 800,
    reasoning_tokens: 400,
    quota_usd: 50
  });
  const [calcResult, setCalcResult] = useState<any>(null);

  // Modals & Drawers
  const [providerModal, setProviderModal] = useState<any | null>(null);
  const [topUpModal, setTopUpModal] = useState<any | null>(null);
  const [oauthModal, setOauthModal] = useState<"chatgpt" | "gemini" | null>(null);
  const [oauthPending, setOauthPending] = useState<{
    state: string;
    authorizeUrl: string;
    redirectUri: string;
    loopbackListening: boolean;
  } | null>(null);
  const [manualCallbackInput, setManualCallbackInput] = useState("");
  const [localCliInfo, setLocalCliInfo] = useState<any>({});
  const [routeModal, setRouteModal] = useState<any | null>(null);
  const [keyModal, setKeyModal] = useState<any | null>(null);
  const [pricingModal, setPricingModal] = useState(false);
  const [configModalKey, setConfigModalKey] = useState<any | null>(null);
  const [takeoverModal, setTakeoverModal] = useState(false);
  const [inspectedLog, setInspectedLog] = useState<any | null>(null);
  const [confirmDialog, setConfirmDialog] = useState<{
    title: string;
    desc: string;
    dangerLabel: string;
    onConfirm: () => Promise<void> | void;
  } | null>(null);

  // ⌘K Global Command Palette
  const [cmdkOpen, setCmdkOpen] = useState(false);
  const [cmdkQuery, setCmdkQuery] = useState("");
  const [cmdkIdx, setCmdkIdx] = useState(0);

  // Live Streaming Protocol Playground Drawer
  const [playgroundOpen, setPlaygroundOpen] = useState(false);
  const [pgProtocol, setPgProtocol] = useState<"openai_responses" | "anthropic_messages" | "openai_chat">("openai_responses");
  const [pgModel, setPgModel] = useState("gpt-5-codex");
  const [pgPrompt, setPgPrompt] = useState("请用两句话说明你当前运行的模型架构，并给出一段极简的 TypeScript 示例。");
  const [pgRunning, setPgRunning] = useState(false);
  const [pgThinking, setPgThinking] = useState("");
  const [pgOutput, setPgOutput] = useState("");
  const [pgMeta, setPgMeta] = useState<{ status?: string; ttftMs?: number; elapsedMs?: number }>({});
  const pgAbortRef = useRef<AbortController | null>(null);
  const importFileRef = useRef<HTMLInputElement | null>(null);

  const notify = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 2600);
  };

  const copyText = (txt: string, label: string, feedbackId?: string) => {
    navigator.clipboard.writeText(txt);
    if (feedbackId) {
      setCopiedId(feedbackId);
      setTimeout(() => setCopiedId((cur) => (cur === feedbackId ? null : cur)), 1600);
    }
    notify(`已复制${label}`);
  };

  const loadAll = async () => {
    const [h, tk, st, pr, rt, ky, lg, pc, se] = await Promise.all([
      fetch("/admin/health").then((r) => r.json()),
      fetch("/admin/takeover").then((r) => r.json()).catch(() => ({ takeover: {} })),
      fetch(`/admin/stats?range=${range}`).then((r) => r.json()),
      fetch("/admin/providers").then((r) => r.json()),
      fetch("/admin/routes").then((r) => r.json()),
      fetch("/admin/keys").then((r) => r.json()),
      fetch("/admin/logs?limit=120").then((r) => r.json()),
      fetch("/admin/pricing").then((r) => r.json()),
      fetch("/admin/settings").then((r) => r.json())
    ]);
    setHealth(h);
    if (tk?.takeover) setTakeover(tk.takeover);
    setStats(st);
    const pList = pr.providers || [];
    const rList = rt.routes || [];
    setProviders(pList);
    setRoutes(rList);
    setKeys(ky.keys || []);
    setLogs(lg.logs || []);
    setPricing(pc.pricing || []);
    if (rList[0]?.source_model) {
      setPgModel((prev) => prev || rList[0].source_model);
    } else if (pList[0]?.model_patterns) {
      const firstPat = String(pList[0].model_patterns).split(",")[0].replace("*", "5").trim();
      if (firstPat) setPgModel((prev) => prev || firstPat);
    }
    if (se.settings) {
      setSettings(se.settings);
      setDraftHost(se.settings.listen_host || "127.0.0.1");
      setDraftPort(se.settings.listen_port || 8787);
      setDraftPublicUrl(se.settings.public_base_url || "");
    }
  };

  useEffect(() => {
    loadAll();
    const onMessage = (ev: MessageEvent) => {
      if (ev.data?.type === "MODELGATE_OAUTH_DONE") {
        setOauthModal(null);
        loadAll();
        notify("已完成 OAuth2 PKCE 授权并开启自动静默续期");
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [range]);

  useEffect(() => {
    fetch(`/admin/routes/test?model=${encodeURIComponent(routeTestModel)}`)
      .then((r) => r.json())
      .then((d) => setRouteChain(d.candidates || []))
      .catch(() => {});
  }, [routeTestModel, routes, providers]);

  useEffect(() => {
    const cacheRead = Math.round((calcInput.total_input * calcInput.cache_hit_pct) / 100);
    const nonCached = Math.max(0, calcInput.total_input - cacheRead);
    fetch("/admin/calculate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: calcInput.model,
        input_non_cached: nonCached,
        cache_read_tokens: cacheRead,
        cache_write_tokens: calcInput.cache_write,
        output_tokens: calcInput.output_tokens,
        reasoning_tokens: calcInput.reasoning_tokens,
        quota_usd: calcInput.quota_usd
      })
    })
      .then((r) => r.json())
      .then((d) => setCalcResult(d))
      .catch(() => {});
  }, [calcInput, pricing]);

  useEffect(() => {
    const mode: ThemeMode = settings.theme_mode || "light";
    const eff =
      mode === "system"
        ? window.matchMedia("(prefers-color-scheme: dark)").matches
          ? "dark"
          : "light"
        : mode;
    document.documentElement.setAttribute("data-theme", eff);
    document.body.setAttribute("data-density", settings.density || "comfortable");
  }, [settings.theme_mode, settings.density]);

  useEffect(() => {
    if (!oauthModal) {
      setOauthPending(null);
      setManualCallbackInput("");
      return;
    }
    fetch("/admin/oauth/detect-local")
      .then((r) => r.json())
      .then((d) => setLocalCliInfo(d || {}))
      .catch(() => {});
  }, [oauthModal]);

  useEffect(() => {
    if (!oauthPending?.state || !oauthModal) return;
    const timer = setInterval(async () => {
      try {
        const res = await fetch(
          `/admin/oauth/status?state=${encodeURIComponent(oauthPending.state)}`
        );
        const data = await res.json();
        if (data?.status === "completed") {
          clearInterval(timer);
          setOauthPending(null);
          setOauthModal(null);
          await loadAll();
          notify("浏览器 OAuth2 授权已完成，已开启到期前 5 分钟自动静默续期");
        } else if (data?.status === "error") {
          clearInterval(timer);
          setOauthPending(null);
          notify(data.error || "浏览器授权失败");
        }
      } catch {}
    }, 1200);
    return () => clearInterval(timer);
  }, [oauthPending, oauthModal]);

  const patchSettings = async (patch: Record<string, any>, msg = "设置已即时生效") => {
    const res = await fetch("/admin/settings", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch)
    });
    const data = await res.json();
    if (!res.ok) {
      notify(data.error || "保存设置失败");
      return;
    }
    setSettings(data.settings);
    await loadAll();
    notify(msg);
  };

  const toggleTakeoverTarget = async (target: "codex" | "claude" | "all", enabled: boolean) => {
    const res = await fetch("/admin/takeover", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ target, enabled, default_model: "gpt-5-codex" })
    });
    const data = await res.json();
    if (!res.ok) {
      notify(data.error || "接管配置操作失败");
      return;
    }
    setTakeover(data.takeover);
    notify(
      enabled
        ? `已原子备份并接管 ${target === "all" ? "Codex 与 Claude 双端" : target.toUpperCase()} 配置`
        : `已按字节级原样还原 ${target === "all" ? "全部客户端" : target.toUpperCase()} 原配置`
    );
  };

  const startPkceBrowserAuth = async (vendor: "gemini" | "openai") => {
    const res = await fetch("/admin/oauth/start", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ vendor, quota_limit_usd: 50 })
    });
    const data = await res.json();
    if (!res.ok || !data.authorize_url) {
      notify(data.error || "启动 OAuth2 PKCE 授权失败");
      return;
    }
    setOauthPending({
      state: data.state,
      authorizeUrl: data.authorize_url,
      redirectUri: data.redirect_uri,
      loopbackListening: Boolean(data.loopback_listening)
    });
    window.open(data.authorize_url, "_blank");
    notify("已拉起系统默认浏览器进行登录授权，授权完成后将自动同步");
  };

  const submitManualOAuthCallback = async () => {
    if (!oauthPending?.state || !manualCallbackInput.trim()) {
      notify("请先粘贴浏览器授权后的回调链接或 code");
      return;
    }
    const res = await fetch("/admin/oauth/manual-callback", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        state: oauthPending.state,
        callback_url_or_code: manualCallbackInput.trim()
      })
    });
    const data = await res.json();
    if (!res.ok) {
      notify(data.error || "回调解析换取 Token 失败");
      return;
    }
    setOauthPending(null);
    setOauthModal(null);
    await loadAll();
    notify("已成功通过回调授权连接官方账号配额");
  };

  const importFromLocalCli = async (vendor: "gemini" | "openai") => {
    const res = await fetch("/admin/oauth/import-local", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ vendor, quota_limit_usd: 50 })
    });
    const data = await res.json();
    if (!res.ok) {
      notify(data.error || "未检测到本机 CLI 登录凭证");
      return;
    }
    setOauthPending(null);
    setOauthModal(null);
    await loadAll();
    notify(`已一键导入本机 ${vendor === "gemini" ? "Gemini CLI" : "Codex CLI"} 官方授权凭证`);
  };

  // Live Protocol Playground Real Streaming Runner!
  const runLivePlayground = async () => {
    const activeKey = keys.find((k) => k.enabled)?.key_value || keys[0]?.key_value;
    if (!activeKey) {
      notify("请先在「访问密钥」启用至少一个虚拟密钥");
      return;
    }
    if (providers.filter((p) => p.enabled).length === 0) {
      notify("尚未接入启用中的供应商，请先导入供应商或连接 OAuth 账号");
      return;
    }

    const ctrl = new AbortController();
    pgAbortRef.current = ctrl;
    setPgRunning(true);
    setPgThinking("");
    setPgOutput("");
    setPgMeta({ status: "连接上游中..." });
    const started = Date.now();
    let firstByteAt: number | null = null;

    const endpoint =
      pgProtocol === "openai_responses"
        ? "/v1/responses"
        : pgProtocol === "anthropic_messages"
        ? "/v1/messages"
        : "/v1/chat/completions";

    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (pgProtocol === "anthropic_messages") {
      headers["x-api-key"] = activeKey;
      headers["anthropic-version"] = "2023-06-01";
    } else {
      headers["Authorization"] = `Bearer ${activeKey}`;
    }

    const reqBody =
      pgProtocol === "openai_responses"
        ? { model: pgModel.trim(), stream: true, input: pgPrompt }
        : pgProtocol === "anthropic_messages"
        ? {
            model: pgModel.trim(),
            stream: true,
            max_tokens: 1024,
            messages: [{ role: "user", content: pgPrompt }]
          }
        : {
            model: pgModel.trim(),
            stream: true,
            messages: [{ role: "user", content: pgPrompt }]
          };

    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers,
        body: JSON.stringify(reqBody),
        signal: ctrl.signal
      });

      if (!res.ok || !res.body) {
        const errText = await res.text();
        setPgOutput(`请求返回 HTTP ${res.status}:\n${errText}`);
        setPgMeta({ status: `HTTP ${res.status}`, elapsedMs: Date.now() - started });
        setPgRunning(false);
        await loadAll();
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });

        let idx: number;
        while ((idx = buf.indexOf("\n")) !== -1) {
          const line = buf.slice(0, idx).trim();
          buf = buf.slice(idx + 1);
          if (line.startsWith(": modelgate-keepalive")) {
            setPgMeta((m) => ({ ...m, status: "深度思考中 (SSE 心跳保活正常)" }));
            continue;
          }
          if (!line.startsWith("data:")) continue;
          const payload = line.slice(5).trim();
          if (!payload || payload === "[DONE]") continue;

          try {
            const ev = JSON.parse(payload);
            const markTtft = () => {
              if (firstByteAt === null) {
                firstByteAt = Date.now() - started;
                setPgMeta((m) => ({ ...m, status: "流式输出中", ttftMs: firstByteAt! }));
              }
            };
            if (pgProtocol === "openai_responses") {
              if (ev.type === "response.output_text.delta" && ev.delta) {
                markTtft();
                setPgOutput((prev) => prev + ev.delta);
              } else if (ev.type === "response.reasoning_summary_text.delta" && ev.delta) {
                markTtft();
                setPgThinking((prev) => prev + ev.delta);
              }
            } else if (pgProtocol === "anthropic_messages") {
              if (ev.type === "content_block_delta") {
                if (ev.delta?.text) {
                  markTtft();
                  setPgOutput((prev) => prev + ev.delta.text);
                } else if (ev.delta?.thinking) {
                  markTtft();
                  setPgThinking((prev) => prev + ev.delta.thinking);
                }
              }
            } else {
              const d = ev.choices?.[0]?.delta;
              if (d?.content) {
                markTtft();
                setPgOutput((prev) => prev + d.content);
              }
              if (d?.reasoning_content) {
                markTtft();
                setPgThinking((prev) => prev + d.reasoning_content);
              }
            }
          } catch {}
        }
      }

      setPgMeta({
        status: "HTTP 200 流式完成",
        ttftMs: firstByteAt ?? Date.now() - started,
        elapsedMs: Date.now() - started
      });
    } catch (e: any) {
      if (ctrl.signal.aborted) {
        setPgMeta({
          status: "已主动中断 (HTTP 499 上游同步断流止损)",
          ttftMs: firstByteAt ?? undefined,
          elapsedMs: Date.now() - started
        });
        notify("已发送中断信号：上游 TCP 流已同步掐断并记录 499 止损账单");
      } else {
        setPgOutput(`网络异常: ${e?.message || String(e)}`);
        setPgMeta({ status: "连接失败", elapsedMs: Date.now() - started });
      }
    } finally {
      setPgRunning(false);
      pgAbortRef.current = null;
      setTimeout(() => loadAll(), 180);
    }
  };

  const stopLivePlayground = () => {
    if (pgAbortRef.current) {
      pgAbortRef.current.abort();
    }
  };

  const gatewayUrl =
    health?.gateway_url ||
    (settings.public_base_url?.trim()
      ? settings.public_base_url.trim().replace(/\/+$/, "")
      : `http://${settings.listen_host === "0.0.0.0" ? "127.0.0.1" : settings.listen_host}:${settings.listen_port}`);

  // ⌘K Command Items
  const commandItems = useMemo(() => {
    const base = [
      {
        id: "act_add_prov",
        group: "快捷动作",
        title: "导入新供应商与设定额度",
        sub: "支持 OneAPI / OpenAI / Gemini / Anthropic 全协议",
        run: () => {
          setShowPwd(false);
          setProviderModal({
            name: "",
            kind: "openai_chat",
            category: "relay",
            auth_mode: "api_key",
            base_url: "https://oneapi.example.com/v1",
            api_key: "",
            quota_limit_usd: 50,
            initial_spent_usd: 0,
            discount_rate: 1.0,
            model_patterns: "gpt-*,gemini-*,claude-*",
            priority: 5
          });
        }
      },
      {
        id: "act_oauth_gemini",
        group: "快捷动作",
        title: "连接 Google Gemini 官方账号 OAuth 配额",
        sub: "系统浏览器 PKCE 登录或一键导入 ~/.gemini 凭证",
        run: () => setOauthModal("gemini")
      },
      {
        id: "act_oauth_openai",
        group: "快捷动作",
        title: "连接 ChatGPT Plus / Pro 官方 OAuth 配额",
        sub: "系统浏览器 PKCE 登录或一键导入 ~/.codex 凭证",
        run: () => setOauthModal("chatgpt")
      },
      {
        id: "act_takeover",
        group: "快捷动作",
        title: "一键无痕接管 / 还原 Codex & Claude 本地配置",
        sub: "~/.codex/config.toml 与 ~/.claude/settings.json",
        run: () => setTakeoverModal(true)
      },
      {
        id: "act_playground",
        group: "快捷动作",
        title: "打开真机流式协议调试台",
        sub: "在线发送跨协议流式请求并测试 Esc 499 止损",
        run: () => setPlaygroundOpen(true)
      },
      {
        id: "act_theme",
        group: "快捷动作",
        title: "切换浅色 / 深色外观主题",
        sub: `当前模式：${settings.theme_mode}`,
        run: () =>
          patchSettings({
            theme_mode: settings.theme_mode === "dark" ? "light" : "dark"
          })
      },
      {
        id: "act_copy_url",
        group: "快捷动作",
        title: "复制本地网关接入地址",
        sub: gatewayUrl,
        run: () => copyText(gatewayUrl, "网关接入地址")
      },
      { id: "nav_overview", group: "页面导航", title: "前往：概览大盘", sub: "五维 Token 趋势与供应商健康度", run: () => setView("overview") },
      { id: "nav_providers", group: "页面导航", title: "前往：供应商与额度池", sub: "管理渠道优先级、测速与官方价熔断", run: () => setView("providers") },
      { id: "nav_routing", group: "页面导航", title: "前往：路由与兼容矩阵", sub: "无感模型重定向与多级容灾预演", run: () => setView("routing") },
      { id: "nav_calc", group: "页面导航", title: "前往：官方算价计算器", sub: "五维 Token 实时试算与 >200K 阶梯计价", run: () => setView("calculator") },
      { id: "nav_keys", group: "页面导航", title: "前往：访问密钥 (Virtual Keys)", sub: "签发客户端虚拟 Key 与权限隔离", run: () => setView("keys") },
      { id: "nav_logs", group: "页面导航", title: "前往：请求审计日志", sub: "跨协议链路追踪与 cURL 一键复现", run: () => setView("logs") },
      { id: "nav_settings", group: "页面导航", title: "前往：网关设置 (⌘,)", sub: "端口热重载、超时心跳与无损归档", run: () => setView("settings") },
      ...providers.map((p) => ({
        id: `prov_${p.id}`,
        group: "已接入供应商",
        title: `编辑渠道：${p.name}`,
        sub: `${formatKindLabel(p.kind)} · P${p.priority}`,
        run: () => {
          setView("providers");
          setShowPwd(false);
          setProviderModal(p);
        }
      }))
    ];

    const q = cmdkQuery.trim().toLowerCase();
    if (!q) return base;
    return base.filter(
      (item) =>
        item.title.toLowerCase().includes(q) ||
        item.sub.toLowerCase().includes(q) ||
        item.group.toLowerCase().includes(q)
    );
  }, [cmdkQuery, providers, settings.theme_mode, gatewayUrl]);

  useEffect(() => {
    setCmdkIdx(0);
  }, [cmdkQuery, cmdkOpen]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCmdkOpen((v) => !v);
        setCmdkQuery("");
        return;
      }
      if (cmdkOpen) {
        if (e.key === "ArrowDown") {
          e.preventDefault();
          setCmdkIdx((i) => (commandItems.length ? (i + 1) % commandItems.length : 0));
          return;
        }
        if (e.key === "ArrowUp") {
          e.preventDefault();
          setCmdkIdx((i) =>
            commandItems.length ? (i - 1 + commandItems.length) % commandItems.length : 0
          );
          return;
        }
        if (e.key === "Enter" && commandItems[cmdkIdx]) {
          e.preventDefault();
          const chosen = commandItems[cmdkIdx];
          setCmdkOpen(false);
          chosen.run();
          return;
        }
      }
      if ((e.metaKey || e.ctrlKey) && e.key === ",") {
        e.preventDefault();
        setView("settings");
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "b") {
        e.preventDefault();
        setCollapsed((c) => !c);
      } else if (e.key === "Escape") {
        if (cmdkOpen) {
          setCmdkOpen(false);
          return;
        }
        setProviderModal(null);
        setTopUpModal(null);
        setOauthModal(null);
        setRouteModal(null);
        setKeyModal(null);
        setPricingModal(false);
        setConfigModalKey(null);
        setTakeoverModal(false);
        setInspectedLog(null);
        setConfirmDialog(null);
        if (!pgRunning) setPlaygroundOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [cmdkOpen, commandItems, cmdkIdx, pgRunning]);

  const exportBackupJson = async () => {
    const data = await fetch("/admin/backup").then((r) => r.json());
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const u = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = u;
    a.download = `modelgate-backup-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(u);
    notify("已导出全量配置与账本备份 JSON");
  };

  const handleImportBackupFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const parsed = JSON.parse(String(reader.result || "{}"));
        const res = await fetch("/admin/backup", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(parsed)
        });
        if (!res.ok) {
          notify("备份文件格式校验失败");
          return;
        }
        await loadAll();
        notify("已成功从备份恢复供应商、路由与单价配置");
      } catch {
        notify("JSON 文件解析失败");
      }
    };
    reader.readAsText(file);
    e.target.value = "";
  };

  const applyQuickRouteTemplate = async (tpl: "codex_gemini" | "codex_claude" | "claude_gpt5") => {
    const payloads = {
      codex_gemini: {
        source_model: "gpt-5-codex",
        target_model: "gemini-2.5-pro",
        reasoning_effort_override: "high",
        note: "Codex 工作台默认模型无感重定向至 Gemini Pro"
      },
      codex_claude: {
        source_model: "codex-claude",
        target_model: "claude-sonnet-4-5",
        reasoning_effort_override: "medium",
        note: "在 Codex 中直接调用 Anthropic Messages 协议的 Claude"
      },
      claude_gpt5: {
        source_model: "claude-sonnet-4-5",
        target_model: "gpt-5",
        reasoning_effort_override: "medium",
        note: "在 Claude Code 中无感调用 OpenAI Responses 协议的 GPT-5"
      }
    };
    await fetch("/admin/routes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payloads[tpl])
    });
    await loadAll();
    notify("已一键添加跨协议路由模板");
  };

  const summary = stats?.summary || {};
  const timeseries: any[] = stats?.timeseries || [];
  const hitRate = ((summary.cache_hit_rate || 0) * 100).toFixed(1);
  const exhaustedCount = providers.filter((p) => p.disable_reason === "quota_exhausted").length;
  const activeTakeoverCount = (takeover?.codex_active ? 1 : 0) + (takeover?.claude_active ? 1 : 0);

  // Onboarding progress calculation
  const step1Done = providers.length > 0;
  const step2Done = activeTakeoverCount > 0;
  const step3Done = logs.length > 0;
  const completedStepsCount = (step1Done ? 1 : 0) + (step2Done ? 1 : 0) + (step3Done ? 1 : 0);

  const VIEW_META: Record<ViewId, [string, string]> = {
    overview: ["概览", "统一监控全协议流量，按供应商、模型与客户端核对精准 Token 与官方价账单"],
    providers: ["供应商", "导入任意协议供应商，按官方模型价格实时扣减额度，耗尽自动停用并无缝切流"],
    routing: ["路由与兼容", "4 类上游协议 × 3 类客户端全矩阵互通，保证任何厂商都能给 Codex 与 Claude 使用"],
    calculator: ["算价计算器", "基于官方模型公开单价（含 >200K 长上下文阶梯价）实时试算五维 Token 成本"],
    keys: ["访问密钥", "签发本地网关虚拟 Key、控制模型权限与预算上限"],
    logs: ["请求日志", "实时审计每一次跨协议转换链路、499 中断止损与官方单价扣额明细"],
    settings: ["设置", "自定义网关地址端口、首包超时切流、SSE 心跳保活、无损日志归档与主题风格"]
  };

  const breakdownRows =
    groupBy === "provider"
      ? stats?.byProvider || []
      : groupBy === "protocol"
      ? stats?.byProtocol || []
      : stats?.byModel || [];

  const filteredLogs = useMemo(() => {
    return logs.filter((l) => {
      if (logProtocol !== "all" && l.client_protocol !== logProtocol) return false;
      const isFo = String(l.translation_path || "").includes("自动容灾");
      if (logStatusFilter === "200" && (l.status_code < 200 || l.status_code >= 300)) return false;
      if (logStatusFilter === "failover" && !isFo) return false;
      if (logStatusFilter === "499" && l.status_code !== 499) return false;
      if (
        logStatusFilter === "err" &&
        ((l.status_code >= 200 && l.status_code < 300) || l.status_code === 499)
      ) {
        return false;
      }
      if (logSearch.trim()) {
        const hay = `${l.requested_model} ${l.upstream_model} ${l.provider_name} ${l.translation_path}`.toLowerCase();
        if (!hay.includes(logSearch.trim().toLowerCase())) return false;
      }
      return true;
    });
  }, [logs, logProtocol, logStatusFilter, logSearch]);

  const calcNonCached = Math.max(
    0,
    calcInput.total_input - Math.round((calcInput.total_input * calcInput.cache_hit_pct) / 100)
  );
  const calcCacheRead = Math.round((calcInput.total_input * calcInput.cache_hit_pct) / 100);

  return (
    <div className="app-shell">
      <input
        ref={importFileRef}
        type="file"
        accept=".json,application/json"
        style={{ display: "none" }}
        onChange={handleImportBackupFile}
      />

      <aside className={`sidebar ${collapsed ? "collapsed" : ""}`}>
        <div className="sidebar-top">
          <div className="brand-row hide-when-collapsed">
            <span className="brand-logo">M</span>
            <span className="brand-title">ModelGate</span>
            <span className="brand-ver">v2.0</span>
          </div>
          <button
            className="icon-btn"
            data-tip={collapsed ? "展开侧边栏 (⌘B)" : "折叠侧边栏 (⌘B)"}
            onClick={() => setCollapsed(!collapsed)}
            title="切换侧边栏 (⌘B)"
          >
            <PanelLeft size={17} />
          </button>
        </div>

        <div className="sidebar-body">
          <div className="endpoint-pill hide-when-collapsed" style={{ marginBottom: 8 }}>
            <div
              className="endpoint-left"
              style={{ cursor: "pointer" }}
              onClick={() => {
                setView("settings");
                setSettingsTab("gateway");
              }}
              title="点击修改监听地址与端口"
            >
              <span className="live-dot" />
              <span className="endpoint-url mono">{gatewayUrl.replace(/^https?:\/\//, "")}</span>
            </div>
            <button
              className="icon-btn"
              style={{ width: 24, height: 24 }}
              onClick={() => copyText(gatewayUrl, "网关接入地址", "sidebar_url")}
              title="复制网关接入地址"
            >
              {copiedId === "sidebar_url" ? (
                <Check size={13} style={{ color: "var(--ok)" }} />
              ) : (
                <Copy size={13} />
              )}
            </button>
          </div>

          <button
            className="cmdk-trigger hide-when-collapsed"
            onClick={() => {
              setCmdkQuery("");
              setCmdkOpen(true);
            }}
          >
            <span style={{ display: "inline-flex", alignItems: "center", gap: 7 }}>
              <Search size={13} />
              <span>搜索或快捷命令...</span>
            </span>
            <span className="kbd-hint">⌘K</span>
          </button>

          <button
            className="collapsed-status-btn show-when-collapsed"
            data-tip="网关在线 · 点击复制地址"
            onClick={() => copyText(gatewayUrl, "网关接入地址")}
          >
            <span className="live-dot" />
          </button>

          <button
            className="nav-item show-when-collapsed"
            style={{ marginBottom: 6 }}
            data-tip="快捷命令面板 (⌘K)"
            onClick={() => {
              setCmdkQuery("");
              setCmdkOpen(true);
            }}
          >
            <span className="nav-item-left">
              <Search size={16} />
            </span>
          </button>

          <div className="nav-section-label hide-when-collapsed">工作区</div>
          <nav className="nav-list">
            <button
              className={`nav-item ${view === "overview" ? "active" : ""}`}
              data-tip="概览"
              onClick={() => setView("overview")}
            >
              <span className="nav-item-left">
                <LayoutGrid size={17} />
                <span className="hide-when-collapsed">概览</span>
              </span>
            </button>
            <button
              className={`nav-item ${view === "providers" ? "active" : ""}`}
              data-tip="供应商"
              onClick={() => setView("providers")}
            >
              <span className="nav-item-left">
                <Layers size={17} />
                <span className="hide-when-collapsed">供应商</span>
              </span>
              <span className="nav-count hide-when-collapsed">
                {providers.filter((p) => p.enabled).length}/{providers.length}
              </span>
            </button>
            <button
              className={`nav-item ${view === "routing" ? "active" : ""}`}
              data-tip="路由与兼容"
              onClick={() => setView("routing")}
            >
              <span className="nav-item-left">
                <GitBranch size={17} />
                <span className="hide-when-collapsed">路由与兼容</span>
              </span>
              <span className="nav-count hide-when-collapsed">{routes.length}</span>
            </button>
            <button
              className={`nav-item ${view === "calculator" ? "active" : ""}`}
              data-tip="算价计算器"
              onClick={() => setView("calculator")}
            >
              <span className="nav-item-left">
                <Calculator size={17} />
                <span className="hide-when-collapsed">算价计算器</span>
              </span>
            </button>
            <button
              className={`nav-item ${view === "keys" ? "active" : ""}`}
              data-tip="访问密钥"
              onClick={() => setView("keys")}
            >
              <span className="nav-item-left">
                <KeyRound size={17} />
                <span className="hide-when-collapsed">访问密钥</span>
              </span>
              <span className="nav-count hide-when-collapsed">{keys.length}</span>
            </button>
            <button
              className={`nav-item ${view === "logs" ? "active" : ""}`}
              data-tip="请求日志"
              onClick={() => setView("logs")}
            >
              <span className="nav-item-left">
                <Activity size={17} />
                <span className="hide-when-collapsed">请求日志</span>
              </span>
              <span className="nav-count hide-when-collapsed">{logs.length}</span>
            </button>
          </nav>
        </div>

        <div className="sidebar-footer">
          <div className="theme-segment hide-when-collapsed">
            {(
              [
                ["light", "浅色", Sun],
                ["dark", "深色", Moon],
                ["system", "系统", Monitor]
              ] as const
            ).map(([m, lbl, Icon]) => (
              <button
                key={m}
                className={`theme-seg-btn ${settings.theme_mode === m ? "active" : ""}`}
                onClick={() => patchSettings({ theme_mode: m })}
              >
                <Icon size={12} /> {lbl}
              </button>
            ))}
          </div>

          <button
            className="nav-item show-when-collapsed"
            data-tip="切换浅色 / 深色主题"
            onClick={() => {
              const order: ThemeMode[] = ["light", "dark", "system"];
              const next =
                order[(order.indexOf(settings.theme_mode || "light") + 1) % order.length];
              patchSettings({ theme_mode: next });
            }}
          >
            <span className="nav-item-left">
              <SunMoon size={17} />
            </span>
          </button>

          <button
            className={`nav-item ${view === "settings" ? "active" : ""}`}
            data-tip="设置 (⌘,)"
            onClick={() => setView("settings")}
          >
            <span className="nav-item-left">
              <SettingsIcon size={17} />
              <span className="hide-when-collapsed">设置</span>
            </span>
            <span className="kbd-hint hide-when-collapsed">⌘,</span>
          </button>
        </div>
      </aside>

      <div className="workspace">
        <header className="topbar">
          <div className="topbar-left">
            <span className="topbar-title">{VIEW_META[view][0]}</span>
            <span className="topbar-divider" />
            <span className="topbar-sub">{VIEW_META[view][1]}</span>
          </div>
          <div className="topbar-right">
            <button className="btn btn-sm" onClick={() => setTakeoverModal(true)}>
              {activeTakeoverCount > 0 && <span className="live-dot" />}
              <PlugZap size={13.5} />
              <span>
                {activeTakeoverCount > 0
                  ? `客户端已接管 (${activeTakeoverCount}/2)`
                  : "一键接管客户端"}
              </span>
            </button>
            <button className="btn btn-sm" onClick={() => setPlaygroundOpen(true)}>
              <Terminal size={13.5} />
              <span>协议调试台</span>
            </button>
            <button className="btn btn-sm" onClick={() => setConfigModalKey(keys[0] || {})}>
              <Code2 size={13.5} /> 一键接入配置
            </button>
          </div>
        </header>

        <main className="content-scroll">
          <div className="content-inner">
            {/* 3-Step Interactive Onboarding Launchpad (shown when cold-starting or until dismissed) */}
            {!hideLaunchpad && (view === "overview" || providers.length === 0) && (
              <div className="launchpad-card">
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <span style={{ fontWeight: 600, fontSize: 13.5 }}>
                      快速上手 · 3 步打通全协议 Codex &amp; Claude 本地网关
                    </span>
                    <span className={`tag ${completedStepsCount === 3 ? "tag-ok" : "tag-accent"}`}>
                      已完成 {completedStepsCount} / 3 步
                    </span>
                  </div>
                  <button
                    className="btn btn-sm"
                    style={{ height: 25, fontSize: 11.5 }}
                    onClick={() => setHideLaunchpad(true)}
                  >
                    收起引导
                  </button>
                </div>

                <div className="launchpad-steps">
                  <div className={`launchpad-step ${step1Done ? "done" : "current"}`}>
                    <div>
                      <div style={{ display: "flex", alignItems: "center", gap: 7, fontWeight: 600, fontSize: 13 }}>
                        <span className="step-badge-num">{step1Done ? "✓" : "1"}</span>
                        <span>接入任意上游模型渠道</span>
                      </div>
                      <div style={{ fontSize: 12, color: "var(--text-secondary)", marginTop: 5 }}>
                        支持 OneAPI 中转站、官方 API Key 或浏览器 OAuth / 本机 CLI 凭证一键导入。
                      </div>
                    </div>
                    <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                      <button
                        className={`btn btn-sm ${!step1Done ? "btn-primary" : ""}`}
                        onClick={() => {
                          setShowPwd(false);
                          setProviderModal({
                            name: "",
                            kind: "openai_chat",
                            category: "relay",
                            auth_mode: "api_key",
                            base_url: "https://oneapi.example.com/v1",
                            api_key: "",
                            quota_limit_usd: 50,
                            initial_spent_usd: 0,
                            discount_rate: 1.0,
                            model_patterns: "gpt-*,gemini-*,claude-*",
                            priority: 1
                          });
                        }}
                      >
                        + 导入 API 渠道
                      </button>
                      <button className="btn btn-sm" onClick={() => setOauthModal("gemini")}>
                        OAuth 登录
                      </button>
                    </div>
                  </div>

                  <div className={`launchpad-step ${step2Done ? "done" : step1Done ? "current" : ""}`}>
                    <div>
                      <div style={{ display: "flex", alignItems: "center", gap: 7, fontWeight: 600, fontSize: 13 }}>
                        <span className="step-badge-num">{step2Done ? "✓" : "2"}</span>
                        <span>一键无痕接管 Codex &amp; Claude</span>
                      </div>
                      <div style={{ fontSize: 12, color: "var(--text-secondary)", marginTop: 5 }}>
                        自动原子备份原配置文件并注入直连网关鉴权头，退出软件自动字节级还原。
                      </div>
                    </div>
                    <div>
                      <button
                        className={`btn btn-sm ${step1Done && !step2Done ? "btn-primary" : ""}`}
                        onClick={() => setTakeoverModal(true)}
                      >
                        {step2Done ? "查看接管状态" : "开启一键接管"}
                      </button>
                    </div>
                  </div>

                  <div className={`launchpad-step ${step3Done ? "done" : step1Done && step2Done ? "current" : ""}`}>
                    <div>
                      <div style={{ display: "flex", alignItems: "center", gap: 7, fontWeight: 600, fontSize: 13 }}>
                        <span className="step-badge-num">{step3Done ? "✓" : "3"}</span>
                        <span>在线发送首条跨协议测试</span>
                      </div>
                      <div style={{ fontSize: 12, color: "var(--text-secondary)", marginTop: 5 }}>
                        无需切终端敲 cURL，直接在内置调试台实时验证流式响应、TTFT 与官方价扣额。
                      </div>
                    </div>
                    <div>
                      <button
                        className={`btn btn-sm ${step1Done && !step3Done ? "btn-primary" : ""}`}
                        onClick={() => setPlaygroundOpen(true)}
                      >
                        打开协议调试台
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {view === "overview" && (
              <>
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    marginBottom: 16,
                    flexWrap: "wrap",
                    gap: 10
                  }}
                >
                  <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                    <span className="tag tag-ok">
                      <span className="live-dot" /> 网关在线 · {gatewayUrl}
                    </span>
                    <span className="tag">12 路跨协议流式引擎就绪</span>
                    {exhaustedCount > 0 ? (
                      <span className="tag tag-danger">
                        {exhaustedCount} 个供应商额度已耗尽停用
                      </span>
                    ) : providers.length > 0 ? (
                      <span className="tag">
                        {providers.filter((p) => p.enabled).length} 个活跃渠道守护中
                      </span>
                    ) : null}
                    {hideLaunchpad && (
                      <button
                        className="btn btn-sm"
                        style={{ height: 22, fontSize: 11, padding: "0 8px" }}
                        onClick={() => setHideLaunchpad(false)}
                      >
                        展开上手引导
                      </button>
                    )}
                  </div>
                  <div className="segmented">
                    {(
                      [
                        ["24h", "今日"],
                        ["7d", "7 天"],
                        ["30d", "30 天"],
                        ["all", "全部"]
                      ] as const
                    ).map(([v, l]) => (
                      <button
                        key={v}
                        className={`seg-item ${range === v ? "active" : ""}`}
                        onClick={() => setRange(v)}
                      >
                        {l}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="kpi-grid">
                  <div className="kpi-box">
                    <div className="kpi-top">
                      <span>总 Token 流量</span>
                      <Sigma size={14} />
                    </div>
                    <div className="kpi-value num">{fmt(summary.total_tokens)}</div>
                    <div className="kpi-foot">
                      <span>{fmt(summary.total_requests)} 次请求</span>
                    </div>
                  </div>
                  <div className="kpi-box">
                    <div className="kpi-top">
                      <span>非缓存输入 (Input)</span>
                      <ArrowDownRight size={14} />
                    </div>
                    <div className="kpi-value num">{fmt(summary.input_non_cached)}</div>
                    <div className="kpi-foot">
                      <span>总输入 {fmt(summary.input_total)} tokens</span>
                    </div>
                  </div>
                  <div className="kpi-box">
                    <div className="kpi-top">
                      <span>缓存命中读取 (Cache Read)</span>
                      <Zap size={14} />
                    </div>
                    <div className="kpi-value num">{fmt(summary.cache_read_tokens)}</div>
                    <div className="kpi-foot">
                      <span className="tag tag-ok" style={{ padding: "1px 6px" }}>
                        命中率 {hitRate}%
                      </span>
                      <span>已省 ${Number(summary.total_saved_usd || 0).toFixed(4)}</span>
                    </div>
                  </div>
                  <div className="kpi-box">
                    <div className="kpi-top">
                      <span>缓存写入 (Cache Write)</span>
                      <Database size={14} />
                    </div>
                    <div className="kpi-value num">{fmt(summary.cache_write_tokens)}</div>
                    <div className="kpi-foot">
                      <span>Anthropic Prompt Cache 建库</span>
                    </div>
                  </div>
                  <div className="kpi-box">
                    <div className="kpi-top">
                      <span>输出与思考 (Out + Think)</span>
                      <Sparkles size={14} />
                    </div>
                    <div className="kpi-value num">
                      {fmt((summary.output_tokens || 0) + (summary.reasoning_tokens || 0))}
                    </div>
                    <div className="kpi-foot">
                      <span>
                        可见 {fmt(summary.output_tokens)} · 思考 {fmt(summary.reasoning_tokens)}
                      </span>
                    </div>
                  </div>
                  <div className="kpi-box">
                    <div className="kpi-top">
                      <span>按官方价累计消耗</span>
                      <Receipt size={14} />
                    </div>
                    <div className="kpi-value num">
                      ${Number(summary.total_official_cost_usd ?? summary.total_cost_usd ?? 0).toFixed(4)}
                    </div>
                    <div className="kpi-foot">
                      <span>平均首字延迟 TTFT {Math.round(summary.avg_ttft_ms || 0)} ms</span>
                    </div>
                  </div>
                </div>

                {/* Provider Quota & Failover Health Strip */}
                {providers.length > 0 && (
                  <div className="health-strip-grid">
                    {providers
                      .slice()
                      .sort((a, b) => a.priority - b.priority)
                      .slice(0, 4)
                      .map((p, idx) => {
                        const isEx = p.disable_reason === "quota_exhausted";
                        const pct = p.quota_limit_usd
                          ? Math.min(100, ((p.spent_official_usd || 0) / p.quota_limit_usd) * 100)
                          : 0;
                        return (
                          <div
                            key={p.id}
                            className="health-mini-card"
                            onClick={() => setView("providers")}
                            title="点击前往供应商管理详情"
                          >
                            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
                              <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontWeight: 600, fontSize: 12.5, minWidth: 0 }}>
                                <VendorMark kind={p.kind} />
                                <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                                  {p.name}
                                </span>
                              </span>
                              <span className={`tag ${isEx ? "tag-danger" : p.enabled ? (idx === 0 ? "tag-ok" : "") : ""}`} style={{ height: 20, fontSize: 10.5 }}>
                                {isEx ? "已熔断" : !p.enabled ? "已停用" : idx === 0 ? "P" + p.priority + " 主力" : "P" + p.priority + " 备用"}
                              </span>
                            </div>
                            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11.5, color: "var(--text-secondary)" }}>
                              <span className="mono">${Number(p.spent_official_usd || 0).toFixed(3)} 已用</span>
                              <span className="mono">
                                {p.quota_limit_usd !== null ? `总额 $${Number(p.quota_limit_usd).toFixed(2)}` : "不限额"}
                              </span>
                            </div>
                            <div className="quota-bar" style={{ maxWidth: "100%", marginTop: 1 }}>
                              <div
                                className={`quota-fill ${isEx ? "danger" : pct >= 85 ? "warn" : ""}`}
                                style={{ width: `${p.quota_limit_usd !== null ? pct : 18}%` }}
                              />
                            </div>
                          </div>
                        );
                      })}
                  </div>
                )}

                {/* Pure SVG Interactive Stacked Token & Cache Composition Chart */}
                <div className="surface-card">
                  <div className="card-head" style={{ marginBottom: 8 }}>
                    <div>
                      <h3 className="card-title">Token 流量与缓存构成趋势</h3>
                      <p className="card-desc">
                        已自动扣除 OpenAI / Gemini 重复计入的缓存输入，并独立拆分 Anthropic 缓存读写
                      </p>
                    </div>
                    <div className="chart-legend-row">
                      <span><i className="legend-dot" style={{ background: "var(--chart-non-cached)" }} />非缓存输入</span>
                      <span><i className="legend-dot" style={{ background: "var(--chart-cache-read)" }} />缓存读取</span>
                      <span><i className="legend-dot" style={{ background: "var(--chart-cache-write)" }} />缓存写入</span>
                      <span><i className="legend-dot" style={{ background: "var(--chart-output)" }} />输出+思考</span>
                    </div>
                  </div>

                  {timeseries.length === 0 ? (
                    <div className="empty-state-box" style={{ padding: "26px 16px" }}>
                      <div style={{ fontSize: 13, fontWeight: 500, color: "var(--text-secondary)" }}>
                        暂无流量柱状趋势，点击右上角「协议调试台」发送首条请求即可实时生成五维构成图
                      </div>
                      <button className="btn btn-sm btn-primary" onClick={() => setPlaygroundOpen(true)}>
                        <Play size={12.5} /> 发送首条测试请求
                      </button>
                    </div>
                  ) : (
                    <>
                      {(() => {
                        const maxTotal = Math.max(
                          100,
                          ...timeseries.map(
                            (b) =>
                              (b.input_non_cached || 0) +
                              (b.cache_read_tokens || 0) +
                              (b.cache_write_tokens || 0) +
                              (b.output_and_reasoning || 0)
                          )
                        );
                        const W = 860;
                        const H = 195;
                        const padL = 54;
                        const padR = 16;
                        const padT = 12;
                        const padB = 28;
                        const plotW = W - padL - padR;
                        const plotH = H - padT - padB;
                        const slotW = plotW / timeseries.length;
                        const barW = Math.min(34, Math.max(14, slotW * 0.46));

                        return (
                          <div className="svg-chart-stage">
                            <svg
                              viewBox={`0 0 ${W} ${H}`}
                              style={{ width: "100%", height: "100%", overflow: "visible" }}
                              onMouseLeave={() => setHoveredBar(null)}
                            >
                              {[0, 0.25, 0.5, 0.75, 1].map((t, idx) => {
                                const y = padT + plotH * (1 - t);
                                const val = Math.round(maxTotal * t);
                                return (
                                  <g key={idx}>
                                    <line
                                      x1={padL}
                                      y1={y}
                                      x2={W - padR}
                                      y2={y}
                                      stroke="var(--chart-grid)"
                                      strokeWidth="1"
                                    />
                                    <text
                                      x={padL - 8}
                                      y={y + 4}
                                      textAnchor="end"
                                      fontSize="10.5"
                                      fill="var(--text-muted)"
                                      fontFamily="var(--code-font, monospace)"
                                    >
                                      {val >= 1000 ? `${(val / 1000).toFixed(val >= 10000 ? 0 : 1)}k` : val}
                                    </text>
                                  </g>
                                );
                              })}

                              {timeseries.map((b, i) => {
                                const cx = padL + slotW * i + slotW / 2;
                                const x = cx - barW / 2;
                                const segs = [
                                  { key: "non", val: b.input_non_cached || 0, fill: "var(--chart-non-cached)" },
                                  { key: "read", val: b.cache_read_tokens || 0, fill: "var(--chart-cache-read)" },
                                  { key: "write", val: b.cache_write_tokens || 0, fill: "var(--chart-cache-write)" },
                                  { key: "out", val: b.output_and_reasoning || 0, fill: "var(--chart-output)" }
                                ];
                                let curY = padT + plotH;
                                const isHov = hoveredBar?.label === b.label;

                                return (
                                  <g
                                    key={b.label + i}
                                    style={{ cursor: "pointer" }}
                                    onMouseEnter={() => setHoveredBar(b)}
                                  >
                                    <rect
                                      x={padL + slotW * i + 2}
                                      y={padT}
                                      width={Math.max(4, slotW - 4)}
                                      height={plotH}
                                      fill={isHov ? "var(--bg-subtle)" : "transparent"}
                                      rx="6"
                                    />
                                    {segs.map((sg) => {
                                      if (sg.val <= 0) return null;
                                      const h = Math.max(1.5, (sg.val / maxTotal) * plotH);
                                      curY -= h;
                                      return (
                                        <rect
                                          key={sg.key}
                                          x={x}
                                          y={curY}
                                          width={barW}
                                          height={h}
                                          fill={sg.fill}
                                          rx="1.5"
                                        />
                                      );
                                    })}
                                    <text
                                      x={cx}
                                      y={H - 8}
                                      textAnchor="middle"
                                      fontSize="10.5"
                                      fill={isHov ? "var(--text-primary)" : "var(--text-muted)"}
                                      fontWeight={isHov ? "600" : "400"}
                                    >
                                      {b.label}
                                    </text>
                                  </g>
                                );
                              })}
                            </svg>
                          </div>
                        );
                      })()}

                      <div className="chart-hover-readout mono">
                        {hoveredBar ? (
                          <>
                            <span style={{ fontWeight: 600, color: "var(--text-primary)" }}>
                              时段 / 批次：{hoveredBar.label}
                            </span>
                            <span>
                              非缓存 {fmt(hoveredBar.input_non_cached)} · 缓存读{" "}
                              <strong style={{ color: "var(--ok)" }}>{fmt(hoveredBar.cache_read_tokens)}</strong> · 缓存写{" "}
                              {fmt(hoveredBar.cache_write_tokens)} · 输出+思考 {fmt(hoveredBar.output_and_reasoning)}
                            </span>
                          </>
                        ) : (
                          <span>将鼠标悬停在任意柱状条上，即可查看该批次精准五维 Token 构成明细</span>
                        )}
                      </div>
                    </>
                  )}
                </div>

                <div className="surface-card">
                  <div className="card-head">
                    <div>
                      <h3 className="card-title">按供应商 / 模型 / 客户端独立区分 Token 与官方价核算</h3>
                      <p className="card-desc">所有数字列采用等宽右对齐，精准对齐个十百千位与小数点</p>
                    </div>
                    <div className="segmented">
                      <button
                        className={`seg-item ${groupBy === "provider" ? "active" : ""}`}
                        onClick={() => setGroupBy("provider")}
                      >
                        按供应商区分
                      </button>
                      <button
                        className={`seg-item ${groupBy === "model" ? "active" : ""}`}
                        onClick={() => setGroupBy("model")}
                      >
                        按模型区分
                      </button>
                      <button
                        className={`seg-item ${groupBy === "protocol" ? "active" : ""}`}
                        onClick={() => setGroupBy("protocol")}
                      >
                        按客户端区分
                      </button>
                    </div>
                  </div>
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th>统计维度</th>
                          <th className="r">请求数</th>
                          <th className="r">非缓存输入</th>
                          <th className="r">缓存读取</th>
                          <th className="r">缓存写入</th>
                          <th className="r">可见输出</th>
                          <th className="r">思考推理</th>
                          <th className="r">总 Token</th>
                          <th className="r">官方价消耗金额</th>
                        </tr>
                      </thead>
                      <tbody>
                        {breakdownRows.length === 0 ? (
                          <tr>
                            <td colSpan={9} style={{ textAlign: "center", color: "var(--text-muted)", padding: 26 }}>
                              暂无请求流量
                            </td>
                          </tr>
                        ) : (
                          breakdownRows.map((r: any, idx: number) => (
                            <tr key={idx}>
                              <td style={{ fontWeight: 600 }}>{r.provider_name || r.model || r.client_protocol}</td>
                              <td className="r">{fmt(r.requests)}</td>
                              <td className="r">{fmt(r.input_non_cached)}</td>
                              <td className="r" style={{ color: "var(--ok)", fontWeight: 500 }}>
                                {fmt(r.cache_read_tokens)}
                              </td>
                              <td className="r">{fmt(r.cache_write_tokens)}</td>
                              <td className="r">{fmt(r.output_tokens)}</td>
                              <td className="r">{fmt(r.reasoning_tokens)}</td>
                              <td className="r" style={{ fontWeight: 600 }}>
                                {fmt(r.total_tokens)}
                              </td>
                              <td className="r mono" style={{ fontWeight: 600 }}>
                                ${Number(r.official_cost_usd ?? r.cost_usd ?? 0).toFixed(4)}
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </>
            )}

            {view === "providers" && (
              <>
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    marginBottom: 16,
                    gap: 10,
                    flexWrap: "wrap"
                  }}
                >
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                    <button className="btn btn-sm" onClick={() => setOauthModal("chatgpt")}>
                      <UserCheck size={13.5} /> 连接 ChatGPT 官方账号额度
                    </button>
                    <button className="btn btn-sm" onClick={() => setOauthModal("gemini")}>
                      <Sparkles size={13.5} /> 连接 Gemini 官方账号额度
                    </button>
                  </div>
                  <button
                    className="btn btn-primary"
                    onClick={() => {
                      setShowPwd(false);
                      setProviderModal({
                        name: "",
                        kind: "openai_chat",
                        category: "relay",
                        auth_mode: "api_key",
                        base_url: "https://oneapi.example.com/v1",
                        api_key: "",
                        quota_limit_usd: 50,
                        initial_spent_usd: 0,
                        discount_rate: 1.0,
                        model_patterns: "gpt-*,gemini-*,claude-*",
                        priority: 5
                      });
                    }}
                  >
                    <Plus size={14} /> 导入供应商与设定额度
                  </button>
                </div>

                {providers.length === 0 ? (
                  <div className="empty-state-box">
                    <div className="empty-icon-circle">
                      <Layers size={18} />
                    </div>
                    <div style={{ fontWeight: 600, fontSize: 14 }}>尚未配置任何上游供应商渠道</div>
                    <div style={{ fontSize: 12.5, color: "var(--text-secondary)", maxWidth: 460 }}>
                      支持接入任意协议的第三方中转站（OneAPI / NewAPI）、官方 API Key，或通过系统浏览器一键登录 Google Gemini 与 ChatGPT Plus/Pro 账号配额。
                    </div>
                    <div style={{ display: "flex", gap: 8, marginTop: 6, flexWrap: "wrap", justifyContent: "center" }}>
                      <button
                        className="btn btn-primary btn-sm"
                        onClick={() => {
                          setShowPwd(false);
                          setProviderModal({
                            name: "",
                            kind: "openai_chat",
                            category: "relay",
                            auth_mode: "api_key",
                            base_url: "https://oneapi.example.com/v1",
                            api_key: "",
                            quota_limit_usd: 50,
                            initial_spent_usd: 0,
                            discount_rate: 1.0,
                            model_patterns: "gpt-*,gemini-*,claude-*",
                            priority: 1
                          });
                        }}
                      >
                        <Plus size={13} /> 导入中转站 / API 渠道
                      </button>
                      <button className="btn btn-sm" onClick={() => setOauthModal("gemini")}>
                        连接 Gemini OAuth
                      </button>
                      <button className="btn btn-sm" onClick={() => setOauthModal("chatgpt")}>
                        连接 ChatGPT OAuth
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="provider-list">
                    {providers.map((p) => {
                      const isExhausted = p.disable_reason === "quota_exhausted";
                      const pct = p.quota_limit_usd
                        ? Math.min(100, ((p.spent_official_usd || 0) / p.quota_limit_usd) * 100)
                        : 0;
                      const remMins =
                        p.auth_mode === "oauth_bearer" && p.token_expires_at
                          ? Math.max(1, Math.round((p.token_expires_at - Date.now()) / 60000))
                          : null;

                      return (
                        <div
                          className={`provider-row ${isExhausted ? "exhausted" : ""}`}
                          key={p.id}
                        >
                          <div className="provider-top-line">
                            <div className="provider-main">
                              <div className="vendor-avatar">
                                <VendorMark kind={p.kind} />
                              </div>
                              <div>
                                <div className="provider-meta-title">
                                  <span>{p.name}</span>
                                  {isExhausted ? (
                                    <span className="tag tag-danger">已停用 · 额度耗尽</span>
                                  ) : p.enabled ? (
                                    <span className="tag tag-ok">启用中</span>
                                  ) : (
                                    <span className="tag">已停用</span>
                                  )}
                                  {p.auth_mode === "oauth_bearer" && p.refresh_token && (
                                    <span className={`tag ${remMins && remMins <= 5 ? "tag-warn" : "tag-ok"}`}>
                                      PKCE 自动续期{remMins ? ` · ${remMins}m` : ""}
                                    </span>
                                  )}
                                  <span className="tag mono">{formatKindLabel(p.kind)} → 双端互通</span>
                                  <span className="tag">优先级 P{p.priority}</span>
                                </div>
                                <div className="provider-meta-sub">
                                  <span className="mono">{p.base_url}</span>
                                  {p.account_label && <span>· {p.account_label}</span>}
                                  <span>
                                    · 模型 <code className="mono">{p.model_patterns}</code>
                                  </span>
                                </div>
                              </div>
                            </div>
                            <div className="provider-actions">
                              <span className={`tag ${p.latency_ms ? "tag-ok" : ""}`}>
                                {p.latency_ms ? `${p.latency_ms} ms` : "未测速"}
                              </span>
                              <button
                                className="btn btn-sm"
                                onClick={() => {
                                  const sampleModel =
                                    p.kind === "gemini"
                                      ? "gemini-2.5-pro"
                                      : p.kind === "anthropic"
                                      ? "claude-sonnet-4-5"
                                      : "gpt-5";
                                  setPgModel(sampleModel);
                                  setPlaygroundOpen(true);
                                }}
                              >
                                实测
                              </button>
                              {p.auth_mode === "oauth_bearer" && p.refresh_token && (
                                <button
                                  className="btn btn-sm"
                                  onClick={async () => {
                                    const r = await fetch(`/admin/providers/${p.id}/refresh-token`, {
                                      method: "POST"
                                    }).then((x) => x.json());
                                    if (!r.ok) {
                                      notify(r.error || "Token 续期失败");
                                      return;
                                    }
                                    await loadAll();
                                    notify(`已通过 Refresh Token 静默续期「${p.name}」`);
                                  }}
                                >
                                  续期 Token
                                </button>
                              )}
                              <button
                                className="btn btn-sm"
                                onClick={async () => {
                                  const r = await fetch(`/admin/providers/${p.id}/ping`, {
                                    method: "POST"
                                  }).then((x) => x.json());
                                  await loadAll();
                                  notify(r.latency_ms ? `测速完成 (${r.latency_ms} ms)` : "测速失败");
                                }}
                              >
                                测速
                              </button>
                              <button
                                className="btn btn-sm"
                                onClick={() =>
                                  setTopUpModal({
                                    id: p.id,
                                    name: p.name,
                                    quota_limit_usd: (p.quota_limit_usd || 0) + 20,
                                    clear_logs: false
                                  })
                                }
                              >
                                调额 / 充值
                              </button>
                              <button
                                className="btn btn-sm"
                                onClick={() => {
                                  setShowPwd(false);
                                  setProviderModal(p);
                                }}
                              >
                                编辑
                              </button>
                              <button
                                className="btn btn-sm btn-danger"
                                onClick={() =>
                                  setConfirmDialog({
                                    title: `确认删除供应商「${p.name}」？`,
                                    desc: "删除后该渠道将从容灾链路移除，历史请求日志仍会保留以便对账。",
                                    dangerLabel: "确认删除",
                                    onConfirm: async () => {
                                      await fetch(`/admin/providers/${p.id}`, { method: "DELETE" });
                                      setConfirmDialog(null);
                                      await loadAll();
                                      notify("已删除供应商");
                                    }
                                  })
                                }
                              >
                                删除
                              </button>
                              <button
                                className={`switch ${p.enabled ? "on" : ""}`}
                                onClick={async () => {
                                  const res = await fetch(`/admin/providers/${p.id}`, {
                                    method: "PATCH",
                                    headers: { "Content-Type": "application/json" },
                                    body: JSON.stringify({ enabled: !p.enabled })
                                  });
                                  if (!res.ok) {
                                    const d = await res.json();
                                    notify(d.error || "额度已耗尽，请先调额");
                                    return;
                                  }
                                  await loadAll();
                                }}
                              />
                            </div>
                          </div>

                          <div className="provider-ledger-strip">
                            <div>
                              <div className="ledger-cell-label">该供应商累计总 Token</div>
                              <div className="ledger-cell-val mono">
                                {fmt(p.total_tokens)}{" "}
                                <span style={{ fontWeight: 400, color: "var(--text-muted)" }}>
                                  ({fmt(p.total_requests)} 次)
                                </span>
                              </div>
                            </div>
                            <div>
                              <div className="ledger-cell-label">输入 (非缓存 / 缓存读 / 写)</div>
                              <div className="ledger-cell-val mono">
                                {fmt(p.input_non_cached)} /{" "}
                                <span style={{ color: "var(--ok)" }}>{fmt(p.cache_read_tokens)}</span> /{" "}
                                {fmt(p.cache_write_tokens)}
                              </div>
                            </div>
                            <div>
                              <div className="ledger-cell-label">输出 (可见 / 思考推理)</div>
                              <div className="ledger-cell-val mono">
                                {fmt(p.output_tokens)} / {fmt(p.reasoning_tokens)}
                              </div>
                            </div>
                            <div>
                              <div className="ledger-cell-label">官方价消耗 / 设定总额度</div>
                              <div className="ledger-cell-val mono">
                                ${Number(p.spent_official_usd || 0).toFixed(4)} /{" "}
                                {p.quota_limit_usd !== null
                                  ? `$${Number(p.quota_limit_usd).toFixed(2)} (${pct.toFixed(1)}%)`
                                  : "不限额"}
                              </div>
                              {p.quota_limit_usd !== null && (
                                <div className="quota-bar">
                                  <div
                                    className={`quota-fill ${isExhausted ? "danger" : pct >= 85 ? "warn" : ""}`}
                                    style={{ width: `${pct}%` }}
                                  />
                                </div>
                              )}
                            </div>
                            <div>
                              <div className="ledger-cell-label">剩余可用额度</div>
                              <div
                                className="ledger-cell-val mono"
                                style={{ color: isExhausted ? "var(--danger)" : "var(--ok)" }}
                              >
                                {p.remaining_quota_usd !== null && p.remaining_quota_usd !== undefined
                                  ? `$${Number(p.remaining_quota_usd).toFixed(4)}`
                                  : "无限制"}
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </>
            )}

            {view === "routing" && (
              <>
                <div className="surface-card">
                  <div className="card-head">
                    <div>
                      <h3 className="card-title">全协议互通流水线（任意上游协议 → Codex 与 Claude 100% 可用）</h3>
                      <p className="card-desc">
                        通过 Canonical IR 流式状态机统一互转，内置 Codex custom_tool_call 解包与 Claude /count_tokens 预检
                      </p>
                    </div>
                    <span className="tag tag-ok">4 × 3 全矩阵流式已激活</span>
                  </div>

                  {/* Visual 3-Stage Architecture Pipeline */}
                  <div className="pipeline-flow">
                    <div className="pipeline-stage">
                      <div style={{ fontSize: 11, color: "var(--text-muted)", fontWeight: 600 }}>1. 下游开发终端 (入口)</div>
                      <div style={{ fontWeight: 600, fontSize: 12.5, marginTop: 3 }}>Codex · Claude Code · Cursor</div>
                      <div className="mono" style={{ fontSize: 11, color: "var(--text-secondary)", marginTop: 3 }}>
                        /v1/responses · /v1/messages · /v1/chat
                      </div>
                    </div>
                    <div className="pipeline-arrow">→</div>
                    <div className="pipeline-stage" style={{ borderColor: "var(--border-strong)" }}>
                      <div style={{ fontSize: 11, color: "var(--ok)", fontWeight: 600 }}>2. ModelGate 核心转换与熔断层</div>
                      <div style={{ fontWeight: 600, fontSize: 12.5, marginTop: 3 }}>Canonical IR 协议互转 + 五维算价</div>
                      <div style={{ fontSize: 11, color: "var(--text-secondary)", marginTop: 3 }}>
                        工具增量流 · 签名缓存 · 499 止损 · 超时切流
                      </div>
                    </div>
                    <div className="pipeline-arrow">→</div>
                    <div className="pipeline-stage">
                      <div style={{ fontSize: 11, color: "var(--text-muted)", fontWeight: 600 }}>3. 任意协议上游池 (出口)</div>
                      <div style={{ fontWeight: 600, fontSize: 12.5, marginTop: 3 }}>OneAPI · Gemini · Claude · OpenAI</div>
                      <div style={{ fontSize: 11, color: "var(--text-secondary)", marginTop: 3 }}>
                        按 P1→Pn 优先级与剩余额度自动调度
                      </div>
                    </div>
                  </div>

                  <div className="setting-row">
                    <div>
                      <div className="setting-label">
                        Gemini 3 / 4 多轮工具调用 <code className="mono">thought_signature</code> 状态缓存
                      </div>
                      <div className="setting-hint">
                        当前已缓存 {fmt(health?.signature_cache_size)} 条签名
                      </div>
                    </div>
                    <button
                      className={`switch ${settings.signature_cache_enabled ? "on" : ""}`}
                      onClick={() =>
                        patchSettings({ signature_cache_enabled: !settings.signature_cache_enabled })
                      }
                    />
                  </div>
                  <div className="setting-row">
                    <div>
                      <div className="setting-label">
                        运行时 429 / 5xx / 首包 {settings.first_byte_timeout_sec || 15}s 假死超时零中断切流 +{" "}
                        {settings.sse_heartbeat_sec || 12}s 心跳保活
                      </div>
                      <div className="setting-hint">
                        上游挂起自动切往下一优先级供应商；深度推理注入{" "}
                        <code className="mono">: modelgate-keepalive</code>；客户端 Esc 同步断流止损
                      </div>
                    </div>
                    <span className="tag tag-ok">已激活</span>
                  </div>
                </div>

                <div className="surface-card">
                  <div className="card-head">
                    <div>
                      <h3 className="card-title">路由命中与多级容灾链路预演（Dry-Run）</h3>
                      <p className="card-desc">
                        输入任意模型名，实时预览首选命中供应商及遇到额度耗尽或超时/429 时的自动接管顺序
                      </p>
                    </div>
                    <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
                      {["gpt-5-codex", "claude-sonnet-4-5", "gemini-2.5-pro"].map((m) => (
                        <button
                          key={m}
                          className={`btn btn-sm ${routeTestModel === m ? "btn-primary" : ""}`}
                          onClick={() => setRouteTestModel(m)}
                        >
                          {m}
                        </button>
                      ))}
                      <input
                        type="text"
                        className="mono"
                        style={{ width: 190, height: 28 }}
                        value={routeTestModel}
                        onChange={(e) => setRouteTestModel(e.target.value)}
                      />
                    </div>
                  </div>
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                    {routeChain.length === 0 ? (
                      <span className="tag tag-danger">未匹配到任何启用中的可用供应商（请先在「供应商」页添加支持该模型的渠道）</span>
                    ) : (
                      routeChain.map((c, idx) => (
                        <React.Fragment key={c.provider_id}>
                          <div
                            style={{
                              padding: "9px 13px",
                              borderRadius: 10,
                              border: `1px solid ${idx === 0 ? "var(--border-strong)" : "var(--border)"}`,
                              background: idx === 0 ? "var(--bg-subtle)" : "var(--bg-app)"
                            }}
                          >
                            <div
                              style={{
                                fontSize: 11,
                                color: idx === 0 ? "var(--ok)" : "var(--text-muted)",
                                fontWeight: 600
                              }}
                            >
                              {idx === 0 ? "首选命中" : `自动容灾备用 #${idx}`}
                            </div>
                            <div style={{ fontWeight: 600, fontSize: 12.5 }}>{c.provider_name}</div>
                            <div className="mono" style={{ fontSize: 11, color: "var(--accent)" }}>
                              执行：{c.upstream_model} ({c.provider_kind})
                            </div>
                          </div>
                          {idx < routeChain.length - 1 && (
                            <span style={{ color: "var(--text-muted)", fontWeight: 600 }}>→</span>
                          )}
                        </React.Fragment>
                      ))
                    )}
                  </div>
                </div>

                <div className="surface-card">
                  <div className="card-head">
                    <div>
                      <h3 className="card-title">模型无感重定向与路由规则</h3>
                      <p className="card-desc">无需改动 Codex 或 Claude Code 配置，在网关层将请求模型透明重定向至任意目标模型</p>
                    </div>
                    <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                      <button className="btn btn-sm" onClick={() => applyQuickRouteTemplate("codex_gemini")}>
                        + 模板：Codex 切 Gemini
                      </button>
                      <button className="btn btn-sm" onClick={() => applyQuickRouteTemplate("codex_claude")}>
                        + 模板：Codex 调 Claude
                      </button>
                      <button
                        className="btn btn-primary btn-sm"
                        onClick={() =>
                          setRouteModal({
                            source_model: "",
                            target_model: "",
                            provider_id: "",
                            reasoning_effort_override: "medium",
                            note: ""
                          })
                        }
                      >
                        <Plus size={13.5} /> 新建路由映射
                      </button>
                    </div>
                  </div>

                  {routes.length === 0 ? (
                    <div className="empty-state-box" style={{ padding: "26px 16px" }}>
                      <div style={{ fontWeight: 600, fontSize: 13.5 }}>暂无自定义模型重定向规则</div>
                      <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>
                        未配置重定向时网关按原模型名自动匹配供应商；点击上方快捷模板可一键体验跨协议模型切换。
                      </div>
                    </div>
                  ) : (
                    <div className="table-wrap">
                      <table>
                        <thead>
                          <tr>
                            <th>客户端请求模型</th>
                            <th></th>
                            <th>目标上游模型</th>
                            <th>思考强度覆盖</th>
                            <th>备注</th>
                            <th className="r">操作</th>
                          </tr>
                        </thead>
                        <tbody>
                          {routes.map((r) => (
                            <tr key={r.id}>
                              <td className="mono" style={{ fontWeight: 600 }}>
                                {r.source_model}
                              </td>
                              <td>→</td>
                              <td className="mono" style={{ color: "var(--accent)", fontWeight: 600 }}>
                                {r.target_model}
                              </td>
                              <td>
                                <span className="tag mono">
                                  {r.reasoning_effort_override || "保持默认"}
                                </span>
                              </td>
                              <td>{r.note}</td>
                              <td className="r">
                                <div style={{ display: "inline-flex", gap: 6 }}>
                                  <button className="btn btn-sm" onClick={() => setRouteModal(r)}>
                                    编辑
                                  </button>
                                  <button
                                    className="btn btn-sm btn-danger"
                                    onClick={async () => {
                                      await fetch(`/admin/routes/${r.id}`, { method: "DELETE" });
                                      await loadAll();
                                      notify("已删除路由规则");
                                    }}
                                  >
                                    删除
                                  </button>
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </>
            )}

            {view === "calculator" && (
              <>
                <div className="calc-grid">
                  <div className="surface-card" style={{ marginBottom: 0 }}>
                    <div className="card-head">
                      <div>
                        <h3 className="card-title">官方模型 Token 算价与供应商额度试算器</h3>
                        <p className="card-desc">严格依据官方公开单价（含 &gt;200K 长上下文阶梯倍率）实时计算扣减值</p>
                      </div>
                      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                        <button
                          className="btn btn-sm"
                          onClick={() =>
                            setCalcInput({
                              ...calcInput,
                              model: "gpt-5",
                              total_input: 18000,
                              cache_hit_pct: 70,
                              cache_write: 0,
                              output_tokens: 600,
                              reasoning_tokens: 300
                            })
                          }
                        >
                          Codex 常规改码
                        </button>
                        <button
                          className="btn btn-sm"
                          onClick={() =>
                            setCalcInput({
                              ...calcInput,
                              model: "gemini-2.5-pro",
                              total_input: 250000,
                              cache_hit_pct: 75,
                              cache_write: 0,
                              output_tokens: 2000,
                              reasoning_tokens: 2400
                            })
                          }
                        >
                          250K 超长重构
                        </button>
                        <button
                          className="btn btn-sm"
                          onClick={() =>
                            setCalcInput({
                              ...calcInput,
                              model: "claude-sonnet-4",
                              total_input: 45000,
                              cache_hit_pct: 85,
                              cache_write: 4000,
                              output_tokens: 900,
                              reasoning_tokens: 0
                            })
                          }
                        >
                          Claude 高缓存
                        </button>
                      </div>
                    </div>

                    <div className="form-grid">
                      <div className="field full">
                        <label>选择官方基准模型</label>
                        <select
                          value={calcInput.model}
                          onChange={(e) => setCalcInput({ ...calcInput, model: e.target.value })}
                        >
                          {pricing.map((p) => (
                            <option key={p.model_prefix} value={p.model_prefix}>
                              {p.model_prefix} ({p.vendor} · 输入 ${p.input_price}/M · 缓存读 $
                              {p.cache_read_price}/M · 输出 ${p.output_price}/M)
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="field">
                        <label>单次总输入 Token</label>
                        <input
                          type="number"
                          className="mono"
                          value={calcInput.total_input}
                          onChange={(e) =>
                            setCalcInput({ ...calcInput, total_input: Math.max(0, Number(e.target.value)) })
                          }
                        />
                        <div className="field-hint">&gt; 200,000 自动切换长上下文阶梯价</div>
                      </div>
                      <div className="field">
                        <label>
                          缓存命中率：{calcInput.cache_hit_pct}% (读 {fmt(calcCacheRead)})
                        </label>
                        <input
                          type="range"
                          min={0}
                          max={95}
                          step={5}
                          style={{ height: 36 }}
                          value={calcInput.cache_hit_pct}
                          onChange={(e) =>
                            setCalcInput({ ...calcInput, cache_hit_pct: Number(e.target.value) })
                          }
                        />
                        <div className="field-hint">非缓存输入：{fmt(calcNonCached)} tokens</div>
                      </div>
                      <div className="field">
                        <label>可见输出 Token</label>
                        <input
                          type="number"
                          className="mono"
                          value={calcInput.output_tokens}
                          onChange={(e) =>
                            setCalcInput({ ...calcInput, output_tokens: Math.max(0, Number(e.target.value)) })
                          }
                        />
                      </div>
                      <div className="field">
                        <label>隐藏思考 Token (Reasoning)</label>
                        <input
                          type="number"
                          className="mono"
                          value={calcInput.reasoning_tokens}
                          onChange={(e) =>
                            setCalcInput({
                              ...calcInput,
                              reasoning_tokens: Math.max(0, Number(e.target.value))
                            })
                          }
                        />
                      </div>
                      <div className="field">
                        <label>缓存写入 Token (Anthropic)</label>
                        <input
                          type="number"
                          className="mono"
                          value={calcInput.cache_write}
                          onChange={(e) =>
                            setCalcInput({ ...calcInput, cache_write: Math.max(0, Number(e.target.value)) })
                          }
                        />
                      </div>
                      <div className="field">
                        <label>拟导入供应商总额度 (USD)</label>
                        <input
                          type="number"
                          step={5}
                          className="mono"
                          value={calcInput.quota_usd}
                          onChange={(e) =>
                            setCalcInput({ ...calcInput, quota_usd: Math.max(0, Number(e.target.value)) })
                          }
                        />
                      </div>
                    </div>
                  </div>

                  <div className="surface-card" style={{ marginBottom: 0 }}>
                    <h3 className="card-title">算价结果（按官方模型单价 1:1 核算）</h3>
                    <p className="card-desc">
                      命中基准：<code className="mono">{calcResult?.matchedRule?.model_prefix || calcInput.model}</code>
                      {calcResult?.isLongContextTier && (
                        <span className="tag tag-warn" style={{ marginLeft: 6 }}>
                          &gt;200K 官方阶梯价 (2x输入/1.5x输出)
                        </span>
                      )}
                    </p>

                    <div
                      style={{
                        margin: "14px 0",
                        padding: "14px 16px",
                        borderRadius: 10,
                        background: "var(--bg-subtle)",
                        border: "1px solid var(--border)"
                      }}
                    >
                      <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>
                        单次请求扣减额度 (Official Cost)
                      </div>
                      <div className="mono" style={{ fontSize: 26, fontWeight: 700, marginTop: 2 }}>
                        ${Number(calcResult?.officialCostUsd || 0).toFixed(5)}
                      </div>
                      <div style={{ fontSize: 12, color: "var(--ok)", marginTop: 4 }}>
                        本次 Prompt 缓存省下 ${Number(calcResult?.savedCostUsd || 0).toFixed(5)}
                      </div>
                    </div>

                    <div
                      style={{
                        padding: "13px 15px",
                        borderRadius: 10,
                        border: "1px solid var(--border)",
                        background: "var(--bg-app)"
                      }}
                    >
                      <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>
                        导入 <strong>${Number(calcInput.quota_usd).toFixed(2)}</strong> 供应商额度预计可支撑：
                      </div>
                      <div className="mono" style={{ fontSize: 18, fontWeight: 700, marginTop: 4 }}>
                        约 {fmt(calcResult?.estimated_requests_for_quota)} 轮请求
                      </div>
                      <div style={{ marginTop: 10 }}>
                        <button
                          className="btn btn-primary btn-sm"
                          onClick={() => {
                            setShowPwd(false);
                            setProviderModal({
                              name: "",
                              kind: "openai_chat",
                              category: "relay",
                              auth_mode: "api_key",
                              base_url: "https://oneapi.example.com/v1",
                              api_key: "",
                              quota_limit_usd: Number(calcInput.quota_usd) || 50,
                              initial_spent_usd: 0,
                              discount_rate: 1.0,
                              model_patterns: "gpt-*,gemini-*,claude-*",
                              priority: 1
                            });
                          }}
                        >
                          以此 ${Number(calcInput.quota_usd).toFixed(2)} 额度导入新供应商
                        </button>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="surface-card" style={{ marginTop: 16 }}>
                  <div className="card-head">
                    <div>
                      <h3 className="card-title">各供应商实时额度扣减与 Token 消耗账本</h3>
                      <p className="card-desc">使用金额 = 该供应商累计五维 Token × 对应官方模型单价；剩余额度归零自动停用</p>
                    </div>
                  </div>
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th>供应商名称</th>
                          <th>协议类型</th>
                          <th className="r">非缓存输入</th>
                          <th className="r">缓存读取</th>
                          <th className="r">输出 + 思考</th>
                          <th className="r">总 Token</th>
                          <th className="r">官方价已用</th>
                          <th className="r">设定总额度</th>
                          <th className="r">剩余额度</th>
                          <th className="r">状态</th>
                        </tr>
                      </thead>
                      <tbody>
                        {providers.length === 0 ? (
                          <tr>
                            <td colSpan={10} style={{ textAlign: "center", color: "var(--text-muted)", padding: 24 }}>
                              尚未添加供应商
                            </td>
                          </tr>
                        ) : (
                          providers.map((p) => {
                            const isEx = p.disable_reason === "quota_exhausted";
                            return (
                              <tr key={p.id}>
                                <td style={{ fontWeight: 600 }}>{p.name}</td>
                                <td><span className="tag mono">{formatKindLabel(p.kind)}</span></td>
                                <td className="r">{fmt(p.input_non_cached)}</td>
                                <td className="r" style={{ color: "var(--ok)" }}>{fmt(p.cache_read_tokens)}</td>
                                <td className="r">{fmt((p.output_tokens || 0) + (p.reasoning_tokens || 0))}</td>
                                <td className="r" style={{ fontWeight: 600 }}>{fmt(p.total_tokens)}</td>
                                <td className="r mono" style={{ fontWeight: 600 }}>${Number(p.spent_official_usd || 0).toFixed(4)}</td>
                                <td className="r mono">{p.quota_limit_usd !== null ? `$${Number(p.quota_limit_usd).toFixed(2)}` : "不限"}</td>
                                <td className="r mono" style={{ color: isEx ? "var(--danger)" : "var(--ok)", fontWeight: 600 }}>
                                  {p.remaining_quota_usd !== null && p.remaining_quota_usd !== undefined ? `$${Number(p.remaining_quota_usd).toFixed(4)}` : "不限"}
                                </td>
                                <td className="r">
                                  {isEx ? (
                                    <span className="tag tag-danger">额度耗尽已停用</span>
                                  ) : p.enabled ? (
                                    <span className="tag tag-ok">正常计费中</span>
                                  ) : (
                                    <span className="tag">已停用</span>
                                  )}
                                </td>
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </>
            )}

            {view === "keys" && (
              <div className="surface-card">
                <div className="card-head">
                  <div>
                    <h3 className="card-title">本地网关虚拟密钥（Virtual API Keys）</h3>
                    <p className="card-desc">对外统一暴露 {gatewayUrl} 与虚拟 Key，隐藏真实上游凭证</p>
                  </div>
                  <button
                    className="btn btn-primary btn-sm"
                    onClick={() => setKeyModal({ name: "", allowed_models: "*", quota_limit_usd: "" })}
                  >
                    <Plus size={13.5} /> 签发新密钥
                  </button>
                </div>
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>客户端名称</th>
                        <th>虚拟 Key</th>
                        <th>允许模型</th>
                        <th className="r">累计 Token</th>
                        <th>已用官方价金额 / 上限</th>
                        <th>状态</th>
                        <th className="r">操作</th>
                      </tr>
                    </thead>
                    <tbody>
                      {keys.map((k) => (
                        <tr key={k.id}>
                          <td style={{ fontWeight: 600 }}>{k.name}</td>
                          <td className="mono">
                            {k.key_value.slice(0, 12)}••••••••{k.key_value.slice(-4)}
                          </td>
                          <td>
                            <span className="tag mono">{k.allowed_models}</span>
                          </td>
                          <td className="r">{fmt(k.total_tokens)}</td>
                          <td className="mono">
                            ${Number(k.spent_usd || 0).toFixed(4)} /{" "}
                            {k.quota_limit_usd ? `$${k.quota_limit_usd}` : "不限"}
                          </td>
                          <td>
                            <span className={`tag ${k.enabled ? "tag-ok" : "tag-danger"}`}>
                              {k.enabled ? "启用中" : "已停用"}
                            </span>
                          </td>
                          <td className="r">
                            <div style={{ display: "inline-flex", gap: 6 }}>
                              <button
                                className="btn btn-sm"
                                onClick={() => copyText(k.key_value, "虚拟 Key", `key_${k.id}`)}
                              >
                                {copiedId === `key_${k.id}` ? "✓ 已复制" : "复制 Key"}
                              </button>
                              <button className="btn btn-sm" onClick={() => setConfigModalKey(k)}>
                                接入配置
                              </button>
                              <button className="btn btn-sm" onClick={() => setKeyModal(k)}>
                                编辑
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {view === "logs" && (
              <>
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    marginBottom: 12,
                    gap: 10,
                    flexWrap: "wrap"
                  }}
                >
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                    <div className="segmented">
                      {[
                        ["all", "全部协议"],
                        ["openai_responses", "Codex Responses"],
                        ["anthropic_messages", "Claude Messages"],
                        ["openai_chat", "OpenAI Chat"]
                      ].map(([v, l]) => (
                        <button
                          key={v}
                          className={`seg-item ${logProtocol === v ? "active" : ""}`}
                          onClick={() => setLogProtocol(v)}
                        >
                          {l}
                        </button>
                      ))}
                    </div>

                    <div className="segmented">
                      {(
                        [
                          ["all", "全部状态"],
                          ["200", "200 正常"],
                          ["failover", "容灾切流"],
                          ["499", "499 止损"],
                          ["err", "异常"]
                        ] as const
                      ).map(([v, l]) => (
                        <button
                          key={v}
                          className={`seg-item ${logStatusFilter === v ? "active" : ""}`}
                          onClick={() => setLogStatusFilter(v)}
                        >
                          {l}
                        </button>
                      ))}
                    </div>

                    <input
                      type="text"
                      placeholder="搜索供应商 / 模型 / 链路..."
                      value={logSearch}
                      onChange={(e) => setLogSearch(e.target.value)}
                      style={{ width: 205, height: 30 }}
                    />
                  </div>

                  <div style={{ display: "flex", gap: 8 }}>
                    <button className="btn btn-sm" onClick={exportBackupJson}>
                      <Download size={13} /> 导出 JSON
                    </button>
                    {logs.length > 0 && (
                      <button
                        className="btn btn-sm btn-danger"
                        onClick={() =>
                          setConfirmDialog({
                            title: "确认清空历史请求审计日志？",
                            desc: "仅清空日志明细表，已配置的供应商、路由规则与虚拟密钥均完整保留。",
                            dangerLabel: "确认清空",
                            onConfirm: async () => {
                              await fetch("/admin/logs", { method: "DELETE" });
                              setConfirmDialog(null);
                              await loadAll();
                              notify("请求日志已清空");
                            }
                          })
                        }
                      >
                        <Trash2 size={13} /> 清空日志
                      </button>
                    )}
                  </div>
                </div>

                <div className="surface-card" style={{ padding: "12px 16px" }}>
                  {filteredLogs.length === 0 ? (
                    <div className="empty-state-box" style={{ border: "none", background: "transparent" }}>
                      <div className="empty-icon-circle">
                        <Activity size={18} />
                      </div>
                      <div style={{ fontWeight: 600, fontSize: 13.5 }}>暂无匹配的请求审计流水</div>
                      <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>
                        通过 Codex / Claude Code 或点击右上角「协议调试台」发起调用后，每一次协议转换与官方价扣额都将在此实时呈现。
                      </div>
                    </div>
                  ) : (
                    <div className="table-wrap">
                      <table>
                        <thead>
                          <tr>
                            <th>时间</th>
                            <th>入口协议 &amp; 状态</th>
                            <th>命中供应商</th>
                            <th>模型路由</th>
                            <th className="r">首字 TTFT</th>
                            <th className="r">非缓存输入</th>
                            <th className="r">缓存读 / 写</th>
                            <th className="r">输出 / 思考</th>
                            <th className="r">总 Token</th>
                            <th className="r">官方价扣额</th>
                          </tr>
                        </thead>
                        <tbody>
                          {filteredLogs.map((l) => {
                            const isFo = String(l.translation_path || "").includes("自动容灾");
                            const isAbort499 = l.status_code === 499;
                            const isErr = l.status_code >= 400 && l.status_code !== 499;
                            return (
                              <tr
                                key={l.id}
                                className="clickable-row"
                                onClick={() => setInspectedLog(l)}
                              >
                                <td className="mono" style={{ color: "var(--text-secondary)" }}>
                                  {new Date(l.created_at).toLocaleTimeString()}
                                </td>
                                <td>
                                  <span className="tag mono">
                                    {l.client_protocol === "openai_responses"
                                      ? "Codex"
                                      : l.client_protocol === "anthropic_messages"
                                      ? "Claude"
                                      : "Chat"}
                                  </span>
                                  {isFo && (
                                    <span className="tag tag-warn" style={{ marginLeft: 4 }}>
                                      容灾接管
                                    </span>
                                  )}
                                  {isAbort499 && (
                                    <span className="tag tag-warn" style={{ marginLeft: 4 }}>
                                      499 止损
                                    </span>
                                  )}
                                  {isErr && (
                                    <span className="tag tag-danger" style={{ marginLeft: 4 }}>
                                      HTTP {l.status_code}
                                    </span>
                                  )}
                                </td>
                                <td style={{ fontWeight: 500 }}>{l.provider_name || "-"}</td>
                                <td className="mono">
                                  <strong>{l.requested_model}</strong>
                                  {l.upstream_model && l.upstream_model !== l.requested_model ? (
                                    <span style={{ color: "var(--accent)" }}> → {l.upstream_model}</span>
                                  ) : (
                                    ""
                                  )}
                                </td>
                                <td className="r mono" style={{ color: "var(--text-secondary)" }}>
                                  {l.ttft_ms !== null && l.ttft_ms !== undefined ? `${l.ttft_ms} ms` : "-"}
                                </td>
                                <td className="r">{fmt(l.input_non_cached)}</td>
                                <td className="r">
                                  <span style={{ color: "var(--ok)", fontWeight: 500 }}>
                                    {fmt(l.cache_read_tokens)}
                                  </span>{" "}
                                  / {fmt(l.cache_write_tokens)}
                                </td>
                                <td className="r">
                                  {fmt(l.output_tokens)} / {fmt(l.reasoning_tokens)}
                                </td>
                                <td className="r">
                                  <strong>{fmt(l.total_tokens)}</strong>
                                </td>
                                <td className="r mono" style={{ fontWeight: 600 }}>
                                  ${Number(l.official_cost_usd ?? l.cost_usd ?? 0).toFixed(5)}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </>
            )}

            {view === "settings" && (
              <div className="settings-grid">
                <div className="settings-nav">
                  <button
                    className={`nav-item ${settingsTab === "gateway" ? "active" : ""}`}
                    onClick={() => setSettingsTab("gateway")}
                  >
                    <span className="nav-item-left">
                      <Radio size={15} /> 网关地址与端口
                    </span>
                  </button>
                  <button
                    className={`nav-item ${settingsTab === "appearance" ? "active" : ""}`}
                    onClick={() => setSettingsTab("appearance")}
                  >
                    <span className="nav-item-left">
                      <Palette size={15} /> 外观与主题
                    </span>
                  </button>
                  <button
                    className={`nav-item ${settingsTab === "pricing" ? "active" : ""}`}
                    onClick={() => setSettingsTab("pricing")}
                  >
                    <span className="nav-item-left">
                      <Calculator size={15} /> 官方模型价格库
                    </span>
                  </button>
                  <button
                    className={`nav-item ${settingsTab === "data" ? "active" : ""}`}
                    onClick={() => setSettingsTab("data")}
                  >
                    <span className="nav-item-left">
                      <HardDrive size={15} /> 存储与备份
                    </span>
                  </button>
                </div>

                <div>
                  {settingsTab === "gateway" && (
                    <>
                      <div className="surface-card">
                        <div className="card-head">
                          <div>
                            <h3 className="card-title">自定义网关监听地址与端口</h3>
                            <p className="card-desc">
                              保存后网关进程将热切换绑定地址与端口（含端口冲突预检与自动顺延保护），并全局同步接入 URL
                            </p>
                          </div>
                          <span className="tag tag-ok">当前：{gatewayUrl}</span>
                        </div>
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            patchSettings({
                              listen_host: draftHost.trim() || "127.0.0.1",
                              listen_port: Number(draftPort) || 8787,
                              public_base_url: draftPublicUrl.trim()
                            });
                          }}
                        >
                          <div className="form-grid">
                            <div className="field">
                              <label>监听绑定地址 (Bind Host)</label>
                              <input
                                type="text"
                                className="mono"
                                value={draftHost}
                                onChange={(e) => setDraftHost(e.target.value)}
                                required
                              />
                              <div className="field-hint">127.0.0.1 仅本机；0.0.0.0 允许局域网接入</div>
                            </div>
                            <div className="field">
                              <label>监听端口 (Port)</label>
                              <input
                                type="number"
                                className="mono"
                                value={draftPort}
                                onChange={(e) => setDraftPort(Number(e.target.value))}
                                required
                              />
                              <div className="field-hint">建议使用 1024 - 65535 空闲端口</div>
                            </div>
                            <div className="field full">
                              <label>对外接入网关地址 (Public Base URL，选填)</label>
                              <input
                                type="text"
                                className="mono"
                                value={draftPublicUrl}
                                onChange={(e) => setDraftPublicUrl(e.target.value)}
                                placeholder="留空自动生成，或填 http://192.168.1.20:8787"
                              />
                            </div>
                          </div>
                          <div style={{ marginTop: 14, display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
                            <div style={{ display: "flex", gap: 6 }}>
                              <button
                                type="button"
                                className="btn btn-sm"
                                onClick={() => {
                                  setDraftHost("127.0.0.1");
                                  setDraftPort(8787);
                                  setDraftPublicUrl("");
                                }}
                              >
                                默认本机 (127.0.0.1:8787)
                              </button>
                              <button
                                type="button"
                                className="btn btn-sm"
                                onClick={() => {
                                  setDraftHost("0.0.0.0");
                                  setDraftPort(8787);
                                }}
                              >
                                局域网共享 (0.0.0.0)
                              </button>
                            </div>
                            <button type="submit" className="btn btn-primary">
                              保存并热重载网关地址
                            </button>
                          </div>
                        </form>
                      </div>

                      <div className="surface-card">
                        <div className="card-head">
                          <div>
                            <h3 className="card-title">
                              流式高可用与防断流保护（超时切流 · 心跳保活 · 中断止损）
                            </h3>
                            <p className="card-desc">
                              针对中转节点假死、o3/Claude 深度推理断流以及 Esc 取消生成进行毫秒级闭环控制
                            </p>
                          </div>
                          <span className="tag tag-ok">生产级守护中</span>
                        </div>
                        <div className="form-grid">
                          <div className="field">
                            <label>上游首包假死超时阈值 (秒)</label>
                            <input
                              type="number"
                              min={1}
                              max={180}
                              className="mono"
                              value={settings.first_byte_timeout_sec ?? 15}
                              onChange={(e) =>
                                patchSettings({ first_byte_timeout_sec: Number(e.target.value) })
                              }
                            />
                            <div className="field-hint">超时未收到首包立即切断并无感切往备用供应商</div>
                          </div>
                          <div className="field">
                            <label>深度思考 SSE 保活心跳间隔 (秒)</label>
                            <input
                              type="number"
                              min={1}
                              max={60}
                              className="mono"
                              value={settings.sse_heartbeat_sec ?? 12}
                              onChange={(e) =>
                                patchSettings({ sse_heartbeat_sec: Number(e.target.value) })
                              }
                            />
                            <div className="field-hint">
                              定时发送 <code className="mono">: modelgate-keepalive</code> 防止长推理断连
                            </div>
                          </div>
                        </div>

                        <div className="setting-row" style={{ marginTop: 12 }}>
                          <div>
                            <div className="setting-label">
                              客户端 <code className="mono">Esc / Ctrl+C</code> 断开同步止损（HTTP 499）
                            </div>
                            <div className="setting-hint">
                              下游断开时立即透传 <code className="mono">AbortController</code> 销毁上游流，按已吐出片段结算止损额度
                            </div>
                          </div>
                          <span className="tag tag-ok">强制启用</span>
                        </div>

                        <div className="setting-row">
                          <div>
                            <div className="setting-label">
                              退出 ModelGate 时自动无痕还原本机 Codex / Claude 原配置
                            </div>
                            <div className="setting-hint">
                              关闭软件时自动按字节级备份恢复 <code className="mono">~/.codex/config.toml</code> 与{" "}
                              <code className="mono">~/.claude/settings.json</code>
                            </div>
                          </div>
                          <button
                            className={`switch ${settings.auto_restore_takeover_on_exit ? "on" : ""}`}
                            onClick={() =>
                              patchSettings({
                                auto_restore_takeover_on_exit: !settings.auto_restore_takeover_on_exit
                              })
                            }
                          />
                        </div>
                      </div>
                    </>
                  )}

                  {settingsTab === "appearance" && (
                    <div className="surface-card">
                      <h3 className="card-title">主题与视觉风格</h3>
                      <p className="card-desc">对齐 Graphite on Paper 2.0 桌面设计语言，支持日间、夜间与自动跟随系统</p>
                      <div className="theme-cards" style={{ marginTop: 14 }}>
                        {(
                          [
                            ["light", "浅色（日间）", "纸白画布 + 墨黑主按钮", "#ffffff"],
                            ["dark", "深色（夜间）", "深石墨底 + 护眼极细边框", "#171717"],
                            [
                              "system",
                              "跟随系统",
                              "随 macOS / Windows 自动切换",
                              "linear-gradient(90deg,#fff 50%,#171717 50%)"
                            ]
                          ] as const
                        ).map(([m, title, desc, bg]) => (
                          <button
                            key={m}
                            className={`theme-card ${settings.theme_mode === m ? "selected" : ""}`}
                            onClick={() => patchSettings({ theme_mode: m })}
                          >
                            <div className="theme-swatch" style={{ background: bg }} />
                            <div style={{ fontWeight: 600, fontSize: 12.5 }}>{title}</div>
                            <div style={{ fontSize: 11, color: "var(--text-muted)" }}>{desc}</div>
                          </button>
                        ))}
                      </div>

                      <div className="setting-row" style={{ marginTop: 12 }}>
                        <div>
                          <div className="setting-label">界面排版密度</div>
                          <div className="setting-hint">在笔记本小屏或高密度日志排查时可切换为紧凑布局</div>
                        </div>
                        <div className="segmented">
                          <button
                            className={`seg-item ${settings.density === "comfortable" ? "active" : ""}`}
                            onClick={() => patchSettings({ density: "comfortable" })}
                          >
                            舒适（默认）
                          </button>
                          <button
                            className={`seg-item ${settings.density === "compact" ? "active" : ""}`}
                            onClick={() => patchSettings({ density: "compact" })}
                          >
                            紧凑
                          </button>
                        </div>
                      </div>
                    </div>
                  )}

                  {settingsTab === "pricing" && (
                    <div className="surface-card">
                      <div className="card-head">
                        <div>
                          <h3 className="card-title">官方模型公开单价基准库（USD / 1M Tokens）</h3>
                          <p className="card-desc">所有供应商的额度扣减均严格按此官方价格表 × 真实五维 Token 计算</p>
                        </div>
                        <div style={{ display: "flex", gap: 8 }}>
                          <button
                            className="btn btn-sm"
                            onClick={async () => {
                              await fetch("/admin/pricing/reset", { method: "POST" });
                              await loadAll();
                              notify("已恢复官方默认单价表");
                            }}
                          >
                            恢复默认单价
                          </button>
                          <button
                            className="btn btn-sm btn-primary"
                            onClick={() => setPricingModal(true)}
                          >
                            + 新增单价
                          </button>
                        </div>
                      </div>
                      <div className="table-wrap">
                        <table>
                          <thead>
                            <tr>
                              <th>模型前缀</th>
                              <th>厂商</th>
                              <th className="r">非缓存输入</th>
                              <th className="r">缓存读取</th>
                              <th className="r">缓存写入</th>
                              <th className="r">输出与思考</th>
                            </tr>
                          </thead>
                          <tbody>
                            {pricing.map((p) => (
                              <tr key={p.model_prefix}>
                                <td className="mono" style={{ fontWeight: 600 }}>
                                  {p.model_prefix}
                                </td>
                                <td>
                                  <span className="tag mono">{p.vendor || "openai"}</span>
                                </td>
                                <td className="r mono">${p.input_price}</td>
                                <td className="r mono">${p.cache_read_price}</td>
                                <td className="r mono">${p.cache_write_price}</td>
                                <td className="r mono">${p.output_price}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}

                  {settingsTab === "data" && (
                    <div className="surface-card">
                      <h3 className="card-title">本地 SQLite 数据库备份恢复与无损归档</h3>
                      <p className="card-desc">
                        所有配置与账单均保存在本机 <code className="mono">~/.modelgate/modelgate.sqlite</code>，支持全量 JSON 迁移与自动归档
                      </p>

                      <div className="setting-row" style={{ marginTop: 8 }}>
                        <div>
                          <div className="setting-label">
                            SQLite 请求日志自动归档上限（无损结转供应商累计额度）
                          </div>
                          <div className="setting-hint">
                            超出上限的最旧日志自动将官方价消耗累加至供应商{" "}
                            <code className="mono">initial_spent_usd</code> 基线后裁剪，长期高频使用账本零误差
                          </div>
                        </div>
                        <input
                          type="number"
                          min={5}
                          max={200000}
                          step={100}
                          className="mono"
                          style={{ width: 120 }}
                          value={settings.max_log_records ?? 10000}
                          onChange={(e) =>
                            patchSettings(
                              { max_log_records: Number(e.target.value) },
                              "日志归档上限已应用，旧账单已无损结转"
                            )
                          }
                        />
                      </div>

                      <div className="setting-row">
                        <div>
                          <div className="setting-label">导出全量网关配置与供应商对账账单（JSON）</div>
                          <div className="setting-hint">包含供应商额度配置、路由映射、官方单价库与近期请求流水</div>
                        </div>
                        <button className="btn btn-sm" onClick={exportBackupJson}>
                          <Download size={13} /> 导出备份 JSON
                        </button>
                      </div>

                      <div className="setting-row">
                        <div>
                          <div className="setting-label">从本地 JSON 备份导入恢复</div>
                          <div className="setting-hint">一键恢复供应商渠道、路由规则与自定义单价</div>
                        </div>
                        <button className="btn btn-sm" onClick={() => importFileRef.current?.click()}>
                          <Upload size={13} /> 选择文件导入
                        </button>
                      </div>

                      <div className="setting-row">
                        <div>
                          <div className="setting-label">清空历史请求账单日志</div>
                          <div className="setting-hint">仅清理请求流水，保留供应商与路由配置</div>
                        </div>
                        <button
                          className="btn btn-sm btn-danger"
                          onClick={() =>
                            setConfirmDialog({
                              title: "确认清空历史请求账单日志？",
                              desc: "此操作仅清空历史请求流水，保留所有供应商、路由映射与虚拟密钥。",
                              dangerLabel: "确认清空",
                              onConfirm: async () => {
                                await fetch("/admin/logs", { method: "DELETE" });
                                setConfirmDialog(null);
                                await loadAll();
                                notify("请求日志已清空");
                              }
                            })
                          }
                        >
                          清空日志
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </main>
      </div>

      {/* ⌘K Global Command Palette */}
      {cmdkOpen && (
        <div className="backdrop open" onClick={() => setCmdkOpen(false)}>
          <div className="cmdk-card" onClick={(e) => e.stopPropagation()}>
            <div className="cmdk-input-row">
              <Search size={16} style={{ color: "var(--text-muted)" }} />
              <input
                autoFocus
                type="text"
                className="cmdk-input"
                placeholder="输入命令、视图或供应商名称..."
                value={cmdkQuery}
                onChange={(e) => setCmdkQuery(e.target.value)}
              />
              <span className="kbd-hint">ESC</span>
            </div>
            <div className="cmdk-list">
              {commandItems.length === 0 ? (
                <div style={{ padding: 24, textAlign: "center", color: "var(--text-muted)", fontSize: 12.5 }}>
                  未找到匹配的命令或供应商
                </div>
              ) : (
                commandItems.map((item, i) => {
                  const prevGroup = i > 0 ? commandItems[i - 1].group : null;
                  return (
                    <React.Fragment key={item.id}>
                      {item.group !== prevGroup && (
                        <div className="cmdk-group-title">{item.group}</div>
                      )}
                      <button
                        className={`cmdk-item ${i === cmdkIdx ? "selected" : ""}`}
                        onMouseEnter={() => setCmdkIdx(i)}
                        onClick={() => {
                          setCmdkOpen(false);
                          item.run();
                        }}
                      >
                        <div className="cmdk-item-left">
                          <ArrowRight size={13} style={{ color: "var(--text-muted)" }} />
                          <span style={{ fontWeight: 500 }}>{item.title}</span>
                        </div>
                        <span className="cmdk-item-sub">{item.sub}</span>
                      </button>
                    </React.Fragment>
                  );
                })
              )}
            </div>
            <div className="cmdk-footer">
              <span>↑↓ 移动选择 · ↵ 立即执行</span>
              <span>ModelGate Command Launcher</span>
            </div>
          </div>
        </div>
      )}

      {/* Live Streaming Protocol Playground Slide-over Drawer */}
      {playgroundOpen && (
        <div
          className="drawer-backdrop open"
          onClick={() => {
            if (!pgRunning) setPlaygroundOpen(false);
          }}
        >
          <div className="drawer-panel" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <div>
                <div style={{ fontSize: 15, fontWeight: 600 }}>真机全协议流式联调台</div>
                <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>
                  直接向本地网关发起真实跨协议流式请求，实时验证协议转换、TTFT 与 Esc 止损
                </div>
              </div>
              <button
                className="icon-btn"
                onClick={() => {
                  stopLivePlayground();
                  setPlaygroundOpen(false);
                }}
              >
                <X size={16} />
              </button>
            </div>

            <div className="surface-card" style={{ margin: 0, padding: 14 }}>
              <div className="form-grid">
                <div className="field full">
                  <label>模拟下游客户端入口协议</label>
                  <select
                    value={pgProtocol}
                    onChange={(e) => setPgProtocol(e.target.value as any)}
                    disabled={pgRunning}
                  >
                    <option value="openai_responses">OpenAI Codex 协议 (POST /v1/responses)</option>
                    <option value="anthropic_messages">Claude Code 协议 (POST /v1/messages)</option>
                    <option value="openai_chat">通用 OpenAI 协议 (POST /v1/chat/completions)</option>
                  </select>
                </div>

                <div className="field full">
                  <label>请求模型名（自动命中路由映射与供应商池）</label>
                  <input
                    type="text"
                    className="mono"
                    value={pgModel}
                    onChange={(e) => setPgModel(e.target.value)}
                    placeholder="如 gpt-5-codex / gemini-2.5-pro / claude-sonnet-4-5"
                    disabled={pgRunning}
                  />
                </div>

                <div className="field full">
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 5 }}>
                    <label style={{ marginBottom: 0 }}>测试提示词 (Prompt)</label>
                    <div style={{ display: "flex", gap: 5 }}>
                      <button
                        type="button"
                        className="btn btn-sm"
                        style={{ height: 23, fontSize: 11, padding: "0 8px" }}
                        onClick={() =>
                          setPgPrompt("请简短自我介绍，并确认跨协议流式响应正常。")
                        }
                      >
                        连通自检
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        style={{ height: 23, fontSize: 11, padding: "0 8px" }}
                        onClick={() =>
                          setPgPrompt("请详细编写一篇 1500 字的分布式网关架构设计指南（用于测试生成中途点击停止触发 HTTP 499 止损）。")
                        }
                      >
                        长文止损测试
                      </button>
                    </div>
                  </div>
                  <textarea
                    value={pgPrompt}
                    onChange={(e) => setPgPrompt(e.target.value)}
                    disabled={pgRunning}
                  />
                </div>
              </div>

              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 12, gap: 8 }}>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  {pgMeta.status && (
                    <span className={`tag ${pgMeta.status.includes("499") ? "tag-warn" : "tag-ok"}`}>
                      {pgMeta.status}
                    </span>
                  )}
                  {pgMeta.ttftMs !== undefined && (
                    <span className="tag mono">TTFT {pgMeta.ttftMs} ms</span>
                  )}
                  {pgMeta.elapsedMs !== undefined && (
                    <span className="tag mono">耗时 {pgMeta.elapsedMs} ms</span>
                  )}
                </div>

                {pgRunning ? (
                  <button type="button" className="btn btn-danger btn-sm" onClick={stopLivePlayground}>
                    <Square size={12.5} /> 停止生成 (Esc 止损)
                  </button>
                ) : (
                  <button type="button" className="btn btn-primary btn-sm" onClick={runLivePlayground}>
                    <Play size={12.5} /> 发送真机流式请求
                  </button>
                )}
              </div>
            </div>

            <div>
              <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 6, color: "var(--text-secondary)" }}>
                实时流式输出终端
              </div>
              <div className="playground-stream-box mono">
                {pgThinking && (
                  <div className="playground-thinking-box">
                    <div style={{ fontWeight: 600, marginBottom: 3 }}>思考推理链 (Reasoning Delta):</div>
                    {pgThinking}
                  </div>
                )}
                {pgOutput ? (
                  <>
                    {pgOutput}
                    {pgRunning && <span className="stream-cursor" />}
                  </>
                ) : pgRunning ? (
                  <span style={{ color: "var(--text-muted)" }}>
                    正在等待上游首包响应...
                    <span className="stream-cursor" />
                  </span>
                ) : (
                  <span style={{ color: "var(--text-muted)" }}>
                    点击上方「发送真机流式请求」，输出内容与五维计费结果将实时流式展示在此处。
                  </span>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Custom Non-Destructive Delete / Clear Confirmation Dialog */}
      {confirmDialog && (
        <div className="backdrop open" onClick={() => setConfirmDialog(null)}>
          <div className="modal-card" style={{ maxWidth: 440 }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3 className="card-title">{confirmDialog.title}</h3>
              <button className="icon-btn" onClick={() => setConfirmDialog(null)}>
                <X size={16} />
              </button>
            </div>
            <div className="modal-body">
              <p className="card-desc" style={{ margin: 0, fontSize: 13, lineHeight: 1.6 }}>
                {confirmDialog.desc}
              </p>
            </div>
            <div className="modal-footer">
              <button className="btn" onClick={() => setConfirmDialog(null)}>
                取消
              </button>
              <button className="btn btn-danger" onClick={() => confirmDialog.onConfirm()}>
                {confirmDialog.dangerLabel}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* One-Click Client Takeover Modal */}
      {takeoverModal && (
        <div className="backdrop open" onClick={() => setTakeoverModal(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <div>
                <h3 className="card-title">一键无痕接管本机 Codex &amp; Claude 客户端配置</h3>
                <p className="card-desc">
                  自动原子备份原配置并写入网关地址与直连鉴权头，无需手动编辑文件或 export 环境变量
                </p>
              </div>
              <button className="icon-btn" onClick={() => setTakeoverModal(false)}>
                <X size={16} />
              </button>
            </div>
            <div className="modal-body">
              <div className="setting-row" style={{ paddingTop: 0 }}>
                <div>
                  <div className="setting-label">
                    接管 OpenAI Codex 配置（<code className="mono">~/.codex/config.toml</code>）
                  </div>
                  <div className="setting-hint">
                    自动备份原配置并写入 <code className="mono">wire_api = &quot;responses&quot;</code> 与 Bearer 直连头
                  </div>
                </div>
                <button
                  className={`switch ${takeover?.codex_active ? "on" : ""}`}
                  onClick={() => toggleTakeoverTarget("codex", !takeover?.codex_active)}
                />
              </div>

              <div className="setting-row">
                <div>
                  <div className="setting-label">
                    接管 Claude Code 配置（<code className="mono">~/.claude/settings.json</code>）
                  </div>
                  <div className="setting-hint">
                    保留原有主题与权限配置，无损注入 <code className="mono">ANTHROPIC_BASE_URL</code> 与虚拟密钥
                  </div>
                </div>
                <button
                  className={`switch ${takeover?.claude_active ? "on" : ""}`}
                  onClick={() => toggleTakeoverTarget("claude", !takeover?.claude_active)}
                />
              </div>

              <div className="setting-row">
                <div>
                  <div className="setting-label">退出 ModelGate 时自动字节级还原原配置</div>
                  <div className="setting-hint">
                    关闭网关或桌面端退出时即刻恢复接管前原始配置文件，防止终端断连报错
                  </div>
                </div>
                <button
                  className={`switch ${settings.auto_restore_takeover_on_exit ? "on" : ""}`}
                  onClick={() =>
                    patchSettings({
                      auto_restore_takeover_on_exit: !settings.auto_restore_takeover_on_exit
                    })
                  }
                />
              </div>
            </div>
            <div className="modal-footer" style={{ justifyContent: "space-between" }}>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => toggleTakeoverTarget("all", false)}
              >
                立即还原全部原配置
              </button>
              <div style={{ display: "flex", gap: 8 }}>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => toggleTakeoverTarget("all", true)}
                >
                  一键接管双端
                </button>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => setTakeoverModal(false)}
                >
                  完成
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Add/Edit Provider Modal */}
      {providerModal && (
        <div className="backdrop open" onClick={() => setProviderModal(null)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <div>
                <h3 className="card-title">
                  {providerModal.id ? "编辑供应商与额度" : "导入供应商与设定额度"}
                </h3>
                <p className="card-desc">
                  任意上游协议均自动转换为 Codex (/v1/responses) 与 Claude (/v1/messages) 可用格式
                </p>
              </div>
              <button className="icon-btn" onClick={() => setProviderModal(null)}>
                <X size={16} />
              </button>
            </div>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                await fetch("/admin/providers", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify(providerModal)
                });
                setProviderModal(null);
                await loadAll();
                notify("供应商与额度配置已保存");
              }}
            >
              <div className="modal-body">
                <div className="form-grid">
                  <div className="field">
                    <label>供应商名称</label>
                    <input
                      type="text"
                      placeholder="如：主力聚合中转站"
                      value={providerModal.name}
                      onChange={(e) => setProviderModal({ ...providerModal, name: e.target.value })}
                      required
                    />
                  </div>
                  <div className="field">
                    <label>上游协议格式</label>
                    <select
                      value={providerModal.kind}
                      onChange={(e) => setProviderModal({ ...providerModal, kind: e.target.value })}
                    >
                      <option value="openai_chat">OpenAI Chat 兼容 (/v1/chat/completions)</option>
                      <option value="gemini">Gemini 原生协议 (v1beta)</option>
                      <option value="anthropic">Anthropic Messages (/v1/messages)</option>
                      <option value="openai_responses">OpenAI Responses (/v1/responses)</option>
                    </select>
                  </div>
                  <div className="field">
                    <label>渠道分类</label>
                    <select
                      value={providerModal.category || "relay"}
                      onChange={(e) =>
                        setProviderModal({ ...providerModal, category: e.target.value })
                      }
                    >
                      <option value="relay">第三方中转站 (Relay)</option>
                      <option value="official_oauth">官方账号 OAuth 配额</option>
                      <option value="official_api">官方 API 直连</option>
                    </select>
                  </div>
                  <div className="field">
                    <label>鉴权请求头方式</label>
                    <select
                      value={providerModal.auth_mode || "api_key"}
                      onChange={(e) =>
                        setProviderModal({ ...providerModal, auth_mode: e.target.value })
                      }
                    >
                      <option value="api_key">标准 API Key</option>
                      <option value="oauth_bearer">OAuth Bearer Token</option>
                    </select>
                  </div>
                  <div className="field full">
                    <label>供应商 Base URL</label>
                    <input
                      type="text"
                      className="mono"
                      value={providerModal.base_url}
                      onChange={(e) =>
                        setProviderModal({ ...providerModal, base_url: e.target.value })
                      }
                      required
                    />
                  </div>
                  <div className="field full">
                    <label>API Key / 授权 Token</label>
                    <div className="input-group">
                      <input
                        type={showPwd ? "text" : "password"}
                        className="mono"
                        value={providerModal.api_key}
                        onChange={(e) =>
                          setProviderModal({ ...providerModal, api_key: e.target.value })
                        }
                        required
                      />
                      <button
                        type="button"
                        className="input-eye-btn"
                        onClick={() => setShowPwd((v) => !v)}
                      >
                        {showPwd ? <EyeOff size={14} /> : <Eye size={14} />}
                      </button>
                    </div>
                  </div>
                  <div className="field">
                    <label>导入总额度 (USD)</label>
                    <input
                      type="number"
                      step="0.01"
                      className="mono"
                      placeholder="留空代表不限额"
                      value={providerModal.quota_limit_usd ?? ""}
                      onChange={(e) =>
                        setProviderModal({
                          ...providerModal,
                          quota_limit_usd: e.target.value === "" ? null : Number(e.target.value)
                        })
                      }
                    />
                    <div className="field-hint">按官方模型单价实时扣完自动停用</div>
                  </div>
                  <div className="field">
                    <label>导入前已用基线 (USD)</label>
                    <input
                      type="number"
                      step="0.001"
                      className="mono"
                      value={providerModal.initial_spent_usd ?? 0}
                      onChange={(e) =>
                        setProviderModal({
                          ...providerModal,
                          initial_spent_usd: Number(e.target.value)
                        })
                      }
                    />
                    <div className="field-hint">新卡默认填 0；半途接入填已消耗金额</div>
                  </div>
                  <div className="field">
                    <label>支持模型通配符</label>
                    <input
                      type="text"
                      className="mono"
                      value={providerModal.model_patterns}
                      onChange={(e) =>
                        setProviderModal({ ...providerModal, model_patterns: e.target.value })
                      }
                    />
                  </div>
                  <div className="field">
                    <label>路由优先级</label>
                    <input
                      type="number"
                      className="mono"
                      value={providerModal.priority}
                      onChange={(e) =>
                        setProviderModal({ ...providerModal, priority: Number(e.target.value) })
                      }
                    />
                    <div className="field-hint">数字越小越优先命中</div>
                  </div>
                </div>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn" onClick={() => setProviderModal(null)}>
                  取消
                </button>
                <button type="submit" className="btn btn-primary">
                  保存供应商
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Top-Up Quota Modal */}
      {topUpModal && (
        <div className="backdrop open" onClick={() => setTopUpModal(null)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3 className="card-title">调额 / 充值恢复：{topUpModal.name}</h3>
              <button className="icon-btn" onClick={() => setTopUpModal(null)}>
                <X size={16} />
              </button>
            </div>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                await fetch(`/admin/providers/${topUpModal.id}/quota`, {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({
                    quota_limit_usd: topUpModal.quota_limit_usd,
                    clear_logs: topUpModal.clear_logs
                  })
                });
                setTopUpModal(null);
                await loadAll();
                notify("供应商额度已更新并恢复启用");
              }}
            >
              <div className="modal-body">
                <div className="form-grid">
                  <div className="field full">
                    <label>新的总额度上限 (USD)</label>
                    <input
                      type="number"
                      step="0.01"
                      className="mono"
                      value={topUpModal.quota_limit_usd}
                      onChange={(e) =>
                        setTopUpModal({
                          ...topUpModal,
                          quota_limit_usd: Number(e.target.value)
                        })
                      }
                    />
                  </div>
                  <div className="field full">
                    <label style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer", height: "auto" }}>
                      <input
                        type="checkbox"
                        checked={Boolean(topUpModal.clear_logs)}
                        onChange={(e) =>
                          setTopUpModal({ ...topUpModal, clear_logs: e.target.checked })
                        }
                        style={{ width: 15, height: 15 }}
                      />
                      <span>同时清零该供应商已用基线与历史流水（从 $0 重新累计）</span>
                    </label>
                  </div>
                </div>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn" onClick={() => setTopUpModal(null)}>
                  取消
                </button>
                <button type="submit" className="btn btn-primary">
                  更新额度并启用
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* OAuth Modal with Official CLI PKCE Browser Flow + Local CLI Auto-Import */}
      {oauthModal && (
        <div className="backdrop open" onClick={() => setOauthModal(null)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <div>
                <h3 className="card-title">
                  {oauthModal === "gemini"
                    ? "连接 Google Gemini 官方账号配额 (OAuth)"
                    : "连接 ChatGPT Plus / Pro 官方配额 (OAuth)"}
                </h3>
                <p className="card-desc">
                  调用系统默认浏览器完成官方 PKCE (S256) 授权，支持本地自动回调与到期前 5 分钟静默续期
                </p>
              </div>
              <button className="icon-btn" onClick={() => setOauthModal(null)}>
                <X size={16} />
              </button>
            </div>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const fd = new FormData(e.currentTarget);
                await fetch("/admin/providers", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({
                    name: fd.get("name"),
                    kind: oauthModal === "gemini" ? "gemini" : "openai_responses",
                    category: "official_oauth",
                    auth_mode: "oauth_bearer",
                    base_url:
                      oauthModal === "gemini"
                        ? "https://cloudcode-pa.googleapis.com/v1internal"
                        : "https://chatgpt.com/backend-api/codex",
                    api_key: fd.get("api_key"),
                    refresh_token: fd.get("refresh_token") || null,
                    account_label: fd.get("account_label"),
                    quota_limit_usd: fd.get("quota_limit_usd")
                      ? Number(fd.get("quota_limit_usd"))
                      : null,
                    discount_rate: 1.0,
                    model_patterns: oauthModal === "gemini" ? "gemini-*" : "gpt-*,o3*,o4*",
                    priority: 1
                  })
                });
                setOauthModal(null);
                await loadAll();
                notify("官方账号配额已连接");
              }}
            >
              <div className="modal-body">
                <div
                  style={{
                    padding: "13px 15px",
                    marginBottom: 12,
                    borderRadius: 10,
                    background: "var(--bg-subtle)",
                    border: "1px solid var(--border)"
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 12,
                      flexWrap: "wrap"
                    }}
                  >
                    <div>
                      <div style={{ fontWeight: 600, fontSize: 13 }}>
                        方式一：系统浏览器一键登录授权（推荐）
                      </div>
                      <div style={{ fontSize: 11.5, color: "var(--text-secondary)", marginTop: 2 }}>
                        {oauthModal === "gemini"
                          ? "使用官方 Gemini CLI 客户端凭证拉起 Chrome / Safari 登录 Google 账号"
                          : "使用官方 OpenAI Codex 客户端凭证 (localhost:1455) 登录 ChatGPT Plus / Pro"}
                      </div>
                    </div>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() =>
                        startPkceBrowserAuth(oauthModal === "gemini" ? "gemini" : "openai")
                      }
                    >
                      <ExternalLink size={13} />{" "}
                      {oauthPending ? "重新打开浏览器授权" : "浏览器一键登录"}
                    </button>
                  </div>

                  {oauthPending && (
                    <div
                      style={{
                        marginTop: 12,
                        paddingTop: 11,
                        borderTop: "1px solid var(--border)"
                      }}
                    >
                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: 8,
                          marginBottom: 8,
                          flexWrap: "wrap"
                        }}
                      >
                        <span className="tag tag-ok">
                          <span className="live-dot" /> 正在等待浏览器完成授权（回调监听：
                          {oauthPending.redirectUri}）
                        </span>
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => copyText(oauthPending.authorizeUrl, "浏览器授权链接")}
                        >
                          <Copy size={12} /> 复制授权链接
                        </button>
                      </div>
                      <div style={{ display: "flex", gap: 8 }}>
                        <input
                          type="text"
                          className="mono"
                          style={{ height: 32, fontSize: 12 }}
                          placeholder="若未自动跳回，粘贴浏览器回调地址栏完整 URL (含 code=...) 到此"
                          value={manualCallbackInput}
                          onChange={(e) => setManualCallbackInput(e.target.value)}
                        />
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={submitManualOAuthCallback}
                        >
                          提交回调
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                <div
                  style={{
                    padding: "11px 15px",
                    marginBottom: 14,
                    borderRadius: 10,
                    background: "var(--bg-app)",
                    border: "1px solid var(--border)",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 12,
                    flexWrap: "wrap"
                  }}
                >
                  <div>
                    <div
                      style={{
                        fontWeight: 600,
                        fontSize: 12.5,
                        display: "flex",
                        alignItems: "center",
                        gap: 6
                      }}
                    >
                      <span>方式二：一键导入本机已登录 CLI 凭证</span>
                      {(oauthModal === "gemini"
                        ? localCliInfo?.gemini_cli_found
                        : localCliInfo?.codex_cli_found) && (
                        <span className="tag tag-ok">
                          <CheckCircle2 size={11} /> 已检测到本机凭证
                        </span>
                      )}
                    </div>
                    <div
                      className="mono"
                      style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 2 }}
                    >
                      {oauthModal === "gemini"
                        ? "读取 ~/.gemini/oauth_creds.json"
                        : "读取 ~/.codex/auth.json"}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() =>
                      importFromLocalCli(oauthModal === "gemini" ? "gemini" : "openai")
                    }
                  >
                    一键导入本机凭证
                  </button>
                </div>

                <div
                  style={{
                    fontSize: 12,
                    fontWeight: 600,
                    color: "var(--text-secondary)",
                    marginBottom: 8
                  }}
                >
                  方式三：手动填入已有 OAuth Token
                </div>
                <div className="form-grid">
                  <div className="field full">
                    <label>连接名称</label>
                    <input
                      type="text"
                      name="name"
                      defaultValue={
                        oauthModal === "gemini"
                          ? "Gemini 官方账号配额 (OAuth)"
                          : "ChatGPT Plus / Pro 官方配额 (OAuth)"
                      }
                      required
                    />
                  </div>
                  <div className="field">
                    <label>账号标识</label>
                    <input type="text" name="account_label" placeholder="email@domain.com" required />
                  </div>
                  <div className="field">
                    <label>设定额度上限 (USD)</label>
                    <input type="number" name="quota_limit_usd" defaultValue="50" />
                  </div>
                  <div className="field">
                    <label>OAuth Access Token</label>
                    <input type="password" name="api_key" required />
                  </div>
                  <div className="field">
                    <label>Refresh Token (选填，自动续期)</label>
                    <input type="password" name="refresh_token" placeholder="填写后自动静默续期" />
                  </div>
                </div>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn" onClick={() => setOauthModal(null)}>
                  取消
                </button>
                <button type="submit" className="btn btn-primary">
                  手动保存 Token
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Route Modal (Create + Edit) */}
      {routeModal && (
        <div className="backdrop open" onClick={() => setRouteModal(null)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3 className="card-title">
                {routeModal.id ? "编辑无感模型路由映射" : "新建无感模型路由映射"}
              </h3>
              <button className="icon-btn" onClick={() => setRouteModal(null)}>
                <X size={16} />
              </button>
            </div>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                await fetch("/admin/routes", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify(routeModal)
                });
                setRouteModal(null);
                await loadAll();
                notify("路由规则已保存");
              }}
            >
              <div className="modal-body">
                <div className="form-grid">
                  <div className="field">
                    <label>客户端请求模型</label>
                    <input
                      type="text"
                      className="mono"
                      placeholder="gpt-5-codex"
                      value={routeModal.source_model}
                      onChange={(e) =>
                        setRouteModal({ ...routeModal, source_model: e.target.value })
                      }
                      required
                    />
                  </div>
                  <div className="field">
                    <label>重写为目标模型</label>
                    <input
                      type="text"
                      className="mono"
                      placeholder="gemini-2.5-pro"
                      value={routeModal.target_model}
                      onChange={(e) =>
                        setRouteModal({ ...routeModal, target_model: e.target.value })
                      }
                      required
                    />
                  </div>
                  <div className="field">
                    <label>首选供应商（耗尽自动降级）</label>
                    <select
                      value={routeModal.provider_id || ""}
                      onChange={(e) =>
                        setRouteModal({
                          ...routeModal,
                          provider_id: e.target.value || null
                        })
                      }
                    >
                      <option value="">按优先级自动匹配</option>
                      {providers.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="field">
                    <label>思考强度覆盖</label>
                    <select
                      value={routeModal.reasoning_effort_override || ""}
                      onChange={(e) =>
                        setRouteModal({
                          ...routeModal,
                          reasoning_effort_override: e.target.value || null
                        })
                      }
                    >
                      <option value="">保持默认</option>
                      <option value="low">low</option>
                      <option value="medium">medium</option>
                      <option value="high">high</option>
                    </select>
                  </div>
                  <div className="field full">
                    <label>规则用途说明</label>
                    <input
                      type="text"
                      value={routeModal.note || ""}
                      onChange={(e) => setRouteModal({ ...routeModal, note: e.target.value })}
                      placeholder="如：不动工作台配置，将默认模型无感重定向至 Gemini"
                    />
                  </div>
                </div>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn" onClick={() => setRouteModal(null)}>
                  取消
                </button>
                <button type="submit" className="btn btn-primary">
                  保存规则
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Key Modal (Create + Edit) */}
      {keyModal && (
        <div className="backdrop open" onClick={() => setKeyModal(null)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3 className="card-title">{keyModal.id ? "编辑虚拟密钥" : "签发新虚拟密钥"}</h3>
              <button className="icon-btn" onClick={() => setKeyModal(null)}>
                <X size={16} />
              </button>
            </div>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (keyModal.id) {
                  await fetch(`/admin/keys/${keyModal.id}`, {
                    method: "PATCH",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify(keyModal)
                  });
                } else {
                  await fetch("/admin/keys", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify(keyModal)
                  });
                }
                setKeyModal(null);
                await loadAll();
                notify("虚拟密钥配置已保存");
              }}
            >
              <div className="modal-body">
                <div className="form-grid">
                  <div className="field full">
                    <label>客户端名称</label>
                    <input
                      type="text"
                      value={keyModal.name}
                      onChange={(e) => setKeyModal({ ...keyModal, name: e.target.value })}
                      required
                    />
                  </div>
                  <div className="field">
                    <label>允许模型白名单</label>
                    <input
                      type="text"
                      className="mono"
                      value={keyModal.allowed_models}
                      onChange={(e) => setKeyModal({ ...keyModal, allowed_models: e.target.value })}
                    />
                  </div>
                  <div className="field">
                    <label>额度上限 (USD)</label>
                    <input
                      type="number"
                      className="mono"
                      value={keyModal.quota_limit_usd ?? ""}
                      onChange={(e) =>
                        setKeyModal({
                          ...keyModal,
                          quota_limit_usd: e.target.value === "" ? null : Number(e.target.value)
                        })
                      }
                    />
                  </div>
                </div>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn" onClick={() => setKeyModal(null)}>
                  取消
                </button>
                <button type="submit" className="btn btn-primary">
                  保存
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Pricing Modal */}
      {pricingModal && (
        <div className="backdrop open" onClick={() => setPricingModal(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3 className="card-title">新增/覆盖官方模型价格</h3>
              <button className="icon-btn" onClick={() => setPricingModal(false)}>
                <X size={16} />
              </button>
            </div>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const fd = new FormData(e.currentTarget);
                await fetch("/admin/pricing", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({
                    model_prefix: fd.get("model_prefix"),
                    vendor: fd.get("vendor"),
                    input_price: Number(fd.get("input_price")),
                    cache_read_price: Number(fd.get("cache_read_price")),
                    cache_write_price: Number(fd.get("cache_write_price")),
                    output_price: Number(fd.get("output_price"))
                  })
                });
                setPricingModal(false);
                await loadAll();
                notify("官方模型价格已保存");
              }}
            >
              <div className="modal-body">
                <div className="form-grid">
                  <div className="field">
                    <label>模型前缀</label>
                    <input type="text" name="model_prefix" className="mono" required />
                  </div>
                  <div className="field">
                    <label>厂商</label>
                    <select name="vendor">
                      <option value="openai">openai</option>
                      <option value="gemini">gemini</option>
                      <option value="anthropic">anthropic</option>
                    </select>
                  </div>
                  <div className="field">
                    <label>输入 ($/1M)</label>
                    <input type="number" step="0.01" name="input_price" defaultValue="1.25" required />
                  </div>
                  <div className="field">
                    <label>缓存读取 ($/1M)</label>
                    <input
                      type="number"
                      step="0.01"
                      name="cache_read_price"
                      defaultValue="0.25"
                      required
                    />
                  </div>
                  <div className="field">
                    <label>缓存写入 ($/1M)</label>
                    <input
                      type="number"
                      step="0.01"
                      name="cache_write_price"
                      defaultValue="1.25"
                      required
                    />
                  </div>
                  <div className="field">
                    <label>输出与思考 ($/1M)</label>
                    <input
                      type="number"
                      step="0.01"
                      name="output_price"
                      defaultValue="10.0"
                      required
                    />
                  </div>
                </div>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn" onClick={() => setPricingModal(false)}>
                  取消
                </button>
                <button type="submit" className="btn btn-primary">
                  保存
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Client Config Modal */}
      {configModalKey && (
        <div className="backdrop open" onClick={() => setConfigModalKey(null)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <div>
                <h3 className="card-title">客户端零改动接入配置</h3>
                <p className="card-desc">网关地址：{gatewayUrl}</p>
              </div>
              <button className="icon-btn" onClick={() => setConfigModalKey(null)}>
                <X size={16} />
              </button>
            </div>
            {(() => {
              const kv = configModalKey.key_value || keys[0]?.key_value || "mg-sk-your-key";
              const codex = `model_provider = "modelgate"\nmodel = "gpt-5-codex"\nmodel_reasoning_effort = "medium"\n\n[model_providers.modelgate]\nname = "ModelGate Local"\nbase_url = "${gatewayUrl}/v1"\nwire_api = "responses"\nsupports_websockets = false\nhttp_headers = { "Authorization" = "Bearer ${kv}" }`;
              const claude = `export ANTHROPIC_BASE_URL="${gatewayUrl}"\nexport ANTHROPIC_AUTH_TOKEN="${kv}"\n\nclaude`;
              const curl = `curl -N "${gatewayUrl}/v1/responses" \\\n  -H "Content-Type: application/json" \\\n  -H "Authorization: Bearer ${kv}" \\\n  -d '{"model":"gpt-5-codex","stream":true,"input":"你好"}'`;
              const current =
                snippetTab === "claude" ? claude : snippetTab === "curl" ? curl : codex;

              return (
                <>
                  <div className="modal-body">
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        marginBottom: 12,
                        gap: 8,
                        flexWrap: "wrap"
                      }}
                    >
                      <div className="segmented">
                        <button
                          className={`seg-item ${snippetTab === "codex" ? "active" : ""}`}
                          onClick={() => setSnippetTab("codex")}
                        >
                          Codex (config.toml)
                        </button>
                        <button
                          className={`seg-item ${snippetTab === "claude" ? "active" : ""}`}
                          onClick={() => setSnippetTab("claude")}
                        >
                          Claude Code
                        </button>
                        <button
                          className={`seg-item ${snippetTab === "curl" ? "active" : ""}`}
                          onClick={() => setSnippetTab("curl")}
                        >
                          cURL 测试
                        </button>
                      </div>
                      <button
                        className="btn btn-sm btn-primary"
                        onClick={() => copyText(current, "接入配置", "cfg_copy")}
                      >
                        {copiedId === "cfg_copy" ? "✓ 已复制" : "一键复制"}
                      </button>
                    </div>
                    <pre className="code-box mono">{current}</pre>
                  </div>
                  <div className="modal-footer" style={{ justifyContent: "space-between" }}>
                    <button
                      className="btn btn-sm"
                      onClick={() => {
                        setConfigModalKey(null);
                        setTakeoverModal(true);
                      }}
                    >
                      打开一键无痕接管开关
                    </button>
                    <button className="btn" onClick={() => setConfigModalKey(null)}>
                      关闭
                    </button>
                  </div>
                </>
              );
            })()}
          </div>
        </div>
      )}

      {/* Request Inspector Drawer with 1-Click cURL Reproduction */}
      {inspectedLog && (
        <div className="drawer-backdrop open" onClick={() => setInspectedLog(null)}>
          <div className="drawer-panel" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <div>
                <div style={{ fontSize: 15, fontWeight: 600 }}>跨协议转换与官方价格扣额审计</div>
                <div className="mono" style={{ fontSize: 11.5, color: "var(--text-muted)" }}>
                  {inspectedLog.id} · {new Date(inspectedLog.created_at).toLocaleString()}
                </div>
              </div>
              <button className="icon-btn" onClick={() => setInspectedLog(null)}>
                <X size={16} />
              </button>
            </div>
            <div className="surface-card" style={{ margin: 0, padding: 14 }}>
              <div style={{ fontSize: 11.5, color: "var(--text-muted)", marginBottom: 4 }}>
                跨协议执行链路
              </div>
              <div className="mono" style={{ fontWeight: 600, whiteSpace: "normal" }}>
                {inspectedLog.translation_path}
              </div>
              <div style={{ marginTop: 8, display: "flex", gap: 6, flexWrap: "wrap" }}>
                <span
                  className={`tag ${
                    inspectedLog.status_code === 499
                      ? "tag-warn"
                      : inspectedLog.status_code >= 400
                      ? "tag-danger"
                      : "tag-ok"
                  }`}
                >
                  HTTP {inspectedLog.status_code}
                  {inspectedLog.status_code === 499 ? " (客户端中断止损)" : ""}
                </span>
                <span className="tag">扣额供应商：{inspectedLog.provider_name || "-"}</span>
                {inspectedLog.ttft_ms !== null && (
                  <span className="tag mono">TTFT {inspectedLog.ttft_ms} ms</span>
                )}
                <span className="tag mono">耗时 {inspectedLog.duration_ms} ms</span>
              </div>
            </div>
            <div className="surface-card" style={{ margin: 0, padding: 14 }}>
              <div style={{ fontWeight: 600, marginBottom: 8 }}>五维精准 Token 拆解</div>
              <table>
                <tbody>
                  <tr>
                    <td>非缓存输入</td>
                    <td className="r mono">{fmt(inspectedLog.input_non_cached)}</td>
                  </tr>
                  <tr>
                    <td>缓存读取</td>
                    <td className="r mono" style={{ color: "var(--ok)" }}>
                      {fmt(inspectedLog.cache_read_tokens)}
                    </td>
                  </tr>
                  <tr>
                    <td>缓存写入</td>
                    <td className="r mono">{fmt(inspectedLog.cache_write_tokens)}</td>
                  </tr>
                  <tr>
                    <td>可见输出</td>
                    <td className="r mono">{fmt(inspectedLog.output_tokens)}</td>
                  </tr>
                  <tr>
                    <td>隐藏思考推理</td>
                    <td className="r mono">{fmt(inspectedLog.reasoning_tokens)}</td>
                  </tr>
                  <tr>
                    <td>
                      <strong>总计 Token</strong>
                    </td>
                    <td className="r mono">
                      <strong>{fmt(inspectedLog.total_tokens)}</strong>
                    </td>
                  </tr>
                  <tr>
                    <td>
                      <strong>官方价扣减额度</strong>
                    </td>
                    <td className="r mono">
                      <strong>
                        ${Number(inspectedLog.official_cost_usd ?? inspectedLog.cost_usd).toFixed(5)}
                      </strong>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            {inspectedLog.request_preview && (
              <div>
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    marginBottom: 6
                  }}
                >
                  <span style={{ fontSize: 12, fontWeight: 600 }}>下游请求载荷摘要</span>
                  <button
                    className="btn btn-sm"
                    onClick={() => {
                      const ep =
                        inspectedLog.client_protocol === "openai_responses"
                          ? "/v1/responses"
                          : inspectedLog.client_protocol === "anthropic_messages"
                          ? "/v1/messages"
                          : "/v1/chat/completions";
                      const kv = keys[0]?.key_value || "mg-sk-your-key";
                      const curlCmd = `curl -N "${gatewayUrl}${ep}" \\\n  -H "Content-Type: application/json" \\\n  -H "Authorization: Bearer ${kv}" \\\n  -d '${inspectedLog.request_preview.replace(/'/g, "'\\''")}'`;
                      copyText(curlCmd, "复现 cURL 命令", "log_curl");
                    }}
                  >
                    {copiedId === "log_curl" ? "✓ 已复制 cURL" : "复制复现 cURL"}
                  </button>
                </div>
                <pre className="code-box mono">{inspectedLog.request_preview}</pre>
              </div>
            )}
          </div>
        </div>
      )}

      {toast && <div className="toast show">{toast}</div>}
    </div>
  );
}
