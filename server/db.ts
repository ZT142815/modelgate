import fs from "fs";
import path from "path";
import os from "os";
import crypto from "crypto";
import initSqlJs, { Database } from "sql.js";
import {
  GatewaySettings,
  ModelPricingRule,
  ProviderChannel,
  RequestLogRecord,
  RouteRule,
  VirtualKey
} from "./types";
import { DEFAULT_PRICING_RULES } from "./usage";

const DEFAULT_SETTINGS: GatewaySettings = {
  theme_mode: "system",
  density: "comfortable",
  code_font: "JetBrains Mono, SF Mono, Menlo, monospace",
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
  sse_heartbeat_sec: 15,
  auto_restore_takeover_on_exit: true,
  max_log_records: 10000
};

export class GatewayDB {
  private db!: Database;
  private dbPath: string;
  private saveTimer: NodeJS.Timeout | null = null;

  constructor(customPath?: string) {
    const baseDir =
      process.env.MODELGATE_DATA_DIR || path.join(os.homedir(), ".modelgate");
    this.dbPath = customPath || path.join(baseDir, "modelgate.sqlite");
  }

  async init(): Promise<void> {
    const SQL = await initSqlJs();
    const dir = path.dirname(this.dbPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }

    if (fs.existsSync(this.dbPath)) {
      const fileBuffer = fs.readFileSync(this.dbPath);
      this.db = new SQL.Database(fileBuffer);
    } else {
      this.db = new SQL.Database();
    }

    this.migrate();
    this.seedDefaultsIfEmpty();
    this.flushSync();
  }

  private migrate(): void {
    this.db.run(`
      CREATE TABLE IF NOT EXISTS providers (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        kind TEXT NOT NULL,
        category TEXT NOT NULL DEFAULT 'relay',
        auth_mode TEXT NOT NULL DEFAULT 'api_key',
        base_url TEXT NOT NULL,
        api_key TEXT NOT NULL,
        account_label TEXT,
        quota_info TEXT,
        quota_limit_usd REAL,
        initial_spent_usd REAL NOT NULL DEFAULT 0,
        disable_reason TEXT,
        discount_rate REAL NOT NULL DEFAULT 1.0,
        model_patterns TEXT NOT NULL DEFAULT '*',
        model_map TEXT NOT NULL DEFAULT '{}',
        priority INTEGER NOT NULL DEFAULT 10,
        failover_enabled INTEGER NOT NULL DEFAULT 1,
        latency_ms INTEGER,
        last_checked_at INTEGER,
        enabled INTEGER NOT NULL DEFAULT 1,
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS route_rules (
        id TEXT PRIMARY KEY,
        source_model TEXT NOT NULL,
        target_model TEXT NOT NULL,
        provider_id TEXT,
        reasoning_effort_override TEXT,
        note TEXT NOT NULL DEFAULT '',
        enabled INTEGER NOT NULL DEFAULT 1,
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS virtual_keys (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        key_value TEXT NOT NULL UNIQUE,
        enabled INTEGER NOT NULL DEFAULT 1,
        allowed_models TEXT NOT NULL DEFAULT '*',
        quota_limit_usd REAL,
        created_at INTEGER NOT NULL,
        last_used_at INTEGER
      );

      CREATE TABLE IF NOT EXISTS model_pricing (
        model_prefix TEXT PRIMARY KEY,
        vendor TEXT NOT NULL DEFAULT 'openai',
        input_price REAL NOT NULL,
        cache_read_price REAL NOT NULL,
        cache_write_price REAL NOT NULL,
        output_price REAL NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS gateway_settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS request_logs (
        id TEXT PRIMARY KEY,
        created_at INTEGER NOT NULL,
        virtual_key_id TEXT,
        virtual_key_name TEXT,
        client_protocol TEXT NOT NULL,
        requested_model TEXT NOT NULL,
        upstream_model TEXT NOT NULL,
        provider_id TEXT,
        provider_name TEXT,
        provider_kind TEXT,
        status_code INTEGER NOT NULL,
        stream INTEGER NOT NULL DEFAULT 0,
        ttft_ms INTEGER,
        duration_ms INTEGER NOT NULL,
        input_non_cached INTEGER NOT NULL DEFAULT 0,
        cache_read_tokens INTEGER NOT NULL DEFAULT 0,
        cache_write_tokens INTEGER NOT NULL DEFAULT 0,
        input_total INTEGER NOT NULL DEFAULT 0,
        output_tokens INTEGER NOT NULL DEFAULT 0,
        reasoning_tokens INTEGER NOT NULL DEFAULT 0,
        total_tokens INTEGER NOT NULL DEFAULT 0,
        official_cost_usd REAL NOT NULL DEFAULT 0,
        cost_usd REAL NOT NULL DEFAULT 0,
        saved_cost_usd REAL NOT NULL DEFAULT 0,
        is_estimated INTEGER NOT NULL DEFAULT 0,
        signature_action TEXT NOT NULL DEFAULT 'none',
        translation_path TEXT NOT NULL DEFAULT '',
        request_preview TEXT NOT NULL DEFAULT '',
        response_preview TEXT NOT NULL DEFAULT '',
        error_message TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_logs_created_at ON request_logs(created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_logs_model ON request_logs(requested_model);
      CREATE INDEX IF NOT EXISTS idx_logs_provider ON request_logs(provider_id);
    `);

    const safeAlter = [
      "ALTER TABLE providers ADD COLUMN refresh_token TEXT",
      "ALTER TABLE providers ADD COLUMN token_expires_at INTEGER",
      "ALTER TABLE providers ADD COLUMN oauth_client_id TEXT",
      "ALTER TABLE providers ADD COLUMN oauth_client_secret TEXT",
      "ALTER TABLE providers ADD COLUMN oauth_token_url TEXT",
      "ALTER TABLE providers ADD COLUMN category TEXT NOT NULL DEFAULT 'relay'",
      "ALTER TABLE providers ADD COLUMN account_label TEXT",
      "ALTER TABLE providers ADD COLUMN quota_info TEXT",
      "ALTER TABLE providers ADD COLUMN quota_limit_usd REAL",
      "ALTER TABLE providers ADD COLUMN initial_spent_usd REAL NOT NULL DEFAULT 0",
      "ALTER TABLE providers ADD COLUMN disable_reason TEXT",
      "ALTER TABLE providers ADD COLUMN discount_rate REAL NOT NULL DEFAULT 1.0",
      "ALTER TABLE providers ADD COLUMN failover_enabled INTEGER NOT NULL DEFAULT 1",
      "ALTER TABLE providers ADD COLUMN latency_ms INTEGER",
      "ALTER TABLE providers ADD COLUMN last_checked_at INTEGER",
      "ALTER TABLE virtual_keys ADD COLUMN quota_limit_usd REAL",
      "ALTER TABLE model_pricing ADD COLUMN vendor TEXT NOT NULL DEFAULT 'openai'",
      "ALTER TABLE request_logs ADD COLUMN official_cost_usd REAL NOT NULL DEFAULT 0",
      "ALTER TABLE request_logs ADD COLUMN saved_cost_usd REAL NOT NULL DEFAULT 0",
      "ALTER TABLE request_logs ADD COLUMN signature_action TEXT NOT NULL DEFAULT 'none'",
      "ALTER TABLE request_logs ADD COLUMN translation_path TEXT NOT NULL DEFAULT ''",
      "ALTER TABLE request_logs ADD COLUMN request_preview TEXT NOT NULL DEFAULT ''",
      "ALTER TABLE request_logs ADD COLUMN response_preview TEXT NOT NULL DEFAULT ''"
    ];
    for (const sql of safeAlter) {
      try {
        this.db.run(sql);
      } catch {
        // column already exists
      }
    }
  }

  private seedDefaultsIfEmpty(): void {
    const now = Date.now();
    const keyRows = this.queryAll<{ cnt: number }>(
      "SELECT COUNT(*) AS cnt FROM virtual_keys"
    );
    if ((keyRows[0]?.cnt ?? 0) === 0) {
      const defaultKey =
        process.env.MODELGATE_DEFAULT_KEY ||
        `mg-sk-${crypto.randomBytes(16).toString("hex")}`;
      this.db.run(
        `INSERT INTO virtual_keys (id, name, key_value, enabled, allowed_models, quota_limit_usd, created_at, last_used_at)
         VALUES (?, ?, ?, 1, '*', NULL, ?, NULL)`,
        [crypto.randomUUID(), "Codex 工作台主密钥", defaultKey, now]
      );
    }

    const priceRows = this.queryAll<{ cnt: number }>(
      "SELECT COUNT(*) AS cnt FROM model_pricing"
    );
    if ((priceRows[0]?.cnt ?? 0) === 0) {
      for (const r of DEFAULT_PRICING_RULES) {
        this.db.run(
          `INSERT INTO model_pricing (model_prefix, vendor, input_price, cache_read_price, cache_write_price, output_price, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [
            r.model_prefix,
            r.vendor,
            r.input_price,
            r.cache_read_price,
            r.cache_write_price,
            r.output_price,
            now
          ]
        );
      }
    }
  }

  private scheduleSave(): void {
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.flushSync();
    }, 150);
  }

  flushSync(): void {
    if (!this.db) return;
    const data = this.db.export();
    const tmpPath = `${this.dbPath}.tmp`;
    fs.writeFileSync(tmpPath, Buffer.from(data));
    fs.renameSync(tmpPath, this.dbPath);
  }

  private queryAll<T>(sql: string, params: any[] = []): T[] {
    const stmt = this.db.prepare(sql);
    stmt.bind(params);
    const results: T[] = [];
    while (stmt.step()) {
      results.push(stmt.getAsObject() as unknown as T);
    }
    stmt.free();
    return results;
  }

  // ---------------- Providers & Per-Provider Ledger + Quota Breaker ----------------

  listProviders(): ProviderChannel[] {
    const rows = this.queryAll<any>(
      `SELECT
        p.*,
        COUNT(l.id) AS total_requests,
        COALESCE(SUM(l.input_non_cached), 0) AS input_non_cached,
        COALESCE(SUM(l.cache_read_tokens), 0) AS cache_read_tokens,
        COALESCE(SUM(l.cache_write_tokens), 0) AS cache_write_tokens,
        COALESCE(SUM(l.output_tokens), 0) AS output_tokens,
        COALESCE(SUM(l.reasoning_tokens), 0) AS reasoning_tokens,
        COALESCE(SUM(l.total_tokens), 0) AS total_tokens,
        COALESCE(SUM(l.official_cost_usd), 0) AS logs_official_usd,
        COALESCE(SUM(l.cost_usd), 0) AS logs_billed_usd
      FROM providers p
      LEFT JOIN request_logs l ON l.provider_id = p.id
      GROUP BY p.id
      ORDER BY p.priority ASC, p.created_at DESC`
    );

    return rows.map((r) => {
      const initSpent = Number(r.initial_spent_usd || 0);
      const spentOfficial =
        Math.round((initSpent + Number(r.logs_official_usd || 0)) * 1_000_000) /
        1_000_000;
      const spentBilled =
        Math.round((initSpent + Number(r.logs_billed_usd || 0)) * 1_000_000) /
        1_000_000;
      const quotaLimit =
        r.quota_limit_usd !== null && r.quota_limit_usd !== undefined
          ? Number(r.quota_limit_usd)
          : null;
      const remaining =
        quotaLimit !== null
          ? Math.max(0, Math.round((quotaLimit - spentOfficial) * 1_000_000) / 1_000_000)
          : null;

      return {
        id: r.id,
        name: r.name,
        kind: r.kind,
        category: r.category || "relay",
        auth_mode: r.auth_mode || "api_key",
        base_url: r.base_url,
        api_key: r.api_key,
        refresh_token: r.refresh_token || null,
        token_expires_at: r.token_expires_at !== null && r.token_expires_at !== undefined ? Number(r.token_expires_at) : null,
        oauth_client_id: r.oauth_client_id || null,
        oauth_client_secret: r.oauth_client_secret || null,
        oauth_token_url: r.oauth_token_url || null,
        account_label: r.account_label || "",
        quota_info: r.quota_info || "",
        quota_limit_usd: quotaLimit,
        initial_spent_usd: initSpent,
        disable_reason: r.disable_reason || null,
        discount_rate: Number(r.discount_rate ?? 1.0),
        model_patterns: r.model_patterns || "*",
        model_map: safeParseJson(r.model_map, {}),
        priority: Number(r.priority ?? 10),
        failover_enabled: r.failover_enabled !== 0,
        latency_ms: r.latency_ms !== null ? Number(r.latency_ms) : null,
        last_checked_at: r.last_checked_at !== null ? Number(r.last_checked_at) : null,
        enabled: Boolean(r.enabled),
        created_at: Number(r.created_at),
        spent_official_usd: spentOfficial,
        spent_billed_usd: spentBilled,
        remaining_quota_usd: remaining,
        total_requests: Number(r.total_requests || 0),
        input_non_cached: Number(r.input_non_cached || 0),
        cache_read_tokens: Number(r.cache_read_tokens || 0),
        cache_write_tokens: Number(r.cache_write_tokens || 0),
        output_tokens: Number(r.output_tokens || 0),
        reasoning_tokens: Number(r.reasoning_tokens || 0),
        total_tokens: Number(r.total_tokens || 0)
      };
    });
  }

  /**
   * Automatically checks if a provider's official price consumption reached or exceeded
   * its configured `quota_limit_usd`. If so, disables it immediately with `quota_exhausted`.
   */
  checkAndEnforceProviderQuota(providerId: string): {
    exhausted: boolean;
    spent_official_usd: number;
    quota_limit_usd: number | null;
  } {
    const p = this.listProviders().find((x) => x.id === providerId);
    if (!p) {
      return { exhausted: false, spent_official_usd: 0, quota_limit_usd: null };
    }
    const spent = p.spent_official_usd || 0;
    if (p.quota_limit_usd !== null && p.quota_limit_usd >= 0 && spent >= p.quota_limit_usd) {
      if (p.enabled || p.disable_reason !== "quota_exhausted") {
        this.db.run(
          "UPDATE providers SET enabled = 0, disable_reason = 'quota_exhausted' WHERE id = ?",
          [providerId]
        );
        this.scheduleSave();
      }
      return {
        exhausted: true,
        spent_official_usd: spent,
        quota_limit_usd: p.quota_limit_usd
      };
    }
    return {
      exhausted: false,
      spent_official_usd: spent,
      quota_limit_usd: p.quota_limit_usd
    };
  }

  upsertProvider(
    input: Partial<ProviderChannel> & {
      name: string;
      kind: ProviderChannel["kind"];
      base_url: string;
      api_key: string;
    }
  ): ProviderChannel {
    const id = input.id || crypto.randomUUID();
    const now = Date.now();
    const existing = this.listProviders().find((p) => p.id === id);
    const createdAt = existing?.created_at ?? now;
    const cleanUrl = input.base_url.replace(/\/+$/, "");

    const quotaLimit =
      input.quota_limit_usd !== undefined
        ? input.quota_limit_usd !== null && String(input.quota_limit_usd) !== ""
          ? Number(input.quota_limit_usd)
          : null
        : existing?.quota_limit_usd ?? null;

    const initSpent =
      input.initial_spent_usd !== undefined
        ? Number(input.initial_spent_usd)
        : existing?.initial_spent_usd ?? 0;

    // If user increased quota above current spent (or removed quota limit), clear quota_exhausted!
    const currentLogsSpent = existing
      ? Math.max(0, (existing.spent_official_usd || 0) - existing.initial_spent_usd)
      : 0;
    const totalProjectedSpent = initSpent + currentLogsSpent;
    let enabled = input.enabled !== undefined ? Boolean(input.enabled) : existing?.enabled ?? true;
    let disableReason =
      input.disable_reason !== undefined ? input.disable_reason : existing?.disable_reason ?? null;

    if (quotaLimit === null || totalProjectedSpent < quotaLimit) {
      if (disableReason === "quota_exhausted") {
        disableReason = null;
        if (input.enabled === undefined) enabled = true;
      }
    } else if (quotaLimit !== null && totalProjectedSpent >= quotaLimit) {
      enabled = false;
      disableReason = "quota_exhausted";
    }

    if (existing) {
      this.db.run(
        `UPDATE providers
         SET name=?, kind=?, category=?, auth_mode=?, base_url=?, api_key=?,
             refresh_token=?, token_expires_at=?, oauth_client_id=?, oauth_client_secret=?, oauth_token_url=?,
             account_label=?, quota_info=?, quota_limit_usd=?, initial_spent_usd=?, disable_reason=?,
             discount_rate=?, model_patterns=?, model_map=?, priority=?, failover_enabled=?, enabled=?
         WHERE id=?`,
        [
          input.name,
          input.kind,
          input.category || existing.category || "relay",
          input.auth_mode || existing.auth_mode || "api_key",
          cleanUrl,
          input.api_key,
          input.refresh_token !== undefined ? input.refresh_token : existing.refresh_token ?? null,
          input.token_expires_at !== undefined ? input.token_expires_at : existing.token_expires_at ?? null,
          input.oauth_client_id !== undefined ? input.oauth_client_id : existing.oauth_client_id ?? null,
          input.oauth_client_secret !== undefined ? input.oauth_client_secret : existing.oauth_client_secret ?? null,
          input.oauth_token_url !== undefined ? input.oauth_token_url : existing.oauth_token_url ?? null,
          input.account_label ?? existing.account_label ?? null,
          input.quota_info ?? existing.quota_info ?? null,
          quotaLimit,
          initSpent,
          disableReason,
          Number(input.discount_rate ?? existing.discount_rate ?? 1.0),
          input.model_patterns ?? existing.model_patterns ?? "*",
          JSON.stringify(input.model_map ?? existing.model_map ?? {}),
          Number(input.priority ?? existing.priority ?? 10),
          (input.failover_enabled ?? existing.failover_enabled) ? 1 : 0,
          enabled ? 1 : 0,
          id
        ]
      );
    } else {
      this.db.run(
        `INSERT INTO providers (
          id, name, kind, category, auth_mode, base_url, api_key,
          refresh_token, token_expires_at, oauth_client_id, oauth_client_secret, oauth_token_url,
          account_label, quota_info,
          quota_limit_usd, initial_spent_usd, disable_reason,
          discount_rate, model_patterns, model_map, priority, failover_enabled, latency_ms, last_checked_at, enabled, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?)`,
        [
          id,
          input.name,
          input.kind,
          input.category || "relay",
          input.auth_mode || "api_key",
          cleanUrl,
          input.api_key,
          input.refresh_token ?? null,
          input.token_expires_at ?? null,
          input.oauth_client_id ?? null,
          input.oauth_client_secret ?? null,
          input.oauth_token_url ?? null,
          input.account_label || null,
          input.quota_info || null,
          quotaLimit,
          initSpent,
          disableReason,
          Number(input.discount_rate ?? 1.0),
          input.model_patterns || "*",
          JSON.stringify(input.model_map || {}),
          Number(input.priority ?? 10),
          input.failover_enabled !== false ? 1 : 0,
          enabled ? 1 : 0,
          createdAt
        ]
      );
    }
    this.scheduleSave();
    return this.listProviders().find((p) => p.id === id)!;
  }

  updateProviderPing(id: string, latencyMs: number | null): void {
    this.db.run(
      "UPDATE providers SET latency_ms = ?, last_checked_at = ? WHERE id = ?",
      [latencyMs, Date.now(), id]
    );
    this.scheduleSave();
  }

  toggleProvider(id: string, enabled: boolean): { ok: boolean; reason?: string } {
    const p = this.listProviders().find((x) => x.id === id);
    if (!p) return { ok: false, reason: "Provider not found" };
    if (
      enabled &&
      p.quota_limit_usd !== null &&
      (p.spent_official_usd || 0) >= p.quota_limit_usd
    ) {
      return {
        ok: false,
        reason: "该供应商设定额度已耗尽，请先上调总额度或重置已用账单后再启用"
      };
    }
    this.db.run(
      "UPDATE providers SET enabled = ?, disable_reason = ? WHERE id = ?",
      [enabled ? 1 : 0, enabled ? null : "manual", id]
    );
    this.scheduleSave();
    return { ok: true };
  }

  topUpOrResetProviderQuota(
    id: string,
    newQuotaLimitUsd: number | null,
    clearHistoryLogs = false
  ): ProviderChannel | null {
    const p = this.listProviders().find((x) => x.id === id);
    if (!p) return null;
    if (clearHistoryLogs) {
      this.db.run("DELETE FROM request_logs WHERE provider_id = ?", [id]);
      this.db.run("UPDATE providers SET initial_spent_usd = 0 WHERE id = ?", [id]);
    }
    this.db.run(
      "UPDATE providers SET quota_limit_usd = ?, enabled = 1, disable_reason = NULL WHERE id = ?",
      [newQuotaLimitUsd, id]
    );
    this.scheduleSave();
    this.checkAndEnforceProviderQuota(id);
    return this.listProviders().find((x) => x.id === id) || null;
  }

  deleteProvider(id: string): void {
    this.db.run("DELETE FROM providers WHERE id = ?", [id]);
    this.scheduleSave();
  }

  // ---------------- Route Rules ----------------

  listRouteRules(): RouteRule[] {
    const rows = this.queryAll<any>(
      "SELECT * FROM route_rules ORDER BY created_at DESC"
    );
    return rows.map((r) => ({ ...r, enabled: Boolean(r.enabled) }));
  }

  upsertRouteRule(input: {
    id?: string;
    source_model: string;
    target_model: string;
    provider_id?: string | null;
    reasoning_effort_override?: string | null;
    note?: string;
    enabled?: boolean;
  }): RouteRule {
    const id = input.id || crypto.randomUUID();
    const now = Date.now();
    const existing = this.queryAll<any>("SELECT * FROM route_rules WHERE id = ?", [id]);
    const createdAt = existing[0]?.created_at ?? now;

    const rule: RouteRule = {
      id,
      source_model: input.source_model.trim(),
      target_model: input.target_model.trim(),
      provider_id: input.provider_id || null,
      reasoning_effort_override: input.reasoning_effort_override || null,
      note: input.note || "",
      enabled: input.enabled !== false,
      created_at: createdAt
    };

    if (existing.length > 0) {
      this.db.run(
        `UPDATE route_rules SET source_model=?, target_model=?, provider_id=?, reasoning_effort_override=?, note=?, enabled=? WHERE id=?`,
        [
          rule.source_model,
          rule.target_model,
          rule.provider_id,
          rule.reasoning_effort_override,
          rule.note,
          rule.enabled ? 1 : 0,
          id
        ]
      );
    } else {
      this.db.run(
        `INSERT INTO route_rules (id, source_model, target_model, provider_id, reasoning_effort_override, note, enabled, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          rule.source_model,
          rule.target_model,
          rule.provider_id,
          rule.reasoning_effort_override,
          rule.note,
          rule.enabled ? 1 : 0,
          createdAt
        ]
      );
    }
    this.scheduleSave();
    return rule;
  }

  deleteRouteRule(id: string): void {
    this.db.run("DELETE FROM route_rules WHERE id = ?", [id]);
    this.scheduleSave();
  }

  // ---------------- Virtual Keys ----------------

  listVirtualKeys(): Array<VirtualKey & { spent_usd: number; total_tokens: number; requests: number }> {
    const rows = this.queryAll<any>(
      `SELECT
        k.*,
        COALESCE(SUM(l.official_cost_usd), 0) AS spent_usd,
        COALESCE(SUM(l.total_tokens), 0) AS total_tokens,
        COUNT(l.id) AS requests
      FROM virtual_keys k
      LEFT JOIN request_logs l ON l.virtual_key_id = k.id
      GROUP BY k.id
      ORDER BY k.created_at DESC`
    );
    return rows.map((r) => ({
      ...r,
      enabled: Boolean(r.enabled),
      quota_limit_usd: r.quota_limit_usd !== null ? Number(r.quota_limit_usd) : null,
      spent_usd: Number(r.spent_usd || 0),
      total_tokens: Number(r.total_tokens || 0),
      requests: Number(r.requests || 0)
    }));
  }

  findVirtualKeyByValue(keyValue: string): (VirtualKey & { spent_usd: number }) | null {
    const rows = this.queryAll<any>(
      `SELECT
        k.*,
        COALESCE(SUM(l.official_cost_usd), 0) AS spent_usd
      FROM virtual_keys k
      LEFT JOIN request_logs l ON l.virtual_key_id = k.id
      WHERE k.key_value = ?
      GROUP BY k.id
      LIMIT 1`,
      [keyValue]
    );
    if (!rows[0]) return null;
    return {
      ...rows[0],
      enabled: Boolean(rows[0].enabled),
      quota_limit_usd:
        rows[0].quota_limit_usd !== null ? Number(rows[0].quota_limit_usd) : null,
      spent_usd: Number(rows[0].spent_usd || 0)
    };
  }

  createVirtualKey(
    name: string,
    allowedModels = "*",
    quotaLimitUsd: number | null = null
  ): VirtualKey {
    const id = crypto.randomUUID();
    const keyValue = `mg-sk-${crypto.randomBytes(18).toString("hex")}`;
    const now = Date.now();
    this.db.run(
      `INSERT INTO virtual_keys (id, name, key_value, enabled, allowed_models, quota_limit_usd, created_at, last_used_at)
       VALUES (?, ?, ?, 1, ?, ?, ?, NULL)`,
      [id, name, keyValue, allowedModels || "*", quotaLimitUsd, now]
    );
    this.scheduleSave();
    return {
      id,
      name,
      key_value: keyValue,
      enabled: true,
      allowed_models: allowedModels || "*",
      quota_limit_usd: quotaLimitUsd,
      created_at: now,
      last_used_at: null
    };
  }

  updateVirtualKey(
    id: string,
    patch: {
      name?: string;
      allowed_models?: string;
      quota_limit_usd?: number | null;
      enabled?: boolean;
    }
  ): void {
    const cur = this.listVirtualKeys().find((k) => k.id === id);
    if (!cur) return;
    const nextName = patch.name !== undefined ? patch.name.trim() : cur.name;
    const nextModels =
      patch.allowed_models !== undefined ? patch.allowed_models.trim() || "*" : cur.allowed_models;
    const nextQuota =
      patch.quota_limit_usd !== undefined ? patch.quota_limit_usd : cur.quota_limit_usd;
    const nextEnabled = patch.enabled !== undefined ? patch.enabled : cur.enabled;
    this.db.run(
      "UPDATE virtual_keys SET name = ?, allowed_models = ?, quota_limit_usd = ?, enabled = ? WHERE id = ?",
      [nextName, nextModels, nextQuota, nextEnabled ? 1 : 0, id]
    );
    this.scheduleSave();
  }

  toggleVirtualKey(id: string, enabled: boolean): void {
    this.db.run("UPDATE virtual_keys SET enabled = ? WHERE id = ?", [
      enabled ? 1 : 0,
      id
    ]);
    this.scheduleSave();
  }

  deleteVirtualKey(id: string): void {
    this.db.run("DELETE FROM virtual_keys WHERE id = ?", [id]);
    this.scheduleSave();
  }

  touchVirtualKey(id: string): void {
    this.db.run("UPDATE virtual_keys SET last_used_at = ? WHERE id = ?", [
      Date.now(),
      id
    ]);
    this.scheduleSave();
  }

  // ---------------- Pricing & Settings ----------------

  listPricingRules(): ModelPricingRule[] {
    return this.queryAll<ModelPricingRule>(
      "SELECT * FROM model_pricing ORDER BY vendor ASC, model_prefix ASC"
    );
  }

  upsertPricingRule(rule: Omit<ModelPricingRule, "updated_at">): ModelPricingRule {
    const now = Date.now();
    this.db.run(
      `INSERT INTO model_pricing (model_prefix, vendor, input_price, cache_read_price, cache_write_price, output_price, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(model_prefix) DO UPDATE SET
         vendor=excluded.vendor,
         input_price=excluded.input_price,
         cache_read_price=excluded.cache_read_price,
         cache_write_price=excluded.cache_write_price,
         output_price=excluded.output_price,
         updated_at=excluded.updated_at`,
      [
        rule.model_prefix,
        rule.vendor || "openai",
        Number(rule.input_price),
        Number(rule.cache_read_price),
        Number(rule.cache_write_price),
        Number(rule.output_price),
        now
      ]
    );
    this.scheduleSave();
    return { ...rule, updated_at: now };
  }

  deletePricingRule(modelPrefix: string): void {
    this.db.run("DELETE FROM model_pricing WHERE model_prefix = ?", [modelPrefix]);
    this.scheduleSave();
  }

  resetDefaultPricingRules(): ModelPricingRule[] {
    this.db.run("DELETE FROM model_pricing");
    const now = Date.now();
    for (const r of DEFAULT_PRICING_RULES) {
      this.db.run(
        `INSERT INTO model_pricing (model_prefix, vendor, input_price, cache_read_price, cache_write_price, output_price, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [r.model_prefix, r.vendor, r.input_price, r.cache_read_price, r.cache_write_price, r.output_price, now]
      );
    }
    this.scheduleSave();
    return this.listPricingRules();
  }

  getSettings(): GatewaySettings {
    const rows = this.queryAll<{ key: string; value: string }>(
      "SELECT key, value FROM gateway_settings"
    );
    const merged: any = { ...DEFAULT_SETTINGS };
    for (const r of rows) {
      merged[r.key] = safeParseJson(r.value, r.value);
    }
    return merged as GatewaySettings;
  }

  updateSettings(patch: Partial<GatewaySettings>): GatewaySettings {
    const current = this.getSettings();
    const next = { ...current, ...patch };
    for (const [k, v] of Object.entries(next)) {
      this.db.run(
        `INSERT INTO gateway_settings (key, value) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value=excluded.value`,
        [k, JSON.stringify(v)]
      );
    }
    this.scheduleSave();
    return next;
  }

  // ---------------- Request Logs & Stats ----------------

  insertRequestLog(log: RequestLogRecord): void {
    this.db.run(
      `INSERT INTO request_logs (
        id, created_at, virtual_key_id, virtual_key_name, client_protocol,
        requested_model, upstream_model, provider_id, provider_name, provider_kind,
        status_code, stream, ttft_ms, duration_ms,
        input_non_cached, cache_read_tokens, cache_write_tokens, input_total,
        output_tokens, reasoning_tokens, total_tokens,
        official_cost_usd, cost_usd, saved_cost_usd,
        is_estimated, signature_action, translation_path, request_preview, response_preview, error_message
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        log.id,
        log.created_at,
        log.virtual_key_id,
        log.virtual_key_name,
        log.client_protocol,
        log.requested_model,
        log.upstream_model,
        log.provider_id,
        log.provider_name,
        log.provider_kind,
        log.status_code,
        log.stream ? 1 : 0,
        log.ttft_ms,
        log.duration_ms,
        log.input_non_cached,
        log.cache_read_tokens,
        log.cache_write_tokens,
        log.input_total,
        log.output_tokens,
        log.reasoning_tokens,
        log.total_tokens,
        log.official_cost_usd ?? log.cost_usd,
        log.cost_usd,
        log.saved_cost_usd ?? 0,
        log.is_estimated ? 1 : 0,
        log.signature_action || "none",
        log.translation_path || "",
        log.request_preview || "",
        log.response_preview || "",
        log.error_message
      ]
    );
    const maxRecords = Math.max(5, Number(this.getSettings().max_log_records || 10000));
    this.pruneExcessLogsPreservingLedger(maxRecords);
    if (log.provider_id) {
      this.checkAndEnforceProviderQuota(log.provider_id);
    }
    this.scheduleSave();
  }

  /**
   * Prunes oldest request_logs rows beyond `maxRecords` while atomically rolling their
   * `official_cost_usd` into each provider's `initial_spent_usd` so cumulative provider
   * quota accounting remains 100% exact forever!
   */
  pruneExcessLogsPreservingLedger(maxRecords: number): number {
    const cntRow = this.queryAll<{ cnt: number }>("SELECT COUNT(*) AS cnt FROM request_logs")[0];
    const total = Number(cntRow?.cnt || 0);
    if (total <= maxRecords) return 0;

    const excess = total - maxRecords;
    const toPrune = this.queryAll<{ id: string; provider_id: string | null; official_cost_usd: number }>(
      "SELECT id, provider_id, official_cost_usd FROM request_logs ORDER BY created_at ASC, rowid ASC LIMIT ?",
      [excess]
    );
    if (toPrune.length === 0) return 0;

    const rollByProvider = new Map<string, number>();
    for (const r of toPrune) {
      if (r.provider_id && r.official_cost_usd > 0) {
        rollByProvider.set(
          r.provider_id,
          (rollByProvider.get(r.provider_id) || 0) + Number(r.official_cost_usd)
        );
      }
    }

    for (const [provId, addUsd] of rollByProvider.entries()) {
      this.db.run(
        "UPDATE providers SET initial_spent_usd = initial_spent_usd + ? WHERE id = ?",
        [addUsd, provId]
      );
    }

    const placeholders = toPrune.map(() => "?").join(",");
    this.db.run(
      `DELETE FROM request_logs WHERE id IN (${placeholders})`,
      toPrune.map((r) => r.id)
    );
    return toPrune.length;
  }

  listRequestLogs(limit = 80, offset = 0): RequestLogRecord[] {
    const rows = this.queryAll<any>(
      "SELECT * FROM request_logs ORDER BY created_at DESC LIMIT ? OFFSET ?",
      [limit, offset]
    );
    return rows.map((r) => ({
      ...r,
      stream: Boolean(r.stream),
      is_estimated: Boolean(r.is_estimated),
      official_cost_usd: Number(r.official_cost_usd ?? r.cost_usd ?? 0),
      saved_cost_usd: Number(r.saved_cost_usd || 0)
    }));
  }

  clearRequestLogs(): void {
    this.db.run("DELETE FROM request_logs");
    this.scheduleSave();
  }

  getDashboardStats(sinceMs?: number) {
    const where = sinceMs ? "WHERE created_at >= ?" : "";
    const params = sinceMs ? [sinceMs] : [];

    const summary =
      this.queryAll<any>(
        `SELECT
          COUNT(*) AS total_requests,
          SUM(CASE WHEN status_code >= 200 AND status_code < 300 THEN 1 ELSE 0 END) AS success_requests,
          COALESCE(SUM(input_non_cached), 0) AS input_non_cached,
          COALESCE(SUM(cache_read_tokens), 0) AS cache_read_tokens,
          COALESCE(SUM(cache_write_tokens), 0) AS cache_write_tokens,
          COALESCE(SUM(input_total), 0) AS input_total,
          COALESCE(SUM(output_tokens), 0) AS output_tokens,
          COALESCE(SUM(reasoning_tokens), 0) AS reasoning_tokens,
          COALESCE(SUM(total_tokens), 0) AS total_tokens,
          COALESCE(SUM(official_cost_usd), 0) AS total_official_cost_usd,
          COALESCE(SUM(cost_usd), 0) AS total_cost_usd,
          COALESCE(SUM(saved_cost_usd), 0) AS total_saved_usd,
          COALESCE(AVG(ttft_ms), 0) AS avg_ttft_ms,
          COALESCE(AVG(duration_ms), 0) AS avg_duration_ms
        FROM request_logs ${where}`,
        params
      )[0] || {};

    const inputTotal = Number(summary.input_total || 0);
    const cacheRead = Number(summary.cache_read_tokens || 0);
    const cacheHitRate = inputTotal > 0 ? cacheRead / inputTotal : 0;

    const byModel = this.queryAll<any>(
      `SELECT
        requested_model AS model,
        provider_kind,
        COUNT(*) AS requests,
        COALESCE(SUM(input_non_cached), 0) AS input_non_cached,
        COALESCE(SUM(cache_read_tokens), 0) AS cache_read_tokens,
        COALESCE(SUM(cache_write_tokens), 0) AS cache_write_tokens,
        COALESCE(SUM(input_total), 0) AS input_total,
        COALESCE(SUM(output_tokens), 0) AS output_tokens,
        COALESCE(SUM(reasoning_tokens), 0) AS reasoning_tokens,
        COALESCE(SUM(total_tokens), 0) AS total_tokens,
        COALESCE(SUM(official_cost_usd), 0) AS official_cost_usd,
        COALESCE(SUM(cost_usd), 0) AS cost_usd,
        COALESCE(SUM(saved_cost_usd), 0) AS saved_cost_usd
      FROM request_logs ${where}
      GROUP BY requested_model, provider_kind
      ORDER BY total_tokens DESC`,
      params
    );

    const byProvider = this.queryAll<any>(
      `SELECT
        provider_id,
        COALESCE(provider_name, '未匹配渠道') AS provider_name,
        provider_kind,
        COUNT(*) AS requests,
        COALESCE(SUM(input_non_cached), 0) AS input_non_cached,
        COALESCE(SUM(cache_read_tokens), 0) AS cache_read_tokens,
        COALESCE(SUM(cache_write_tokens), 0) AS cache_write_tokens,
        COALESCE(SUM(input_total), 0) AS input_total,
        COALESCE(SUM(output_tokens), 0) AS output_tokens,
        COALESCE(SUM(reasoning_tokens), 0) AS reasoning_tokens,
        COALESCE(SUM(total_tokens), 0) AS total_tokens,
        COALESCE(SUM(official_cost_usd), 0) AS official_cost_usd,
        COALESCE(SUM(cost_usd), 0) AS cost_usd
      FROM request_logs ${where}
      GROUP BY provider_id, provider_name, provider_kind
      ORDER BY total_tokens DESC`,
      params
    );

    const byProtocol = this.queryAll<any>(
      `SELECT
        client_protocol,
        COUNT(*) AS requests,
        COALESCE(SUM(input_non_cached), 0) AS input_non_cached,
        COALESCE(SUM(cache_read_tokens), 0) AS cache_read_tokens,
        COALESCE(SUM(cache_write_tokens), 0) AS cache_write_tokens,
        COALESCE(SUM(input_total), 0) AS input_total,
        COALESCE(SUM(output_tokens), 0) AS output_tokens,
        COALESCE(SUM(reasoning_tokens), 0) AS reasoning_tokens,
        COALESCE(SUM(total_tokens), 0) AS total_tokens,
        COALESCE(SUM(official_cost_usd), 0) AS official_cost_usd,
        COALESCE(SUM(cost_usd), 0) AS cost_usd
      FROM request_logs ${where}
      GROUP BY client_protocol
      ORDER BY total_tokens DESC`,
      params
    );

    const rawLogs = this.queryAll<any>(
      `SELECT created_at, input_non_cached, cache_read_tokens, cache_write_tokens, output_tokens, reasoning_tokens
       FROM request_logs ${where} ORDER BY created_at ASC`,
      params
    );
    const bucketMap = new Map<string, any>();
    for (const r of rawLogs) {
      const d = new Date(Number(r.created_at));
      const label = `${String(d.getMonth() + 1).padStart(2, "0")}-${String(
        d.getDate()
      ).padStart(2, "0")} ${String(d.getHours()).padStart(2, "0")}:00`;
      const cur = bucketMap.get(label) || {
        label,
        input_non_cached: 0,
        cache_read_tokens: 0,
        cache_write_tokens: 0,
        output_and_reasoning: 0
      };
      cur.input_non_cached += Number(r.input_non_cached || 0);
      cur.cache_read_tokens += Number(r.cache_read_tokens || 0);
      cur.cache_write_tokens += Number(r.cache_write_tokens || 0);
      cur.output_and_reasoning +=
        Number(r.output_tokens || 0) + Number(r.reasoning_tokens || 0);
      bucketMap.set(label, cur);
    }

    let timeseries = Array.from(bucketMap.values()).slice(-14);
    if (bucketMap.size < 3 && rawLogs.length > 0) {
      timeseries = rawLogs.slice(-14).map((r: any, idx: number) => {
        const d = new Date(Number(r.created_at));
        const hm = `${String(d.getHours()).padStart(2, "0")}:${String(
          d.getMinutes()
        ).padStart(2, "0")}`;
        return {
          label: `${hm} #${idx + 1}`,
          input_non_cached: Number(r.input_non_cached || 0),
          cache_read_tokens: Number(r.cache_read_tokens || 0),
          cache_write_tokens: Number(r.cache_write_tokens || 0),
          output_and_reasoning:
            Number(r.output_tokens || 0) + Number(r.reasoning_tokens || 0)
        };
      });
    }

    return {
      summary: {
        ...summary,
        cache_hit_rate: Math.round(cacheHitRate * 10000) / 10000
      },
      byModel,
      byProvider,
      byProtocol,
      timeseries
    };
  }

  exportFullBackup() {
    return {
      version: "2.0.0",
      exported_at: Date.now(),
      settings: this.getSettings(),
      providers: this.listProviders(),
      routes: this.listRouteRules(),
      keys: this.listVirtualKeys(),
      pricing: this.listPricingRules(),
      logs: this.listRequestLogs(500, 0)
    };
  }

  importFullBackup(payload: any): void {
    if (!payload || typeof payload !== "object") {
      throw new Error("无效的备份 JSON 数据");
    }
    if (payload.settings && typeof payload.settings === "object") {
      const { listen_host: _h, listen_port: _p, ...safeSettings } = payload.settings;
      this.updateSettings(safeSettings);
    }
    if (Array.isArray(payload.providers)) {
      for (const p of payload.providers) {
        if (p && p.name && p.kind && p.base_url && p.api_key) {
          this.upsertProvider(p);
        }
      }
    }
    if (Array.isArray(payload.routes)) {
      for (const r of payload.routes) {
        if (r && r.source_model && r.target_model) {
          this.upsertRouteRule(r);
        }
      }
    }
    if (Array.isArray(payload.pricing)) {
      for (const pr of payload.pricing) {
        if (pr && pr.model_prefix) {
          this.upsertPricingRule(pr);
        }
      }
    }
    this.scheduleSave();
  }
}

function safeParseJson<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}
