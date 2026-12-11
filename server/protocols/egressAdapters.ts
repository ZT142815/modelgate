import crypto from "crypto";
import {
  CanonicalRequest,
  CanonicalResponse,
  CanonicalStreamEvent,
  CanonicalToolCall,
  ProviderChannel
} from "../types";
import {
  emptyUsage,
  normalizeAnthropicUsage,
  normalizeOpenAIUsage
} from "../usage";

export interface EgressCallOptions {
  signal?: AbortSignal;
  onHeadersReceived?: () => void;
}

// ============================================================================
// 1. OpenAI Chat Completions (/v1/chat/completions) Egress Adapter
//    Now streams tool_calls arguments incrementally chunk-by-chunk!
// ============================================================================

export function buildOpenAIChatBody(
  req: CanonicalRequest,
  upstreamModel: string,
  stream: boolean
): Record<string, any> {
  const messages: any[] = [];
  if (req.systemPrompt) {
    messages.push({ role: "system", content: req.systemPrompt });
  }
  for (const m of req.messages) {
    if (m.role === "user") {
      if (m.images && m.images.length > 0) {
        const parts: any[] = [];
        if (m.text) parts.push({ type: "text", text: m.text });
        for (const img of m.images) {
          const url = img.base64Data
            ? `data:${img.mimeType};base64,${img.base64Data}`
            : img.url;
          if (url) parts.push({ type: "image_url", image_url: { url } });
        }
        messages.push({ role: "user", content: parts });
      } else {
        messages.push({ role: "user", content: m.text || "" });
      }
    } else if (m.role === "assistant") {
      messages.push({
        role: "assistant",
        content: m.text || null,
        tool_calls:
          m.toolCalls && m.toolCalls.length > 0
            ? m.toolCalls.map((tc) => ({
                id: tc.id,
                type: "function",
                function: {
                  name: tc.name,
                  arguments: tc.argumentsJson || "{}"
                }
              }))
            : undefined
      });
    } else if (m.role === "tool") {
      messages.push({
        role: "tool",
        tool_call_id: m.toolCallId || `call_${crypto.randomBytes(4).toString("hex")}`,
        content: m.text || ""
      });
    }
  }

  const body: Record<string, any> = {
    model: upstreamModel,
    messages,
    stream
  };

  if (stream) {
    body.stream_options = { include_usage: true };
  }

  if (req.tools.length > 0) {
    body.tools = req.tools.map((t) => ({
      type: "function",
      function: {
        name: t.name,
        description: t.description || "",
        parameters: t.parameters || { type: "object", properties: {} }
      }
    }));
  }

  if (req.maxOutputTokens) body.max_tokens = req.maxOutputTokens;
  if (req.temperature !== undefined) body.temperature = req.temperature;
  if (req.reasoningEffort && req.reasoningEffort !== "none") {
    body.reasoning_effort = req.reasoningEffort;
  }
  return body;
}

function resolveChatUrl(provider: ProviderChannel): string {
  const base = provider.base_url.replace(/\/+$/, "");
  return base.endsWith("/v1")
    ? `${base}/chat/completions`
    : `${base}/v1/chat/completions`;
}

export async function callOpenAIChatNonStream(
  provider: ProviderChannel,
  req: CanonicalRequest,
  upstreamModel: string,
  opts: EgressCallOptions = {}
): Promise<{ status: number; response?: CanonicalResponse; errorText?: string }> {
  const res = await fetch(resolveChatUrl(provider), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${provider.api_key}`
    },
    body: JSON.stringify(buildOpenAIChatBody(req, upstreamModel, false)),
    signal: opts.signal
  });
  opts.onHeadersReceived?.();

  if (!res.ok) {
    return { status: res.status, errorText: await res.text() };
  }

  const data: any = await res.json();
  const choice = data.choices?.[0];
  const msg = choice?.message || {};
  const toolCalls: CanonicalToolCall[] = Array.isArray(msg.tool_calls)
    ? msg.tool_calls.map((tc: any) => ({
        id: tc.id || `call_${crypto.randomBytes(6).toString("hex")}`,
        name: tc.function?.name || "tool",
        argumentsJson: tc.function?.arguments || "{}",
        isCustomFreeform: req.customToolNames?.has(tc.function?.name)
      }))
    : [];

  return {
    status: 200,
    response: {
      id: data.id || `resp_${crypto.randomBytes(8).toString("hex")}`,
      model: req.model,
      text: msg.content || "",
      reasoningText: msg.reasoning_content || undefined,
      toolCalls,
      finishReason:
        toolCalls.length > 0 || choice?.finish_reason === "tool_calls"
          ? "tool_calls"
          : choice?.finish_reason === "length"
          ? "length"
          : "stop",
      usage: data.usage ? normalizeOpenAIUsage(data.usage) : emptyUsage(true)
    }
  };
}

export async function callOpenAIChatStream(
  provider: ProviderChannel,
  req: CanonicalRequest,
  upstreamModel: string,
  onEvent: (ev: CanonicalStreamEvent) => void,
  opts: EgressCallOptions = {}
): Promise<{ status: number; errorText?: string }> {
  const res = await fetch(resolveChatUrl(provider), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${provider.api_key}`
    },
    body: JSON.stringify(buildOpenAIChatBody(req, upstreamModel, true)),
    signal: opts.signal
  });
  opts.onHeadersReceived?.();

  if (!res.ok || !res.body) {
    return { status: res.status, errorText: await res.text() };
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const pendingTools = new Map<
    number,
    { id: string; name: string; args: string; started: boolean; isCustom: boolean }
  >();
  let finishReason: "stop" | "tool_calls" | "length" | "error" = "stop";

  try {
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

        const choice = chunk.choices?.[0];
        const delta = choice?.delta || {};

        if (typeof delta.reasoning_content === "string" && delta.reasoning_content) {
          onEvent({ type: "thinking_delta", delta: delta.reasoning_content });
        }
        if (typeof delta.content === "string" && delta.content) {
          onEvent({ type: "text_delta", delta: delta.content });
        }

        if (Array.isArray(delta.tool_calls)) {
          for (const tc of delta.tool_calls) {
            const tIdx = Number(tc.index ?? 0);
            let cur = pendingTools.get(tIdx);
            if (!cur) {
              const name = tc.function?.name || "";
              const isCustom = Boolean(name && req.customToolNames?.has(name));
              cur = {
                id: tc.id || `call_${crypto.randomBytes(6).toString("hex")}`,
                name,
                args: "",
                started: false,
                isCustom
              };
              pendingTools.set(tIdx, cur);
            } else {
              if (tc.id) cur.id = tc.id;
              if (tc.function?.name) {
                cur.name += tc.function.name;
                cur.isCustom = Boolean(req.customToolNames?.has(cur.name));
              }
            }

            // Stream standard function_call arguments live as chunks arrive!
            // (For freeform custom tools wrapped in JSON {"input":"..."}, unwrap on done)
            if (!cur.isCustom && cur.name && !cur.started) {
              cur.started = true;
              onEvent({
                type: "tool_call_start",
                id: cur.id,
                name: cur.name,
                isCustomFreeform: false
              });
            }

            if (typeof tc.function?.arguments === "string" && tc.function.arguments) {
              cur.args += tc.function.arguments;
              if (!cur.isCustom && cur.started) {
                onEvent({
                  type: "tool_call_delta",
                  id: cur.id,
                  delta: tc.function.arguments,
                  isCustomFreeform: false
                });
              }
            }
          }
        }

        if (choice?.finish_reason === "length") finishReason = "length";
        if (choice?.finish_reason === "tool_calls") finishReason = "tool_calls";

        if (chunk.usage) {
          onEvent({ type: "usage", usage: normalizeOpenAIUsage(chunk.usage) });
        }
      }
    }
  } finally {
    reader.releaseLock();
  }

  for (const [, tc] of Array.from(pendingTools.entries()).sort((a, b) => a[0] - b[0])) {
    finishReason = "tool_calls";
    if (tc.started) {
      onEvent({
        type: "tool_call_done",
        call: {
          id: tc.id,
          name: tc.name || "tool",
          argumentsJson: tc.args || "{}",
          isCustomFreeform: false
        }
      });
    } else {
      onEvent({
        type: "tool_call",
        call: {
          id: tc.id,
          name: tc.name || "tool",
          argumentsJson: tc.args || "{}",
          isCustomFreeform: tc.isCustom
        }
      });
    }
  }

  onEvent({ type: "done", finishReason });
  return { status: 200 };
}

// ============================================================================
// 2. Anthropic Messages (/v1/messages) Egress Adapter
//    Now streams tool_use input_json_delta incrementally chunk-by-chunk!
// ============================================================================

export function buildAnthropicBody(
  req: CanonicalRequest,
  upstreamModel: string,
  stream: boolean
): Record<string, any> {
  const messages: any[] = [];

  for (const m of req.messages) {
    if (m.role === "system") continue;

    if (m.role === "user") {
      if (m.images && m.images.length > 0) {
        const blocks: any[] = [];
        for (const img of m.images) {
          if (img.base64Data) {
            blocks.push({
              type: "image",
              source: {
                type: "base64",
                media_type: img.mimeType || "image/png",
                data: img.base64Data
              }
            });
          } else if (img.url) {
            blocks.push({
              type: "image",
              source: { type: "url", url: img.url }
            });
          }
        }
        if (m.text) blocks.push({ type: "text", text: m.text });
        messages.push({ role: "user", content: blocks });
      } else {
        messages.push({ role: "user", content: m.text || "" });
      }
    } else if (m.role === "assistant") {
      const blocks: any[] = [];
      if (m.text) blocks.push({ type: "text", text: m.text });
      if (m.toolCalls) {
        for (const tc of m.toolCalls) {
          let inputObj: any = {};
          try {
            inputObj = tc.argumentsJson ? JSON.parse(tc.argumentsJson) : {};
          } catch {
            inputObj = { raw: tc.argumentsJson };
          }
          blocks.push({
            type: "tool_use",
            id: tc.id,
            name: tc.name,
            input: inputObj
          });
        }
      }
      if (blocks.length > 0) {
        messages.push({ role: "assistant", content: blocks });
      }
    } else if (m.role === "tool") {
      const trBlock = {
        type: "tool_result",
        tool_use_id: m.toolCallId || "toolu_unknown",
        content: m.text || "",
        is_error: Boolean(m.isError)
      };
      const prev = messages[messages.length - 1];
      if (prev && prev.role === "user" && Array.isArray(prev.content)) {
        prev.content.push(trBlock);
      } else {
        messages.push({ role: "user", content: [trBlock] });
      }
    }
  }

  const body: Record<string, any> = {
    model: upstreamModel,
    max_tokens: req.maxOutputTokens || 4096,
    messages,
    stream
  };

  if (req.systemPrompt) body.system = req.systemPrompt;
  const lowerModel = upstreamModel.toLowerCase();
  const supportsAnthropicThinking =
    lowerModel.includes("claude-sonnet-4") ||
    lowerModel.includes("claude-opus-4") ||
    lowerModel.includes("claude-3-7");
  if (req.reasoningEffort && req.reasoningEffort !== "none" && supportsAnthropicThinking) {
    const budget =
      req.reasoningEffort === "low"
        ? 2048
        : req.reasoningEffort === "high" || req.reasoningEffort === "xhigh"
        ? 16000
        : 8192;
    body.thinking = { type: "enabled", budget_tokens: budget };
    if (body.max_tokens <= budget) body.max_tokens = budget + 4096;
  } else if (req.temperature !== undefined) {
    body.temperature = req.temperature;
  }

  if (req.tools.length > 0) {
    body.tools = req.tools.map((t) => ({
      name: t.name,
      description: t.description || "",
      input_schema: t.parameters || { type: "object", properties: {} }
    }));
  }

  return body;
}

function resolveAnthropicUrl(provider: ProviderChannel): {
  url: string;
  headers: Record<string, string>;
} {
  const base = provider.base_url.replace(/\/+$/, "");
  const url = base.endsWith("/v1") ? `${base}/messages` : `${base}/v1/messages`;
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "anthropic-version": "2023-06-01"
  };
  if (provider.auth_mode === "oauth_bearer") {
    headers["Authorization"] = `Bearer ${provider.api_key}`;
  } else {
    headers["x-api-key"] = provider.api_key;
  }
  return { url, headers };
}

export async function callAnthropicNonStream(
  provider: ProviderChannel,
  req: CanonicalRequest,
  upstreamModel: string,
  opts: EgressCallOptions = {}
): Promise<{ status: number; response?: CanonicalResponse; errorText?: string }> {
  const { url, headers } = resolveAnthropicUrl(provider);
  const res = await fetch(url, {
    method: "POST",
    headers,
    body: JSON.stringify(buildAnthropicBody(req, upstreamModel, false)),
    signal: opts.signal
  });
  opts.onHeadersReceived?.();

  if (!res.ok) {
    return { status: res.status, errorText: await res.text() };
  }

  const data: any = await res.json();
  let text = "";
  let reasoningText = "";
  const toolCalls: CanonicalToolCall[] = [];

  for (const block of data.content || []) {
    if (block.type === "thinking" && block.thinking) {
      reasoningText += block.thinking;
    } else if (block.type === "text" && block.text) {
      text += block.text;
    } else if (block.type === "tool_use") {
      toolCalls.push({
        id: block.id || `call_${crypto.randomBytes(6).toString("hex")}`,
        name: block.name,
        argumentsJson: JSON.stringify(block.input ?? {}),
        isCustomFreeform: req.customToolNames?.has(block.name)
      });
    }
  }

  return {
    status: 200,
    response: {
      id: data.id || `resp_${crypto.randomBytes(8).toString("hex")}`,
      model: req.model,
      text,
      reasoningText: reasoningText || undefined,
      toolCalls,
      finishReason:
        toolCalls.length > 0 || data.stop_reason === "tool_use"
          ? "tool_calls"
          : data.stop_reason === "max_tokens"
          ? "length"
          : "stop",
      usage: data.usage ? normalizeAnthropicUsage(data.usage) : emptyUsage(true)
    }
  };
}

export async function callAnthropicStream(
  provider: ProviderChannel,
  req: CanonicalRequest,
  upstreamModel: string,
  onEvent: (ev: CanonicalStreamEvent) => void,
  opts: EgressCallOptions = {}
): Promise<{ status: number; errorText?: string }> {
  const { url, headers } = resolveAnthropicUrl(provider);
  const res = await fetch(url, {
    method: "POST",
    headers,
    body: JSON.stringify(buildAnthropicBody(req, upstreamModel, true)),
    signal: opts.signal
  });
  opts.onHeadersReceived?.();

  if (!res.ok || !res.body) {
    return { status: res.status, errorText: await res.text() };
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let startUsage: any = {};
  const toolBlocks = new Map<
    number,
    { id: string; name: string; json: string; isCustom: boolean }
  >();
  let finishReason: "stop" | "tool_calls" | "length" | "error" = "stop";

  try {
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

        let ev: any;
        try {
          ev = JSON.parse(payload);
        } catch {
          continue;
        }

        if (ev.type === "message_start" && ev.message?.usage) {
          startUsage = ev.message.usage;
        } else if (
          ev.type === "content_block_start" &&
          ev.content_block?.type === "tool_use"
        ) {
          const id =
            ev.content_block.id || `call_${crypto.randomBytes(6).toString("hex")}`;
          const name = ev.content_block.name;
          const isCustom = Boolean(req.customToolNames?.has(name));
          toolBlocks.set(Number(ev.index ?? 0), { id, name, json: "", isCustom });
          if (!isCustom) {
            onEvent({
              type: "tool_call_start",
              id,
              name,
              isCustomFreeform: false
            });
          }
        } else if (ev.type === "content_block_delta") {
          const d = ev.delta || {};
          if (d.type === "thinking_delta" && d.thinking) {
            onEvent({ type: "thinking_delta", delta: d.thinking });
          } else if (d.type === "text_delta" && d.text) {
            onEvent({ type: "text_delta", delta: d.text });
          } else if (
            d.type === "input_json_delta" &&
            typeof d.partial_json === "string"
          ) {
            const tb = toolBlocks.get(Number(ev.index ?? 0));
            if (tb) {
              tb.json += d.partial_json;
              if (!tb.isCustom) {
                onEvent({
                  type: "tool_call_delta",
                  id: tb.id,
                  delta: d.partial_json,
                  isCustomFreeform: false
                });
              }
            }
          }
        } else if (ev.type === "content_block_stop") {
          const tb = toolBlocks.get(Number(ev.index ?? 0));
          if (tb) {
            finishReason = "tool_calls";
            onEvent({
              type: tb.isCustom ? "tool_call" : "tool_call_done",
              call: {
                id: tb.id,
                name: tb.name,
                argumentsJson: tb.json || "{}",
                isCustomFreeform: tb.isCustom
              }
            });
            toolBlocks.delete(Number(ev.index ?? 0));
          }
        } else if (ev.type === "message_delta") {
          if (ev.delta?.stop_reason === "max_tokens") finishReason = "length";
          if (ev.delta?.stop_reason === "tool_use") finishReason = "tool_calls";
          if (ev.usage) {
            onEvent({
              type: "usage",
              usage: normalizeAnthropicUsage({ ...startUsage, ...ev.usage })
            });
          }
        }
      }
    }
  } finally {
    reader.releaseLock();
  }

  onEvent({ type: "done", finishReason });
  return { status: 200 };
}

// ============================================================================
// 3. OpenAI Responses (/v1/responses) Egress Adapter
// ============================================================================

export function buildOpenAIResponsesBody(
  req: CanonicalRequest,
  upstreamModel: string,
  stream: boolean
): Record<string, any> {
  const input: any[] = [];
  for (const m of req.messages) {
    if (m.role === "system") continue;
    if (m.role === "user") {
      if (m.images && m.images.length > 0) {
        const content: any[] = [];
        if (m.text) content.push({ type: "input_text", text: m.text });
        for (const img of m.images) {
          const imageUrl = img.base64Data
            ? `data:${img.mimeType};base64,${img.base64Data}`
            : img.url;
          if (imageUrl) content.push({ type: "input_image", image_url: imageUrl });
        }
        input.push({ role: "user", content });
      } else {
        input.push({ role: "user", content: m.text || "" });
      }
    } else if (m.role === "assistant") {
      if (m.text) input.push({ role: "assistant", content: m.text });
      if (m.toolCalls) {
        for (const tc of m.toolCalls) {
          input.push({
            type: "function_call",
            call_id: tc.id,
            name: tc.name,
            arguments: tc.argumentsJson || "{}"
          });
        }
      }
    } else if (m.role === "tool") {
      input.push({
        type: "function_call_output",
        call_id: m.toolCallId || "call_unknown",
        output: m.text || ""
      });
    }
  }

  const body: Record<string, any> = {
    model: upstreamModel,
    input,
    stream
  };
  if (req.systemPrompt) body.instructions = req.systemPrompt;
  if (req.maxOutputTokens) body.max_output_tokens = req.maxOutputTokens;
  if (req.temperature !== undefined) body.temperature = req.temperature;
  if (req.reasoningEffort && req.reasoningEffort !== "none") {
    body.reasoning = { effort: req.reasoningEffort };
  }
  if (req.tools.length > 0) {
    body.tools = req.tools.map((t) => ({
      type: "function",
      name: t.name,
      description: t.description || "",
      parameters: t.parameters || { type: "object", properties: {} }
    }));
  }
  return body;
}

import { extractOpenAIJwtClaims } from "../oauthManager";

export function prepareOpenAIResponsesEndpoint(
  provider: ProviderChannel,
  body: Record<string, any>
): { url: string; headers: Record<string, string>; body: Record<string, any> } {
  const base = provider.base_url.replace(/\/+$/, "");
  const isChatGptCodexBackend = base.includes("chatgpt.com/backend-api/codex");
  const url = isChatGptCodexBackend
    ? base.endsWith("/responses")
      ? base
      : `${base}/responses`
    : base.endsWith("/v1")
    ? `${base}/responses`
    : `${base}/v1/responses`;

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${provider.api_key}`
  };

  const outBody = { ...body };
  if (isChatGptCodexBackend) {
    headers["originator"] = "codex_cli_rs";
    headers["User-Agent"] = "codex_cli_rs/0.155.0";
    const acctId =
      provider.model_map?.__chatgpt_account_id ||
      extractOpenAIJwtClaims(provider.api_key).accountId;
    if (acctId) {
      headers["ChatGPT-Account-Id"] = acctId;
    }
    outBody.store = false;
    if (!outBody.instructions) {
      outBody.instructions = "You are a helpful coding assistant.";
    }
  }
  return { url, headers, body: outBody };
}

export async function callOpenAIResponsesNonStream(
  provider: ProviderChannel,
  req: CanonicalRequest,
  upstreamModel: string,
  opts: EgressCallOptions = {}
): Promise<{ status: number; response?: CanonicalResponse; errorText?: string }> {
  const prepared = prepareOpenAIResponsesEndpoint(
    provider,
    buildOpenAIResponsesBody(req, upstreamModel, false)
  );
  const res = await fetch(prepared.url, {
    method: "POST",
    headers: prepared.headers,
    body: JSON.stringify(prepared.body),
    signal: opts.signal
  });
  opts.onHeadersReceived?.();

  if (!res.ok) {
    return { status: res.status, errorText: await res.text() };
  }

  const data: any = await res.json();
  let text = "";
  const toolCalls: CanonicalToolCall[] = [];

  for (const item of data.output || []) {
    if (item.type === "message" && Array.isArray(item.content)) {
      for (const c of item.content) {
        if (typeof c.text === "string") text += c.text;
      }
    } else if (item.type === "function_call") {
      toolCalls.push({
        id: item.call_id || item.id || `call_${crypto.randomBytes(6).toString("hex")}`,
        name: item.name,
        argumentsJson:
          typeof item.arguments === "string"
            ? item.arguments
            : JSON.stringify(item.arguments ?? {}),
        isCustomFreeform: req.customToolNames?.has(item.name)
      });
    }
  }

  return {
    status: 200,
    response: {
      id: data.id || `resp_${crypto.randomBytes(8).toString("hex")}`,
      model: req.model,
      text,
      toolCalls,
      finishReason: toolCalls.length > 0 ? "tool_calls" : "stop",
      usage: data.usage ? normalizeOpenAIUsage(data.usage) : emptyUsage(true)
    }
  };
}

export async function callOpenAIResponsesStream(
  provider: ProviderChannel,
  req: CanonicalRequest,
  upstreamModel: string,
  onEvent: (ev: CanonicalStreamEvent) => void,
  opts: EgressCallOptions = {}
): Promise<{ status: number; errorText?: string }> {
  const prepared = prepareOpenAIResponsesEndpoint(
    provider,
    buildOpenAIResponsesBody(req, upstreamModel, true)
  );
  const res = await fetch(prepared.url, {
    method: "POST",
    headers: prepared.headers,
    body: JSON.stringify(prepared.body),
    signal: opts.signal
  });
  opts.onHeadersReceived?.();

  if (!res.ok || !res.body) {
    return { status: res.status, errorText: await res.text() };
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let sawToolCall = false;

  try {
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

        let ev: any;
        try {
          ev = JSON.parse(payload);
        } catch {
          continue;
        }

        if (ev.type === "response.output_text.delta" && ev.delta) {
          onEvent({ type: "text_delta", delta: ev.delta });
        } else if (
          ev.type === "response.output_item.done" &&
          ev.item?.type === "function_call"
        ) {
          sawToolCall = true;
          onEvent({
            type: "tool_call",
            call: {
              id:
                ev.item.call_id ||
                ev.item.id ||
                `call_${crypto.randomBytes(6).toString("hex")}`,
              name: ev.item.name,
              argumentsJson:
                typeof ev.item.arguments === "string"
                  ? ev.item.arguments
                  : JSON.stringify(ev.item.arguments ?? {}),
              isCustomFreeform: req.customToolNames?.has(ev.item.name)
            }
          });
        } else if (ev.type === "response.completed" && ev.response?.usage) {
          onEvent({ type: "usage", usage: normalizeOpenAIUsage(ev.response.usage) });
        }
      }
    }
  } finally {
    reader.releaseLock();
  }

  onEvent({ type: "done", finishReason: sawToolCall ? "tool_calls" : "stop" });
  return { status: 200 };
}
