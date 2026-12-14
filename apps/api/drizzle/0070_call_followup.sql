/*
 * She says something after a call that did not happen.
 *
 * WHAT THIS RECORDS. Two facts per call, and only about the follow-up: when
 * she sent one, and which message it was. Both null for every call that
 * exists today and for every call that does not qualify.
 *
 * WHY A COLUMN AND NOT A FLAG ON THE MESSAGE. The suppression rule needs to
 * answer "has she already asked, and has he answered since" -- which is a
 * question about ORDER between her follow-up and his next message. Holding
 * the message id here answers it with a `seq` comparison and leaves the
 * `messages` table, which every chat surface reads, completely unchanged.
 *
 * `followup_sent_at` is the claim, exactly as `memories_extracted_at` is for
 * extraction: set once, conditionally, so two teardowns of the same call
 * cannot both send. It is set even when nothing is written -- a call that
 * qualified but whose generation failed is finished with, not retried for
 * ever.
 *
 * ON DELETE SET NULL on the message: deleting a message must never take a
 * call row with it, and a follow-up whose message is gone is still a call
 * that was followed up.
 *
 * Plain ASCII, no procedural blocks, no semicolons inside comments: the
 * migration runner splits this file on semicolons.
 */
ALTER TABLE "call_sessions" ADD COLUMN "followup_sent_at" timestamp with time zone;

ALTER TABLE "call_sessions" ADD COLUMN "followup_message_id" uuid;

ALTER TABLE "call_sessions" ADD CONSTRAINT "call_sessions_followup_message_fk"
  FOREIGN KEY ("followup_message_id") REFERENCES "messages"("id") ON DELETE SET NULL;

ALTER TABLE "call_sessions" ADD CONSTRAINT "call_sessions_followup_whole"
  CHECK ("followup_message_id" IS NULL OR "followup_sent_at" IS NOT NULL);

CREATE INDEX "call_sessions_followup_idx"
  ON "call_sessions" ("conversation_id", "followup_sent_at")
  WHERE "followup_sent_at" IS NOT NULL;
