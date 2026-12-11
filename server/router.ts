import { IncomingHttpHeaders } from "http";
import { GatewayDB } from "./db";
import { ProviderChannel, VirtualKey } from "./types";

export interface RouteMatch {
  provider: ProviderChannel;
  upstreamModel: string;
  reasoningEffortOverride?: string | null;
  matchedRuleId?: string;
}

/**
 * Runtime Circuit Breaker & In-Flight Quota Reservation Guard:
 * - `cooldownMap`: Temporarily cools down a provider for 30s when upstream returns 429 / 5xx / timeout.
 * - `inFlightUsdMap`: Reserves estimated USD while concurrent streams are in-flight so parallel
 *   requests cannot bypass a tight provider quota limit.
 */
const cooldownMap = new Map<string, number>();
const inFlightUsdMap = new Map<string, number>();

export function markProviderCooldown(providerId: string, durationMs = 30_000): void {
  cooldownMap.set(providerId, Date.now() + durationMs);
}

export function clearProviderCooldown(providerId: string): void {
  cooldownMap.delete(providerId);
}

export function getProviderCooldownUntil(providerId: string): number | null {
  const until = cooldownMap.get(providerId);
  if (!until) return null;
  if (Date.now() >= until) {
    cooldownMap.delete(providerId);
    return null;
  }
  return until;
}

export function reserveInFlightQuota(providerId: string, estimatedUsd = 0.004): () => void {
  const cur = inFlightUsdMap.get(providerId) || 0;
  inFlightUsdMap.set(providerId, cur + estimatedUsd);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const next = Math.max(0, (inFlightUsdMap.get(providerId) || 0) - estimatedUsd);
    if (next === 0) inFlightUsdMap.delete(providerId);
    else inFlightUsdMap.set(providerId, next);
  };
}

export function extractClientApiKey(headers: IncomingHttpHeaders): string | null {
  const auth = headers["authorization"];
  if (typeof auth === "string" && auth.toLowerCase().startsWith("bearer ")) {
    return auth.slice(7).trim();
  }
  const xApiKey = headers["x-api-key"];
  if (typeof xApiKey === "string" && xApiKey.trim()) {
    return xApiKey.trim();
  }
  const googKey = headers["x-goog-api-key"];
  if (typeof googKey === "string" && googKey.trim()) {
    return googKey.trim();
  }
  return null;
}

export function authenticateVirtualKey(
  db: GatewayDB,
  headers: IncomingHttpHeaders,
  requestedModel: string
): { ok: true; key: VirtualKey } | { ok: false; status: number; message: string } {
  const token = extractClientApiKey(headers);
  if (!token) {
    return { ok: false, status: 401, message: "Missing gateway API key" };
  }
  const key = db.findVirtualKeyByValue(token);
  if (!key) {
    return { ok: false, status: 401, message: "Invalid gateway API key" };
  }
  if (!key.enabled) {
    return { ok: false, status: 403, message: "Gateway API key is disabled" };
  }
  if (
    key.quota_limit_usd !== null &&
    key.quota_limit_usd > 0 &&
    key.spent_usd >= key.quota_limit_usd
  ) {
    return {
      ok: false,
      status: 429,
      message: `Virtual key '${key.name}' exceeded quota limit ($${key.quota_limit_usd.toFixed(2)})`
    };
  }
  if (!matchesPatternList(requestedModel, key.allowed_models)) {
    return {
      ok: false,
      status: 403,
      message: `Model '${requestedModel}' is not allowed for this key`
    };
  }
  db.touchVirtualKey(key.id);
  return { ok: true, key };
}

function isProviderUsable(
  db: GatewayDB,
  p: ProviderChannel,
  ignoreCooldown = false
): boolean {
  if (!p.enabled) return false;
  const spent = p.spent_official_usd || 0;
  const reserved = inFlightUsdMap.get(p.id) || 0;
  if (p.quota_limit_usd !== null && spent >= p.quota_limit_usd) {
    db.checkAndEnforceProviderQuota(p.id);
    return false;
  }
  // If concurrent in-flight reservation pushes an already near-zero quota past limit, skip to backup
  if (
    p.quota_limit_usd !== null &&
    reserved > 0 &&
    spent + reserved > p.quota_limit_usd &&
    spent > 0
  ) {
    return false;
  }
  if (!ignoreCooldown && getProviderCooldownUntil(p.id) !== null) {
    return false;
  }
  return true;
}

/**
 * Returns an ordered list of candidate routes `[Primary, Backup1, Backup2, ...]`
 * so if Candidate #1 fails at runtime (429 / 502 / timeout), the gateway transparently
 * retries Candidate #2 before returning any error to Codex or Claude Code!
 */
export function resolveProviderCandidates(
  db: GatewayDB,
  requestedModel: string
): RouteMatch[] {
  const allProviders = db.listProviders();
  let usableProviders = allProviders.filter((p) => isProviderUsable(db, p, false));
  // If all matching providers are in temporary cooldown, allow trying cooled-down ones as last resort
  if (usableProviders.length === 0) {
    usableProviders = allProviders.filter((p) => isProviderUsable(db, p, true));
  }

  const rules = db.listRouteRules().filter((r) => r.enabled);
  const candidates: RouteMatch[] = [];
  const seenProviderIds = new Set<string>();

  const pushCandidate = (match: RouteMatch) => {
    if (seenProviderIds.has(match.provider.id)) return;
    seenProviderIds.add(match.provider.id);
    candidates.push(match);
  };

  // 1. Global Route Rules
  for (const rule of rules) {
    if (matchesPatternList(requestedModel, rule.source_model)) {
      const targetModel = rule.target_model;
      if (rule.provider_id) {
        const pinned = usableProviders.find((p) => p.id === rule.provider_id);
        if (pinned) {
          pushCandidate({
            provider: pinned,
            upstreamModel: stripVendorPrefix(targetModel, pinned.kind),
            reasoningEffortOverride: rule.reasoning_effort_override,
            matchedRuleId: rule.id
          });
          if (!pinned.failover_enabled) {
            return candidates;
          }
        } else {
          const rawPinned = allProviders.find((p) => p.id === rule.provider_id);
          if (rawPinned && !rawPinned.failover_enabled) {
            continue;
          }
        }
      }
      for (const provider of usableProviders) {
        if (matchesPatternList(targetModel, provider.model_patterns)) {
          pushCandidate({
            provider,
            upstreamModel: stripVendorPrefix(targetModel, provider.kind),
            reasoningEffortOverride: rule.reasoning_effort_override,
            matchedRuleId: rule.id
          });
        }
      }
    }
  }

  // 2. Direct per-provider model_map & pattern matching ordered by priority
  for (const provider of usableProviders) {
    if (!requestedModel.startsWith("__") && provider.model_map && provider.model_map[requestedModel]) {
      pushCandidate({
        provider,
        upstreamModel: provider.model_map[requestedModel]
      });
    } else if (matchesPatternList(requestedModel, provider.model_patterns)) {
      pushCandidate({
        provider,
        upstreamModel: stripVendorPrefix(requestedModel, provider.kind)
      });
    }
  }

  return candidates;
}

export function resolveProviderRoute(
  db: GatewayDB,
  requestedModel: string
): RouteMatch | null {
  return resolveProviderCandidates(db, requestedModel)[0] || null;
}

export function matchesPatternList(value: string, patternList: string): boolean {
  const trimmed = (patternList || "*").trim();
  if (!trimmed || trimmed === "*") return true;
  const patterns = trimmed
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);
  for (const p of patterns) {
    if (p === "*") return true;
    const regexStr =
      "^" +
      p
        .replace(/[.+?^${}()|[\]\\]/g, "\\$&")
        .replace(/\*/g, ".*") +
      "$";
    if (new RegExp(regexStr, "i").test(value)) {
      return true;
    }
  }
  return false;
}

function stripVendorPrefix(model: string, kind: string): string {
  for (const prefix of ["openai/", "gemini/", "anthropic/"]) {
    if (model.toLowerCase().startsWith(prefix)) {
      return model.slice(prefix.length);
    }
  }
  const exactPrefix = `${kind}/`;
  if (model.toLowerCase().startsWith(exactPrefix)) {
    return model.slice(exactPrefix.length);
  }
  return model;
}
