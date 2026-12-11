import { randomUUID } from 'node:crypto';
import { and, eq, isNotNull, sql } from 'drizzle-orm';
import type { Db, Queryable } from '../../db/client.js';
import type { CommerceEnv } from '../../env.js';
import { userCompanionPhotos, userCompanions } from '../../db/schema.js';
import {
  PaidActionError,
  beginPaidAction,
  capturePaidAction,
  releasePaidAction,
} from '../paid-action-service.js';
import { WalletError } from '../wallet-service.js';
import {
  MY_AI_COMPANION_ACTION,
  MY_AI_PHOTO_ACTION,
  readMyAiEconomy,
} from './my-ai-economy.js';

export { readMyAiEconomy } from './my-ai-economy.js';

/**
 * WHO PAYS FOR A WARDROBE PHOTOGRAPH, AND WHEN.
 *
 * ── THE PROBLEM THIS MODULE EXISTS FOR ──────────────────────────────────────
 *
 * A photograph takes the provider 53 seconds, which is far longer than an HTTP
 * request should be held open — so the route accepts the job and answers 202,
 * and the render finishes behind it. That splits the charge in two:
 *
 *   at acceptance   we must know it will be paid for, and reserve it
 *   a minute later  it either came off, or it did not
 *
 * The paid-action framework already separates those (`beginPaidAction` /
 * `capturePaidAction` / `releasePaidAction`), which is why a reservation can
 * outlive the request that made it. Nothing here moves Credits itself; it
 * decides WHICH of the two ways a photograph is being paid for, and makes sure
 * the one that was chosen is settled exactly once.
 *
 * ── THE OFFER IS CLAIMED AT ACCEPTANCE, NOT AT COMPLETION ───────────────────
 *
 * A render accepted one second before the window closes stays promotional
 * even though it lands the better part of a minute after it. That was asked
 * for explicitly, and it is also the only coherent rule: the customer tapped
 * a button that named a price, and what a provider's queue does afterwards is
 * not something they chose.
 *
 * ── THE OFFER PRICE IS NOT ALWAYS ZERO ──────────────────────────────────────
 *
 * An operator configures what a promotional photograph costs, and zero is only
 * its default. So there are three ways a photograph gets paid for, not two:
 *
 *   offer, free   a promotional photograph at 0 Credits. Nothing is reserved;
 *                 one is taken off her remaining count.
 *   offer, priced a promotional photograph at the discounted price her grant
 *                 records. Reserved through the framework's `pricedBy` seam,
 *                 because the amount comes from HER GRANT and not from the
 *                 live ruleset -- which is the whole point of a snapshot.
 *   paid          the ordinary `my_ai_photo` price from the live ruleset.
 *
 * The amount always comes from the companion's own row, never from the
 * ruleset, so an operator raising the promotional price tomorrow does not
 * raise it for a window that is already running.
 *
 * ── A FAILURE COSTS NOTHING AND EARNS NOTHING ───────────────────────────────
 *
 * Credits are released by the framework. The promotional photograph is handed
 * back here, by putting one back on `offer_photos_remaining` — and WITHOUT
 * touching `offer_expires_at`, so the offer reappears with the time it had
 * left rather than with a fresh day. Retrying a failed render must not be a
 * way to extend the window.
 *
 * ── THE RACE THAT MATTERS ───────────────────────────────────────────────────
 *
 * Two requests arriving together must not both take the last promotional
 * photograph. The claim is therefore a CONDITIONAL UPDATE — decrementing
 * `where offer_photos_remaining > 0` and the expiry still ahead — and the
 * loser sees zero rows updated and is charged the ordinary price instead. No
 * read-then-write, no advisory lock of our own, nothing that depends on the
 * two requests reaching the same process.
 */

/** How a photograph is being paid for. Settled later by `settlePhotoCharge`. */
export type PhotoCharge =
  /**
   * Taken against her granted offer. `actionId` is null when the promotional
   * price is zero, because there is nothing to reserve -- and the framework
   * refuses an amount below 1 anyway, which is the right refusal: a zero-Credit
   * hold is not a reservation, it is a no-op with a paper trail.
   */
  | { kind: 'offer'; actionId: string | null; credits: number }
  /** Credits are on hold against this action id until the render settles. */
  | { kind: 'paid'; actionId: string; credits: number }
  /** The economy is off, or nothing about this request is chargeable. */
  | { kind: 'unpriced' };

/** Why a photograph could not be started. Each maps to one HTTP answer. */
export type PhotoChargeRefusal =
  | { error: 'insufficient_credits'; status: 402; message: string; credits: number }
  | { error: 'photo_not_priced'; status: 503; message: string };

export type PhotoChargeOutcome =
  | { ok: true; charge: PhotoCharge }
  | { ok: false; refusal: PhotoChargeRefusal };

/**
 * Decide and take payment for one photograph, before the provider is called.
 *
 * Order is deliberate: the FREE window is tried first, so a customer inside it
 * is never charged even when they have Credits to spare, and never refused for
 * having none.
 */
export async function chargePhoto(
  db: Queryable,
  commerce: Pick<CommerceEnv, 'enabled'>,
  input: {
    userId: string;
    companionId: string;
    requestId?: string | null;
    /**
     * THE CLIENT'S KEY FOR THIS TAP, which becomes the paid action's own
     * idempotency key. The framework locks on it and replays rather than
     * charging twice, so a retry that gets this far still moves no money.
     *
     * Optional only for callers with no request behind them (a test, a
     * generator); a fresh key then means "charge me", which is what those
     * callers want.
     */
    requestKey?: string | null;
  },
): Promise<PhotoChargeOutcome> {
  /*
   * ONE KEY FOR BOTH PRICES. A retry must replay whichever way the first
   * attempt was paid for -- so the key cannot encode "offer" or "paid", or a
   * retry that arrived after her last free photograph was consumed would be
   * charged as a fresh purchase under a different key.
   */
  const actionKey = `my-ai-photo:${input.companionId}:${input.requestKey ?? randomUUID()}`;
  if (!commerce.enabled) return { ok: true, charge: { kind: 'unpriced' } };

  /*
   * HER OFFER FIRST, so a customer inside the window is never charged the
   * ordinary price even with Credits to spare, and -- when the promotional
   * price is zero -- never refused for having none.
   */
  const claimed = await claimOfferPhoto(db, input.companionId);
  if (claimed !== null) {
    if (claimed.credits === 0) return { ok: true, charge: { kind: 'offer', actionId: null, credits: 0 } };
    try {
      const begun = await beginPaidAction(db, commerce, {
        userId: input.userId,
        actionType: MY_AI_PHOTO_ACTION,
        idempotencyKey: actionKey,
        requestId: input.requestId ?? null,
        metadata: { companionId: input.companionId, offerKey: claimed.offerKey },
        /*
         * PRICED BY HER GRANT, not by the live ruleset. The framework's seam
         * for exactly this: another server authority decides the amount. The
         * `refId` names the grant, so the ledger records which offer, from
         * which ruleset version, set this price.
         */
        pricedBy: {
          source: 'my_ai_offer',
          resolve: async () => ({
            amount: claimed.credits,
            refId: `${claimed.offerKey}:v${claimed.rulesetVersion}:${input.companionId}`,
          }),
        },
      });
      return {
        ok: true,
        charge: { kind: 'offer', actionId: begun.action.id, credits: claimed.credits },
      };
    } catch (error) {
      /*
       * Could not pay the promotional price. PUT THE PHOTOGRAPH BACK before
       * refusing -- otherwise a customer who cannot afford it loses one from
       * their allotment for a render that never happened.
       */
      await returnOfferPhoto(db, input.companionId).catch(() => {});
      const refusal = asPhotoRefusal(error, claimed.credits);
      if (refusal) return { ok: false, refusal };
      throw error;
    }
  }

  const economy = await readMyAiEconomy(db, commerce);
  if (!economy.photo.ok) {
    /*
     * Nothing prices a wardrobe photograph in this environment. Refused rather
     * than given away: this is a render we pay a provider for, and an absent
     * row means nobody has decided, not that it is free. Only this request is
     * affected -- her offer, her chat, her gallery all still work.
     */
    return {
      ok: false,
      refusal: {
        error: 'photo_not_priced',
        status: 503,
        message: 'New photos are not available right now.',
      },
    };
  }

  try {
    const begun = await beginPaidAction(db, commerce, {
      userId: input.userId,
      actionType: MY_AI_PHOTO_ACTION,
      /*
       * THE CLIENT'S KEY, not a derived one. Deriving it from the request's
       * contents (companion + outfit, say) would make a genuine second
       * photograph of her in the same dress silently free; minting a fresh one
       * per call, as this did, makes a network retry a second purchase. Only
       * the client can tell those apart, so only the client mints it.
       */
      idempotencyKey: actionKey,
      requestId: input.requestId ?? null,
      metadata: { companionId: input.companionId },
    });
    return {
      ok: true,
      charge: { kind: 'paid', actionId: begun.action.id, credits: economy.photo.credits },
    };
  } catch (error) {
    const refusal = asPhotoRefusal(error, economy.photo.credits);
    if (refusal) return { ok: false, refusal };
    throw error;
  }
}

/**
 * Settle what `chargePhoto` started, once the render has finished or failed.
 *
 * Safe to call more than once for the same photograph: the framework's wallet
 * keys are derived from the action id, so a repeated capture or release writes
 * nothing the second time.
 */
export async function settlePhotoCharge(
  db: Db,
  commerce: Pick<CommerceEnv, 'enabled'>,
  photoId: string,
  charge: PhotoCharge,
  outcome: 'succeeded' | 'failed',
): Promise<void> {
  if (charge.kind === 'unpriced') return;

  // Credits first, where any were reserved. Both kinds can carry a hold.
  if (charge.actionId !== null) {
    if (outcome === 'succeeded') await capturePaidAction(db, commerce, { actionId: charge.actionId });
    else await releasePaidAction(db, commerce, { actionId: charge.actionId });
  }
  // A promotional photograph that failed goes back on her remaining count.
  if (charge.kind === 'offer' && outcome === 'failed') await returnClaimedPhoto(db, photoId);
}

/**
 * Give back a reservation for work that was never started.
 *
 * Separate from `settlePhotoCharge` because that one needs a photo id to
 * return a free claim, and this is for the case where no photo row exists:
 * nothing claimed it, so there is only a hold to release.
 */
export async function releasePhotoCharge(
  db: Db,
  commerce: Pick<CommerceEnv, 'enabled'>,
  charge: PhotoCharge,
  companionId: string,
): Promise<void> {
  if (charge.kind === 'unpriced') return;
  if (charge.actionId !== null) await releasePaidAction(db, commerce, { actionId: charge.actionId });
  // No photo row claimed it, so the count is put back against the companion.
  if (charge.kind === 'offer') await returnOfferPhoto(db, companionId).catch(() => {});
}

/**
 * Take one of the companion's promotional photographs, if any are hers to take.
 *
 * The terms come back with it, read from HER ROW rather than from the ruleset:
 * what she was granted is what she gets, whatever an operator has changed
 * since. Null means the offer was never made, has run out or has expired --
 * all of which lead to the ordinary price, and none of which is an error.
 */
async function claimOfferPhoto(
  db: Queryable,
  companionId: string,
): Promise<{ offerKey: string; rulesetVersion: number; credits: number } | null> {
  const [claimed] = await db
    .update(userCompanions)
    .set({
      offerPhotosRemaining: sql`${userCompanions.offerPhotosRemaining} - 1`,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(userCompanions.id, companionId),
        sql`${userCompanions.offerPhotosRemaining} > 0`,
        /*
         * `now()` is the DATABASE clock, on purpose. It is the clock the
         * expiry was written against and the one every environment shares, so
         * an API container with a drifting clock can neither open the window
         * early nor hold it open late.
         */
        sql`${userCompanions.offerExpiresAt} > now()`,
      ),
    )
    .returning({
      offerKey: userCompanions.offerKey,
      rulesetVersion: userCompanions.offerRulesetVersion,
      credits: userCompanions.offerCreditCost,
    });
  if (!claimed || claimed.offerKey === null || claimed.rulesetVersion === null || claimed.credits === null) {
    return null;
  }
  return { offerKey: claimed.offerKey, rulesetVersion: claimed.rulesetVersion, credits: claimed.credits };
}

/**
 * Put one promotional photograph back, without extending the window.
 *
 * `offerExpiresAt` is deliberately untouched: the customer gets the rest of
 * their original window, not a new one. Guarded on the row still carrying a
 * grant, so a returned photograph cannot appear on a companion whose offer
 * columns were cleared.
 */
async function returnOfferPhoto(db: Queryable, companionId: string): Promise<void> {
  await db
    .update(userCompanions)
    .set({
      offerPhotosRemaining: sql`${userCompanions.offerPhotosRemaining} + 1`,
      updatedAt: new Date(),
    })
    .where(and(eq(userCompanions.id, companionId), isNotNull(userCompanions.offerPhotosRemaining)));
}

/**
 * Hand back the promotional photograph a failed render had claimed.
 *
 * The photo row's flag is cleared FIRST, in the same transaction, and the
 * return happens only if that flag was still set. That is what stops a second
 * failure of the same retried render returning the same claim twice -- which
 * would hand out promotional photographs for free.
 */
async function returnClaimedPhoto(db: Db, photoId: string): Promise<void> {
  await db.transaction(async (tx) => {
    const [photo] = await tx
      .update(userCompanionPhotos)
      .set({ offerClaim: false })
      .where(and(eq(userCompanionPhotos.id, photoId), eq(userCompanionPhotos.offerClaim, true)))
      .returning({ companionId: userCompanionPhotos.companionId });
    // Already returned, or never a promotional claim. Nothing to give back.
    if (!photo) return;
    await tx
      .update(userCompanions)
      .set({
        offerPhotosRemaining: sql`${userCompanions.offerPhotosRemaining} + 1`,
        updatedAt: new Date(),
      })
      .where(and(eq(userCompanions.id, photo.companionId), isNotNull(userCompanions.offerPhotosRemaining)));
  });
}

/** Charge for building a companion. Only called when an operator priced it. */
export async function chargeCompanionCreation(
  db: Queryable,
  commerce: Pick<CommerceEnv, 'enabled'>,
  userId: string,
  requestId?: string | null,
  /** The client's key for this tap. See `chargePhoto`'s. */
  requestKey?: string | null,
): Promise<{ ok: true } | { ok: false; status: 402 | 503; error: string; message: string }> {
  try {
    /*
     * CAPTURED IMMEDIATELY, not held across the render.
     *
     * Unlike a photograph, what the customer bought here is the companion —
     * and she exists, with her chat and her attributes, even when the portrait
     * render fails. Holding the Credits until the picture landed would mean
     * refunding someone for a companion they still have and can still talk to.
     */
    const begun = await beginPaidAction(db, commerce, {
      userId,
      actionType: MY_AI_COMPANION_ACTION,
      idempotencyKey: `my-ai-companion:${userId}:${requestKey ?? randomUUID()}`,
      requestId: requestId ?? null,
      metadata: {},
    });
    await capturePaidAction(db, commerce, { actionId: begun.action.id });
    return { ok: true };
  } catch (error) {
    if (error instanceof WalletError) {
      if (error.code === 'insufficient_credits' || error.code === 'wallet_not_found') {
        return {
          ok: false,
          status: 402,
          error: 'insufficient_credits',
          message: 'You need more Credits to create a companion.',
        };
      }
      throw error;
    }
    if (
      error instanceof PaidActionError &&
      (error.code === 'not_priced' || error.code === 'configuration_changed')
    ) {
      return {
        ok: false,
        status: 503,
        error: 'my_ai_unavailable',
        message: 'Creating a companion is not available right now.',
      };
    }
    throw error;
  }
}

/**
 * The two refusals a customer can act on, told apart from genuine faults.
 *
 * Anything else is returned as null and rethrown by the caller: a database
 * failure must never reach somebody as "you need more Credits".
 */
function asPhotoRefusal(error: unknown, credits: number): PhotoChargeRefusal | null {
  if (error instanceof WalletError) {
    // No wallet at all is the same situation as an empty one.
    if (error.code === 'insufficient_credits' || error.code === 'wallet_not_found') {
      return {
        error: 'insufficient_credits',
        status: 402,
        message: 'You need more Credits for another photo.',
        credits,
      };
    }
    return null;
  }
  if (
    error instanceof PaidActionError &&
    (error.code === 'not_priced' || error.code === 'configuration_changed')
  ) {
    return {
      error: 'photo_not_priced',
      status: 503,
      message: 'New photos are not available right now.',
    };
  }
  return null;
}
