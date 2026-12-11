import type { Db } from '../../db/client.js';
import type { CommerceEnv } from '../../env.js';
import {
  actionCostFor,
  allowanceFor,
  economyNow,
  offerFor,
  resolveRuleset,
  type OfferView,
} from '../economy-resolver.js';
import type { EconomyOfferEligibility } from '@over18/shared';
import { isPremium } from '../customer-economy.js';

/**
 * WHAT THE ECONOMY SAYS ABOUT MY AI, read in one place.
 *
 * Four questions: what the welcome wardrobe offer promises a new companion,
 * how many companions an account may hold, what a paid photograph costs, and
 * what building a companion costs. All four are Admin-configured per
 * environment and none is a constant here.
 *
 * ── WHY THIS MODULE EXISTS AT ALL ───────────────────────────────────────────
 *
 * Because of what happened on 2026-10-06. Chat became a paid action, the live
 * production ruleset had no `text_message` row, the economy fails closed, and
 * every chat refused for two days. The lesson was not "be careful"; it was
 * that each surface has to decide, deliberately and in writing, what an
 * unconfigured economy means FOR IT. So this module answers each question
 * with a shape that forces the caller to handle the unconfigured case, and
 * states the choice made for every one:
 *
 *   welcome offer  missing -> NO OFFER. Nobody is promised a photograph that
 *                  cannot be priced, and nothing breaks. The countdown simply
 *                  does not appear.
 *   cap            missing -> NO LIMIT, which is today's behaviour. A cap that
 *                  appeared from nowhere would lock people out of a feature
 *                  they already use.
 *   paid photo     missing -> NOT PURCHASABLE. Refused, politely, and only
 *                  that request: a 53-second render we pay a provider for is
 *                  never given away because a row is absent. Offer photos
 *                  still work.
 *   creation       missing or disabled -> FREE. An absent row means nobody has
 *                  said, and the companion is the thing the whole feature is
 *                  for.
 *
 * Note the asymmetry between `creation` and `paid photo`, which is deliberate.
 * The safe reading of "nobody has said" differs: giving away creation costs us
 * one render that is already free today, while giving away photographs on a
 * mispublished ruleset is an open tab at the provider.
 *
 * ── AND WHEN THE ECONOMY IS OFF ─────────────────────────────────────────────
 *
 * Nothing is charged, which every other money surface does too. The welcome
 * offer is also off: a countdown that promises a free photograph is meaningless
 * where the alternative is free as well, and showing one would be a lie about
 * scarcity.
 */

/** The welcome wardrobe offer's published terms, or why there is no offer. */
export type WelcomeOffer =
  | { ok: true; terms: OfferView }
  | { ok: false; reason: 'economy_off' | 'not_configured' | 'offer_disabled' };

/** The most companions an account may hold, or why there is no ceiling. */
export type CompanionCap =
  | { ok: true; max: number }
  | { ok: false; reason: 'economy_off' | 'not_configured' | 'unlimited' };

/** What a paid photograph costs, or why one cannot be sold right now. */
export type PhotoPrice =
  | { ok: true; credits: number }
  | { ok: false; reason: 'economy_off' | 'not_priced' };

/**
 * What building a companion costs. `free` is a first-class answer.
 *
 * `credits` MAY BE ZERO. `my_ai_companion` is the one action the catalogue
 * lets an operator enable at zero, so that free creation is a price they can
 * see and change rather than an action that looks switched off. A caller must
 * therefore check the number, not just `ok`.
 */
export type CreationPrice =
  | { ok: true; credits: number }
  | { ok: false; reason: 'economy_off' | 'free' };

export const MY_AI_PHOTO_ACTION = 'my_ai_photo';
export const MY_AI_COMPANION_ACTION = 'my_ai_companion';
export const WELCOME_OFFER_KEY = 'welcome_wardrobe';
const MAX_COMPANIONS_ALLOWANCE = 'my_ai_max_companions';

export interface MyAiEconomy {
  /** The ruleset version every answer here was read from, for the audit trail. */
  rulesetVersion: number | null;
  welcome: WelcomeOffer;
  cap: CompanionCap;
  photo: PhotoPrice;
  creation: CreationPrice;
}

/**
 * Everything My AI needs from the live ruleset, in one read.
 *
 * One call rather than four so a publish landing mid-request cannot price a
 * photograph from one version and its offer from another.
 */
export async function readMyAiEconomy(
  /*
   * Only reads, so it takes anything that can run one -- a connection or a
   * transaction. The callers that price a photograph now do so INSIDE the
   * slot's transaction, and a parameter typed `Db` would shut them out of
   * their own reads.
   */
  db: Pick<Db, 'select' | 'selectDistinctOn' | 'execute'>,
  commerce: Pick<CommerceEnv, 'enabled'>,
): Promise<MyAiEconomy> {
  if (!commerce.enabled) {
    return {
      rulesetVersion: null,
      welcome: { ok: false, reason: 'economy_off' },
      cap: { ok: false, reason: 'economy_off' },
      photo: { ok: false, reason: 'economy_off' },
      creation: { ok: false, reason: 'economy_off' },
    };
  }

  const now = await economyNow(db);
  const resolved = await resolveRuleset(db, now);
  if (!resolved.ok) {
    /*
     * No published ruleset at all. Treated exactly as an unconfigured one,
     * rather than as a fault: an environment that has never published is a
     * normal state for a fresh deployment, and My AI must still work in it.
     */
    return {
      rulesetVersion: null,
      welcome: { ok: false, reason: 'not_configured' },
      cap: { ok: false, reason: 'not_configured' },
      photo: { ok: false, reason: 'not_priced' },
      creation: { ok: false, reason: 'free' },
    };
  }

  const ruleset = resolved.value;

  const offer = offerFor(ruleset, WELCOME_OFFER_KEY);
  const welcome: WelcomeOffer = offer.ok
    ? { ok: true, terms: offer.offer }
    : // Told apart so that a log can answer "why has the countdown stopped
      // appearing": nobody configured it, or somebody switched it off.
      { ok: false, reason: offer.reason === 'offer_disabled' ? 'offer_disabled' : 'not_configured' };

  const max = allowanceFor(ruleset, MAX_COMPANIONS_ALLOWANCE);
  const cap: CompanionCap = !max.ok
    ? { ok: false, reason: 'not_configured' }
    : max.value <= 0
      ? { ok: false, reason: 'unlimited' }
      : { ok: true, max: max.value };

  const photoCost = actionCostFor(ruleset, MY_AI_PHOTO_ACTION);
  const photo: PhotoPrice = photoCost.ok
    ? { ok: true, credits: photoCost.cost.creditCost }
    : { ok: false, reason: 'not_priced' };

  const creationCost = actionCostFor(ruleset, MY_AI_COMPANION_ACTION);
  const creation: CreationPrice = creationCost.ok
    ? { ok: true, credits: creationCost.cost.creditCost }
    : { ok: false, reason: 'free' };

  return { rulesetVersion: ruleset.ref.version, welcome, cap, photo, creation };
}

/**
 * Whether this customer is the kind of customer the offer is for.
 *
 * Read ONCE, at the grant, and never again: somebody who cancels does not lose
 * a window they were already given, and somebody who subscribes afterwards
 * does not gain one. That is what makes the snapshot on her row the whole
 * truth about her offer.
 *
 * An unreadable subscription is treated as NOT eligible for a targeted offer,
 * and still eligible for an untargeted one. The alternative -- guessing a tier
 * -- would either hand a Premium-only offer to a free account or deny an
 * offer to somebody entitled to it, and an offer is not worth being wrong
 * about in either direction.
 */
export async function offerEligible(
  db: Db,
  userId: string,
  eligibility: string,
): Promise<boolean> {
  if (eligibility === ('all' satisfies EconomyOfferEligibility)) return true;
  /*
   * ASKED OF `customer-economy`, NOT DERIVED HERE. Premium is worked out in
   * exactly one place in this codebase -- `subscription-state.test.ts` pins
   * the list of modules allowed near the subscription service -- because two
   * derivations are how two screens come to disagree about what somebody has
   * paid for. An offer is not a good enough reason to start a second one.
   */
  const premium = await isPremium(db, userId);
  if (premium === null) return false;
  return eligibility === 'premium' ? premium : !premium;
}

/** The terms to stamp on a companion made now, or null when nothing is on offer. */
export interface OfferGrant {
  offerKey: string;
  rulesetVersion: number;
  expiresAt: Date;
  /**
   * The configured window, carried through UNCHANGED.
   *
   * Stored alongside the deadline because it cannot be recovered from it: the
   * stamp happens when her render finishes, so the gap between her row and her
   * deadline is the window plus the provider's time that day. Clients used to
   * round that gap to the nearest hour and call it the duration.
   */
  durationMinutes: number;
  photosRemaining: number;
  creditCost: number;
}

/**
 * The welcome offer as it would be granted to a companion finished now.
 *
 * The expiry is computed HERE and stored as an instant, so that re-configuring
 * the duration never reaches back and shortens a window somebody is already
 * watching count down.
 */
export function grantFrom(economy: MyAiEconomy, madeAt: Date): OfferGrant | null {
  if (!economy.welcome.ok || economy.rulesetVersion === null) return null;
  const { terms } = economy.welcome;
  return {
    offerKey: WELCOME_OFFER_KEY,
    rulesetVersion: economy.rulesetVersion,
    expiresAt: new Date(madeAt.getTime() + terms.durationMinutes * 60 * 1000),
    // Exactly as configured. Not re-derived from `expiresAt`, which is the
    // same number only until somebody changes how the deadline is computed.
    durationMinutes: terms.durationMinutes,
    photosRemaining: terms.photoCount,
    creditCost: terms.creditCost,
  };
}
