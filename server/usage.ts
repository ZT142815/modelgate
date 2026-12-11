import { ModelPricingRule, NormalizedUsage, ProviderKind } from "./types";

export function normalizeOpenAIUsage(raw: any): NormalizedUsage {
  if (!raw || typeof raw !== "object") {
    return emptyUsage(true);
  }
  const inputTotal = Number(raw.input_tokens ?? raw.prompt_tokens ?? 0);
  const cacheRead = Number(
    raw.input_tokens_details?.cached_tokens ??
      raw.prompt_tokens_details?.cached_tokens ??
      0
  );
  const inputNonCached = Math.max(0, inputTotal - cacheRead);
  const outputTotal = Number(raw.output_tokens ?? raw.completion_tokens ?? 0);
  const reasoning = Number(
    raw.output_tokens_details?.reasoning_tokens ??
      raw.completion_tokens_details?.reasoning_tokens ??
      0
  );
  const visibleOutput = Math.max(0, outputTotal - reasoning);
  const totalTokens = Number(raw.total_tokens ?? inputTotal + outputTotal);

  return {
    input_non_cached: inputNonCached,
    cache_read_tokens: cacheRead,
    cache_write_tokens: 0,
    input_total: inputTotal,
    output_tokens: visibleOutput,
    reasoning_tokens: reasoning,
    total_tokens: totalTokens,
    is_estimated: false
  };
}

export function normalizeAnthropicUsage(raw: any): NormalizedUsage {
  if (!raw || typeof raw !== "object") {
    return emptyUsage(true);
  }
  const inputNonCached = Number(raw.input_tokens ?? 0);
  const cacheWrite = Number(raw.cache_creation_input_tokens ?? 0);
  const cacheRead = Number(raw.cache_read_input_tokens ?? 0);
  const inputTotal = inputNonCached + cacheWrite + cacheRead;
  const outputTokens = Number(raw.output_tokens ?? 0);
  const totalTokens = inputTotal + outputTokens;

  return {
    input_non_cached: inputNonCached,
    cache_read_tokens: cacheRead,
    cache_write_tokens: cacheWrite,
    input_total: inputTotal,
    output_tokens: outputTokens,
    reasoning_tokens: 0,
    total_tokens: totalTokens,
    is_estimated: false
  };
}

/**
 * Normalize Gemini Native API (`usageMetadata`).
 * Includes `toolUsePromptTokenCount` when reported by Gemini so tool-heavy loops never undercount input!
 */
export function normalizeGeminiUsage(raw: any): NormalizedUsage {
  if (!raw || typeof raw !== "object") {
    return emptyUsage(true);
  }
  const promptTokens = Number(raw.promptTokenCount ?? 0);
  const toolPromptTokens = Number(raw.toolUsePromptTokenCount ?? 0);
  const inputTotal = promptTokens + toolPromptTokens;
  const cacheRead = Number(raw.cachedContentTokenCount ?? 0);
  const inputNonCached = Math.max(0, inputTotal - cacheRead);
  const outputTokens = Number(raw.candidatesTokenCount ?? 0);
  const reasoningTokens = Number(raw.thoughtsTokenCount ?? 0);
  const totalTokens = Number(
    raw.totalTokenCount ?? inputTotal + outputTokens + reasoningTokens
  );

  return {
    input_non_cached: inputNonCached,
    cache_read_tokens: cacheRead,
    cache_write_tokens: 0,
    input_total: inputTotal,
    output_tokens: outputTokens,
    reasoning_tokens: reasoningTokens,
    total_tokens: totalTokens,
    is_estimated: false
  };
}

export function emptyUsage(isEstimated = false): NormalizedUsage {
  return {
    input_non_cached: 0,
    cache_read_tokens: 0,
    cache_write_tokens: 0,
    input_total: 0,
    output_tokens: 0,
    reasoning_tokens: 0,
    total_tokens: 0,
    is_estimated: isEstimated
  };
}

/**
 * CJK-aware + Base64-safe token estimator.
 * - Strips inline base64 data URIs / long base64 payloads and charges ~765 tokens per image blob
 * - Counts CJK characters at ~1.15 tokens/char (realistic BPE average for Chinese/Japanese/Korean)
 * - Counts ASCII/code characters at ~0.27 tokens/char (~3.7 chars/token)
 */
export function estimateTokensAccurate(text: string): number {
  if (!text) return 0;
  let imageCount = 0;
  // Strip base64 blobs (>256 contiguous base64 chars) so screenshots don't inflate fallback counts to millions
  const cleaned = text.replace(
    /data:image\/[a-zA-Z0-9.+-]+;base64,[A-Za-z0-9+/=]+|"[A-Za-z0-9+/=]{512,}"/g,
    () => {
      imageCount++;
      return " ";
    }
  );

  let cjkCount = 0;
  let otherCount = 0;
  for (let i = 0; i < cleaned.length; i++) {
    const code = cleaned.charCodeAt(i);
    if (
      (code >= 0x4e00 && code <= 0x9fff) ||
      (code >= 0x3400 && code <= 0x4dbf) ||
      (code >= 0x3000 && code <= 0x30ff) ||
      (code >= 0xac00 && code <= 0xd7af)
    ) {
      cjkCount++;
    } else {
      otherCount++;
    }
  }

  return Math.max(
    1,
    Math.ceil(cjkCount * 1.15 + otherCount * 0.27 + imageCount * 765)
  );
}

export function estimateUsageFromText(inputText: string, outputText: string): NormalizedUsage {
  const inputTotal = estimateTokensAccurate(inputText);
  const outputTokens = outputText ? estimateTokensAccurate(outputText) : 0;
  return {
    input_non_cached: inputTotal,
    cache_read_tokens: 0,
    cache_write_tokens: 0,
    input_total: inputTotal,
    output_tokens: outputTokens,
    reasoning_tokens: 0,
    total_tokens: inputTotal + outputTokens,
    is_estimated: true
  };
}

export const DEFAULT_PRICING_RULES: Omit<ModelPricingRule, "updated_at">[] = [
  { model_prefix: "gpt-5-mini", vendor: "openai", input_price: 0.25, cache_read_price: 0.025, cache_write_price: 0.25, output_price: 2.0 },
  { model_prefix: "gpt-5", vendor: "openai", input_price: 1.25, cache_read_price: 0.125, cache_write_price: 1.25, output_price: 10.0 },
  { model_prefix: "gpt-4.1-mini", vendor: "openai", input_price: 0.4, cache_read_price: 0.1, cache_write_price: 0.4, output_price: 1.6 },
  { model_prefix: "gpt-4.1", vendor: "openai", input_price: 2.0, cache_read_price: 0.5, cache_write_price: 2.0, output_price: 8.0 },
  { model_prefix: "gpt-4o-mini", vendor: "openai", input_price: 0.15, cache_read_price: 0.075, cache_write_price: 0.15, output_price: 0.6 },
  { model_prefix: "gpt-4o", vendor: "openai", input_price: 2.5, cache_read_price: 1.25, cache_write_price: 2.5, output_price: 10.0 },
  { model_prefix: "o4-mini", vendor: "openai", input_price: 1.1, cache_read_price: 0.275, cache_write_price: 1.1, output_price: 4.4 },
  { model_prefix: "o3", vendor: "openai", input_price: 2.0, cache_read_price: 0.5, cache_write_price: 2.0, output_price: 8.0 },
  { model_prefix: "gemini-3-flash", vendor: "gemini", input_price: 0.3, cache_read_price: 0.075, cache_write_price: 0.3, output_price: 2.5 },
  { model_prefix: "gemini-3", vendor: "gemini", input_price: 1.25, cache_read_price: 0.25, cache_write_price: 1.25, output_price: 10.0 },
  { model_prefix: "gemini-2.5-pro", vendor: "gemini", input_price: 1.25, cache_read_price: 0.3125, cache_write_price: 1.25, output_price: 10.0 },
  { model_prefix: "gemini-2.5-flash", vendor: "gemini", input_price: 0.15, cache_read_price: 0.0375, cache_write_price: 0.15, output_price: 0.6 },
  { model_prefix: "claude-opus-4", vendor: "anthropic", input_price: 15.0, cache_read_price: 1.5, cache_write_price: 18.75, output_price: 75.0 },
  { model_prefix: "claude-sonnet-4", vendor: "anthropic", input_price: 3.0, cache_read_price: 0.3, cache_write_price: 3.75, output_price: 15.0 },
  { model_prefix: "claude-3-5-sonnet", vendor: "anthropic", input_price: 3.0, cache_read_price: 0.3, cache_write_price: 3.75, output_price: 15.0 },
  { model_prefix: "claude-haiku", vendor: "anthropic", input_price: 0.8, cache_read_price: 0.08, cache_write_price: 1.0, output_price: 4.0 }
];

export function matchOfficialPricingRule(
  model: string,
  providerKind: ProviderKind | null,
  customRules?: ModelPricingRule[]
): Omit<ModelPricingRule, "updated_at"> {
  const rules = customRules && customRules.length > 0 ? customRules : DEFAULT_PRICING_RULES;
  const lower = String(model || "").toLowerCase();

  const sorted = [...rules].sort((a, b) => b.model_prefix.length - a.model_prefix.length);
  const found = sorted.find((r) => lower.includes(r.model_prefix.toLowerCase()));
  if (found) return found;

  if (providerKind === "gemini") {
    return sorted.find((r) => r.model_prefix === "gemini-2.5-pro") || DEFAULT_PRICING_RULES[10];
  }
  if (providerKind === "anthropic") {
    return sorted.find((r) => r.model_prefix === "claude-sonnet-4") || DEFAULT_PRICING_RULES[13];
  }
  return sorted.find((r) => r.model_prefix === "gpt-5") || DEFAULT_PRICING_RULES[1];
}

/**
 * Official >200K Long-Context Tiered Pricing Multiplier:
 * Both Google Gemini Pro (2.5 Pro / 3 Pro) and Anthropic Claude Sonnet 4 apply
 * 2.0x input rate and 1.5x output rate when prompt input exceeds 200,000 tokens.
 */
function resolveLongContextTier(
  rule: Omit<ModelPricingRule, "updated_at">,
  inputTotal: number
): { inputMult: number; outputMult: number; isLongContextTier: boolean } {
  if (inputTotal <= 200_000) {
    return { inputMult: 1, outputMult: 1, isLongContextTier: false };
  }
  const p = rule.model_prefix.toLowerCase();
  if (
    p.includes("gemini-2.5-pro") ||
    p.includes("gemini-3") ||
    p.includes("claude-sonnet-4")
  ) {
    return { inputMult: 2.0, outputMult: 1.5, isLongContextTier: true };
  }
  return { inputMult: 1, outputMult: 1, isLongContextTier: false };
}

export function calculateCostAndSavings(params: {
  model: string;
  providerKind: ProviderKind | null;
  usage: NormalizedUsage;
  discountRate?: number;
  customRules?: ModelPricingRule[];
}): {
  officialCostUsd: number;
  costUsd: number;
  savedCostUsd: number;
  isLongContextTier: boolean;
  matchedRule: Omit<ModelPricingRule, "updated_at">;
  breakdown: {
    inputCost: number;
    cacheReadCost: number;
    cacheWriteCost: number;
    outputAndReasoningCost: number;
  };
} {
  const { model, providerKind, usage, discountRate = 1.0, customRules } = params;
  const matched = matchOfficialPricingRule(model, providerKind, customRules);
  const tier = resolveLongContextTier(matched, usage.input_total);

  const effIn = matched.input_price * tier.inputMult;
  const effCacheRead = matched.cache_read_price * tier.inputMult;
  const effCacheWrite = matched.cache_write_price * tier.inputMult;
  const effOut = matched.output_price * tier.outputMult;

  const inputCost = (usage.input_non_cached * effIn) / 1_000_000;
  const cacheReadCost = (usage.cache_read_tokens * effCacheRead) / 1_000_000;
  const cacheWriteCost = (usage.cache_write_tokens * effCacheWrite) / 1_000_000;
  const outputAndReasoningCost =
    ((usage.output_tokens + usage.reasoning_tokens) * effOut) / 1_000_000;

  const rawOfficial = inputCost + cacheReadCost + cacheWriteCost + outputAndReasoningCost;
  const rawOfficialSaved =
    (usage.cache_read_tokens * Math.max(0, effIn - effCacheRead)) / 1_000_000;

  const mult = Math.max(0, Number(discountRate ?? 1.0));
  return {
    officialCostUsd: Math.round(rawOfficial * 1_000_000) / 1_000_000,
    costUsd: Math.round(rawOfficial * mult * 1_000_000) / 1_000_000,
    savedCostUsd: Math.round(rawOfficialSaved * mult * 1_000_000) / 1_000_000,
    isLongContextTier: tier.isLongContextTier,
    matchedRule: matched,
    breakdown: {
      inputCost: Math.round(inputCost * 1_000_000) / 1_000_000,
      cacheReadCost: Math.round(cacheReadCost * 1_000_000) / 1_000_000,
      cacheWriteCost: Math.round(cacheWriteCost * 1_000_000) / 1_000_000,
      outputAndReasoningCost: Math.round(outputAndReasoningCost * 1_000_000) / 1_000_000
    }
  };
}
