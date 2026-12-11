/*
 * Offers & promotions, and the terms granted to one companion.
 *
 * TWO TABLES BECAUSE THERE ARE TWO FACTS. `economy_ruleset_offers` is what an
 * operator has configured, versioned with the rest of the ruleset. The columns
 * on `user_companions` are what one customer was actually given, copied at the
 * moment she was made -- so a later edit changes the next companion and
 * nothing about her.
 */
CREATE TABLE "economy_ruleset_offers" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "ruleset_id" uuid NOT NULL REFERENCES "economy_rulesets"("id") ON DELETE CASCADE,
  "offer_key" text NOT NULL,
  "enabled" boolean NOT NULL DEFAULT true,
  "duration_minutes" integer NOT NULL,
  "photo_count" integer NOT NULL,
  -- Zero is a real price here, unlike an action cost: a promotional photo at
  -- no charge is the point of the offer, not a value nobody set.
  "credit_cost" integer NOT NULL,
  "eligibility" text NOT NULL DEFAULT 'all'
);

CREATE UNIQUE INDEX "economy_ruleset_offers_key_idx"
  ON "economy_ruleset_offers" ("ruleset_id", "offer_key");

ALTER TABLE "economy_ruleset_offers"
  ADD CONSTRAINT "economy_ruleset_offers_key_format"
    CHECK ("offer_key" ~ '^[a-z][a-z0-9_]{1,63}$'),
  ADD CONSTRAINT "economy_ruleset_offers_duration"
    CHECK ("duration_minutes" > 0),
  ADD CONSTRAINT "economy_ruleset_offers_photo_count"
    CHECK ("photo_count" > 0),
  ADD CONSTRAINT "economy_ruleset_offers_credit_cost"
    CHECK ("credit_cost" >= 0),
  ADD CONSTRAINT "economy_ruleset_offers_eligibility"
    CHECK ("eligibility" IN ('all', 'premium', 'free'));

/*
 * The snapshot. Five columns that travel together: an offer is a set of terms,
 * and half a set is a bug rather than a weaker offer -- hence the all-or-none
 * check, which makes a partial write impossible to store.
 *
 * Every existing companion gets NULL, which is no offer. Nobody is granted a
 * welcome offer retroactively.
 */
ALTER TABLE "user_companions"
  ADD COLUMN "offer_key" text,
  ADD COLUMN "offer_ruleset_version" integer,
  ADD COLUMN "offer_expires_at" timestamptz,
  ADD COLUMN "offer_photos_remaining" integer,
  ADD COLUMN "offer_credit_cost" integer;

ALTER TABLE "user_companions"
  ADD CONSTRAINT "user_companions_offer_whole"
    CHECK (
      ("offer_key" IS NULL AND "offer_ruleset_version" IS NULL AND "offer_expires_at" IS NULL
        AND "offer_photos_remaining" IS NULL AND "offer_credit_cost" IS NULL)
      OR
      ("offer_key" IS NOT NULL AND "offer_ruleset_version" IS NOT NULL AND "offer_expires_at" IS NOT NULL
        AND "offer_photos_remaining" IS NOT NULL AND "offer_credit_cost" IS NOT NULL)
    ),
  ADD CONSTRAINT "user_companions_offer_photos_remaining"
    CHECK ("offer_photos_remaining" IS NULL OR "offer_photos_remaining" >= 0),
  ADD CONSTRAINT "user_companions_offer_credit_cost"
    CHECK ("offer_credit_cost" IS NULL OR "offer_credit_cost" >= 0);

-- Finding the companions whose offer is still worth something.
CREATE INDEX "user_companions_offer_open_idx"
  ON "user_companions" ("user_id", "offer_expires_at")
  WHERE "offer_photos_remaining" > 0;

/*
 * Which photographs were taken against the offer rather than bought.
 *
 * Needed at SETTLEMENT, about a minute after the request that started the
 * render has gone: a failure has to put back whichever kind of payment this
 * photograph consumed.
 */
ALTER TABLE "user_companion_photos"
  ADD COLUMN "offer_claim" boolean NOT NULL DEFAULT false;

/*
 * A CREDIT COST OF ZERO, for the one action that is allowed one.
 *
 * "A free action is disabled, not priced at 0" is a product rule with an
 * exception: `my_ai_companion` may be enabled at zero, so that free creation
 * is a price an operator can see and change rather than an action that looks
 * switched off. WHICH actions may do that lives in the shared catalogue,
 * which this table cannot read -- so the application keeps that rule and the
 * database enforces only what is true of every row: never negative.
 */
ALTER TABLE "economy_ruleset_action_costs"
  DROP CONSTRAINT "economy_ruleset_action_costs_cost_positive";

ALTER TABLE "economy_ruleset_action_costs"
  ADD CONSTRAINT "economy_ruleset_action_costs_cost_positive"
    CHECK ("credit_cost" >= 0);
