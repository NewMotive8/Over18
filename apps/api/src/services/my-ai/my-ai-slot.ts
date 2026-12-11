import { sql } from 'drizzle-orm';
import type { Db } from '../../db/client.js';

/**
 * My AI — one piece of expensive work at a time, per ACCOUNT.
 *
 * ── WHY A LOCK AND NOT A COUNT ──────────────────────────────────────────────
 *
 * Both of My AI's generating flows used to ask "is anything already running?"
 * and then act on the answer. That is a read, and a read cannot stop the
 * request racing it: two taps arriving together both see nothing in flight,
 * both pay, and both start. Under READ COMMITTED a conditional insert would
 * not save it either, because neither transaction can see the other's
 * uncommitted row.
 *
 * So the whole section is serialised per account, and the question is asked
 * again INSIDE it, where the answer is finally true. A duplicate tap is
 * refused BEFORE it reaches the money, which is what makes it cost nothing.
 *
 * ── THE SCOPE IS THE CUSTOMER, NOT THE COMPANION ────────────────────────────
 *
 * Companions share one wallet and one provider bill, so "one at a time" has
 * to mean one per customer. Keyed per companion, somebody with four of them
 * could run four renders at once and be charged four times for a button they
 * tapped once.
 *
 * ── DEADLOCK ────────────────────────────────────────────────────────────────
 *
 * The key is this account and this flow, and it is taken FIRST, before the
 * wallet's own locks. Nothing acquires these in the other order, so there is
 * no cycle to deadlock on. Same idiom as `paid-action-service` and
 * `conversation-opening-service`.
 *
 * Everything `run` does shares the transaction, so a failure anywhere inside
 * it rolls the charge back too: Credits can never stay on hold against work
 * that was never recorded.
 *
 * ── WORK ALREADY DONE IS NOT WORK IN PROGRESS ───────────────────────────────
 *
 * `done` is asked FIRST, before the slot question, and the order is the whole
 * point. A caller that names its request can be RETRIED -- a response lost on
 * the way back, and the client sends the same thing again. That retry must be
 * answered with what the first attempt produced, not refused as a second
 * render: by the time it arrives the original may well still be running, so
 * asking "is the slot busy?" first would turn every retry into a 409 for work
 * the customer has already been charged for and will receive.
 *
 * It is under the lock because that is what closes the gap between two copies
 * of one submission arriving together: the second cannot look for the first's
 * row until the first has committed it.
 */
export async function inAccountSlot<T>(
  db: Db,
  input: {
    /** What is being serialised — photographs and companions queue apart. */
    key: 'my-ai-photo' | 'my-ai-companion';
    userId: string;
    /**
     * Work already done for THIS request, if the caller names its requests.
     * Asked before the slot question; a hit short-circuits both.
     *
     * It answers with the same `T` as `run`, so the slot has no third outcome
     * to report and no caller that passes no `done` has its result type
     * widened by the existence of this one. Which branch produced the value is
     * the CALLER's business, and its own result type already says.
     */
    done?: (tx: Db) => Promise<T | null>;
    /** Asked again under the lock. True means somebody else has the slot. */
    busy: (tx: Db) => Promise<boolean>;
    run: (tx: Db) => Promise<T>;
  },
): Promise<{ busy: true } | { busy: false; value: T }> {
  return db.transaction(async (outer) => {
    const tx = outer as unknown as Db;
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`${input.key}:${input.userId}`}, 0))`,
    );
    if (input.done) {
      const already = await input.done(tx);
      if (already !== null) return { busy: false, value: already } as const;
    }
    if (await input.busy(tx)) return { busy: true } as const;
    return { busy: false, value: await input.run(tx) } as const;
  });
}
