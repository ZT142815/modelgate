import { ServerResponse } from "http";
import {
  CanonicalRequest,
  CanonicalResponse,
  CanonicalStreamEvent,
  ClientProtocol,
  NormalizedUsage,
  ProviderChannel
} from "./types";
import {
  emptyUsage,
  estimateTokensAccurate,
  estimateUsageFromText,
  normalizeAnthropicUsage,
  normalizeOpenAIUsage
} from "./usage";
import { callGeminiNonStream, callGeminiStream } from "./protocols/gemini";
import {
  callAnthropicNonStream,
  callAnthropicStream,
  callOpenAIChatNonStream,
  callOpenAIChatStream,
  callOpenAIResponsesNonStream,
  callOpenAIResponsesStream,
  prepareOpenAIResponsesEndpoint
} from "./protocols/egressAdapters";
import {
  createResponsesStreamWriter,
  formatResponsesNonStream,
  parseResponsesRequest
} from "./protocols/responses";
import {
  createAnthropicStreamWriter,
  formatAnthropicNonStream,
  parseAnthropicRequest
} from "./protocols/anthropic";
import {
  createChatStreamWriter,
  formatChatNonStream,
  parseChatRequest
} from "./protocols/chat";

export interface DispatchResult {
  statusCode: number;
  ttftMs: number | null;
  usage: NormalizedUsage;
  errorMessage: string | null;
  effectiveProviderKind: string;
  /** True when upstream failed BEFORE any HTTP headers/body were written to client `res`, allowing transparent failover */
  canFailoverRetry?: boolean;
  /** True when downstream client (Codex/Claude Esc or Ctrl+C) actively severed the connection */
  clientAborted?: boolean;
}

export function isRetryableUpstreamStatus(status: number): boolean {
  return (
    status === 402 ||
    status === 408 ||
    status === 429 ||
    status === 500 ||
    status === 502 ||
    status === 503 ||
    status === 504
  );
}

function buildPartialStopLossUsage(
  inputText: string,
  outputText: string,
  reasoningText = ""
): NormalizedUsage {
  const base = estimateUsageFromText(inputText, outputText);
  const reasoningTokens = reasoningText ? estimateTokensAccurate(reasoningText) : 0;
  return {
    ...base,
    reasoning_tokens: reasoningTokens,
    total_tokens: base.input_total + base.output_tokens + reasoningTokens,
    is_estimated: true
  };
}

interface AttemptGuards {
  signal: AbortSignal;
  markFirstByteReceived: () => void;
  startSseHeartbeat: (ensureHeadersIfAllowed?: () => void) => void;
  didFirstByteTimeout: () => boolean;
  didClientAbort: () => boolean;
  cleanup: () => void;
}

function createAttemptGuards(params: {
  res: ServerResponse;
  clientSignal?: AbortSignal;
  firstByteTimeoutMs: number;
  sseHeartbeatMs: number;
}): AttemptGuards {
  const { res, clientSignal, firstByteTimeoutMs, sseHeartbeatMs } = params;
  const controller = new AbortController();
  let timedOutFirstByte = false;
  let firstByteCleared = false;
  let firstByteTimer: NodeJS.Timeout | null = null;
  let heartbeatTimer: NodeJS.Timeout | null = null;

  const onClientAbort = () => {
    if (!controller.signal.aborted) {
      controller.abort(new Error("CLIENT_DISCONNECTED"));
    }
  };

  if (clientSignal) {
    if (clientSignal.aborted) {
      controller.abort(new Error("CLIENT_DISCONNECTED"));
    } else {
      clientSignal.addEventListener("abort", onClientAbort, { once: true });
    }
  }

  if (firstByteTimeoutMs > 0 && !controller.signal.aborted) {
    firstByteTimer = setTimeout(() => {
      if (!firstByteCleared && !clientSignal?.aborted) {
        timedOutFirstByte = true;
        controller.abort(new Error("FIRST_BYTE_TIMEOUT"));
      }
    }, firstByteTimeoutMs);
  }

  const markFirstByteReceived = () => {
    if (firstByteCleared) return;
    firstByteCleared = true;
    if (firstByteTimer) {
      clearTimeout(firstByteTimer);
      firstByteTimer = null;
    }
  };

  const startSseHeartbeat = (ensureHeadersIfAllowed?: () => void) => {
    if (heartbeatTimer || sseHeartbeatMs <= 0) return;
    heartbeatTimer = setInterval(() => {
      if (controller.signal.aborted || res.writableEnded || res.destroyed) return;
      if (!res.headersSent && ensureHeadersIfAllowed) {
        ensureHeadersIfAllowed();
      }
      if (res.headersSent && !res.writableEnded) {
        try {
          res.write(": modelgate-keepalive\n\n");
        } catch {}
      }
    }, sseHeartbeatMs);
  };

  const cleanup = () => {
    if (firstByteTimer) {
      clearTimeout(firstByteTimer);
      firstByteTimer = null;
    }
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
    if (clientSignal) {
      clientSignal.removeEventListener("abort", onClientAbort);
    }
  };

  return {
    signal: controller.signal,
    markFirstByteReceived,
    startSseHeartbeat,
    didFirstByteTimeout: () => timedOutFirstByte,
    didClientAbort: () => Boolean(clientSignal?.aborted),
    cleanup
  };
}

export async function dispatchToUpstream(params: {
  protocol: ClientProtocol;
  rawBody: any;
  provider: ProviderChannel;
  upstreamModel: string;
  res: ServerResponse;
  hasFallbackCandidate?: boolean;
  clientSignal?: AbortSignal;
  firstByteTimeoutMs?: number;
  sseHeartbeatMs?: number;
}): Promise<DispatchResult> {
  const {
    protocol,
    rawBody,
    provider,
    upstreamModel,
    res,
    hasFallbackCandidate = false,
    clientSignal,
    firstByteTimeoutMs = 15_000,
    sseHeartbeatMs = 12_000
  } = params;
  const startTime = Date.now();
  const kind = provider.kind;

  if (
    (protocol === "openai_responses" && (kind === "openai_responses" || kind === "openai")) ||
    (protocol === "openai_chat" && (kind === "openai_chat" || kind === "openai")) ||
    (protocol === "anthropic_messages" && kind === "anthropic")
  ) {
    const passResult = await passthroughWithUsageTee(
      protocol,
      rawBody,
      provider,
      upstreamModel,
      res,
      startTime,
      protocol === "openai_responses" && kind === "openai",
      hasFallbackCandidate,
      clientSignal,
      firstByteTimeoutMs,
      sseHeartbeatMs
    );
    if (passResult !== "FALLBACK_TO_CHAT") {
      return passResult;
    }
    const canonicalFallback = parseResponsesRequest(rawBody);
    return translateViaCanonical(
      protocol,
      canonicalFallback,
      provider,
      "openai_chat",
      upstreamModel,
      res,
      startTime,
      hasFallbackCandidate,
      clientSignal,
      firstByteTimeoutMs,
      sseHeartbeatMs
    );
  }

  const canonical: CanonicalRequest =
    protocol === "openai_responses"
      ? parseResponsesRequest(rawBody)
      : protocol === "anthropic_messages"
      ? parseAnthropicRequest(rawBody)
      : parseChatRequest(rawBody);

  const targetEgress: "gemini" | "anthropic" | "openai_chat" | "openai_responses" =
    kind === "gemini"
      ? "gemini"
      : kind === "anthropic"
      ? "anthropic"
      : kind === "openai_responses"
      ? "openai_responses"
      : "openai_chat";

  return translateViaCanonical(
    protocol,
    canonical,
    provider,
    targetEgress,
    upstreamModel,
    res,
    startTime,
    hasFallbackCandidate,
    clientSignal,
    firstByteTimeoutMs,
    sseHeartbeatMs
  );
}

async function passthroughWithUsageTee(
  protocol: ClientProtocol,
  rawBody: any,
  provider: ProviderChannel,
  upstreamModel: string,
  res: ServerResponse,
  startTime: number,
  allow404FallbackToChat: boolean,
  hasFallbackCandidate: boolean,
  clientSignal: AbortSignal | undefined,
  firstByteTimeoutMs: number,
  sseHeartbeatMs: number
): Promise<DispatchResult | "FALLBACK_TO_CHAT"> {
  const base = provider.base_url.replace(/\/+$/, "");
  const isStream = Boolean(rawBody.stream);
  const forwardBody = { ...rawBody, model: upstreamModel };

  if (protocol === "openai_chat" && isStream) {
    forwardBody.stream_options = {
      ...(forwardBody.stream_options || {}),
      include_usage: true
    };
  }

  let endpoint = "";
  const headers: Record<string, string> = { "Content-Type": "application/json" };

  if (protocol === "openai_responses") {
    const prep = prepareOpenAIResponsesEndpoint(provider, forwardBody);
    endpoint = prep.url;
    Object.assign(headers, prep.headers);
    Object.assign(forwardBody, prep.body);
  } else if (protocol === "openai_chat") {
    endpoint = base.endsWith("/v1")
      ? `${base}/chat/completions`
      : `${base}/v1/chat/completions`;
    headers["Authorization"] = `Bearer ${provider.api_key}`;
  } else {
    endpoint = base.endsWith("/v1") ? `${base}/messages` : `${base}/v1/messages`;
    if (provider.auth_mode === "oauth_bearer") {
      headers["Authorization"] = `Bearer ${provider.api_key}`;
    } else {
      headers["x-api-key"] = provider.api_key;
    }
    headers["anthropic-version"] = "2023-06-01";
  }

  const guards = createAttemptGuards({
    res,
    clientSignal,
    firstByteTimeoutMs,
    sseHeartbeatMs
  });

  let ttftMs: number | null = null;
  let capturedUsage: NormalizedUsage | null = null;
  let anthropicStartUsage: any = null;
  let outputChars = "";
  let reasoningChars = "";

  const flushStreamHeaders = () => {
    if (!res.headersSent && !res.writableEnded) {
      res.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive"
      });
    }
  };

  try {
    let upstreamRes: Response;
    try {
      upstreamRes = await fetch(endpoint, {
        method: "POST",
        headers,
        body: JSON.stringify(forwardBody),
        signal: guards.signal
      });
    } catch (netErr: any) {
      if (guards.didClientAbort()) {
        return {
          statusCode: 499,
          ttftMs: null,
          usage: emptyUsage(true),
          errorMessage: "Client closed connection before upstream headers",
          effectiveProviderKind: provider.kind,
          clientAborted: true
        };
      }
      if (guards.didFirstByteTimeout()) {
        const timeoutMsg = `Upstream first-byte timeout after ${firstByteTimeoutMs}ms`;
        if (hasFallbackCandidate && !res.headersSent) {
          return {
            statusCode: 504,
            ttftMs: null,
            usage: emptyUsage(false),
            errorMessage: timeoutMsg,
            effectiveProviderKind: provider.kind,
            canFailoverRetry: true
          };
        }
        if (!res.headersSent) {
          res.writeHead(504, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: { message: timeoutMsg } }));
        }
        return {
          statusCode: 504,
          ttftMs: null,
          usage: emptyUsage(false),
          errorMessage: timeoutMsg,
          effectiveProviderKind: provider.kind
        };
      }
      if (hasFallbackCandidate && !res.headersSent) {
        return {
          statusCode: 502,
          ttftMs: null,
          usage: emptyUsage(false),
          errorMessage: netErr?.message || "Network error",
          effectiveProviderKind: provider.kind,
          canFailoverRetry: true
        };
      }
      throw netErr;
    }

    if (!upstreamRes.ok) {
      guards.markFirstByteReceived();
      if (
        allow404FallbackToChat &&
        (upstreamRes.status === 404 || upstreamRes.status === 405 || upstreamRes.status === 501)
      ) {
        return "FALLBACK_TO_CHAT";
      }
      const errText = await upstreamRes.text();
      if (hasFallbackCandidate && isRetryableUpstreamStatus(upstreamRes.status) && !res.headersSent) {
        return {
          statusCode: upstreamRes.status,
          ttftMs: null,
          usage: emptyUsage(false),
          errorMessage: errText.slice(0, 500),
          effectiveProviderKind: provider.kind,
          canFailoverRetry: true
        };
      }
      res.writeHead(upstreamRes.status, { "Content-Type": "application/json" });
      res.end(errText);
      return {
        statusCode: upstreamRes.status,
        ttftMs: null,
        usage: emptyUsage(false),
        errorMessage: errText.slice(0, 500),
        effectiveProviderKind: provider.kind
      };
    }

    if (!isStream) {
      const text = await upstreamRes.text();
      guards.markFirstByteReceived();
      const nonStreamTtft = Date.now() - startTime;
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(text);

      let usage = emptyUsage(true);
      try {
        const json = JSON.parse(text);
        if (json.usage) {
          usage =
            protocol === "anthropic_messages"
              ? normalizeAnthropicUsage(json.usage)
              : normalizeOpenAIUsage(json.usage);
        }
      } catch {}
      return {
        statusCode: 200,
        ttftMs: nonStreamTtft,
        usage,
        errorMessage: null,
        effectiveProviderKind: provider.kind
      };
    }

    // Start SSE heartbeat keepalive; only auto-flush headers pre-first-chunk when there is no fallback candidate waiting
    guards.startSseHeartbeat(hasFallbackCandidate ? undefined : flushStreamHeaders);

    if (upstreamRes.body) {
      const reader = upstreamRes.body.getReader();
      const decoder = new TextDecoder();
      let sseBuffer = "";

      try {
        while (true) {
          if (guards.signal.aborted) {
            await reader.cancel().catch(() => {});
            break;
          }
          const { done, value } = await reader.read();
          if (done) break;

          guards.markFirstByteReceived();
          if (ttftMs === null) ttftMs = Date.now() - startTime;
          flushStreamHeaders();

          const chunkStr = decoder.decode(value, { stream: true });
          if (!res.writableEnded && !res.destroyed) {
            res.write(chunkStr);
          }
          sseBuffer += chunkStr;

          let nlIdx: number;
          while ((nlIdx = sseBuffer.indexOf("\n")) !== -1) {
            const line = sseBuffer.slice(0, nlIdx).trim();
            sseBuffer = sseBuffer.slice(nlIdx + 1);
            if (!line.startsWith("data:")) continue;
            const dataStr = line.slice(5).trim();
            if (!dataStr || dataStr === "[DONE]") continue;

            try {
              const parsed = JSON.parse(dataStr);
              if (protocol === "openai_responses") {
                if (parsed.type === "response.output_text.delta" && parsed.delta) {
                  outputChars += parsed.delta;
                } else if (
                  parsed.type === "response.function_call_arguments.delta" &&
                  parsed.delta
                ) {
                  outputChars += parsed.delta;
                } else if (
                  parsed.type === "response.reasoning_summary_text.delta" &&
                  parsed.delta
                ) {
                  reasoningChars += parsed.delta;
                }
                if (parsed.response?.usage) {
                  capturedUsage = normalizeOpenAIUsage(parsed.response.usage);
                } else if (parsed.usage) {
                  capturedUsage = normalizeOpenAIUsage(parsed.usage);
                }
              } else if (protocol === "openai_chat") {
                const deltaObj = parsed.choices?.[0]?.delta;
                if (deltaObj?.content) outputChars += deltaObj.content;
                if (deltaObj?.reasoning_content) reasoningChars += deltaObj.reasoning_content;
                if (Array.isArray(deltaObj?.tool_calls)) {
                  for (const tc of deltaObj.tool_calls) {
                    if (tc?.function?.arguments) outputChars += tc.function.arguments;
                  }
                }
                if (parsed.usage) {
                  capturedUsage = normalizeOpenAIUsage(parsed.usage);
                }
              } else if (protocol === "anthropic_messages") {
                if (parsed.type === "message_start" && parsed.message?.usage) {
                  anthropicStartUsage = parsed.message.usage;
                } else if (parsed.type === "content_block_delta") {
                  if (parsed.delta?.text) outputChars += parsed.delta.text;
                  if (parsed.delta?.partial_json) outputChars += parsed.delta.partial_json;
                  if (parsed.delta?.thinking) reasoningChars += parsed.delta.thinking;
                } else if (parsed.type === "message_delta" && parsed.usage) {
                  capturedUsage = normalizeAnthropicUsage({
                    ...(anthropicStartUsage || {}),
                    ...parsed.usage
                  });
                }
              }
            } catch {}
          }
        }
      } catch (streamReadErr: any) {
        await reader.cancel().catch(() => {});
        if (!guards.didClientAbort() && !guards.didFirstByteTimeout()) {
          throw streamReadErr;
        }
      }
    }

    if (guards.didClientAbort()) {
      return {
        statusCode: 499,
        ttftMs,
        usage:
          capturedUsage ||
          buildPartialStopLossUsage(JSON.stringify(rawBody), outputChars, reasoningChars),
        errorMessage: "Client closed connection mid-stream (upstream aborted for stop-loss)",
        effectiveProviderKind: provider.kind,
        clientAborted: true
      };
    }

    if (guards.didFirstByteTimeout()) {
      const timeoutMsg = `Upstream first-byte timeout after ${firstByteTimeoutMs}ms`;
      if (hasFallbackCandidate && !res.headersSent) {
        return {
          statusCode: 504,
          ttftMs: null,
          usage: emptyUsage(false),
          errorMessage: timeoutMsg,
          effectiveProviderKind: provider.kind,
          canFailoverRetry: true
        };
      }
      if (!res.headersSent) {
        res.writeHead(504, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: { message: timeoutMsg } }));
      } else if (!res.writableEnded) {
        res.end();
      }
      return {
        statusCode: 504,
        ttftMs: null,
        usage: emptyUsage(false),
        errorMessage: timeoutMsg,
        effectiveProviderKind: provider.kind
      };
    }

    flushStreamHeaders();
    if (!res.writableEnded) {
      res.end();
    }
    return {
      statusCode: 200,
      ttftMs,
      usage:
        capturedUsage ||
        buildPartialStopLossUsage(JSON.stringify(rawBody), outputChars, reasoningChars),
      errorMessage: null,
      effectiveProviderKind: provider.kind
    };
  } finally {
    guards.cleanup();
  }
}

async function translateViaCanonical(
  protocol: ClientProtocol,
  canonical: CanonicalRequest,
  provider: ProviderChannel,
  targetEgress: "gemini" | "anthropic" | "openai_chat" | "openai_responses",
  upstreamModel: string,
  res: ServerResponse,
  startTime: number,
  hasFallbackCandidate: boolean,
  clientSignal: AbortSignal | undefined,
  firstByteTimeoutMs: number,
  sseHeartbeatMs: number
): Promise<DispatchResult> {
  const guards = createAttemptGuards({
    res,
    clientSignal,
    firstByteTimeoutMs,
    sseHeartbeatMs
  });

  try {
    if (!canonical.stream) {
      let result: { status: number; response?: CanonicalResponse; errorText?: string };
      try {
        const opts = {
          signal: guards.signal,
          onHeadersReceived: () => guards.markFirstByteReceived()
        };
        if (targetEgress === "gemini") {
          result = await callGeminiNonStream(provider, canonical, upstreamModel, opts);
        } else if (targetEgress === "anthropic") {
          result = await callAnthropicNonStream(provider, canonical, upstreamModel, opts);
        } else if (targetEgress === "openai_responses") {
          result = await callOpenAIResponsesNonStream(provider, canonical, upstreamModel, opts);
        } else {
          result = await callOpenAIChatNonStream(provider, canonical, upstreamModel, opts);
        }
      } catch (netErr: any) {
        if (guards.didClientAbort()) {
          return {
            statusCode: 499,
            ttftMs: null,
            usage: emptyUsage(true),
            errorMessage: "Client closed connection",
            effectiveProviderKind: targetEgress,
            clientAborted: true
          };
        }
        if (guards.didFirstByteTimeout()) {
          const timeoutMsg = `Upstream first-byte timeout after ${firstByteTimeoutMs}ms`;
          if (hasFallbackCandidate && !res.headersSent) {
            return {
              statusCode: 504,
              ttftMs: null,
              usage: emptyUsage(false),
              errorMessage: timeoutMsg,
              effectiveProviderKind: targetEgress,
              canFailoverRetry: true
            };
          }
          if (!res.headersSent) {
            res.writeHead(504, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ error: { message: timeoutMsg } }));
          }
          return {
            statusCode: 504,
            ttftMs: null,
            usage: emptyUsage(false),
            errorMessage: timeoutMsg,
            effectiveProviderKind: targetEgress
          };
        }
        if (hasFallbackCandidate && !res.headersSent) {
          return {
            statusCode: 502,
            ttftMs: null,
            usage: emptyUsage(false),
            errorMessage: netErr?.message || "Network error",
            effectiveProviderKind: targetEgress,
            canFailoverRetry: true
          };
        }
        throw netErr;
      }

      if (result.status !== 200 || !result.response) {
        const st = result.status || 502;
        if (hasFallbackCandidate && isRetryableUpstreamStatus(st) && !res.headersSent) {
          return {
            statusCode: st,
            ttftMs: null,
            usage: emptyUsage(false),
            errorMessage: (result.errorText || `${targetEgress} upstream error`).slice(0, 500),
            effectiveProviderKind: targetEgress,
            canFailoverRetry: true
          };
        }
        res.writeHead(st, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            error: { message: result.errorText || `${targetEgress} upstream error` }
          })
        );
        return {
          statusCode: st,
          ttftMs: null,
          usage: emptyUsage(false),
          errorMessage: (result.errorText || `${targetEgress} upstream error`).slice(0, 500),
          effectiveProviderKind: targetEgress
        };
      }

      const ttftMs = Date.now() - startTime;
      const payload =
        protocol === "openai_responses"
          ? formatResponsesNonStream(result.response, canonical.customToolNames)
          : protocol === "anthropic_messages"
          ? formatAnthropicNonStream(result.response)
          : formatChatNonStream(result.response);

      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(payload));
      return {
        statusCode: 200,
        ttftMs,
        usage: result.response.usage,
        errorMessage: null,
        effectiveProviderKind: targetEgress
      };
    }

    const writer =
      protocol === "openai_responses"
        ? createResponsesStreamWriter(res, canonical.model, canonical.customToolNames)
        : protocol === "anthropic_messages"
        ? createAnthropicStreamWriter(res, canonical.model)
        : createChatStreamWriter(res, canonical.model);

    let ttftMs: number | null = null;
    let finalUsage: NormalizedUsage | null = null;
    let outputChars = "";
    let reasoningChars = "";

    const onEvent = (ev: CanonicalStreamEvent) => {
      if (guards.didClientAbort()) return;
      if (
        ev.type === "text_delta" ||
        ev.type === "thinking_delta" ||
        ev.type === "tool_call" ||
        ev.type === "tool_call_start" ||
        ev.type === "tool_call_delta"
      ) {
        guards.markFirstByteReceived();
        if (ttftMs === null) {
          ttftMs = Date.now() - startTime;
        }
      }
      if (ev.type === "text_delta") outputChars += ev.delta;
      if (ev.type === "thinking_delta") reasoningChars += ev.delta;
      if (ev.type === "tool_call_delta") outputChars += ev.delta;
      if (ev.type === "tool_call") outputChars += ev.call.argumentsJson || "";
      if (ev.type === "usage") finalUsage = ev.usage;
      if (!res.writableEnded && !res.destroyed) {
        writer.handleEvent(ev);
      }
    };

    const onHeadersReceived = () => {
      // Once upstream responds with HTTP headers, start SSE heartbeat timer.
      // Note: markFirstByteReceived() is deferred until the first actual SSE event when a fallback
      // candidate exists, so a hung 200-OK-zero-byte upstream still fails over cleanly!
      if (!hasFallbackCandidate) {
        guards.markFirstByteReceived();
      }
      guards.startSseHeartbeat(
        hasFallbackCandidate
          ? undefined
          : () => {
              if (!res.headersSent && !res.writableEnded) {
                res.writeHead(200, {
                  "Content-Type": "text/event-stream; charset=utf-8",
                  "Cache-Control": "no-cache, no-transform",
                  Connection: "keep-alive"
                });
              }
            }
      );
    };

    let streamRes: { status: number; errorText?: string };
    try {
      const opts = { signal: guards.signal, onHeadersReceived };
      if (targetEgress === "gemini") {
        streamRes = await callGeminiStream(provider, canonical, upstreamModel, onEvent, opts);
      } else if (targetEgress === "anthropic") {
        streamRes = await callAnthropicStream(provider, canonical, upstreamModel, onEvent, opts);
      } else if (targetEgress === "openai_responses") {
        streamRes = await callOpenAIResponsesStream(
          provider,
          canonical,
          upstreamModel,
          onEvent,
          opts
        );
      } else {
        streamRes = await callOpenAIChatStream(provider, canonical, upstreamModel, onEvent, opts);
      }
    } catch (netErr: any) {
      if (guards.didClientAbort()) {
        return {
          statusCode: 499,
          ttftMs,
          usage:
            finalUsage ||
            buildPartialStopLossUsage(
              JSON.stringify(canonical.messages),
              outputChars,
              reasoningChars
            ),
          errorMessage: "Client closed connection mid-stream (upstream aborted for stop-loss)",
          effectiveProviderKind: targetEgress,
          clientAborted: true
        };
      }
      if (guards.didFirstByteTimeout()) {
        const timeoutMsg = `Upstream first-byte timeout after ${firstByteTimeoutMs}ms`;
        if (hasFallbackCandidate && !res.headersSent) {
          return {
            statusCode: 504,
            ttftMs: null,
            usage: emptyUsage(false),
            errorMessage: timeoutMsg,
            effectiveProviderKind: targetEgress,
            canFailoverRetry: true
          };
        }
        if (!res.headersSent) {
          res.writeHead(504, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: { message: timeoutMsg } }));
        } else if (!res.writableEnded) {
          res.end();
        }
        return {
          statusCode: 504,
          ttftMs: null,
          usage: emptyUsage(false),
          errorMessage: timeoutMsg,
          effectiveProviderKind: targetEgress
        };
      }
      if (hasFallbackCandidate && !res.headersSent) {
        return {
          statusCode: 502,
          ttftMs: null,
          usage: emptyUsage(false),
          errorMessage: netErr?.message || "Network error",
          effectiveProviderKind: targetEgress,
          canFailoverRetry: true
        };
      }
      throw netErr;
    }

    if (guards.didClientAbort()) {
      return {
        statusCode: 499,
        ttftMs,
        usage:
          finalUsage ||
          buildPartialStopLossUsage(
            JSON.stringify(canonical.messages),
            outputChars,
            reasoningChars
          ),
        errorMessage: "Client closed connection mid-stream (upstream aborted for stop-loss)",
        effectiveProviderKind: targetEgress,
        clientAborted: true
      };
    }

    if (streamRes.status !== 200) {
      const st = streamRes.status || 502;
      if (hasFallbackCandidate && isRetryableUpstreamStatus(st) && !res.headersSent) {
        return {
          statusCode: st,
          ttftMs: null,
          usage: emptyUsage(false),
          errorMessage: (streamRes.errorText || `${targetEgress} stream error`).slice(0, 500),
          effectiveProviderKind: targetEgress,
          canFailoverRetry: true
        };
      }
      if (!res.headersSent) {
        res.writeHead(st, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            error: { message: streamRes.errorText || `${targetEgress} stream error` }
          })
        );
      } else if (!res.writableEnded) {
        res.end();
      }
      return {
        statusCode: st,
        ttftMs,
        usage: finalUsage || emptyUsage(true),
        errorMessage: (streamRes.errorText || `${targetEgress} stream error`).slice(0, 500),
        effectiveProviderKind: targetEgress
      };
    }

    return {
      statusCode: 200,
      ttftMs,
      usage:
        finalUsage ||
        buildPartialStopLossUsage(
          JSON.stringify(canonical.messages),
          outputChars,
          reasoningChars
        ),
      errorMessage: null,
      effectiveProviderKind: targetEgress
    };
  } finally {
    guards.cleanup();
  }
}
