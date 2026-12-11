/**
 * Stateful Shim for Gemini 3 / 4 thought_signature preservation.
 *
 * OpenAI Responses API clients (like Codex) and Anthropic clients (like Claude Code)
 * do not preserve Gemini's proprietary `thoughtSignature` field across multi-turn
 * function calling. Caching it here keyed by `tool_call_id` lets us transparently
 * re-attach the exact signature on subsequent turns without degrading reasoning.
 */
interface SignatureEntry {
  signature: string;
  updatedAt: number;
}

const MAX_ENTRIES = 5000;
const TTL_MS = 6 * 60 * 60 * 1000; // 6 hours

export class ThoughtSignatureCache {
  private map = new Map<string, SignatureEntry>();

  set(toolCallId: string, signature: string): void {
    if (!toolCallId || !signature) return;
    if (this.map.size >= MAX_ENTRIES) {
      const oldestKey = this.map.keys().next().value;
      if (oldestKey) this.map.delete(oldestKey);
    }
    this.map.set(toolCallId, { signature, updatedAt: Date.now() });
  }

  get(toolCallId: string): string | undefined {
    const entry = this.map.get(toolCallId);
    if (!entry) return undefined;
    if (Date.now() - entry.updatedAt > TTL_MS) {
      this.map.delete(toolCallId);
      return undefined;
    }
    return entry.signature;
  }

  size(): number {
    return this.map.size;
  }
}

export const thoughtSignatureCache = new ThoughtSignatureCache();
