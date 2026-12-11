import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, it, expect } from 'vitest';
import {
  ECONOMY_ACTION_CATALOGUE,
  ECONOMY_ALLOWANCE_KEYS,
  ECONOMY_OFFER_CATALOGUE,
} from '@over18/shared';

/**
 * A source file, with line endings normalised to LF.
 *
 * Git checks this repository out with CRLF on Windows and LF elsewhere, so a
 * multi-line assertion without this passes on CI and fails locally for a
 * reason that has nothing to do with the code.
 */
const read = (relative: string) =>
  readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8').replace(/\r\n/g, '\n');

/**
 * PAYING FOR A WARDROBE PHOTOGRAPH.
 *
 * Four promises were made about money here, and each is the kind that is
 * noticed immediately if it breaks: the free one is free, a failure costs
 * nothing, a failure earns nothing, and two taps cannot spend one entitlement.
 */
describe('My AI pricing', () => {
  it('prices its own two actions, apart from the catalogue’s image', () => {
    /*
     * A WARDROBE PHOTO IS NOT AN `image`. That one prices a catalogue
     * character's locked photo — a different provider at a different cost per
     * render — and an operator must be able to move one without the other.
     */
    expect(ECONOMY_ACTION_CATALOGUE).toHaveProperty('my_ai_photo');
    expect(ECONOMY_ACTION_CATALOGUE).toHaveProperty('my_ai_companion');
    expect(ECONOMY_ACTION_CATALOGUE.my_ai_photo.unit).toBe('per_action');
    expect(ECONOMY_ACTION_CATALOGUE.my_ai_companion.unit).toBe('per_action');
    // Both appear in the Admin dropdown by virtue of being here: that select
    // is rendered from this catalogue, so there is no second list to update.
    expect(ECONOMY_ACTION_CATALOGUE).toHaveProperty('image');
  });

  it('makes the welcome offer and the companion cap Admin settings, not constants', () => {
    // The window, the count, the price and who it is for all live in the
    // offer; the cap is a limit on the account, so it stayed an allowance.
    expect(ECONOMY_OFFER_CATALOGUE).toHaveProperty('welcome_wardrobe');
    expect(ECONOMY_OFFER_CATALOGUE.welcome_wardrobe.grants).toBe('my_ai_photo');
    expect(ECONOMY_ALLOWANCE_KEYS).toContain('my_ai_max_companions');
  });

  it('hardcodes no price anywhere in My AI', () => {
    /*
     * The 20 Credits agreed for a photo is a value an operator publishes, not
     * a number in a file. This fails if anyone ever writes it down — which is
     * the moment the Admin screen stops being the truth.
     *
     * A NON-ZERO amount, specifically. `credits: 0` does appear, and is not a
     * price: it is how "this promotional photograph reserved nothing" is
     * represented, next to a framework that refuses a hold below 1. Banning
     * the digit outright would be banning the structure rather than the
     * hardcoded money.
     */
    for (const file of [
      '../services/my-ai/my-ai-charging.ts',
      '../services/my-ai/my-ai-economy.ts',
      '../routes/my-ai.ts',
    ]) {
      const source = read(file);
      expect(source, file).not.toMatch(/credits?\s*[:=]\s*(?:0*[1-9]\d*)/i);
      expect(source, file).not.toMatch(/\b20\s*credits\b/i);
    }
  });

  describe('the window', () => {
    const economy = read('../services/my-ai/my-ai-economy.ts');

    it('runs from the instant she is finished, in minutes, not a fixed 24 hours', () => {
      /*
       * The duration is an operator's number in any unit they like, stored as
       * minutes. Nothing here may assume a day.
       */
      expect(economy).toContain('terms.durationMinutes * 60 * 1000');
      expect(economy).not.toMatch(/\b24\s*\*\s*60\b/);
    });

    it('offers nothing when no offer is configured', () => {
      // The October lesson: an unconfigured economy must not be read as a
      // promise. No offer means no countdown, and nothing breaks.
      expect(economy).toContain("if (!economy.welcome.ok || economy.rulesetVersion === null) return null;");
    });

    it('stores an instant, so re-configuring the duration cannot shorten an open window', () => {
      const source = read('../services/my-ai/my-ai-service.ts');
      // Written in the same statement that makes her usable, from the clock at
      // that moment -- not from `createdAt`, which is up to twenty seconds
      // earlier and would quietly spend the start of the offer.
      expect(source).toContain('const grant = eligible ? grantFrom(economy, new Date()) : null;');
      expect(source).toContain('offerExpiresAt: grant?.expiresAt ?? null,');
      expect(source).toContain("status: 'ready',");
    });

    it('captures every term, not just the deadline', () => {
      /*
       * THE PROMISE OF THE SNAPSHOT. All five columns are written together, so
       * an operator's later edit cannot reach a window already running.
       */
      const source = read('../services/my-ai/my-ai-service.ts');
      for (const column of [
        'offerKey: grant?.offerKey ?? null,',
        'offerRulesetVersion: grant?.rulesetVersion ?? null,',
        'offerPhotosRemaining: grant?.photosRemaining ?? null,',
        'offerCreditCost: grant?.creditCost ?? null,',
      ]) {
        expect(source).toContain(column);
      }
    });

    it('reads eligibility once, at the grant', () => {
      // Cancelling later does not take back a window already given, and
      // subscribing later does not earn one.
      expect(economy).toContain('export async function offerEligible(');
      const source = read('../services/my-ai/my-ai-service.ts');
      expect(source).toContain('await offerEligible(db, row.userId, economy.welcome.terms.eligibility)');
    });
  });

  describe('the guarantees about money', () => {
    const charging = read('../services/my-ai/my-ai-charging.ts');

    it('tries her offer before it ever looks at the ordinary price', () => {
      // Someone inside the window is never charged the full price for having
      // Credits, and -- at a promotional zero -- never refused for having none.
      const offer = charging.indexOf('claimOfferPhoto(db, input.companionId)');
      const price = charging.indexOf('readMyAiEconomy(db, commerce)');
      expect(offer).toBeGreaterThan(-1);
      expect(offer).toBeLessThan(price);
    });

    it('prices a promotional photograph from her grant, never from the live ruleset', () => {
      /*
       * THE SNAPSHOT, enforced. The amount comes through the framework's
       * `pricedBy` seam with `claimed.credits` -- her row -- so an operator
       * raising the promotional price has not raised it for her.
       */
      expect(charging).toContain("source: 'my_ai_offer'");
      expect(charging).toContain('amount: claimed.credits,');
    });

    it('puts the promotional photograph back when the customer cannot pay for it', () => {
      // Otherwise an unaffordable priced offer silently costs them one of
      // their allotment for a render that never happened.
      const priced = charging.indexOf('await returnOfferPhoto(db, input.companionId).catch');
      expect(priced).toBeGreaterThan(-1);
      expect(charging.slice(priced, priced + 400)).toContain('asPhotoRefusal');
    });

    it('claims it with one conditional update, so two taps cannot both win', () => {
      /*
       * No read-then-write and no lock of our own: the database decides. Two
       * requests arriving together both run this UPDATE, one matches zero
       * rows, and that one is charged instead.
       */
      expect(charging).toContain('${userCompanions.offerPhotosRemaining} > 0');
      expect(charging).toContain('${userCompanions.offerExpiresAt} > now()');
      expect(charging).toContain('offerPhotosRemaining: sql`${userCompanions.offerPhotosRemaining} - 1`');
    });

    it('judges the deadline on the database clock, not the container’s', () => {
      // Every environment shares one clock, so an API box with drift can
      // neither open the window early nor hold it open late.
      expect(charging).toContain('${userCompanions.offerExpiresAt} > now()');
    });

    it('reserves Credits and consumes them only when the photo arrives', () => {
      expect(charging).toContain('beginPaidAction');
      expect(charging).toContain('capturePaidAction');
      expect(charging).toContain('releasePaidAction');
      // Captured on success, released on failure -- never the other way.
      expect(charging).toMatch(
        /outcome === 'succeeded'\)\s*await capturePaidAction[\s\S]{0,80}else await releasePaidAction/,
      );
    });

    it('hands the promotional photograph back when the render fails', () => {
      expect(charging).toContain("if (charge.kind === 'offer' && outcome === 'failed') await returnClaimedPhoto");
    });

    it('does NOT extend the window when it hands it back', () => {
      /*
       * Asked for explicitly: a failure costs nothing and earns nothing. The
       * customer gets the rest of their original window, so retrying a failed
       * render is not a way to buy more time.
       */
      const returns = charging.slice(charging.indexOf('async function returnOfferPhoto'));
      expect(returns).toContain('offerPhotosRemaining: sql`${userCompanions.offerPhotosRemaining} + 1`');
      // The deadline is never written on a return, in either function.
      expect(returns).not.toContain('offerExpiresAt:');
    });

    it('refuses a paid photo rather than giving one away when nothing prices it', () => {
      // The asymmetry with creation is deliberate and worth pinning: a render
      // we pay a provider for is never free because a row is missing.
      expect(charging).toContain("error: 'photo_not_priced'");
      expect(charging).toContain('status: 503');
    });

    it('settles exactly once, from one place', () => {
      const photos = read('../services/my-ai/my-ai-photos.ts');
      // Every exit from the render reports an outcome, and one caller consumes
      // it. Settling at each failure site would be five chances to forget one,
      // and a forgotten release is Credits held against a photo that never came.
      expect(photos).toContain("Promise<'succeeded' | 'failed'>");
      expect(photos).toContain('const outcome = await attemptPhoto(deps, photoId);');
      expect((photos.match(/settlePhotoCharge\(/g) ?? []).length).toBe(1);
    });

    it('counts a deleted-but-rendered photo as succeeded, so deleting fast is not free', () => {
      const photos = read('../services/my-ai/my-ai-photos.ts');
      const deleted = photos.indexOf('was deleted while being made');
      expect(photos.slice(deleted, deleted + 400)).toContain("return 'succeeded'");
    });

    /*
     * This used to be a hand-written release on the way out of a failed
     * insert. It is now something stronger and harder to forget: the charge
     * and the row are written in ONE transaction, so a photograph that could
     * not be recorded takes its own charge down with it. There is no exit
     * from the slot that leaves Credits on hold.
     */
    it('gives back a reservation for a photo that was never even recorded', () => {
      const routes = read('../routes/my-ai.ts');
      const photos = read('../services/my-ai/my-ai-photos.ts');
      // One transaction around the money and the row.
      expect(routes).toContain('await inGenerationSlot<PhotoSlot>(');
      expect(routes).toContain('await chargePhoto(tx,');
      expect(routes).toContain('await createPhoto(tx,');
      expect(photos).toContain('return inAccountSlot(db, {');
      expect(read('../services/my-ai/my-ai-slot.ts')).toContain('db.transaction(async (outer) => {');
      // And nothing is left reaching for a manual release.
      expect(routes).not.toContain('releasePhotoCharge');
    });

    /*
     * ── ONE PHOTOGRAPH AT A TIME, PER ACCOUNT ──────────────────────────────
     *
     * The count is per USER, and it is taken INSIDE the lock. Taken outside,
     * it is only a read, and two taps arriving together would both see
     * nothing in flight and both pay.
     */
    it('admits one photograph at a time for the whole account, not per companion', () => {
      const slot = read('../services/my-ai/my-ai-slot.ts');
      // The lock is taken on the ACCOUNT, and before anything is read.
      expect(slot).toContain('pg_advisory_xact_lock');
      expect(slot).toContain('${input.key}:${input.userId}');
      expect(slot.indexOf('pg_advisory_xact_lock')).toBeLessThan(slot.indexOf('await input.busy(tx)'));

      // And the question the photo flow asks under it counts across ALL of
      // this user's companions, not just the one being photographed.
      const photos = read('../services/my-ai/my-ai-photos.ts');
      const wrapper = photos.indexOf('export async function inGenerationSlot');
      const body = photos.slice(wrapper, wrapper + 600);
      expect(body).toContain("key: 'my-ai-photo'");
      expect(body).toContain('countGenerating(tx, userId)');
    });

    it('makes a companion under the same lock, so a double tap builds one', () => {
      const routes = read('../routes/my-ai.ts');
      expect(routes).toContain("key: 'my-ai-companion'");
      const slotCall = routes.indexOf("key: 'my-ai-companion'");
      const charge = routes.indexOf('await chargeCompanionCreation(');
      const create = routes.indexOf('await createCompanion(tx,');
      // Both the money and her row happen inside the slot.
      expect(charge).toBeGreaterThan(slotCall);
      expect(create).toBeGreaterThan(slotCall);
    });

    it('refuses the duplicate tap before it takes any money', () => {
      const routes = read('../routes/my-ai.ts');
      const slotCall = routes.indexOf('await inGenerationSlot<PhotoSlot>(');
      const charge = routes.indexOf('await chargePhoto(tx,');
      // The photo flow's own refusal, which is the SECOND `already_generating`
      // in this file -- the first belongs to making a companion.
      const busy = routes.indexOf("error: 'already_generating'", slotCall);
      expect(slotCall).toBeLessThan(busy);
      // The charge sits inside the slot, so `busy` is answered without it.
      expect(charge).toBeGreaterThan(slotCall);
      expect(charge).toBeLessThan(busy);
    });

    /*
     * == A RETRY IS ANSWERED, NOT REFUSED AND NOT RECHARGED ==
     *
     * The order inside the lock is the whole guarantee: the key is looked up
     * FIRST, so a retry that arrives while its own original is still running
     * gets that render rather than a 409, and one that arrives after it
     * finished gets the finished photograph rather than a second purchase.
     */
    it('looks the key up before the busy check, and before the money', () => {
      const slot = read('../services/my-ai/my-ai-slot.ts');
      expect(slot.indexOf('await input.replay(tx)')).toBeLessThan(
        slot.indexOf('await input.busy(tx)'),
      );
      expect(slot.indexOf('await input.busy(tx)')).toBeLessThan(slot.indexOf('await input.run(tx)'));

      const routes = read('../routes/my-ai.ts');
      // Both flows pass a replay, or the key buys nothing.
      expect(routes).toContain('photoByRequestKey(tx, companion.id, photoRequestKey)');
      expect(routes).toContain("companionByRequestKey(tx, request.currentUser!.id, requestKey)");
    });

    it('hands the client key to the paid-action framework, not a fresh one', () => {
      const charging = read('../services/my-ai/my-ai-charging.ts');
      // One key for both prices: a retry must replay however the first attempt
      // was paid for, so the key cannot encode "offer" or "paid".
      expect(charging).toContain('const actionKey = `my-ai-photo:${input.companionId}:${input.requestKey ?? randomUUID()}`');
      expect(charging).toContain('idempotencyKey: actionKey');
      expect(charging).toContain('`my-ai-companion:${userId}:${requestKey ?? randomUUID()}`');
      // And the old per-call UUID is gone from the photo path.
      expect(charging).not.toContain('idempotencyKey: `my-ai-photo:${input.companionId}:${randomUUID()}`');
    });

    it('starts no render for a request it is replaying', () => {
      const routes = read('../routes/my-ai.ts');
      /*
       * The reply comes back before `runPhotoGeneration` / `runGeneration` is
       * reached. Starting one would bill the provider a second time for a
       * photograph the customer asked for once -- and, for a companion, could
       * overwrite a portrait her owner already has.
       */
      const photoReplay = routes.indexOf('my-ai: replayed a photo request');
      const photoRun = routes.indexOf('void runPhotoGeneration(');
      expect(photoReplay).toBeGreaterThan(-1);
      expect(photoReplay).toBeLessThan(photoRun);

      const companionReplay = routes.indexOf('my-ai: replayed a companion request');
      const companionRun = routes.indexOf('void runGeneration(');
      expect(companionReplay).toBeGreaterThan(-1);
      expect(companionReplay).toBeLessThan(companionRun);
    });

    it('refuses a request with no key rather than charging it', () => {
      const routes = read('../routes/my-ai.ts');
      /*
       * A client that cannot be asked to mint a key cannot be promised that
       * its retries are free, so an absent key is a 400 beside the rest of the
       * validation -- not a silent fall back to the old behaviour.
       */
      expect(routes).toContain('myAiRequestKeyProblem(');
      expect(routes).toContain('if (keyProblem) problems.push(keyProblem)');
      expect(routes).toContain('if (photoKeyProblem) problems.push(photoKeyProblem)');

      // Validated before the charge, on both flows.
      const photoKey = routes.indexOf('const photoRequestKey =');
      expect(photoKey).toBeLessThan(routes.indexOf('await chargePhoto(tx,'));
      const createKey = routes.indexOf('const requestKey =');
      expect(createKey).toBeLessThan(routes.indexOf('await chargeCompanionCreation('));
    });

    it('stores the key on the row, and lets the database have the last word', () => {
      const photos = read('../services/my-ai/my-ai-photos.ts');
      const service = read('../services/my-ai/my-ai-service.ts');
      const schema = read('../db/schema.ts');
      expect(photos).toContain('requestKey: input.requestKey ?? null');
      expect(service).toContain('requestKey: requestKey ?? null');
      /*
       * The lookup can be raced. The unique index cannot, which is what makes
       * "one tap, one photograph" true rather than likely. Partial, so the
       * rows that predate the key do not all collide with one another.
       */
      expect(schema).toContain("uniqueIndex('user_companion_photos_request_key_idx')");
      expect(schema).toContain("uniqueIndex('user_companions_request_key_idx')");
      expect(schema).toContain('sql`request_key IS NOT NULL`');
    });

    /*
     * CAUGHT ON STAGING, NOT HERE -- which is why it is here now.
     *
     * The route used to call `createPhoto` twice, once for a tapped outfit and
     * once for a typed description. The request key was added to one of them.
     * Every test passed, because the tests drive the typed path, and the app
     * uses the tapped one: the guarantee was missing exactly where customers
     * are. A single call cannot drift from itself.
     */
    it('records a photograph in one place, so no path can be forgotten', () => {
      const routes = read('../routes/my-ai.ts');
      const calls = routes.match(/await createPhoto\(/g) ?? [];
      expect(calls).toHaveLength(1);
      expect(routes).toContain('requestKey: photoRequestKey,');
      // The outfit is a choice of PROMPT, not a choice of insert.
      expect(routes).toContain('prompt: chosen');
      expect(routes).toContain('outfit: chosen ?? null,');
    });

    it('builds a companion in one place too', () => {
      const routes = read('../routes/my-ai.ts');
      expect((routes.match(/await createCompanion\(/g) ?? [])).toHaveLength(1);
    });

    it('charges only after ownership and readiness are settled', () => {
      const routes = read('../routes/my-ai.ts');
      const notYours = routes.indexOf("error: 'not_found', message: 'Companion not found.'");
      const notReady = routes.indexOf("error: 'companion_not_ready'");
      const charge = routes.indexOf('const charged = await chargePhoto(tx,');
      expect(notYours).toBeLessThan(charge);
      expect(notReady).toBeLessThan(charge);
    });
  });

  describe('building a companion', () => {
    const charging = read('../services/my-ai/my-ai-charging.ts');

    it('is free until an operator switches a cost on', () => {
      /*
       * TWO WAYS TO BE FREE, both of which must work. An absent or disabled
       * cost means nobody has said, and `my_ai_companion` may also be ENABLED
       * at zero -- the one action the catalogue opts in -- so that free
       * creation is a price an operator can see rather than an action that
       * looks switched off.
       */
      const economy = read('../services/my-ai/my-ai-economy.ts');
      expect(economy).toContain("{ ok: false, reason: 'free' }");
      const routes = read('../routes/my-ai.ts');
      // The NUMBER is checked, not just `ok`: zero-Credit creation is an
      // enabled price, and the framework refuses a hold below 1.
      expect(routes).toContain('if (economy.creation.ok && economy.creation.credits > 0) {');
    });

    it('captures at once rather than holding Credits across the render', () => {
      // She exists, with her chat and her attributes, even when the portrait
      // render fails. Refunding someone for a companion they still have and
      // can still talk to would be the wrong promise.
      const creation = charging.slice(charging.indexOf('export async function chargeCompanionCreation'));
      expect(creation).toContain('beginPaidAction');
      expect(creation).toContain('capturePaidAction');
      expect(creation).not.toContain('releasePaidAction');
    });

    it('counts failed and in-flight companions against the cap', () => {
      // Each consumed a provider render, which is the cost the cap bounds.
      // Excluding them would make "let them fail" a way around it.
      const routes = read('../routes/my-ai.ts');
      expect(routes).toContain('held.length >= economy.cap.max');
      expect(routes).toContain("error: 'companion_limit_reached'");
      /*
       * Counted from every companion the account holds, with no status filter.
       * A filter here would be the loophole: a failed companion still cost a
       * render.
       */
      expect(routes).toContain('const held = await listCompanions(db, request.currentUser!.id);');
    });

    it('invents no cap when none is configured', () => {
      const economy = read('../services/my-ai/my-ai-economy.ts');
      expect(economy).toContain("{ ok: false, reason: 'not_configured' }");
    });
  });
});
