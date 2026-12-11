/**
 * One key per tap, so a retry is never a second purchase.
 *
 * ── WHY THE CLIENT HAS TO MINT IT ───────────────────────────────────────────
 *
 * A render costs real money at the provider. If a request is sent twice the
 * server has to tell "my phone lost the reply, send it again" apart from "I
 * would like another photograph of her in that dress" -- and from the server's
 * side those are identical: same customer, same companion, same outfit, moments
 * apart. Only the thing that owns the button knows which happened.
 *
 * So the key is minted when the customer COMMITS, and the same key goes out on
 * every attempt at that one request. The server recognises it and answers with
 * the photograph the first attempt already commissioned, charging nothing.
 *
 * ── RETIRED ON SUCCESS, KEPT ON FAILURE ─────────────────────────────────────
 *
 * Kept while an attempt is unresolved or has failed, because that is exactly
 * when a retry happens and the retry must carry the same key. Retired once the
 * server has accepted it, so the NEXT tap is a new request and a genuine second
 * photograph is not silently refused as a duplicate of the first.
 *
 * Deliberately not derived from the request's contents. "Companion + outfit"
 * would be stable across retries and also across every later photograph of her
 * in that dress, which would make the second one free and the third invisible.
 */
export class MyAiRequestKeys {
  private readonly held = new Map<string, string>();

  /**
   * The key for this intent: the one already in flight for it, or a new one.
   *
   * `intent` names the thing being asked for -- "photo:<companionId>", say --
   * so two different companions do not share a key while both are pending.
   */
  take(intent: string): string {
    const existing = this.held.get(intent);
    if (existing !== undefined) return existing;
    const minted = mintKey();
    this.held.set(intent, minted);
    return minted;
  }

  /** The server has it. The next tap on this intent is a new request. */
  retire(intent: string): void {
    this.held.delete(intent);
  }
}

/**
 * A key with enough randomness that two tabs cannot collide.
 *
 * `crypto.randomUUID` needs a secure context, which every environment this
 * ships to has; the fallback exists so a test page or an old browser degrades
 * to a still-unique key rather than throwing on the way to a purchase.
 */
export function mintKey(): string {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  if (c && typeof c.getRandomValues === 'function') {
    const bytes = c.getRandomValues(new Uint8Array(16));
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  }
  return `k${Date.now().toString(36)}${Math.random().toString(36).slice(2, 14)}`;
}
