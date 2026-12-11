/*
 * The offers of a published ruleset become frozen, like every other child.
 *
 * WHAT WAS WRONG. `economy_rulesets` has four child tables. Three of them --
 * action costs, allowances and rewards -- have carried
 * `economy_ruleset_child_guard()` since 0028/0029, which refuses any INSERT,
 * UPDATE or DELETE whose ruleset is not a draft. `economy_ruleset_offers`
 * arrived later, in 0066, and the trigger was never attached to it. So the one
 * child table holding PROMOTIONAL TERMS was the one table whose published rows
 * could still be rewritten.
 *
 * Measured before this migration, against a published ruleset:
 *
 *   delete its welcome offer  -> SUCCEEDED
 *   rewrite its offer terms   -> SUCCEEDED
 *   delete its action cost    -> refused, ruleset is published and frozen
 *
 * WHY IT MATTERS. A customer's grant records `offer_ruleset_version` and
 * nothing else -- a plain integer, with no foreign key, kept so the grant is
 * auditable. The audit only means something if the terms it points at cannot
 * move afterwards. While they could, "her offer came from v7" was a claim
 * about a row somebody could still edit.
 *
 * It also made migration 0068 sharper than it looked. That migration backfills
 * each grant's duration by joining to its ruleset's offer, and CLEARS any
 * grant it cannot match. Nothing in the product deletes a published offer, so
 * the join could not fail -- but nothing in the database stopped it either,
 * and the consequence would have been silently revoking live welcome offers.
 * This closes that for every migration that comes after.
 *
 * NOT REACHABLE THROUGH THE PRODUCT, then or now. The only writer is the
 * Admin draft save, which selects `where status = 'draft'` and rewrites that
 * draft's children. Publishing updates the parent row alone. So this changes
 * no behaviour an operator can see -- it removes a way for a direct statement
 * to do damage quietly.
 *
 * The guard function already exists and is unchanged. Only the attachment is
 * new. DROP first so the migration is safe to re-run.
 *
 * Style, as in 0068: plain ASCII, no semicolons inside comments, no
 * procedural blocks. The migration runner splits this file on semicolons.
 */
DROP TRIGGER IF EXISTS "economy_ruleset_offers_frozen" ON "economy_ruleset_offers";

CREATE TRIGGER "economy_ruleset_offers_frozen"
  BEFORE INSERT OR UPDATE OR DELETE ON "economy_ruleset_offers"
  FOR EACH ROW EXECUTE FUNCTION "economy_ruleset_child_guard"();
