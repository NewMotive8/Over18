/**
 * Economy configuration -- the key catalogue and the admin wire types (P1).
 *
 * The catalogue fixes which KEYS a configuration may use; it never fixes a
 * VALUE. Every price, cost, grant and allowance is an admin-entered number,
 * published through the draft -> review -> publish workflow.
 */

/* ------------------------------------------------------------------ *
 * The key catalogue (PRD v1.2 §8, §9, §31)
 * ------------------------------------------------------------------ */

/**
 * Plan features: structured machine-readable rules (PRD §9 Premium benefits),
 * never customer-facing text. A published plan states every flag explicitly.
 */
export const PLAN_FEATURE_KEYS = [
  'unlimited_text',
  'full_character_access',
  'advanced_media_access',
  'voice_access',
] as const;
export type PlanFeatureKey = (typeof PLAN_FEATURE_KEYS)[number];
export type PlanFeatures = Record<PlanFeatureKey, boolean>;

export const ECONOMY_QUALITY_TIERS = ['standard', 'high'] as const;
export type EconomyQualityTier = (typeof ECONOMY_QUALITY_TIERS)[number];

/**
 * The action types a ruleset may price (PRD §8), with the unit each is priced
 * in and whether its costs are split into duration tiers. Locked photos and
 * videos are priced per asset (the commercial boundary), not here.
 */
export const ECONOMY_ACTION_CATALOGUE = {
  image: { unit: 'per_action', durationTiers: 'forbidden' },
  voice_message: { unit: 'per_action', durationTiers: 'forbidden' },
  voice_call: { unit: 'per_minute', durationTiers: 'forbidden' },
  video: { unit: 'per_action', durationTiers: 'required' },
  /**
   * One exchange in text chat: the visitor's message and the reply it produces,
   * charged once. Premium does not make it free -- Premium is access, Credits
   * are consumption -- and a conversation's automatic opening greeting is not an
   * exchange the visitor asked for, so it is never charged.
   *
   * LAST ON PURPOSE: the admin's "add an action cost" row defaults to the first
   * entry, so inserting this at the top would have quietly changed what an
   * operator sees when they add a cost.
   */
  text_message: { unit: 'per_action', durationTiers: 'forbidden' },

  /**
   * A wardrobe photograph of a companion the customer built in My AI.
   *
   * NOT the same thing as `image`, which prices a catalogue character's locked
   * photo: a different provider, a different cost per render, and an operator
   * must be able to move one without moving the other.
   *
   * Her first wardrobe photographs may be free for a while after she is made
   * -- see the `welcome_wardrobe` OFFER, whose terms are captured onto her at
   * creation. That offer is settled before this cost is ever consulted, so a
   * companion carrying an offer still gets her free photo in an environment
   * where nobody published a price, and only the paid ones are refused.
   */
  my_ai_photo: { unit: 'per_action', durationTiers: 'forbidden' },

  /**
   * Building a companion in My AI.
   *
   * The one action that may be ENABLED at zero Credits (`zeroCost`), because
   * free creation is a decision somebody made rather than a price nobody set.
   * An operator moving it to a real number is an ordinary edit; an operator
   * seeing "0 Credits, enabled" is being told the truth.
   */
  my_ai_companion: { unit: 'per_action', durationTiers: 'forbidden', zeroCost: 'allowed' },
} as const satisfies Record<
  string,
  {
    unit: 'per_action' | 'per_minute';
    durationTiers: 'required' | 'forbidden';
    /**
     * Whether this action may be priced at zero while still ENABLED.
     *
     * ── WHY THIS EXISTS, AGAINST THE RULE RIGHT BELOW IT ──────────────────
     *
     * The house rule is that a free action is disabled, not priced at 0, and
     * for everything consumable that is the safer reading: a cost that has
     * silently become 0 is indistinguishable from one nobody set, and the
     * difference is a provider bill somebody pays.
     *
     * Creation is the case the rule gets wrong. "Free to make a companion"
     * is a deliberate, enabled part of the product, not an absence of
     * configuration, and expressing it by switching the action OFF makes the
     * Admin screen say the opposite of what is true. So the exception is
     * opt-in, per action, and visible here rather than hidden in a
     * validator.
     */
    zeroCost?: 'allowed';
  }
>;
export type EconomyActionType = keyof typeof ECONOMY_ACTION_CATALOGUE;
export const ECONOMY_ACTION_TYPES = Object.keys(ECONOMY_ACTION_CATALOGUE) as EconomyActionType[];

/**
 * THE ALLOWANCES A RULESET MAY DEFINE.
 *
 * Not all of them are compulsory -- see `ECONOMY_REQUIRED_ALLOWANCE_KEYS`.
 * This is the permitted set, and it is also what the Admin screen offers.
 */
export const ECONOMY_ALLOWANCE_KEYS = [
  'free_first_conversation_messages',
  'free_daily_messages',
  'signup_grant_credits',
  'grace_period_days',
  'reward_monthly_cap_credits',
  /**
   * The most companions one account may hold. 0 means no limit.
   *
   * This is the brake on the free offer, not the price: creation is free, so
   * without a cap the free photo is unbounded -- ten companions is ten free
   * renders, each on top of the render that drew her.
   */
  'my_ai_max_companions',
] as const;
export type EconomyAllowanceKey = (typeof ECONOMY_ALLOWANCE_KEYS)[number];

/**
 * WHAT EACH ALLOWANCE IS CALLED, FOR PEOPLE.
 *
 * The keys above are column values and have to stay stable; nobody
 * administering the site should have to read `my_ai_max_companions` and work
 * out that it caps how many characters an account may build. So every key
 * carries a label and a sentence, and the Admin screen shows those with the
 * key underneath for anyone cross-referencing a ruleset.
 *
 * `satisfies Record<EconomyAllowanceKey, ...>` is the point of the type: add
 * a key to the list above and this file stops compiling until it is named.
 * A label that only exists in the console would be forgotten there.
 *
 * ── zeroMeans ───────────────────────────────────────────────────────────────
 *
 * Some allowances read a zero as "no limit" rather than "none allowed", which
 * is the opposite of what the number looks like. Where that is so, it is
 * declared here and the screen offers it as a NAMED choice rather than
 * expecting somebody to know to type 0.
 */
export const ECONOMY_ALLOWANCE_CATALOGUE = {
  free_first_conversation_messages: {
    label: 'Free messages in a first conversation',
    describes: 'How many messages a new customer may send a character before paying.',
  },
  free_daily_messages: {
    label: 'Free messages per day',
    describes: 'How many messages a free customer may send each day.',
  },
  signup_grant_credits: {
    label: 'Credits granted at sign-up',
    describes: 'What a new account starts with.',
  },
  grace_period_days: {
    label: 'Grace period (days)',
    describes: 'How long a lapsed subscription keeps its benefits.',
  },
  reward_monthly_cap_credits: {
    label: 'Monthly reward cap (Credits)',
    describes: 'The most one customer may earn from rewards in a month.',
  },
  my_ai_max_companions: {
    label: 'Maximum characters per account',
    describes: 'How many characters one account may build in My AI.',
    zeroMeans: 'unlimited',
  },
} as const satisfies Record<EconomyAllowanceKey, { label: string; describes: string; zeroMeans?: 'unlimited' }>;

export type EconomyAllowanceEntry = {
  label: string;
  describes: string;
  zeroMeans?: 'unlimited';
};

/** The allowance's own name and sentence; never the bare key, in front of a person. */
export function allowanceEntry(key: string): EconomyAllowanceEntry {
  const entry = (ECONOMY_ALLOWANCE_CATALOGUE as Record<string, EconomyAllowanceEntry | undefined>)[key];
  /*
   * An unknown key is shown as itself rather than hidden. A ruleset published
   * before a key was retired still carries it, and silently dropping a value
   * somebody is looking at is worse than printing a key they can search for.
   */
  return entry ?? { label: key, describes: '' };
}

/** Whether this allowance reads 0 as "no limit". */
export const allowanceZeroIsUnlimited = (key: string): boolean => allowanceEntry(key).zeroMeans === 'unlimited';

/**
 * The allowances every published ruleset must define (PRD §8, §31).
 *
 * ── WHY THIS IS A SUBSET AND NOT SIMPLY ALL OF THEM ─────────────────────────
 *
 * It used to be all of them, because at the time all of them gated something
 * a customer could not do without. Adding a key to the full list now would
 * make every existing DRAFT unpublishable until somebody filled the new field
 * in -- including a draft that only moves the price of a credit pack, in an
 * environment whose operators do not use the feature the key belongs to. One
 * team's new setting would block another team's release.
 *
 * So a key is required here only when the product genuinely cannot run
 * without a number for it. The My AI allowances are not in that class: an
 * unconfigured free-photo window means no offer, and an unconfigured cap means
 * no cap, both of which are safe, deliberate readings written down in
 * `my-ai-economy.ts` rather than guesses.
 */
export const ECONOMY_REQUIRED_ALLOWANCE_KEYS = [
  'free_first_conversation_messages',
  'free_daily_messages',
  'signup_grant_credits',
  'grace_period_days',
  'reward_monthly_cap_credits',
] as const satisfies readonly EconomyAllowanceKey[];

/* ------------------------------------------------------------------ *
 * Draft inputs (admin -> server)
 * ------------------------------------------------------------------ */

export interface PlanDraftInput {
  displayName: string;
  billingPeriodMonths: number;
  priceMinor: number;
  currency: string;
  monthlyIncludedCredits: number;
  features: Partial<Record<PlanFeatureKey, boolean>>;
  /** False retires the plan: still in effect for existing subscribers, not offered. */
  isPurchasable: boolean;
}

export interface PackDraftInput {
  displayName: string;
  credits: number;
  priceMinor: number;
  currency: string;
  sortOrder: number;
  isBestValue: boolean;
  isPurchasable: boolean;
  /** The store's label ("Best value"), 1-40 characters; null or absent for none. */
  badge?: string | null;
  /** Credits given on top of `credits`, as the `bonus` class; absent means 0. */
  bonusCredits?: number;
  /** The regular price while `priceMinor` is promotional; must be higher. Null or absent: no promotion. */
  wasPriceMinor?: number | null;
  /** ISO 8601 end of the promotion; needs `wasPriceMinor`. Null or absent: no end. */
  promotionEndsAt?: string | null;
}

export interface ActionCostInput {
  actionType: string;
  qualityTier: string;
  maxDurationSeconds: number | null;
  unit: 'per_action' | 'per_minute';
  creditCost: number;
  enabled: boolean;
}

export interface RewardInput {
  rewardKey: string;
  credits: number;
  perUserCap: number | null;
  enabled: boolean;
}

/**
 * One offer as the Admin screen submits it.
 *
 * `offerKey` is a plain string here, as every other input in this file is:
 * validation belongs to the server, which is the only thing that can refuse.
 */
export interface OfferInput {
  offerKey: string;
  enabled: boolean;
  durationMinutes: number;
  photoCount: number;
  creditCost: number;
  eligibility: string;
}

export interface RulesetDraftInput {
  actionCosts: ActionCostInput[];
  allowances: Record<string, number>;
  rewards: RewardInput[];
  /**
   * OPTIONAL ON THE WAY IN, always present on the way out.
   *
   * An older Admin build, or a saved draft from before offers existed, submits
   * a ruleset with no `offers` key at all. Treating that as "no offers" is
   * right -- it is what the operator last saw -- while demanding the field
   * would have made every open draft unsaveable the moment this shipped.
   */
  offers?: OfferInput[];
}

/* ------------------------------------------------------------------ *
 * Admin views (server -> admin)
 * ------------------------------------------------------------------ */

/**
 * Where a version stands at the database clock's "now". `scheduled`,
 * `active` and `superseded` are derived from `effectiveFrom`; only `draft`,
 * published and `cancelled` are stored.
 */
export type EconomyVersionState = 'draft' | 'scheduled' | 'active' | 'superseded' | 'cancelled';

export interface EconomyVersionMeta {
  id: string;
  version: number;
  state: EconomyVersionState;
  effectiveFrom: string | null;
  createdAt: string;
  updatedAt: string;
  createdBy: string | null;
  publishedAt: string | null;
  publishedBy: string | null;
  publishReason: string | null;
  cancelledAt: string | null;
  cancelledBy: string | null;
  cancelReason: string | null;
}

export type AdminPlanVersion = EconomyVersionMeta &
  Omit<PlanDraftInput, 'features'> & {
    /** As stored. A published version carries exactly the catalogue flags. */
    features: Record<string, unknown>;
  };
export type AdminPackVersion = EconomyVersionMeta & PackDraftInput;
export type AdminRulesetVersion = EconomyVersionMeta &
  Omit<RulesetDraftInput, 'offers'> & { offers: OfferInput[] };

export interface EconomyConfigurationView {
  /** The database instant the states were derived at. */
  asOf: string;
  plans: Array<{ code: string; versions: AdminPlanVersion[] }>;
  packs: Array<{ code: string; versions: AdminPackVersion[] }>;
  rulesets: AdminRulesetVersion[];
  catalogue: {
    planFeatures: readonly PlanFeatureKey[];
    qualityTiers: readonly EconomyQualityTier[];
    actions: typeof ECONOMY_ACTION_CATALOGUE;
    allowances: readonly EconomyAllowanceKey[];
    offers: typeof ECONOMY_OFFER_CATALOGUE;
    offerEligibilities: readonly EconomyOfferEligibility[];
  };
}

/** One changed value: what is live now, and what the draft would make it. */
export interface EconomyFieldChange {
  field: string;
  before: unknown;
  after: unknown;
}

export interface EconomyDraftDiff {
  kind: 'plan' | 'pack' | 'ruleset';
  /** The plan or pack code; null for the ruleset. */
  code: string | null;
  draftVersion: number;
  /** The version the draft would supersede, or null when there is none live. */
  liveVersion: number | null;
  changes: EconomyFieldChange[];
}

export interface EconomyPublishReview {
  asOf: string;
  /** Pass back to publish: it fails if any draft changed after this review. */
  draftSetToken: string;
  diff: EconomyDraftDiff[];
  /** Blocking: while any exist, publishing is refused. */
  errors: string[];
  /** Shown, never blocking (PRD §31: the margin guard warns, it does not block). */
  warnings: string[];
}

export interface EconomyPublishResult {
  published: Array<{ kind: 'plan' | 'pack' | 'ruleset'; code: string | null; id: string; version: number; effectiveFrom: string }>;
}

/* ------------------------------------------------------------------ *
 * Offers & promotions
 * ------------------------------------------------------------------ */

/**
 * THE OFFERS A RULESET MAY DEFINE.
 *
 * ── WHY AN OFFER IS NOT AN ACTION COST, A REWARD OR AN ALLOWANCE ────────────
 *
 * It looks like all three and behaves like none of them. An action cost prices
 * something a customer does, every time, for everyone. A reward pays Credits
 * out. An allowance is a single number. An offer is a set of TERMS, granted to
 * one customer at one moment, that must keep applying on its own terms after
 * an operator has changed the configuration it came from.
 *
 * That last property is the whole reason offers live inside the ruleset rather
 * than in a console of their own: a ruleset is already versioned, scheduled,
 * reviewed as a diff and audited on publish. "What was on offer when she was
 * made" is answerable because the version that said so is still there.
 *
 * KEPT DELIBERATELY SMALL. This is not a promotion engine: no stacking, no
 * codes, no per-cohort targeting, no schedule of its own. One offer, five
 * fields, extensible by adding a key here when a second offer is actually
 * wanted.
 */
export const ECONOMY_OFFER_CATALOGUE = {
  /**
   * The welcome wardrobe offer: a new My AI companion's first photographs,
   * free or discounted, for a while after she is successfully made.
   *
   * The clock starts at SUCCESSFUL creation, not at the attempt. A companion
   * whose portrait failed has nothing to dress, and starting her window
   * anyway would spend it while she was unusable.
   */
  welcome_wardrobe: {
    grants: 'my_ai_photo',
    label: 'Welcome wardrobe',
    describes: "A new companion's first wardrobe photographs, for a limited time after she is made.",
  },
} as const satisfies Record<string, { grants: EconomyActionType; label: string; describes: string }>;

export type EconomyOfferKey = keyof typeof ECONOMY_OFFER_CATALOGUE;
export const ECONOMY_OFFER_KEYS = Object.keys(ECONOMY_OFFER_CATALOGUE) as EconomyOfferKey[];

/**
 * Who an offer is for.
 *
 * `premium` and `free` read the customer's subscription AT THE MOMENT OF THE
 * GRANT, and never again: someone who cancels does not lose a window they were
 * already given, and someone who subscribes later does not gain one.
 */
export const ECONOMY_OFFER_ELIGIBILITIES = ['all', 'premium', 'free'] as const;
export type EconomyOfferEligibility = (typeof ECONOMY_OFFER_ELIGIBILITIES)[number];

/** The units an operator may express a window in. Stored as minutes. */
export const ECONOMY_OFFER_DURATION_UNITS = ['minutes', 'hours', 'days'] as const;
export type EconomyOfferDurationUnit = (typeof ECONOMY_OFFER_DURATION_UNITS)[number];

const MINUTES_IN: Record<EconomyOfferDurationUnit, number> = {
  minutes: 1,
  hours: 60,
  days: 60 * 24,
};

/** A window in an operator's chosen unit, as the minutes it is stored in. */
export function offerDurationToMinutes(value: number, unit: EconomyOfferDurationUnit): number {
  return value * MINUTES_IN[unit];
}

/**
 * Stored minutes, back in the largest unit that divides them exactly.
 *
 * So 1440 shows as "1 day" rather than "1440 minutes", and 90 stays "90
 * minutes" rather than becoming a rounded "1 hour" that would quietly change
 * the offer the next time somebody saved the screen.
 */
export function offerDurationFromMinutes(
  minutes: number,
): { value: number; unit: EconomyOfferDurationUnit } {
  for (const unit of ['days', 'hours'] as const) {
    if (minutes % MINUTES_IN[unit] === 0) return { value: minutes / MINUTES_IN[unit], unit };
  }
  return { value: minutes, unit: 'minutes' };
}

/** One offer's terms, as the Admin screen edits them and the server stores them. */
export interface EconomyOfferView {
  offerKey: EconomyOfferKey;
  enabled: boolean;
  /** How long the offer stays open, from the grant. Stored in minutes. */
  durationMinutes: number;
  /** How many promotional photographs it covers. */
  photoCount: number;
  /** What each one costs while the offer is open. ZERO IS MEANINGFUL HERE. */
  creditCost: number;
  eligibility: EconomyOfferEligibility;
}

/**
 * The terms actually granted to one companion, captured at creation.
 *
 * A snapshot, not a reference. Once this is written an operator cannot reach
 * it: shortening the window, dropping the count or raising the price changes
 * what the NEXT companion gets and nothing about this one. That is the
 * promise the Admin screen makes, and this type is where it is kept.
 */
export interface GrantedOffer {
  offerKey: EconomyOfferKey;
  /** The ruleset version these terms were read from, for audit. */
  rulesetVersion: number;
  expiresAt: string;
  photosRemaining: number;
  creditCost: number;
}

/**
 * Whether an offer's terms are worth anything right now.
 *
 * Both conditions, because they fail for different reasons and both are
 * ordinary: the window closes on its own, and the photographs run out.
 */
export function grantedOfferOpen(
  granted: Pick<GrantedOffer, 'expiresAt' | 'photosRemaining'>,
  nowMs: number,
): boolean {
  if (granted.photosRemaining <= 0) return false;
  const ends = Date.parse(granted.expiresAt);
  return Number.isFinite(ends) && ends > nowMs;
}
