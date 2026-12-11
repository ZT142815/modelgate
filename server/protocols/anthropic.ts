import crypto from "crypto";
import { ServerResponse } from "http";
import {
  CanonicalImagePart,
  CanonicalMessage,
  CanonicalRequest,
  CanonicalResponse,
  CanonicalStreamEvent,
  CanonicalToolCall,
  CanonicalToolDef,
  NormalizedUsage
} from "../types";

export function parseAnthropicRequest(body: any): CanonicalRequest {
  const model = String(body.model || "");
  let systemPrompt: string | undefined;

  if (typeof body.system === "string") {
    systemPrompt = body.system;
  } else if (Array.isArray(body.system)) {
    systemPrompt = body.system
      .map((b: any) => (typeof b?.text === "string" ? b.text : ""))
      .filter(Boolean)
      .join("\n\n");
  }

  const messages: CanonicalMessage[] = [];
  if (Array.isArray(body.messages)) {
    for (const m of body.messages) {
      if (!m || typeof m !== "object") continue;
      if (typeof m.content === "string") {
        messages.push({
          role: m.role === "assistant" ? "assistant" : "user",
          text: m.content
        });
        continue;
      }
      if (!Array.isArray(m.content)) continue;

      if (m.role === "assistant") {
        const textParts: string[] = [];
        const toolCalls: CanonicalToolCall[] = [];
        for (const block of m.content) {
          if (block.type === "text" && typeof block.text === "string") {
            textParts.push(block.text);
          } else if (block.type === "tool_use") {
            toolCalls.push({
              id: block.id || `toolu_${crypto.randomBytes(6).toString("hex")}`,
              name: block.name,
              argumentsJson: JSON.stringify(block.input ?? {})
            });
          }
        }
        messages.push({
          role: "assistant",
          text: textParts.join("\n") || undefined,
          toolCalls: toolCalls.length > 0 ? toolCalls : undefined
        });
      } else {
        const userTextParts: string[] = [];
        const userImages: CanonicalImagePart[] = [];
        for (const block of m.content) {
          if (block.type === "text" && typeof block.text === "string") {
            userTextParts.push(block.text);
          } else if (block.type === "image" && block.source) {
            if (block.source.type === "base64" && block.source.data) {
              userImages.push({
                mimeType: block.source.media_type || "image/png",
                base64Data: block.source.data
              });
            } else if (block.source.type === "url" && block.source.url) {
              userImages.push({
                mimeType: "image/png",
                url: block.source.url
              });
            }
          } else if (block.type === "tool_result") {
            const txt =
              typeof block.content === "string"
                ? block.content
                : Array.isArray(block.content)
                ? block.content.map((c: any) => c.text || "").join("\n")
                : JSON.stringify(block.content ?? "");
            messages.push({
              role: "tool",
              toolCallId: block.tool_use_id,
              text: txt,
              isError: Boolean(block.is_error)
            });
          }
        }
        if (userTextParts.length > 0 || userImages.length > 0) {
          messages.push({
            role: "user",
            text: userTextParts.join("\n"),
            images: userImages.length > 0 ? userImages : undefined
          });
        }
      }
    }
  }

  const tools: CanonicalToolDef[] = [];
  if (Array.isArray(body.tools)) {
    for (const t of body.tools) {
      if (t && t.name) {
        tools.push({
          name: t.name,
          description: t.description,
          parameters: t.input_schema || { type: "object", properties: {} }
        });
      }
    }
  }

  let reasoningEffort: CanonicalRequest["reasoningEffort"];
  if (body.thinking?.type === "enabled") {
    const budget = Number(body.thinking.budget_tokens || 8192);
    reasoningEffort = budget <= 2048 ? "low" : budget <= 10000 ? "medium" : "high";
  }

  return {
    model,
    systemPrompt,
    messages,
    tools,
    stream: Boolean(body.stream),
    temperature: typeof body.temperature === "number" ? body.temperature : undefined,
    maxOutputTokens: typeof body.max_tokens === "number" ? body.max_tokens : undefined,
    reasoningEffort
  };
}

function toAnthropicUsage(u: NormalizedUsage) {
  return {
    input_tokens: u.input_non_cached,
    cache_creation_input_tokens: u.cache_write_tokens,
    cache_read_input_tokens: u.cache_read_tokens,
    output_tokens: u.output_tokens + u.reasoning_tokens
  };
}

export function formatAnthropicNonStream(resp: CanonicalResponse): Record<string, any> {
  const content: any[] = [];
  if (resp.reasoningText) {
    content.push({ type: "thinking", thinking: resp.reasoningText });
  }
  if (resp.text) {
    content.push({ type: "text", text: resp.text });
  }
  for (const tc of resp.toolCalls) {
    let parsed: any = {};
    try {
      parsed = JSON.parse(tc.argumentsJson || "{}");
    } catch {
      parsed = { raw: tc.argumentsJson };
    }
    content.push({
      type: "tool_use",
      id: tc.id,
      name: tc.name,
      input: parsed
    });
  }

  const stopReason =
    resp.finishReason === "tool_calls"
      ? "tool_use"
      : resp.finishReason === "length"
      ? "max_tokens"
      : "end_turn";

  return {
    id: `msg_${crypto.randomBytes(10).toString("hex")}`,
    type: "message",
    role: "assistant",
    model: resp.model,
    content,
    stop_reason: stopReason,
    stop_sequence: null,
    usage: toAnthropicUsage(resp.usage)
  };
}

export function createAnthropicStreamWriter(res: ServerResponse, model: string) {
  const msgId = `msg_${crypto.randomBytes(10).toString("hex")}`;
  let started = false;
  let blockIndex = 0;
  let activeBlockType: "text" | "thinking" | null = null;
  let latestUsage: NormalizedUsage | null = null;

  const writeSse = (event: string, data: Record<string, any>) => {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };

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
    writeSse("message_start", {
      type: "message_start",
      message: {
        id: msgId,
        type: "message",
        role: "assistant",
        model,
        content: [],
        stop_reason: null,
        stop_sequence: null,
        usage: {
          input_tokens: 0,
          cache_creation_input_tokens: 0,
          cache_read_input_tokens: 0,
          output_tokens: 0
        }
      }
    });
  };

  const closeActiveBlock = () => {
    if (!activeBlockType) return;
    writeSse("content_block_stop", {
      type: "content_block_stop",
      index: blockIndex
    });
    blockIndex++;
    activeBlockType = null;
  };

  return {
    handleEvent(ev: CanonicalStreamEvent) {
      ensureStarted();

      if (ev.type === "thinking_delta") {
        if (activeBlockType !== "thinking") {
          closeActiveBlock();
          activeBlockType = "thinking";
          writeSse("content_block_start", {
            type: "content_block_start",
            index: blockIndex,
            content_block: { type: "thinking", thinking: "" }
          });
        }
        writeSse("content_block_delta", {
          type: "content_block_delta",
          index: blockIndex,
          delta: { type: "thinking_delta", thinking: ev.delta }
        });
      } else if (ev.type === "text_delta") {
        if (activeBlockType !== "text") {
          closeActiveBlock();
          activeBlockType = "text";
          writeSse("content_block_start", {
            type: "content_block_start",
            index: blockIndex,
            content_block: { type: "text", text: "" }
          });
        }
        writeSse("content_block_delta", {
          type: "content_block_delta",
          index: blockIndex,
          delta: { type: "text_delta", text: ev.delta }
        });
      } else if (ev.type === "tool_call_start") {
        closeActiveBlock();
        const idx = blockIndex++;
        (res as any).__antToolMap = (res as any).__antToolMap || new Map();
        (res as any).__antToolMap.set(ev.id, idx);
        writeSse("content_block_start", {
          type: "content_block_start",
          index: idx,
          content_block: { type: "tool_use", id: ev.id, name: ev.name, input: {} }
        });
      } else if (ev.type === "tool_call_delta") {
        const idx = (res as any).__antToolMap?.get(ev.id);
        if (idx !== undefined) {
          writeSse("content_block_delta", {
            type: "content_block_delta",
            index: idx,
            delta: { type: "input_json_delta", partial_json: ev.delta }
          });
        }
      } else if (ev.type === "tool_call_done") {
        const idx = (res as any).__antToolMap?.get(ev.call.id);
        if (idx !== undefined) {
          writeSse("content_block_stop", { type: "content_block_stop", index: idx });
          (res as any).__antToolMap.delete(ev.call.id);
        }
      } else if (ev.type === "tool_call") {
        closeActiveBlock();
        const idx = blockIndex++;
        writeSse("content_block_start", {
          type: "content_block_start",
          index: idx,
          content_block: {
            type: "tool_use",
            id: ev.call.id,
            name: ev.call.name,
            input: {}
          }
        });
        writeSse("content_block_delta", {
          type: "content_block_delta",
          index: idx,
          delta: { type: "input_json_delta", partial_json: ev.call.argumentsJson }
        });
        writeSse("content_block_stop", {
          type: "content_block_stop",
          index: idx
        });
      } else if (ev.type === "usage") {
        latestUsage = ev.usage;
      } else if (ev.type === "done") {
        closeActiveBlock();
        const stopReason =
          ev.finishReason === "tool_calls"
            ? "tool_use"
            : ev.finishReason === "length"
            ? "max_tokens"
            : "end_turn";
        writeSse("message_delta", {
          type: "message_delta",
          delta: { stop_reason: stopReason, stop_sequence: null },
          usage: latestUsage
            ? toAnthropicUsage(latestUsage)
            : { output_tokens: 0 }
        });
        writeSse("message_stop", { type: "message_stop" });
        res.end();
      }
    }
  };
}
