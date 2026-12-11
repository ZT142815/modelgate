export type ProviderKind =
  | "openai_responses"
  | "openai_chat"
  | "openai"
  | "gemini"
  | "anthropic";

export type ChannelCategory = "relay" | "official_oauth" | "official_api";

export type AuthMode = "api_key" | "oauth_bearer";

export type ClientProtocol = "openai_responses" | "anthropic_messages" | "openai_chat";

export interface ProviderChannel {
  id: string;
  name: string;
  kind: ProviderKind;
  category: ChannelCategory;
  auth_mode: AuthMode;
  base_url: string;
  api_key: string;
  /** OAuth2 PKCE refresh token & automatic renewal metadata */
  refresh_token?: string | null;
  token_expires_at?: number | null;
  oauth_client_id?: string | null;
  oauth_client_secret?: string | null;
  oauth_token_url?: string | null;
  account_label?: string;
  quota_info?: string;
  quota_limit_usd: number | null;
  initial_spent_usd: number;
  disable_reason: string | null;
  discount_rate: number;
  model_patterns: string;
  model_map: Record<string, string>;
  priority: number;
  failover_enabled: boolean;
  latency_ms: number | null;
  last_checked_at: number | null;
  enabled: boolean;
  created_at: number;
  // Computed ledger fields
  spent_official_usd?: number;
  spent_billed_usd?: number;
  remaining_quota_usd?: number | null;
  total_requests?: number;
  input_non_cached?: number;
  cache_read_tokens?: number;
  cache_write_tokens?: number;
  output_tokens?: number;
  reasoning_tokens?: number;
  total_tokens?: number;
  cooldown_until?: number | null;
}

export interface RouteRule {
  id: string;
  source_model: string;
  target_model: string;
  provider_id: string | null;
  reasoning_effort_override: string | null;
  note: string;
  enabled: boolean;
  created_at: number;
}

export interface VirtualKey {
  id: string;
  name: string;
  key_value: string;
  enabled: boolean;
  allowed_models: string;
  quota_limit_usd: number | null;
  created_at: number;
  last_used_at: number | null;
}

export interface ModelPricingRule {
  model_prefix: string;
  vendor: string;
  input_price: number;
  cache_read_price: number;
  cache_write_price: number;
  output_price: number;
  updated_at: number;
}

export interface GatewaySettings {
  theme_mode: "light" | "dark" | "system";
  density: "comfortable" | "compact";
  code_font: string;
  listen_host: string;
  listen_port: number;
  public_base_url: string;
  lan_access: boolean;
  cors_enabled: boolean;
  force_include_usage: boolean;
  signature_cache_enabled: boolean;
  signature_ttl_hours: number;
  schema_sanitize_enabled: boolean;
  /** First-byte header timeout (seconds) before declaring upstream hung and failing over */
  first_byte_timeout_sec: number;
  /** Interval (seconds) for sending `: keep-alive\n\n` SSE comment heartbeats during deep thinking */
  sse_heartbeat_sec: number;
  /** Auto-restore ~/.codex/config.toml and ~/.claude/settings.json when ModelGate exits */
  auto_restore_takeover_on_exit: boolean;
  /** Max request_logs rows retained in SQLite (older rows roll their spent quota into initial_spent_usd) */
  max_log_records: number;
}

export interface NormalizedUsage {
  input_non_cached: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
  input_total: number;
  output_tokens: number;
  reasoning_tokens: number;
  total_tokens: number;
  is_estimated: boolean;
}

export interface RequestLogRecord {
  id: string;
  created_at: number;
  virtual_key_id: string | null;
  virtual_key_name: string | null;
  client_protocol: ClientProtocol;
  requested_model: string;
  upstream_model: string;
  provider_id: string | null;
  provider_name: string | null;
  provider_kind: ProviderKind | null;
  status_code: number;
  stream: boolean;
  ttft_ms: number | null;
  duration_ms: number;
  input_non_cached: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
  input_total: number;
  output_tokens: number;
  reasoning_tokens: number;
  total_tokens: number;
  official_cost_usd: number;
  cost_usd: number;
  saved_cost_usd: number;
  is_estimated: boolean;
  signature_action: "none" | "saved" | "reattached";
  translation_path: string;
  request_preview: string;
  response_preview: string;
  error_message: string | null;
}

export interface CanonicalImagePart {
  mimeType: string;
  base64Data?: string;
  url?: string;
}

export interface CanonicalToolDef {
  name: string;
  description?: string;
  parameters: Record<string, unknown>;
  isCustomFreeform?: boolean;
}

export interface CanonicalToolCall {
  id: string;
  name: string;
  argumentsJson: string;
  isCustomFreeform?: boolean;
  thoughtSignature?: string;
}

export type CanonicalRole = "system" | "user" | "assistant" | "tool";

export interface CanonicalMessage {
  role: CanonicalRole;
  text?: string;
  images?: CanonicalImagePart[];
  toolCalls?: CanonicalToolCall[];
  toolCallId?: string;
  toolName?: string;
  isError?: boolean;
}

export interface CanonicalRequest {
  model: string;
  systemPrompt?: string;
  messages: CanonicalMessage[];
  tools: CanonicalToolDef[];
  customToolNames?: Set<string>;
  stream: boolean;
  temperature?: number;
  maxOutputTokens?: number;
  reasoningEffort?: "none" | "minimal" | "low" | "medium" | "high" | "xhigh";
}

export interface CanonicalResponse {
  id: string;
  model: string;
  text: string;
  reasoningText?: string;
  toolCalls: CanonicalToolCall[];
  finishReason: "stop" | "tool_calls" | "length" | "error";
  usage: NormalizedUsage;
}

export type CanonicalStreamEvent =
  | { type: "thinking_delta"; delta: string }
  | { type: "text_delta"; delta: string }
  | { type: "tool_call_start"; id: string; name: string; isCustomFreeform?: boolean }
  | { type: "tool_call_delta"; id: string; delta: string; isCustomFreeform?: boolean }
  | { type: "tool_call_done"; call: CanonicalToolCall }
  | { type: "tool_call"; call: CanonicalToolCall }
  | { type: "usage"; usage: NormalizedUsage }
  | { type: "done"; finishReason: "stop" | "tool_calls" | "length" | "error" };
