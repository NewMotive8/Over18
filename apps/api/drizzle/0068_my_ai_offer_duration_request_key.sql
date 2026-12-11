/*
 * Two facts the application was inferring, written down instead.
 *
 * -- HOW LONG THE OFFER RUNS --------------------------------------------------
 *
 * Her grant stored WHEN it ends and never how long it was for, so the length
 * was derived client-side by subtracting her creation time from the expiry.
 * That difference is the configured window PLUS however long the provider took
 * to save her, so the number had to be snapped back to something plausible --
 * a guess, in a sentence the customer reads, about a value an operator had
 * typed exactly. It is now the sixth column of the snapshot.
 *
 * DELIBERATELY OUTSIDE the all-or-none check on the other five. Every grant
 * made before this migration has a real offer and no duration, and backfilling
 * one would mean storing the very inference this column exists to delete. NULL
 * therefore means "granted before we recorded this", which the API sends as
 * null and the UI reads as "say nothing about the length" -- the countdown
 * still runs, because that comes from the expiry, which those rows do have.
 *
 * -- WHICH REQUEST ASKED FOR A PHOTOGRAPH -------------------------------------
 *
 * A render costs real money at the provider, so a duplicate submission or a
 * retried POST must not buy a second one. The client names each INTENTION, and
 * the unique index is what makes the promise keepable: a replay finds the
 * photograph the first attempt created instead of starting another.
 *
 * Partial, so the rows that predate this -- and any client that never sends a
 * key -- are untouched rather than colliding on NULL.
 */
ALTER TABLE "user_companions"
  ADD COLUMN "offer_duration_minutes" integer;

ALTER TABLE "user_companions"
  ADD CONSTRAINT "user_companions_offer_duration_minutes"
    CHECK ("offer_duration_minutes" IS NULL OR "offer_duration_minutes" > 0);

ALTER TABLE "user_companion_photos"
  ADD COLUMN "request_key" text;

ALTER TABLE "user_companion_photos"
  ADD CONSTRAINT "user_companion_photos_request_key_format"
    CHECK ("request_key" IS NULL OR "request_key" ~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{7,99}$');

CREATE UNIQUE INDEX "user_companion_photos_request_key_idx"
  ON "user_companion_photos" ("companion_id", "request_key")
  WHERE "request_key" IS NOT NULL;
