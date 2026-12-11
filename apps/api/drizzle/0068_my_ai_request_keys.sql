/*
 * Two facts that were being guessed at.
 *
 * NOTE ON STYLE: plain ASCII, no semicolons inside comments, and no
 * procedural blocks. The migration runner splits this file on semicolons, so
 * a semicolon in a sentence tears the comment in half and the remainder is
 * handed to the server as SQL. Non-ASCII breaks it too, because the client
 * encoding is not UTF8 everywhere this runs.
 *
 * == 1. THE OFFER DURATION, STORED RATHER THAN INFERRED ==
 *
 * Her grant records the DEADLINE but not the window it came from, so a client
 * that wanted to say "available for 24 hours" had to subtract her creation
 * time from the deadline and round. That is not the duration: the grant is
 * stamped when her render finishes, so the difference also carries however
 * long the provider took that day. Rounding hid it for a 24-hour window and
 * broke a 90-minute one.
 *
 * It travels with the other five columns, because an offer is a set of terms
 * and half a set is a bug, so it joins the all-or-none check.
 */
ALTER TABLE "user_companions"
  ADD COLUMN "offer_duration_minutes" integer;

/*
 * Existing grants: filled from the ruleset version each was granted under,
 * which is exactly what was configured at the time.
 */
UPDATE "user_companions" AS c
SET "offer_duration_minutes" = o."duration_minutes"
FROM "economy_rulesets" AS r
JOIN "economy_ruleset_offers" AS o ON o."ruleset_id" = r."id"
WHERE c."offer_key" IS NOT NULL
  AND o."offer_key" = c."offer_key"
  AND r."version" = c."offer_ruleset_version";

/*
 * A grant whose configured duration is no longer on record is dropped whole
 * rather than left partial. The check below would refuse it anyway, and a
 * duration cannot be invented, which is the very thing this column prevents.
 *
 * Expected to touch no rows on Staging or Production: every live grant came
 * from a ruleset that is still there.
 */
UPDATE "user_companions"
SET "offer_key" = NULL,
    "offer_ruleset_version" = NULL,
    "offer_expires_at" = NULL,
    "offer_photos_remaining" = NULL,
    "offer_credit_cost" = NULL
WHERE "offer_key" IS NOT NULL AND "offer_duration_minutes" IS NULL;

ALTER TABLE "user_companions"
  DROP CONSTRAINT "user_companions_offer_whole";

ALTER TABLE "user_companions"
  ADD CONSTRAINT "user_companions_offer_whole"
    CHECK (
      ("offer_key" IS NULL AND "offer_ruleset_version" IS NULL AND "offer_expires_at" IS NULL
        AND "offer_photos_remaining" IS NULL AND "offer_credit_cost" IS NULL
        AND "offer_duration_minutes" IS NULL)
      OR
      ("offer_key" IS NOT NULL AND "offer_ruleset_version" IS NOT NULL AND "offer_expires_at" IS NOT NULL
        AND "offer_photos_remaining" IS NOT NULL AND "offer_credit_cost" IS NOT NULL
        AND "offer_duration_minutes" IS NOT NULL)
    );

ALTER TABLE "user_companions"
  ADD CONSTRAINT "user_companions_offer_duration"
    CHECK ("offer_duration_minutes" IS NULL OR "offer_duration_minutes" > 0);

/*
 * == 2. THE CLIENT KEY FOR ONE TAP ==
 *
 * A render costs money at the provider, so a request that arrives twice must
 * be recognised as the same request. That includes after the first one has
 * finished, which no server-side lock can cover: by then there is nothing in
 * flight to collide with, and a second genuine photograph of her in the same
 * dress is a legitimate thing to want. Only the client knows it was one tap,
 * so the client mints the key and repeats it on every retry.
 *
 * The UNIQUE INDEX is what makes the guarantee real rather than best effort.
 * A lookup before an insert can always be raced. An index cannot, so even two
 * retries landing in the same millisecond end as one row.
 *
 * Partial, because every row that exists now has no key and NULLs would
 * collide with one another under a plain unique index.
 */
ALTER TABLE "user_companions" ADD COLUMN "request_key" text;

ALTER TABLE "user_companion_photos" ADD COLUMN "request_key" text;

-- Scoped to the customer: a key is only ever compared with that account's own.
CREATE UNIQUE INDEX "user_companions_request_key_idx"
  ON "user_companions" ("user_id", "request_key")
  WHERE "request_key" IS NOT NULL;

-- Scoped to the companion, which is the account by way of her owner.
CREATE UNIQUE INDEX "user_companion_photos_request_key_idx"
  ON "user_companion_photos" ("companion_id", "request_key")
  WHERE "request_key" IS NOT NULL;

ALTER TABLE "user_companions"
  ADD CONSTRAINT "user_companions_request_key_len"
    CHECK ("request_key" IS NULL OR (length("request_key") BETWEEN 1 AND 200));

ALTER TABLE "user_companion_photos"
  ADD CONSTRAINT "user_companion_photos_request_key_len"
    CHECK ("request_key" IS NULL OR (length("request_key") BETWEEN 1 AND 200));
