import crypto from "crypto";
import {
  CanonicalRequest,
  CanonicalResponse,
  CanonicalStreamEvent,
  CanonicalToolCall,
  ProviderChannel
} from "../types";
import { thoughtSignatureCache } from "../signatureCache";
import { emptyUsage, normalizeGeminiUsage } from "../usage";

export function sanitizeSchemaForGemini(schema: any): any {
  if (schema === null || schema === undefined) return { type: "OBJECT", properties: {} };
  if (Array.isArray(schema)) {
    return schema.map(sanitizeSchemaForGemini);
  }
  if (typeof schema !== "object") return schema;

  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(schema)) {
    if (
      k === "$schema" ||
      k === "additionalProperties" ||
      k === "strict" ||
      k === "$defs" ||
      k === "definitions" ||
      k === "title"
    ) {
      continue;
    }
    if (k === "type" && Array.isArray(v)) {
      const nonNull = v.find((t) => t !== "null") || "string";
      out.type = String(nonNull).toUpperCase();
      if (v.includes("null")) out.nullable = true;
    } else if (k === "type" && typeof v === "string") {
      out.type = v.toUpperCase();
    } else if (k === "properties" && v && typeof v === "object") {
      const props: Record<string, any> = {};
      for (const [pk, pv] of Object.entries(v)) {
        props[pk] = sanitizeSchemaForGemini(pv);
      }
      out.properties = props;
    } else if (k === "items") {
      out.items = sanitizeSchemaForGemini(v);
    } else {
      out[k] = v;
    }
  }
  return out;
}

function mapReasoningEffortToGeminiThinking(
  effort: CanonicalRequest["reasoningEffort"],
  model: string
): Record<string, unknown> | undefined {
  if (!effort) return undefined;
  const lower = model.toLowerCase();
  const isGemini25 = lower.includes("2.5");
  if (isGemini25) {
    const budgets: Record<string, number> = {
      none: 0,
      minimal: 1024,
      low: 1024,
      medium: 8192,
      high: 24576,
      xhigh: 24576
    };
    return {
      thinkingBudget: budgets[effort] ?? 8192,
      includeThoughts: effort !== "none"
    };
  }
  const levelMap: Record<string, string> = {
    none: "LOW",
    minimal: "LOW",
    low: "LOW",
    medium: "MEDIUM",
    high: "HIGH",
    xhigh: "HIGH"
  };
  return {
    thinkingLevel: levelMap[effort] ?? "MEDIUM",
    includeThoughts: true
  };
}

export function buildGeminiRequestBody(
  req: CanonicalRequest,
  upstreamModel: string
): Record<string, unknown> {
  const contents: any[] = [];
  const toolIdToName = new Map<string, string>();

  for (const msg of req.messages) {
    if (msg.role === "system") continue;

    if (msg.role === "user") {
      const parts: any[] = [];
      if (msg.text) parts.push({ text: msg.text });
      if (msg.images) {
        for (const img of msg.images) {
          if (img.base64Data) {
            parts.push({
              inlineData: {
                mimeType: img.mimeType || "image/png",
                data: img.base64Data
              }
            });
          } else if (img.url) {
            parts.push({
              fileData: {
                mimeType: img.mimeType || "image/png",
                fileUri: img.url
              }
            });
          }
        }
      }
      if (parts.length === 0) parts.push({ text: "" });
      contents.push({ role: "user", parts });
    } else if (msg.role === "assistant") {
      const parts: any[] = [];
      if (msg.text) parts.push({ text: msg.text });
      if (msg.toolCalls && msg.toolCalls.length > 0) {
        for (const tc of msg.toolCalls) {
          toolIdToName.set(tc.id, tc.name);
          let parsedArgs: Record<string, unknown> = {};
          try {
            parsedArgs = tc.argumentsJson ? JSON.parse(tc.argumentsJson) : {};
          } catch {
            parsedArgs = { raw: tc.argumentsJson };
          }
          const part: Record<string, any> = {
            functionCall: {
              name: tc.name,
              args: parsedArgs
            }
          };
          const sig = tc.thoughtSignature || thoughtSignatureCache.get(tc.id);
          if (sig) {
            part.thoughtSignature = sig;
          }
          parts.push(part);
        }
      }
      if (parts.length > 0) {
        contents.push({ role: "model", parts });
      }
    } else if (msg.role === "tool") {
      const fnName =
        msg.toolName || (msg.toolCallId ? toolIdToName.get(msg.toolCallId) : undefined) || "tool";
      let responseObj: Record<string, unknown>;
      try {
        const parsed = JSON.parse(msg.text || "{}");
        responseObj =
          parsed && typeof parsed === "object" && !Array.isArray(parsed)
            ? parsed
            : { result: parsed };
      } catch {
        responseObj = { result: msg.text || "" };
      }
      const part = {
        functionResponse: {
          name: fnName,
          response: responseObj
        }
      };
      const prev = contents[contents.length - 1];
      if (prev && prev.role === "user" && prev.parts?.[0]?.functionResponse) {
        prev.parts.push(part);
      } else {
        contents.push({ role: "user", parts: [part] });
      }
    }
  }

  const body: Record<string, any> = { contents };

  if (req.systemPrompt) {
    body.systemInstruction = {
      parts: [{ text: req.systemPrompt }]
    };
  }

  if (req.tools.length > 0) {
    body.tools = [
      {
        functionDeclarations: req.tools.map((t) => ({
          name: t.name,
          description: t.description || "",
          parameters: sanitizeSchemaForGemini(t.parameters)
        }))
      }
    ];
  }

  const generationConfig: Record<string, any> = {};
  if (req.maxOutputTokens) generationConfig.maxOutputTokens = req.maxOutputTokens;
  if (req.temperature !== undefined) generationConfig.temperature = req.temperature;
  const thinkingConfig = mapReasoningEffortToGeminiThinking(
    req.reasoningEffort,
    upstreamModel
  );
  if (thinkingConfig) {
    generationConfig.thinkingConfig = thinkingConfig;
  }
  if (Object.keys(generationConfig).length > 0) {
    body.generationConfig = generationConfig;
  }

  return body;
}

const cachedCloudCodeProjects = new Map<string, string>();

async function resolveCloudCodeProject(provider: ProviderChannel): Promise<string> {
  if (provider.model_map?.__cloudcode_project) {
    return provider.model_map.__cloudcode_project;
  }
  const cached = cachedCloudCodeProjects.get(provider.id);
  if (cached) return cached;
  try {
    const r = await fetch("https://cloudcode-pa.googleapis.com/v1internal:loadCodeAssist", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${provider.api_key}`,
        "User-Agent": "GeminiCLI/0.35.3 (darwin; arm64)"
      },
      body: JSON.stringify({
        metadata: {
          ideType: "IDE_UNSPECIFIED",
          platform: "PLATFORM_UNSPECIFIED",
          pluginType: "GEMINI"
        }
      })
    });
    if (r.ok) {
      const d: any = await r.json();
      const proj =
        typeof d?.cloudaicompanionProject === "string"
          ? d.cloudaicompanionProject
          : d?.cloudaicompanionProject?.id;
      if (proj) {
        cachedCloudCodeProjects.set(provider.id, String(proj));
        return String(proj);
      }
    }
  } catch {}
  return "aicode-consumers";
}

function buildGeminiUrl(
  provider: ProviderChannel,
  upstreamModel: string,
  stream: boolean
): { url: string; headers: Record<string, string>; isCloudCodeInternal: boolean } {
  const base = provider.base_url.replace(/\/+$/, "");
  const method = stream ? "streamGenerateContent?alt=sse" : "generateContent";
  const isCloudCodeInternal = base.includes("cloudcode-pa.googleapis.com");

  let url: string;
  if (isCloudCodeInternal) {
    const v1internalBase = base.endsWith("/v1internal") ? base : `${base}/v1internal`;
    url = `${v1internalBase}:${method}`;
  } else {
    const modelPath = upstreamModel.startsWith("models/")
      ? upstreamModel
      : `models/${upstreamModel}`;
    const hasVersion = /\/v1(beta)?$/.test(base);
    url = hasVersion
      ? `${base}/${modelPath}:${method}`
      : `${base}/v1beta/${modelPath}:${method}`;
  }

  const headers: Record<string, string> = {
    "Content-Type": "application/json"
  };
  if (provider.auth_mode === "oauth_bearer" || isCloudCodeInternal) {
    headers["Authorization"] = `Bearer ${provider.api_key}`;
    if (isCloudCodeInternal) {
      headers["User-Agent"] = "GeminiCLI/0.35.3 (darwin; arm64)";
    }
  } else {
    headers["x-goog-api-key"] = provider.api_key;
  }
  return { url, headers, isCloudCodeInternal };
}

export async function callGeminiNonStream(
  provider: ProviderChannel,
  req: CanonicalRequest,
  upstreamModel: string,
  opts: { signal?: AbortSignal; onHeadersReceived?: () => void } = {}
): Promise<{ status: number; response?: CanonicalResponse; errorText?: string }> {
  const { url, headers, isCloudCodeInternal } = buildGeminiUrl(provider, upstreamModel, false);
  const innerBody = buildGeminiRequestBody(req, upstreamModel);
  const wireBody = isCloudCodeInternal
    ? {
        model: upstreamModel.replace(/^models\//, ""),
        project: await resolveCloudCodeProject(provider),
        request: innerBody
      }
    : innerBody;

  const res = await fetch(url, {
    method: "POST",
    headers,
    body: JSON.stringify(wireBody),
    signal: opts.signal
  });
  opts.onHeadersReceived?.();

  if (!res.ok) {
    const errorText = await res.text();
    return { status: res.status, errorText };
  }

  const rawData: any = await res.json();
  const data: any = rawData?.response || rawData;
  const candidate = data.candidates?.[0];
  const parts: any[] = candidate?.content?.parts || [];

  let text = "";
  let reasoningText = "";
  const toolCalls: CanonicalToolCall[] = [];

  for (const p of parts) {
    if (p.thought && typeof p.text === "string") {
      reasoningText += p.text;
    } else if (typeof p.text === "string") {
      text += p.text;
    }
    if (p.functionCall) {
      const callId = `call_${crypto.randomBytes(8).toString("hex")}`;
      const sig = p.thoughtSignature || p.thought_signature;
      if (sig) {
        thoughtSignatureCache.set(callId, sig);
      }
      toolCalls.push({
        id: callId,
        name: p.functionCall.name,
        argumentsJson: JSON.stringify(p.functionCall.args ?? {}),
        isCustomFreeform: req.customToolNames?.has(p.functionCall.name),
        thoughtSignature: sig
      });
    }
  }

  const usage = data.usageMetadata
    ? normalizeGeminiUsage(data.usageMetadata)
    : emptyUsage(true);

  const finishReason =
    toolCalls.length > 0
      ? "tool_calls"
      : candidate?.finishReason === "MAX_TOKENS"
      ? "length"
      : "stop";

  return {
    status: 200,
    response: {
      id: `resp_${crypto.randomBytes(10).toString("hex")}`,
      model: req.model,
      text,
      reasoningText: reasoningText || undefined,
      toolCalls,
      finishReason,
      usage
    }
  };
}

export async function callGeminiStream(
  provider: ProviderChannel,
  req: CanonicalRequest,
  upstreamModel: string,
  onEvent: (ev: CanonicalStreamEvent) => void,
  opts: { signal?: AbortSignal; onHeadersReceived?: () => void } = {}
): Promise<{ status: number; errorText?: string }> {
  const { url, headers, isCloudCodeInternal } = buildGeminiUrl(provider, upstreamModel, true);
  const innerBody = buildGeminiRequestBody(req, upstreamModel);
  const wireBody = isCloudCodeInternal
    ? {
        model: upstreamModel.replace(/^models\//, ""),
        project: await resolveCloudCodeProject(provider),
        request: innerBody
      }
    : innerBody;

  const res = await fetch(url, {
    method: "POST",
    headers,
    body: JSON.stringify(wireBody),
    signal: opts.signal
  });
  opts.onHeadersReceived?.();

  if (!res.ok || !res.body) {
    const errorText = await res.text();
    return { status: res.status, errorText };
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let sawToolCall = false;
  let lastFinishReason: "stop" | "tool_calls" | "length" | "error" = "stop";

  while (true) {
    if (opts.signal?.aborted) {
      await reader.cancel().catch(() => {});
      break;
    }
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    let idx: number;
    while ((idx = buffer.indexOf("\n")) !== -1) {
      const line = buffer.slice(0, idx).trim();
      buffer = buffer.slice(idx + 1);
      if (!line.startsWith("data:")) continue;
      const payload = line.slice(5).trim();
      if (!payload || payload === "[DONE]") continue;

      let chunk: any;
      try {
        chunk = JSON.parse(payload);
      } catch {
        continue;
      }

      const root = chunk.response || chunk;
      const candidate = root.candidates?.[0];
      const parts: any[] = candidate?.content?.parts || [];
      for (const p of parts) {
        if (p.thought && typeof p.text === "string") {
          onEvent({ type: "thinking_delta", delta: p.text });
        } else if (typeof p.text === "string") {
          onEvent({ type: "text_delta", delta: p.text });
        }
        if (p.functionCall) {
          sawToolCall = true;
          const callId = `call_${crypto.randomBytes(8).toString("hex")}`;
          const sig = p.thoughtSignature || p.thought_signature;
          if (sig) {
            thoughtSignatureCache.set(callId, sig);
          }
          onEvent({
            type: "tool_call",
            call: {
              id: callId,
              name: p.functionCall.name,
              argumentsJson: JSON.stringify(p.functionCall.args ?? {}),
              isCustomFreeform: req.customToolNames?.has(p.functionCall.name),
              thoughtSignature: sig
            }
          });
        }
      }

      if (candidate?.finishReason === "MAX_TOKENS") {
        lastFinishReason = "length";
      }

      const usageMeta = root.usageMetadata || chunk.usageMetadata;
      if (usageMeta) {
        onEvent({
          type: "usage",
          usage: normalizeGeminiUsage(usageMeta)
        });
      }
    }
  }

  onEvent({
    type: "done",
    finishReason: sawToolCall ? "tool_calls" : lastFinishReason
  });

  return { status: 200 };
}
