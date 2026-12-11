import crypto from "crypto";
import { ServerResponse } from "http";
import {
  CanonicalMessage,
  CanonicalRequest,
  CanonicalResponse,
  CanonicalStreamEvent,
  CanonicalToolDef,
  NormalizedUsage
} from "../types";

export function parseChatRequest(body: any): CanonicalRequest {
  const model = String(body.model || "");
  const systemParts: string[] = [];
  const messages: CanonicalMessage[] = [];

  if (Array.isArray(body.messages)) {
    for (const m of body.messages) {
      if (!m || typeof m !== "object") continue;
      const text =
        typeof m.content === "string"
          ? m.content
          : Array.isArray(m.content)
          ? m.content.map((p: any) => p.text || "").join("\n")
          : "";

      if (m.role === "system" || m.role === "developer") {
        if (text) systemParts.push(text);
      } else if (m.role === "tool") {
        messages.push({
          role: "tool",
          toolCallId: m.tool_call_id,
          toolName: m.name,
          text
        });
      } else if (m.role === "assistant") {
        messages.push({
          role: "assistant",
          text: text || undefined,
          toolCalls: Array.isArray(m.tool_calls)
            ? m.tool_calls.map((tc: any) => ({
                id: tc.id || `call_${crypto.randomBytes(6).toString("hex")}`,
                name: tc.function?.name || tc.name,
                argumentsJson:
                  typeof tc.function?.arguments === "string"
                    ? tc.function.arguments
                    : JSON.stringify(tc.function?.arguments ?? {})
              }))
            : undefined
        });
      } else {
        messages.push({ role: "user", text });
      }
    }
  }

  const tools: CanonicalToolDef[] = [];
  if (Array.isArray(body.tools)) {
    for (const t of body.tools) {
      if (t?.type === "function" && t.function?.name) {
        tools.push({
          name: t.function.name,
          description: t.function.description,
          parameters: t.function.parameters || { type: "object", properties: {} }
        });
      }
    }
  }

  return {
    model,
    systemPrompt: systemParts.length > 0 ? systemParts.join("\n\n") : undefined,
    messages,
    tools,
    stream: Boolean(body.stream),
    temperature: typeof body.temperature === "number" ? body.temperature : undefined,
    maxOutputTokens:
      typeof body.max_completion_tokens === "number"
        ? body.max_completion_tokens
        : typeof body.max_tokens === "number"
        ? body.max_tokens
        : undefined,
    reasoningEffort: body.reasoning_effort
  };
}

function toChatUsage(u: NormalizedUsage) {
  return {
    prompt_tokens: u.input_total,
    prompt_tokens_details: {
      cached_tokens: u.cache_read_tokens
    },
    completion_tokens: u.output_tokens + u.reasoning_tokens,
    completion_tokens_details: {
      reasoning_tokens: u.reasoning_tokens
    },
    total_tokens: u.total_tokens
  };
}

export function formatChatNonStream(resp: CanonicalResponse): Record<string, any> {
  return {
    id: `chatcmpl-${crypto.randomBytes(10).toString("hex")}`,
    object: "chat.completion",
    created: Math.floor(Date.now() / 1000),
    model: resp.model,
    choices: [
      {
        index: 0,
        message: {
          role: "assistant",
          content: resp.text || null,
          tool_calls:
            resp.toolCalls.length > 0
              ? resp.toolCalls.map((tc) => ({
                  id: tc.id,
                  type: "function",
                  function: {
                    name: tc.name,
                    arguments: tc.argumentsJson
                  }
                }))
              : undefined
        },
        finish_reason: resp.finishReason
      }
    ],
    usage: toChatUsage(resp.usage)
  };
}

export function createChatStreamWriter(res: ServerResponse, model: string) {
  const id = `chatcmpl-${crypto.randomBytes(10).toString("hex")}`;
  const created = Math.floor(Date.now() / 1000);
  let started = false;
  let toolIndex = 0;
  let latestUsage: NormalizedUsage | null = null;

  const ensureStarted = () => {
    if (started) return;
    started = true;
    if (!res.headersSent) {
      res.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive"
      });
    }
  };

  const sendChunk = (payload: Record<string, any>) => {
    res.write(`data: ${JSON.stringify(payload)}\n\n`);
  };

  return {
    handleEvent(ev: CanonicalStreamEvent) {
      ensureStarted();

      if (ev.type === "text_delta") {
        sendChunk({
          id,
          object: "chat.completion.chunk",
          created,
          model,
          choices: [{ index: 0, delta: { content: ev.delta }, finish_reason: null }]
        });
      } else if (ev.type === "tool_call_start") {
        const idx = toolIndex++;
        (res as any).__chatToolMap = (res as any).__chatToolMap || new Map();
        (res as any).__chatToolMap.set(ev.id, idx);
        sendChunk({
          id, object: "chat.completion.chunk", created, model,
          choices: [{ index: 0, delta: { tool_calls: [{ index: idx, id: ev.id, type: "function", function: { name: ev.name, arguments: "" } }] }, finish_reason: null }]
        });
      } else if (ev.type === "tool_call_delta") {
        const idx = (res as any).__chatToolMap?.get(ev.id);
        if (idx !== undefined) {
          sendChunk({
            id, object: "chat.completion.chunk", created, model,
            choices: [{ index: 0, delta: { tool_calls: [{ index: idx, function: { arguments: ev.delta } }] }, finish_reason: null }]
          });
        }
      } else if (ev.type === "tool_call_done") {
        (res as any).__chatToolMap?.delete(ev.call.id);
      } else if (ev.type === "tool_call") {
        const idx = toolIndex++;
        sendChunk({
          id,
          object: "chat.completion.chunk",
          created,
          model,
          choices: [
            {
              index: 0,
              delta: {
                tool_calls: [
                  {
                    index: idx,
                    id: ev.call.id,
                    type: "function",
                    function: {
                      name: ev.call.name,
                      arguments: ev.call.argumentsJson
                    }
                  }
                ]
              },
              finish_reason: null
            }
          ]
        });
      } else if (ev.type === "usage") {
        latestUsage = ev.usage;
      } else if (ev.type === "done") {
        sendChunk({
          id,
          object: "chat.completion.chunk",
          created,
          model,
          choices: [{ index: 0, delta: {}, finish_reason: ev.finishReason }],
          usage: latestUsage ? toChatUsage(latestUsage) : undefined
        });
        res.write("data: [DONE]\n\n");
        res.end();
      }
    }
  };
}
