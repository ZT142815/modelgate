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

function parseDataUriOrUrl(rawUrl: string): CanonicalImagePart | null {
  if (!rawUrl) return null;
  const m = rawUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
  if (m) {
    return { mimeType: m[1], base64Data: m[2] };
  }
  return { mimeType: "image/png", url: rawUrl };
}

export function parseResponsesRequest(body: any): CanonicalRequest {
  const model = String(body.model || "");
  const systemParts: string[] = [];
  if (typeof body.instructions === "string" && body.instructions.trim()) {
    systemParts.push(body.instructions.trim());
  }

  const customToolNames = new Set<string>();
  const tools: CanonicalToolDef[] = [];
  if (Array.isArray(body.tools)) {
    for (const t of body.tools) {
      if (!t || typeof t !== "object") continue;
      if (t.type === "function") {
        const fn = t.function || t;
        if (fn.name) {
          tools.push({
            name: fn.name,
            description: fn.description,
            parameters: fn.parameters || { type: "object", properties: {} }
          });
        }
      } else if (t.type === "custom" && t.name) {
        customToolNames.add(t.name);
        tools.push({
          name: t.name,
          description:
            t.description ||
            `Custom freeform tool '${t.name}'. Pass the exact raw payload string in the 'input' property.`,
          isCustomFreeform: true,
          parameters: {
            type: "object",
            properties: {
              input: {
                type: "string",
                description: "Exact raw freeform input string for this custom tool"
              }
            },
            required: ["input"]
          }
        });
      }
    }
  }

  const messages: CanonicalMessage[] = [];
  const input = body.input;

  if (typeof input === "string") {
    messages.push({ role: "user", text: input });
  } else if (Array.isArray(input)) {
    for (const item of input) {
      if (!item || typeof item !== "object") continue;

      if (item.type === "function_call" || item.type === "custom_tool_call") {
        const isCustom = item.type === "custom_tool_call";
        if (isCustom && item.name) customToolNames.add(item.name);

        const argsJson = isCustom
          ? JSON.stringify({ input: typeof item.input === "string" ? item.input : String(item.input ?? "") })
          : typeof item.arguments === "string"
          ? item.arguments
          : JSON.stringify(item.arguments ?? {});

        const call: CanonicalToolCall = {
          id: item.call_id || item.id || `call_${crypto.randomBytes(6).toString("hex")}`,
          name: item.name,
          argumentsJson: argsJson,
          isCustomFreeform: isCustom
        };
        const prev = messages[messages.length - 1];
        if (prev && prev.role === "assistant") {
          prev.toolCalls = [...(prev.toolCalls || []), call];
        } else {
          messages.push({ role: "assistant", toolCalls: [call] });
        }
        continue;
      }

      if (item.type === "function_call_output" || item.type === "custom_tool_call_output") {
        const outText =
          typeof item.output === "string"
            ? item.output
            : JSON.stringify(item.output ?? "");
        messages.push({
          role: "tool",
          toolCallId: item.call_id,
          text: outText
        });
        continue;
      }

      const role = item.role;
      const { text, images } = extractContentAndImages(item.content);
      if (role === "system" || role === "developer") {
        if (text) systemParts.push(text);
      } else if (role === "user") {
        messages.push({
          role: "user",
          text,
          images: images.length > 0 ? images : undefined
        });
      } else if (role === "assistant") {
        messages.push({ role: "assistant", text });
      }
    }
  }

  return {
    model,
    systemPrompt: systemParts.length > 0 ? systemParts.join("\n\n") : undefined,
    messages,
    tools,
    customToolNames,
    stream: Boolean(body.stream),
    temperature: typeof body.temperature === "number" ? body.temperature : undefined,
    maxOutputTokens:
      typeof body.max_output_tokens === "number" ? body.max_output_tokens : undefined,
    reasoningEffort: body.reasoning?.effort
  };
}

function extractContentAndImages(content: any): {
  text: string;
  images: CanonicalImagePart[];
} {
  if (typeof content === "string") return { text: content, images: [] };
  if (!Array.isArray(content)) return { text: "", images: [] };

  const texts: string[] = [];
  const images: CanonicalImagePart[] = [];

  for (const part of content) {
    if (typeof part === "string") {
      texts.push(part);
    } else if (part && typeof part === "object") {
      if (typeof part.text === "string") {
        texts.push(part.text);
      } else if (part.type === "input_image" || part.type === "image_url") {
        const rawUrl =
          typeof part.image_url === "string"
            ? part.image_url
            : part.image_url?.url || part.url || "";
        const img = parseDataUriOrUrl(rawUrl);
        if (img) images.push(img);
      }
    }
  }

  return { text: texts.filter(Boolean).join("\n"), images };
}

function unwrapCustomToolInput(argumentsJson: string): string {
  try {
    const parsed = JSON.parse(argumentsJson || "{}");
    if (typeof parsed === "string") return parsed;
    if (parsed && typeof parsed.input === "string") return parsed.input;
    if (parsed && typeof parsed.patch === "string") return parsed.patch;
    return argumentsJson;
  } catch {
    return argumentsJson;
  }
}

function toResponsesUsage(u: NormalizedUsage) {
  return {
    input_tokens: u.input_total,
    input_tokens_details: {
      cached_tokens: u.cache_read_tokens
    },
    output_tokens: u.output_tokens + u.reasoning_tokens,
    output_tokens_details: {
      reasoning_tokens: u.reasoning_tokens
    },
    total_tokens: u.total_tokens
  };
}

export function formatResponsesNonStream(
  resp: CanonicalResponse,
  customToolNames?: Set<string>
): Record<string, any> {
  const output: any[] = [];
  if (resp.text) {
    output.push({
      id: `msg_${crypto.randomBytes(8).toString("hex")}`,
      type: "message",
      status: "completed",
      role: "assistant",
      content: [
        {
          type: "output_text",
          text: resp.text,
          annotations: []
        }
      ]
    });
  }

  for (const tc of resp.toolCalls) {
    const isCustom = Boolean(tc.isCustomFreeform || customToolNames?.has(tc.name));
    if (isCustom) {
      output.push({
        id: `ctc_${crypto.randomBytes(8).toString("hex")}`,
        type: "custom_tool_call",
        status: "completed",
        call_id: tc.id,
        name: tc.name,
        input: unwrapCustomToolInput(tc.argumentsJson)
      });
    } else {
      output.push({
        id: `fc_${crypto.randomBytes(8).toString("hex")}`,
        type: "function_call",
        status: "completed",
        call_id: tc.id,
        name: tc.name,
        arguments: tc.argumentsJson
      });
    }
  }

  return {
    id: resp.id,
    object: "response",
    created_at: Math.floor(Date.now() / 1000),
    status: "completed",
    model: resp.model,
    output,
    usage: toResponsesUsage(resp.usage)
  };
}

export function createResponsesStreamWriter(
  res: ServerResponse,
  model: string,
  customToolNames?: Set<string>
) {
  const responseId = `resp_${crypto.randomBytes(10).toString("hex")}`;
  const msgItemId = `msg_${crypto.randomBytes(8).toString("hex")}`;
  let started = false;
  let msgOpened = false;
  let outputIndex = 0;
  let fullText = "";
  const outputItems: any[] = [];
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
    writeSse("response.created", {
      type: "response.created",
      response: {
        id: responseId,
        object: "response",
        created_at: Math.floor(Date.now() / 1000),
        status: "in_progress",
        model,
        output: []
      }
    });
  };

  const closeMsgIfOpen = () => {
    if (!msgOpened) return;
    msgOpened = false;
    writeSse("response.output_text.done", {
      type: "response.output_text.done",
      item_id: msgItemId,
      output_index: outputIndex,
      content_index: 0,
      text: fullText
    });
    const item = {
      id: msgItemId,
      type: "message",
      status: "completed",
      role: "assistant",
      content: [{ type: "output_text", text: fullText, annotations: [] }]
    };
    writeSse("response.output_item.done", {
      type: "response.output_item.done",
      output_index: outputIndex,
      item
    });
    outputItems.push(item);
    outputIndex++;
  };

  return {
    handleEvent(ev: CanonicalStreamEvent) {
      ensureStarted();

      if (ev.type === "text_delta") {
        if (!msgOpened) {
          msgOpened = true;
          writeSse("response.output_item.added", {
            type: "response.output_item.added",
            output_index: outputIndex,
            item: {
              id: msgItemId,
              type: "message",
              status: "in_progress",
              role: "assistant",
              content: [{ type: "output_text", text: "", annotations: [] }]
            }
          });
        }
        fullText += ev.delta;
        writeSse("response.output_text.delta", {
          type: "response.output_text.delta",
          item_id: msgItemId,
          output_index: outputIndex,
          content_index: 0,
          delta: ev.delta
        });
      } else if (ev.type === "tool_call_start") {
        closeMsgIfOpen();
        const fcItemId = `fc_${ev.id}`;
        const idx = outputIndex;
        (res as any).__activeFcMap = (res as any).__activeFcMap || new Map();
        (res as any).__activeFcMap.set(ev.id, { fcItemId, idx, name: ev.name });
        outputIndex++;
        writeSse("response.output_item.added", {
          type: "response.output_item.added",
          output_index: idx,
          item: {
            id: fcItemId,
            type: "function_call",
            status: "in_progress",
            call_id: ev.id,
            name: ev.name,
            arguments: ""
          }
        });
      } else if (ev.type === "tool_call_delta") {
        const meta = (res as any).__activeFcMap?.get(ev.id);
        if (meta) {
          writeSse("response.function_call_arguments.delta", {
            type: "response.function_call_arguments.delta",
            item_id: meta.fcItemId,
            output_index: meta.idx,
            delta: ev.delta
          });
        }
      } else if (ev.type === "tool_call_done") {
        const meta = (res as any).__activeFcMap?.get(ev.call.id);
        if (meta) {
          writeSse("response.function_call_arguments.done", {
            type: "response.function_call_arguments.done",
            item_id: meta.fcItemId,
            output_index: meta.idx,
            arguments: ev.call.argumentsJson
          });
          const item = {
            id: meta.fcItemId,
            type: "function_call",
            status: "completed",
            call_id: ev.call.id,
            name: ev.call.name,
            arguments: ev.call.argumentsJson
          };
          writeSse("response.output_item.done", {
            type: "response.output_item.done",
            output_index: meta.idx,
            item
          });
          outputItems.push(item);
          (res as any).__activeFcMap.delete(ev.call.id);
        }
      } else if (ev.type === "tool_call") {
        closeMsgIfOpen();
        const isCustom = Boolean(
          ev.call.isCustomFreeform || customToolNames?.has(ev.call.name)
        );
        const idx = outputIndex++;

        if (isCustom) {
          const ctcId = `ctc_${crypto.randomBytes(8).toString("hex")}`;
          const rawInput = unwrapCustomToolInput(ev.call.argumentsJson);
          writeSse("response.output_item.added", {
            type: "response.output_item.added",
            output_index: idx,
            item: {
              id: ctcId,
              type: "custom_tool_call",
              status: "in_progress",
              call_id: ev.call.id,
              name: ev.call.name,
              input: ""
            }
          });
          writeSse("response.custom_tool_call_input.delta", {
            type: "response.custom_tool_call_input.delta",
            item_id: ctcId,
            output_index: idx,
            delta: rawInput
          });
          writeSse("response.custom_tool_call_input.done", {
            type: "response.custom_tool_call_input.done",
            item_id: ctcId,
            output_index: idx,
            input: rawInput
          });
          const item = {
            id: ctcId,
            type: "custom_tool_call",
            status: "completed",
            call_id: ev.call.id,
            name: ev.call.name,
            input: rawInput
          };
          writeSse("response.output_item.done", {
            type: "response.output_item.done",
            output_index: idx,
            item
          });
          outputItems.push(item);
        } else {
          const fcItemId = `fc_${crypto.randomBytes(8).toString("hex")}`;
          writeSse("response.output_item.added", {
            type: "response.output_item.added",
            output_index: idx,
            item: {
              id: fcItemId,
              type: "function_call",
              status: "in_progress",
              call_id: ev.call.id,
              name: ev.call.name,
              arguments: ""
            }
          });
          writeSse("response.function_call_arguments.delta", {
            type: "response.function_call_arguments.delta",
            item_id: fcItemId,
            output_index: idx,
            delta: ev.call.argumentsJson
          });
          writeSse("response.function_call_arguments.done", {
            type: "response.function_call_arguments.done",
            item_id: fcItemId,
            output_index: idx,
            arguments: ev.call.argumentsJson
          });
          const item = {
            id: fcItemId,
            type: "function_call",
            status: "completed",
            call_id: ev.call.id,
            name: ev.call.name,
            arguments: ev.call.argumentsJson
          };
          writeSse("response.output_item.done", {
            type: "response.output_item.done",
            output_index: idx,
            item
          });
          outputItems.push(item);
        }
      } else if (ev.type === "usage") {
        latestUsage = ev.usage;
      } else if (ev.type === "done") {
        closeMsgIfOpen();
        writeSse("response.completed", {
          type: "response.completed",
          response: {
            id: responseId,
            object: "response",
            created_at: Math.floor(Date.now() / 1000),
            status: "completed",
            model,
            output: outputItems,
            usage: latestUsage ? toResponsesUsage(latestUsage) : undefined
          }
        });
        res.end();
      }
    }
  };
}
