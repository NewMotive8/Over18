import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import type { MyAiEnv } from '../env.js';
import { buildApp } from '../app.js';
import { createDb } from '../db/client.js';
import { userCompanions, users } from '../db/schema.js';
import { CREDITS_CURRENCY, grantCredits, readCommercialWallet } from '../services/wallet-service.js';
import {
  TEST_DATABASE_URL,
  destroyTestContext,
  extractSessionCookie,
  migrateTestDb,
  testEnv,
  truncateAll,
  type TestContext,
} from './helpers.js';

/**
 * MY AI, WITH THE ECONOMY ON.
 *
 * The rest of the My AI suite runs with the economy off so no test can spend
 * money at the provider. This one turns it on, publishes a ruleset the way an
 * operator's publish does, and proves the four promises that were made about
 * money -- each of which a customer would notice the day it broke:
 *
 *   the free one is free     inside the window, nothing is charged
 *   a failure costs nothing  Credits go back, the entitlement comes back
 *   a failure earns nothing  the window is not extended by retrying
 *   one entitlement, once    two taps cannot both have the free photo
 *
 * No test here reaches OhAPI: `env.myAi` is left null, so every request is
 * refused at the provider check -- AFTER the money has been decided, which is
 * exactly the part under test. What the wallet holds is read directly.
 */

let ctx: TestContext;
let seq = 0;
const PASSWORD = 'my-ai-money-pass1';
const ACTOR = '00000000-0000-4000-8000-000000000001';
const PHOTO_PRICE = 20;

const q = <T = Record<string, unknown>>(text: string, params: unknown[] = []) =>
  ctx.pool.query<T & import('pg').QueryResultRow>(text, params);

beforeAll(async () => {
  migrateTestDb();
  const { db, pool } = createDb(TEST_DATABASE_URL);
  ctx = {
    app: await buildApp({ ...testEnv, commerce: { ...testEnv.commerce, enabled: true } }, db),
    db,
    pool,
  };
});
afterAll(async () => destroyTestContext(ctx));
beforeEach(async () => {
  await truncateAll(ctx);
});

/**
 * Publish a ruleset, as a real publish produces one.
 *
 * Drafted then published, because a row cannot be inserted already published --
 * the triggers enforce the lifecycle an operator goes through.
 */
async function publishRuleset(
  over: {
    photoCredits?: number | null;
    maxCompanions?: number;
    /** null configures NO offer at all; otherwise the welcome offer's terms. */
    offer?: { minutes?: number; photos?: number; credits?: number; eligibility?: string } | null;
    /** Publishing a SECOND version is how an operator's edit is tested. */
    version?: number;
  } = {},
) {
  const { rows } = await q<{ id: string }>(
    `INSERT INTO economy_rulesets (version) VALUES ($1) RETURNING id`,
    [over.version ?? 1],
  );
  const id = rows[0]!.id;

  // Chat is priced because the live staging ruleset prices it; leaving it out
  // would make this fixture less like the thing it stands for.
  await q(
    `INSERT INTO economy_ruleset_action_costs (ruleset_id, action_type, unit, credit_cost, enabled)
     VALUES ($1, 'text_message', 'per_action', 1, true)`,
    [id],
  );
  // null leaves `my_ai_photo` UNPRICED, which is the October failure mode.
  if (over.photoCredits !== null) {
    await q(
      `INSERT INTO economy_ruleset_action_costs (ruleset_id, action_type, unit, credit_cost, enabled)
       VALUES ($1, 'my_ai_photo', 'per_action', $2, true)`,
      [id, over.photoCredits ?? PHOTO_PRICE],
    );
  }

  const allowances: Record<string, number> = {
    free_first_conversation_messages: 0,
    free_daily_messages: 0,
    signup_grant_credits: 0,
    grace_period_days: 0,
    reward_monthly_cap_credits: 0,
    my_ai_max_companions: over.maxCompanions ?? 0,
  };
  for (const [key, value] of Object.entries(allowances)) {
    await q(`INSERT INTO economy_ruleset_allowances (ruleset_id, key, value) VALUES ($1, $2, $3)`, [
      id,
      key,
      value,
    ]);
  }
  if (over.offer !== null) {
    const o = over.offer ?? {};
    await q(
      `INSERT INTO economy_ruleset_offers
         (ruleset_id, offer_key, enabled, duration_minutes, photo_count, credit_cost, eligibility)
       VALUES ($1, 'welcome_wardrobe', true, $2, $3, $4, $5)`,
      [id, o.minutes ?? 24 * 60, o.photos ?? 1, o.credits ?? 0, o.eligibility ?? 'all'],
    );
  }

  await q(
    `UPDATE economy_rulesets SET status = 'published', published_by = $2, publish_reason = 'test' WHERE id = $1`,
    [id, ACTOR],
  );
  return id;
}

async function account(credits: number) {
  const email = `myai-money-${process.pid}-${++seq}@example.com`;
  const reg = await ctx.app.inject({
    method: 'POST',
    url: '/api/auth/register',
    payload: { email, password: PASSWORD },
  });
  expect(reg.statusCode).toBe(201);
  const cookie = extractSessionCookie(reg)!;
  const cookies = { [cookie.name]: cookie.value };
  const [row] = await ctx.db.select({ id: users.id }).from(users).where(eq(users.email, email));
  const id = row!.id;
  if (credits > 0) {
    await grantCredits(ctx.db, {
      userId: id,
      currency: CREDITS_CURRENCY,
      amount: credits,
      creditClass: 'purchased',
      idempotencyKey: `seed:${id}`,
      source: { type: 'test', id },
      reason: 'Test balance',
    });
  }
  return { id, cookies };
}

/**
 * A finished companion, inserted directly.
 *
 * Going through the wizard would need a provider; what these tests are about
 * begins once she exists. Her GRANT is written explicitly so each test can
 * place itself inside or outside the window, with any number of promotional
 * photographs left, without waiting a day.
 *
 * `grant: null` is a companion with no offer -- somebody made before the
 * feature existed, or while it was switched off.
 */
async function companion(
  userId: string,
  over: {
    grant?: {
      expiresAt?: Date;
      photosRemaining?: number;
      creditCost?: number;
      /**
       * `undefined` takes the default; `null` is a grant made BEFORE the
       * server recorded durations, which is every grant already in the
       * database and the backward-compatibility case.
       */
      durationMinutes?: number | null;
    } | null;
  } = {},
) {
  const grant = over.grant === null ? null : {
    expiresAt: over.grant?.expiresAt ?? new Date(Date.now() + 60 * 60 * 1000),
    photosRemaining: over.grant?.photosRemaining ?? 1,
    creditCost: over.grant?.creditCost ?? 0,
    durationMinutes:
      over.grant && 'durationMinutes' in over.grant ? over.grant.durationMinutes! : 60,
  };
  const [row] = await ctx.db
    .insert(userCompanions)
    .values({
      userId,
      name: 'Mara',
      age: 24,
      voice: 'Serena',
      attributes: {
        ethnicity: 'latina',
        hairColour: 'blonde',
        hairStyle: 'shoulder',
        eyeColour: 'green',
        figure: 'curvy',
        breasts: 'large',
        butt: 'medium',
        personality: 'flirty',
        relationship: 'girlfriend',
        job: 'nurse',
        interests: ['yoga'],
      },
      status: 'ready',
      portraitStatus: 'ready',
      imagePath: null,
      providerCharacterGuid: 'guid-test',
      providerCharacterId: 27956,
      offerKey: grant ? 'welcome_wardrobe' : null,
      offerRulesetVersion: grant ? 1 : null,
      offerExpiresAt: grant?.expiresAt ?? null,
      offerPhotosRemaining: grant?.photosRemaining ?? null,
      offerCreditCost: grant?.creditCost ?? null,
      offerDurationMinutes: grant?.durationMinutes ?? null,
    })
    .returning();
  return row;
}

/**
 * What the customer can still spend.
 *
 * `spendable` and not a gross balance: Credits on hold against a photograph
 * in flight are exactly the ones they can no longer spend, so this is the
 * number that shows a reservation happening and a release giving it back.
 */
const balanceOf = async (userId: string) => {
  const wallet = await readCommercialWallet(ctx.db, userId, CREDITS_CURRENCY);
  return wallet?.spendable ?? 0;
};

/**
 * ── STARTING A RENDER, AGAINST A REAL DATABASE ──────────────────────────────
 *
 * These exercise `startPhotoRender`, which is where the one-at-a-time guard,
 * the pricing and the row became a single atomic step. They have to run
 * against Postgres rather than a fake: what is under test is an advisory lock,
 * a conditional update and a partial unique index, none of which exist in a
 * stub, and every one of which is the actual mechanism the promise rests on.
 *
 * The concurrency tests fire two calls at once from one process. That is a
 * weaker race than two instances behind a load balancer, but it exercises the
 * same lock -- `pg_advisory_xact_lock` is held in the DATABASE, so two
 * connections contend for it exactly as two servers would.
 */
const startFor = async (
  userId: string,
  companionId: string,
  over: { requestKey?: string | null; prompt?: string } = {},
) => {
  const { startPhotoRender } = await import('../services/my-ai/my-ai-photos.js');
  return startPhotoRender(
    ctx.db,
    { enabled: true },
    {
      userId,
      companionId,
      requestKey: over.requestKey ?? null,
      prompt: over.prompt ?? 'A photograph of her by the window.',
      style: 'glam',
    },
  );
};

const photoRows = async (companionId: string) =>
  (
    await q<{ id: string; request_key: string | null; status: string; offer_claim: boolean }>(
      `SELECT id, request_key, status, offer_claim FROM user_companion_photos
        WHERE companion_id = $1 ORDER BY created_at`,
      [companionId],
    )
  ).rows;

const offerRow = async (companionId: string) =>
  (
    await q<{ offer_photos_remaining: number | null; offer_duration_minutes: number | null }>(
      `SELECT offer_photos_remaining, offer_duration_minutes FROM user_companions WHERE id = $1`,
      [companionId],
    )
  ).rows[0]!;

/**
 * ── WHY THESE GO THROUGH THE SERVICE, NOT THE ROUTE ─────────────────────────
 *
 * The photos endpoint refuses with 503 when no provider is configured, and
 * that check comes BEFORE the money on purpose: an environment that cannot
 * render a photograph must not charge for one. So a route-level test in a
 * provider-less suite never reaches the charging code at all.
 *
 * Giving the suite a provider instead would make every test fire a real render
 * at OhAPI, and the background failure would settle the charge mid-assertion —
 * a test that sometimes sees the hold and sometimes sees the refund.
 *
 * So the money rules are exercised where they live, against the real database,
 * with the ordering guarantees (ownership and readiness before any charge)
 * pinned separately in `my-ai-charging.test.ts`.
 */
const chargeFor = async (userId: string, companionId: string) => {
  const { chargePhoto } = await import('../services/my-ai/my-ai-charging.js');
  return chargePhoto(ctx.db, { enabled: true }, { userId, companionId });
};

/** Her grant as it stands now: what is left, and when it ends. */
const grantOf = async (companionId: string) => {
  const [row] = await ctx.db
    .select({
      remaining: userCompanions.offerPhotosRemaining,
      expires: userCompanions.offerExpiresAt,
      credits: userCompanions.offerCreditCost,
    })
    .from(userCompanions)
    .where(eq(userCompanions.id, companionId));
  return row!;
};

describe('the welcome wardrobe offer', () => {
  it('costs nothing inside the window, even with Credits to spend', async () => {
    await publishRuleset();
    const me = await account(500);
    const her = await companion(me.id);

    const charge = await chargeFor(me.id, her.id);
    expect(charge.ok && charge.charge.kind).toBe('offer');
    expect(charge.ok && charge.charge.kind === 'offer' && charge.charge.credits).toBe(0);
    expect(await balanceOf(me.id)).toBe(500);
    // Spent, so the countdown goes.
    expect((await grantOf(her.id)).remaining).toBe(0);
  });

  it('is offered to someone with no Credits at all', async () => {
    // The whole point of a free offer: never gated on a balance.
    await publishRuleset();
    const broke = await account(0);
    const her = await companion(broke.id);

    const charge = await chargeFor(broke.id, her.id);
    expect(charge.ok && charge.charge.kind).toBe('offer');
  });

  it('charges the promotional price when the operator set one', async () => {
    /*
     * Zero is only the DEFAULT. A discounted offer must take the discounted
     * amount, not the ordinary price and not nothing.
     */
    await publishRuleset();
    const me = await account(500);
    const her = await companion(me.id, { grant: { creditCost: 5 } });

    const charge = await chargeFor(me.id, her.id);
    expect(charge.ok && charge.charge.kind).toBe('offer');
    expect(charge.ok && charge.charge.kind === 'offer' && charge.charge.credits).toBe(5);
    // 5, not the 20 an ordinary photograph costs.
    expect(await balanceOf(me.id)).toBe(495);
  });

  it('takes the price from her grant, not from the ruleset as it stands now', async () => {
    /*
     * THE PROMISE OF THE SNAPSHOT. The live offer says 9; hers says 3; she
     * pays 3. This is the test that an operator's edit cannot reach a window
     * already running.
     */
    await publishRuleset({ offer: { credits: 9 } });
    const me = await account(500);
    const her = await companion(me.id, { grant: { creditCost: 3 } });

    const charge = await chargeFor(me.id, her.id);
    expect(charge.ok && charge.charge.kind === 'offer' && charge.charge.credits).toBe(3);
    expect(await balanceOf(me.id)).toBe(497);
  });

  it('gives several photographs when the offer grants several', async () => {
    await publishRuleset({ offer: { photos: 3 } });
    const me = await account(0);
    const her = await companion(me.id, { grant: { photosRemaining: 3 } });

    for (const left of [2, 1, 0]) {
      const charge = await chargeFor(me.id, her.id);
      expect(charge.ok && charge.charge.kind).toBe('offer');
      expect((await grantOf(her.id)).remaining).toBe(left);
    }
    // The fourth is an ordinary photograph, and she has no Credits for it.
    const after = await chargeFor(me.id, her.id);
    expect(after.ok).toBe(false);
    if (!after.ok) expect(after.refusal.error).toBe('insufficient_credits');
  });

  it('keeps the promotional photograph when the customer cannot pay for it', async () => {
    /*
     * A priced offer the customer cannot afford must not quietly consume one
     * of their promotional photographs for a render that never happened.
     */
    await publishRuleset();
    const me = await account(2);
    const her = await companion(me.id, { grant: { creditCost: 5 } });

    const charge = await chargeFor(me.id, her.id);
    expect(charge.ok).toBe(false);
    if (!charge.ok) expect(charge.refusal.error).toBe('insufficient_credits');
    expect((await grantOf(her.id)).remaining).toBe(1);
    expect(await balanceOf(me.id)).toBe(2);
  });

  it('is spent only once, however fast the second tap arrives', async () => {
    /*
     * THE RACE. Both requests run the conditional decrement; one matches no
     * rows and is charged the ordinary price instead. As a read-then-write
     * this would hand out two promotional photographs.
     */
    await publishRuleset();
    const me = await account(500);
    const her = await companion(me.id);

    const both = await Promise.all([chargeFor(me.id, her.id), chargeFor(me.id, her.id)]);
    const kinds = both.map((r) => (r.ok ? r.charge.kind : `refused:${r.refusal.error}`)).sort();
    expect(kinds).toEqual(['offer', 'paid']);
    // Exactly one ordinary photograph's worth is on hold.
    expect(await balanceOf(me.id)).toBe(500 - PHOTO_PRICE);
    expect((await grantOf(her.id)).remaining).toBe(0);
  });

  it('is gone once it has expired, and the photo is charged instead', async () => {
    await publishRuleset();
    const me = await account(500);
    const her = await companion(me.id, { grant: { expiresAt: new Date(Date.now() - 1_000) } });

    const charge = await chargeFor(me.id, her.id);
    expect(charge.ok && charge.charge.kind).toBe('paid');
    expect(await balanceOf(me.id)).toBe(500 - PHOTO_PRICE);
  });

  it('is gone once it has run out, and the next photo is charged', async () => {
    await publishRuleset();
    const me = await account(500);
    const her = await companion(me.id, { grant: { photosRemaining: 0 } });

    const charge = await chargeFor(me.id, her.id);
    expect(charge.ok && charge.charge.kind).toBe('paid');
  });

  it('is never offered to a companion who was never granted one', async () => {
    // Nobody is given a welcome offer retroactively.
    await publishRuleset();
    const me = await account(500);
    const her = await companion(me.id, { grant: null });

    const charge = await chargeFor(me.id, her.id);
    expect(charge.ok && charge.charge.kind).toBe('paid');
  });
});

/*
 * ── ONE PHOTOGRAPH AT A TIME, FOR THE WHOLE ACCOUNT ────────────────────────
 *
 * The rule is per CUSTOMER, not per companion. Two of her companions being
 * photographed at once is two charges nobody expected and twice the provider
 * cost we did, so the second request is refused rather than queued.
 *
 * These go through `startPhotoRender` -- which is what the route calls, and
 * which takes the slot -- because the guarantee lives in the lock and not in
 * the handler: a count on its own is a read, and a read cannot stop the
 * request racing it.
 */
describe('one photograph at a time, per account', () => {
  /*
   * THE FUNCTION THE ROUTE CALLS, not a copy of what it does.
   *
   * This helper used to re-implement the charge and the insert inside the
   * slot, which is a test asserting about a second copy of the thing under
   * test -- the two drift the moment somebody changes one. `startPhotoRender`
   * is that body now, so the test calls it. `busy` is kept as a name here
   * because these tests are about the slot: it is the refusal the slot
   * produces, which the service reports as `already_generating`.
   */
  const startPhoto = async (userId: string, companionId: string) => {
    const result = await startFor(userId, companionId);
    return { ...result, busy: result.kind === 'refused' };
  };

  const photoCount = async () => {
    const { rows } = await q<{ n: number }>(`SELECT count(*)::int AS n FROM user_companion_photos`);
    return rows[0]!.n;
  };

  it('refuses a second companion while the first is still being photographed', async () => {
    await publishRuleset();
    const me = await account(500);
    const her = await companion(me.id, { grant: null });
    const other = await companion(me.id, { grant: null });

    const both = await Promise.all([startPhoto(me.id, her.id), startPhoto(me.id, other.id)]);

    // Exactly one got the slot; the other was told the account is busy.
    expect(both.filter((r) => r.busy).length).toBe(1);
    expect(await photoCount()).toBe(1);
    // And only the winner paid.
    expect(await balanceOf(me.id)).toBe(500 - PHOTO_PRICE);
  });

  it('refuses a duplicate tap on the SAME companion, and charges once', async () => {
    await publishRuleset();
    const me = await account(500);
    const her = await companion(me.id, { grant: null });

    const both = await Promise.all([startPhoto(me.id, her.id), startPhoto(me.id, her.id)]);

    expect(both.filter((r) => r.busy).length).toBe(1);
    expect(await photoCount()).toBe(1);
    expect(await balanceOf(me.id)).toBe(500 - PHOTO_PRICE);
  });

  /*
   * THE REFUSED TAP MUST COST NOTHING AT ALL -- not Credits, and not her one
   * free photograph. The refusal happens before the money, which is the whole
   * point of holding the lock across both.
   */
  it('does not spend the welcome photograph on the tap it refused', async () => {
    await publishRuleset();
    const me = await account(500);
    const her = await companion(me.id);
    const other = await companion(me.id);

    const both = await Promise.all([startPhoto(me.id, her.id), startPhoto(me.id, other.id)]);

    expect(both.filter((r) => r.busy).length).toBe(1);
    expect(await photoCount()).toBe(1);
    expect(await balanceOf(me.id)).toBe(500);
    // One grant spent, one untouched -- never both.
    const remaining = [(await grantOf(her.id)).remaining, (await grantOf(other.id)).remaining];
    expect(remaining.sort()).toEqual([0, 1]);
  });

  it('lets the next photograph through once the first has finished', async () => {
    await publishRuleset();
    const me = await account(500);
    const her = await companion(me.id, { grant: null });

    const first = await startPhoto(me.id, her.id);
    expect(first.busy).toBe(false);
    await q(`UPDATE user_companion_photos SET status = 'ready'`);

    const second = await startPhoto(me.id, her.id);
    expect(second.busy).toBe(false);
    expect(await photoCount()).toBe(2);
    expect(await balanceOf(me.id)).toBe(500 - 2 * PHOTO_PRICE);
  });

  it('is per account, so another customer is never blocked', async () => {
    await publishRuleset();
    const me = await account(500);
    const you = await account(500);
    const mine = await companion(me.id, { grant: null });
    const yours = await companion(you.id, { grant: null });

    const both = await Promise.all([startPhoto(me.id, mine.id), startPhoto(you.id, yours.id)]);

    expect(both.every((r) => !r.busy)).toBe(true);
    expect(await photoCount()).toBe(2);
  });

  /*
   * A FAILURE INSIDE THE SLOT TAKES THE MONEY WITH IT. The charge and the row
   * share one transaction, so Credits cannot stay on hold against a
   * photograph that was never recorded.
   */
  it('gives the Credits back when the photograph cannot be recorded', async () => {
    await publishRuleset();
    const me = await account(500);
    const her = await companion(me.id, { grant: null });
    const { inGenerationSlot } = await import('../services/my-ai/my-ai-photos.js');
    const { chargePhoto } = await import('../services/my-ai/my-ai-charging.js');

    await expect(
      inGenerationSlot(ctx.db, me.id, async (tx) => {
        await chargePhoto(tx, { enabled: true }, { userId: me.id, companionId: her.id });
        throw new Error('the row could not be written');
      }),
    ).rejects.toThrow('the row could not be written');

    expect(await balanceOf(me.id)).toBe(500);
    expect(await photoCount()).toBe(0);
  });
});

/*
 * ── AN OPERATOR PUBLISHES A NEW PROMOTION ─────────────────────────────────
 *
 * Not a fabricated grant this time: v1 is published, a companion is granted
 * from it through the real `grantFrom`, then v2 is published over the top.
 * Her window must not move, her price must not change, and the next companion
 * must get the new terms. This is the promise §8 of the acceptance checklist
 * asks a human to confirm by eye.
 */
describe('publishing a new ruleset over a running offer', () => {
  const economyNow = async () => {
    const { readMyAiEconomy } = await import('../services/my-ai/my-ai-economy.js');
    return readMyAiEconomy(ctx.db, { enabled: true });
  };
  const grantNow = async (madeAt: Date) => {
    const { grantFrom } = await import('../services/my-ai/my-ai-economy.js');
    return grantFrom(await economyNow(), madeAt);
  };

  it('leaves a running window exactly where it was, and prices the next one anew', async () => {
    await publishRuleset({ offer: { minutes: 24 * 60, photos: 1, credits: 0 } });

    // Finished NOW, so her window is genuinely open while the test runs. A
    // fixed date in the past would expire her before the publish and prove
    // nothing about what the publish did.
    const madeAt = new Date();
    const first = await grantNow(madeAt);
    expect(first).not.toBeNull();
    expect(first!.photosRemaining).toBe(1);
    expect(first!.creditCost).toBe(0);
    // THE COUNTDOWN CAN NEVER EXCEED THE CONFIGURED DURATION: the expiry is
    // the moment she was finished plus the window, to the millisecond.
    expect(first!.expiresAt.getTime() - madeAt.getTime()).toBe(24 * 60 * 60 * 1000);

    const me = await account(500);
    const her = await companion(me.id, {
      grant: { expiresAt: first!.expiresAt, photosRemaining: 1, creditCost: 0 },
    });
    const before = await grantOf(her.id);

    // The operator changes everything about the promotion and publishes.
    await publishRuleset({
      version: 2,
      offer: { minutes: 5, photos: 3, credits: 9 },
    });

    // Her row is untouched by the publish.
    const after = await grantOf(her.id);
    expect(after.expires?.getTime()).toBe(before.expires?.getTime());
    expect(after.remaining).toBe(before.remaining);
    expect(after.credits).toBe(before.credits);

    // And she still pays HER price, not the new one.
    const charge = await chargeFor(me.id, her.id);
    expect(charge.ok && charge.charge.kind).toBe('offer');
    expect(await balanceOf(me.id)).toBe(500);

    // A companion finished now gets the new terms, on the new clock.
    const laterMade = new Date();
    const second = await grantNow(laterMade);
    expect(second!.photosRemaining).toBe(3);
    expect(second!.creditCost).toBe(9);
    expect(second!.expiresAt.getTime() - laterMade.getTime()).toBe(5 * 60 * 1000);
  });

  it('shortening the window cannot retroactively close one that is open', async () => {
    await publishRuleset({ offer: { minutes: 24 * 60 } });
    const madeAt = new Date();
    const long = await grantNow(madeAt);

    await publishRuleset({ version: 2, offer: { minutes: 1 } });

    // The stored instant is what counts, and nothing rewrote it.
    const me = await account(0);
    const her = await companion(me.id, {
      grant: { expiresAt: long!.expiresAt, photosRemaining: 1, creditCost: 0 },
    });
    const charge = await chargeFor(me.id, her.id);
    // Still inside her window, so still free -- with no Credits at all.
    expect(charge.ok && charge.charge.kind).toBe('offer');
  });

  it('stops offering anything at all once the operator withdraws the promotion', async () => {
    await publishRuleset({ offer: { minutes: 60 } });
    expect(await grantNow(new Date())).not.toBeNull();

    await publishRuleset({ version: 2, offer: null });
    expect(await grantNow(new Date())).toBeNull();
  });
});

/*
 * ── THE PROVIDER SAYS NO, AND THE CUSTOMER IS MADE WHOLE ──────────────────
 *
 * The suites either side of this one test the two halves: how a provider's
 * answers are read, and how a charge settles. This is the seam between them,
 * which is where money actually goes missing -- the render is driven for real
 * against a SIMULATED provider, and the wallet and her offer are read
 * afterwards from the database.
 */
describe('a simulated provider failure, end to end', () => {
  const PROVIDER: MyAiEnv = {
    ohApiKey: 'test-key-not-a-real-one',
    ohBaseUrl: 'https://provider.invalid',
    timeoutMs: 1_000,
  };
  const quiet = { info: () => {}, warn: () => {}, error: () => {} };

  afterEach(() => vi.unstubAllGlobals());

  /** Drive one photograph to its end against a provider that refuses. */
  const renderAgainstRefusal = async (userId: string, companionId: string) => {
    const { inGenerationSlot, createPhoto, runPhotoGeneration } = await import(
      '../services/my-ai/my-ai-photos.js'
    );
    const { chargePhoto } = await import('../services/my-ai/my-ai-charging.js');

    const slot = await inGenerationSlot(ctx.db, userId, async (tx) => {
      const charged = await chargePhoto(tx, { enabled: true }, { userId, companionId });
      if (!charged.ok) throw new Error(`charge refused: ${charged.refusal.error}`);
      const made = await createPhoto(tx, companionId, {
        prompt: 'In a summer dress, in a park',
        style: 'glam',
        offerClaim: charged.charge.kind === 'offer',
      });
      return { made, charge: charged.charge };
    });
    if (slot.busy) throw new Error('the slot was busy, which this test never expects');

    // The provider refuses every call for this photograph.
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: false,
        status: 502,
        text: async () => '{"message":"upstream is unwell"}',
        json: async () => ({ message: 'upstream is unwell' }),
        arrayBuffer: async () => new ArrayBuffer(0),
      })),
    );

    await runPhotoGeneration(
      {
        db: ctx.db,
        env: PROVIDER,
        storageDir: testEnv.media.storageDir,
        log: quiet,
        commerce: { enabled: true },
        charge: slot.value.charge,
        sleep: () => Promise.resolve(),
      },
      slot.value.made.id,
    );
    return slot.value.made.id;
  };

  const statusOf = async (photoId: string) => {
    const { rows } = await q<{ status: string }>(
      `SELECT status FROM user_companion_photos WHERE id = $1`,
      [photoId],
    );
    return rows[0]?.status ?? null;
  };

  it('gives a paying customer every Credit back', async () => {
    await publishRuleset();
    const me = await account(500);
    const her = await companion(me.id, { grant: null });

    const photoId = await renderAgainstRefusal(me.id, her.id);

    expect(await statusOf(photoId)).toBe('failed');
    expect(await balanceOf(me.id)).toBe(500);
  });

  it('gives the welcome photograph back, with the window it had left', async () => {
    await publishRuleset();
    const me = await account(0);
    const expiresAt = new Date(Date.now() + 90 * 60 * 1000);
    const her = await companion(me.id, { grant: { expiresAt, photosRemaining: 1 } });

    const photoId = await renderAgainstRefusal(me.id, her.id);

    expect(await statusOf(photoId)).toBe('failed');
    const after = await grantOf(her.id);
    // Hers again...
    expect(after.remaining).toBe(1);
    // ...and NOT a fresh day. Retrying a failure must not extend the offer.
    expect(after.expires?.getTime()).toBe(expiresAt.getTime());
  });

  it('frees the account to try again', async () => {
    await publishRuleset();
    const me = await account(500);
    const her = await companion(me.id, { grant: null });

    await renderAgainstRefusal(me.id, her.id);

    // The failed photograph is no longer 'generating', so the slot is open.
    const { countGenerating } = await import('../services/my-ai/my-ai-photos.js');
    expect(await countGenerating(ctx.db, me.id)).toBe(0);
  });
});

describe('a render that fails', () => {
  const settle = async (photoId: string, charge: unknown, outcome: 'succeeded' | 'failed') => {
    const { settlePhotoCharge } = await import('../services/my-ai/my-ai-charging.js');
    await settlePhotoCharge(ctx.db, { enabled: true }, photoId, charge as never, outcome);
  };

  /** A photo row carrying whichever claim the charge decided. */
  const photoRow = async (companionId: string, offerClaim: boolean) => {
    const { createPhoto } = await import('../services/my-ai/my-ai-photos.js');
    return createPhoto(ctx.db, companionId, {
      prompt: 'wearing a bikini, on a sunlit beach',
      style: 'glam',
      outfit: 'bikini',
      offerClaim,
    });
  };

  it('costs no Credits', async () => {
    await publishRuleset();
    const me = await account(500);
    const her = await companion(me.id, { grant: { photosRemaining: 0 } });

    const charge = await chargeFor(me.id, her.id);
    expect(charge.ok && charge.charge.kind).toBe('paid');
    expect(await balanceOf(me.id)).toBe(500 - PHOTO_PRICE);

    const photo = await photoRow(her.id, false);
    await settle(photo.id, charge.ok ? charge.charge : null, 'failed');
    // Exactly as they started.
    expect(await balanceOf(me.id)).toBe(500);
  });

  it('consumes the Credits when it succeeds', async () => {
    await publishRuleset();
    const me = await account(500);
    const her = await companion(me.id, { grant: { photosRemaining: 0 } });

    const charge = await chargeFor(me.id, her.id);
    const photo = await photoRow(her.id, false);
    await settle(photo.id, charge.ok ? charge.charge : null, 'succeeded');
    expect(await balanceOf(me.id)).toBe(500 - PHOTO_PRICE);
  });

  it('gives the promotional photograph back', async () => {
    await publishRuleset();
    const me = await account(0);
    const her = await companion(me.id);

    const charge = await chargeFor(me.id, her.id);
    expect(charge.ok && charge.charge.kind).toBe('offer');
    const before = await grantOf(her.id);
    expect(before.remaining).toBe(0);

    const photo = await photoRow(her.id, true);
    await settle(photo.id, charge.ok ? charge.charge : null, 'failed');

    const after = await grantOf(her.id);
    expect(after.remaining).toBe(1);
    // AND DOES NOT EXTEND THE WINDOW. The customer gets the rest of their
    // original time, so retrying a failed render is not a way to buy more.
    expect(after.expires!.toISOString()).toBe(before.expires!.toISOString());
  });

  it('gives back both the Credits and the photograph for a priced offer', async () => {
    await publishRuleset();
    const me = await account(100);
    const her = await companion(me.id, { grant: { creditCost: 5 } });

    const charge = await chargeFor(me.id, her.id);
    expect(await balanceOf(me.id)).toBe(95);

    const photo = await photoRow(her.id, true);
    await settle(photo.id, charge.ok ? charge.charge : null, 'failed');

    expect(await balanceOf(me.id)).toBe(100);
    expect((await grantOf(her.id)).remaining).toBe(1);
  });

  it('cannot give the same promotional photograph back twice', async () => {
    // Two failures of the same photograph must not return one entitlement
    // twice -- which, with a retry, is a window that never runs out.
    await publishRuleset();
    const me = await account(0);
    const her = await companion(me.id);

    const charge = await chargeFor(me.id, her.id);
    const photo = await photoRow(her.id, true);
    await settle(photo.id, charge.ok ? charge.charge : null, 'failed');
    // Claim it again, as a second attempt would.
    const second = await chargeFor(me.id, her.id);
    expect(second.ok && second.charge.kind).toBe('offer');
    // The FIRST photo failing again returns nothing: its claim is spent.
    await settle(photo.id, charge.ok ? charge.charge : null, 'failed');
    expect((await grantOf(her.id)).remaining).toBe(0);
  });

  it('keeps the promotional photograph spent when it succeeded', async () => {
    await publishRuleset();
    const me = await account(0);
    const her = await companion(me.id);

    const charge = await chargeFor(me.id, her.id);
    const photo = await photoRow(her.id, true);
    await settle(photo.id, charge.ok ? charge.charge : null, 'succeeded');
    expect((await grantOf(her.id)).remaining).toBe(0);
  });
});

describe('what the client is told about the offer', () => {
  it('sends the grant and the server’s own clock', async () => {
    await publishRuleset();
    const me = await account(0);
    const her = await companion(me.id);

    const res = await ctx.app.inject({ method: 'GET', url: '/api/my-ai', cookies: me.cookies });
    const body = res.json<{
      companions: {
        id: string;
        offer: {
          expiresAt: string;
          durationMinutes: number | null;
          photosRemaining: number;
          creditCost: number;
        } | null;
        photoCredits: number | null;
      }[];
      serverTime: string;
    }>();

    expect(body.companions[0]!.offer).toEqual({
      expiresAt: her.offerExpiresAt!.toISOString(),
      // The configured window, recorded on her grant rather than inferred by
      // the client from the two instants on her row.
      durationMinutes: 60,
      photosRemaining: 1,
      creditCost: 0,
    });
    // The clock the countdown is measured against, so two devices agree.
    expect(Date.parse(body.serverTime)).not.toBeNaN();
  });

  it('names what an ordinary photograph costs, before anybody commits', async () => {
    // So the wardrobe can show the price rather than reveal it in a refusal.
    await publishRuleset();
    const me = await account(0);
    await companion(me.id);

    const res = await ctx.app.inject({ method: 'GET', url: '/api/my-ai', cookies: me.cookies });
    expect(res.json<{ companions: { photoCredits: number | null }[] }>().companions[0]!.photoCredits).toBe(PHOTO_PRICE);
  });

  it('sends no price where nothing prices a photograph', async () => {
    /*
     * Null, NOT zero. The UI must read this as "not available", and a zero
     * would make it read as free -- which is the October failure wearing a
     * different hat.
     */
    await publishRuleset({ photoCredits: null });
    const me = await account(0);
    await companion(me.id);

    const res = await ctx.app.inject({ method: 'GET', url: '/api/my-ai', cookies: me.cookies });
    expect(res.json<{ companions: { photoCredits: number | null }[] }>().companions[0]!.photoCredits).toBeNull();
  });

  it('withholds the offer once it has run out', async () => {
    await publishRuleset();
    const me = await account(0);
    await companion(me.id, { grant: { photosRemaining: 0 } });

    const res = await ctx.app.inject({ method: 'GET', url: '/api/my-ai', cookies: me.cookies });
    expect(res.json<{ companions: { offer: null }[] }>().companions[0]!.offer).toBeNull();
  });

  it('withholds the offer once it has passed', async () => {
    // So "is there a countdown" is exactly "did the server send an offer", and
    // no client has to re-derive the rule or be trusted with the clock.
    await publishRuleset();
    const me = await account(0);
    await companion(me.id, { grant: { expiresAt: new Date(Date.now() - 1_000) } });

    const res = await ctx.app.inject({ method: 'GET', url: '/api/my-ai', cookies: me.cookies });
    expect(res.json<{ companions: { offer: null }[] }>().companions[0]!.offer).toBeNull();
  });

  it('withholds the offer from a companion who never had one', async () => {
    await publishRuleset();
    const me = await account(0);
    await companion(me.id, { grant: null });

    const res = await ctx.app.inject({ method: 'GET', url: '/api/my-ai', cookies: me.cookies });
    expect(res.json<{ companions: { offer: null }[] }>().companions[0]!.offer).toBeNull();
  });
});

describe('paying for a photo', () => {
  it('refuses, and charges nothing, when the balance will not cover it', async () => {
    await publishRuleset();
    const me = await account(5);
    const her = await companion(me.id, { grant: { photosRemaining: 0 } });

    const charge = await chargeFor(me.id, her.id);
    expect(charge.ok).toBe(false);
    if (!charge.ok) expect(charge.refusal.error).toBe('insufficient_credits');
    expect(await balanceOf(me.id)).toBe(5);
  });

  it('refuses rather than giving one away when nothing prices it', async () => {
    /*
     * THE OCTOBER FAILURE MODE, chosen deliberately for this surface: a render
     * we pay a provider for is never free because a row is missing.
     */
    await publishRuleset({ photoCredits: null });
    const me = await account(500);
    const her = await companion(me.id, { grant: { photosRemaining: 0 } });

    const charge = await chargeFor(me.id, her.id);
    expect(charge.ok).toBe(false);
    if (!charge.ok) expect(charge.refusal.error).toBe('photo_not_priced');
    expect(await balanceOf(me.id)).toBe(500);
  });

  it('still honours the offer when the paid price is missing', async () => {
    // The free one does not depend on the action costs at all, which is what
    // keeps a mispublished environment usable rather than broken.
    await publishRuleset({ photoCredits: null });
    const me = await account(0);
    const her = await companion(me.id);

    const charge = await chargeFor(me.id, her.id);
    expect(charge.ok && charge.charge.kind).toBe('offer');
  });
});

describe('how many companions one account may hold', () => {
  it('refuses past the configured cap', async () => {
    await publishRuleset({ maxCompanions: 2 });
    const me = await account(0);
    await companion(me.id);
    await companion(me.id);

    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/my-ai',
      cookies: me.cookies,
      payload: {
        name: 'Third',
        age: 24,
        voice: 'Serena',
        ethnicity: 'latina',
        hairColour: 'blonde',
        hairStyle: 'shoulder',
        eyeColour: 'green',
        figure: 'curvy',
        breasts: 'large',
        butt: 'medium',
        personality: 'flirty',
        relationship: 'girlfriend',
        job: 'nurse',
        interests: ['yoga'],
      },
    });
    expect(res.statusCode).toBe(409);
    expect(res.json<{ error: string }>().error).toBe('companion_limit_reached');
  });

  it('imposes no cap when none is configured', async () => {
    // Today's behaviour. A ceiling that appeared from nowhere would lock
    // people out of a feature they already use.
    await publishRuleset({ maxCompanions: 0 });
    const me = await account(0);
    await companion(me.id);
    await companion(me.id);
    await companion(me.id);

    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/my-ai',
      cookies: me.cookies,
      payload: { name: 'Fourth' },
    });
    // Refused for being an incomplete draft, NOT for the count.
    expect(res.json<{ error: string }>().error).toBe('invalid_draft');
  });
});

describe('creating a companion', () => {
  it('is free while no cost is switched on', async () => {
    await publishRuleset();
    const me = await account(100);

    await ctx.app.inject({
      method: 'POST',
      url: '/api/my-ai',
      cookies: me.cookies,
      payload: {
        name: 'Nadia',
        age: 24,
        voice: 'Serena',
        ethnicity: 'latina',
        hairColour: 'blonde',
        hairStyle: 'shoulder',
        eyeColour: 'green',
        figure: 'curvy',
        breasts: 'large',
        butt: 'medium',
        personality: 'flirty',
        relationship: 'girlfriend',
        job: 'nurse',
        interests: ['yoga'],
      },
    });
    expect(await balanceOf(me.id)).toBe(100);
  });
});

describe('one render at a time, enforced rather than hoped for', () => {
  it('lets exactly one of two simultaneous requests through', async () => {
    /*
     * THE DEFECT THIS REPLACES. The guard used to be a SELECT followed by an
     * insert: two requests arriving together both counted zero renders in
     * flight, both passed, and both went to the provider. The entitlement
     * survived it -- its claim is a conditional update -- but the loser was
     * charged the ordinary price for a photograph nobody asked for.
     */
    await publishRuleset();
    const { id } = await account(200);
    const her = await companion(id);

    const [a, b] = await Promise.all([startFor(id, her.id), startFor(id, her.id)]);

    const kinds = [a.kind, b.kind].sort();
    expect(kinds).toEqual(['refused', 'started']);
    const refused = a.kind === 'refused' ? a : b.kind === 'refused' ? b : null;
    expect(refused!.error).toBe('already_generating');

    // One row, so one provider render, so one thing to pay for.
    expect(await photoRows(her.id)).toHaveLength(1);
    // And one entitlement spent, not two.
    expect((await offerRow(her.id)).offer_photos_remaining).toBe(0);
  });

  it('charges only the request that actually started, with four at once', async () => {
    /*
     * The money version of the same race, with the offer already spent so
     * every request would be CHARGED. Four, because a lock that serialises
     * two can still be wrong about the third.
     */
    await publishRuleset();
    const { id } = await account(200);
    const her = await companion(id, { grant: { photosRemaining: 0 } });
    const before = await balanceOf(id);

    const results = await Promise.all([
      startFor(id, her.id),
      startFor(id, her.id),
      startFor(id, her.id),
      startFor(id, her.id),
    ]);

    expect(results.filter((r) => r.kind === 'started')).toHaveLength(1);
    expect(results.filter((r) => r.kind === 'refused')).toHaveLength(3);
    expect(await photoRows(her.id)).toHaveLength(1);
    // Exactly one price reserved, not four.
    expect(await balanceOf(id)).toBe(before - PHOTO_PRICE);
  });

  it('counts renders per ACCOUNT, not per companion', async () => {
    // Two companions, one customer: the brake exists because each render costs
    // money at the provider, and the provider does not bill per companion.
    await publishRuleset();
    const { id } = await account(200);
    const [one, two] = [await companion(id), await companion(id)];

    expect((await startFor(id, one.id)).kind).toBe('started');
    const second = await startFor(id, two.id);
    expect(second.kind).toBe('refused');
    expect(second.kind === 'refused' && second.error).toBe('already_generating');
  });

  it('does not let one customer block another', async () => {
    await publishRuleset();
    const mine = await account(200);
    const theirs = await account(200);
    const hers = await companion(mine.id);
    const his = await companion(theirs.id);

    const [a, b] = await Promise.all([startFor(mine.id, hers.id), startFor(theirs.id, his.id)]);
    expect([a.kind, b.kind]).toEqual(['started', 'started']);
  });

  it('holds no Credits against a photograph it could not even record', async () => {
    /*
     * THE ROLLBACK, EXERCISED RATHER THAN DESCRIBED.
     *
     * The route used to release the charge by hand if the insert threw. Now
     * the charge and the row are one transaction, so the database undoes it --
     * and this is the only test that can tell the difference, because a
     * forgotten release looks identical until the insert actually fails.
     *
     * A companion id that does not exist charges the ordinary price (there is
     * no grant to claim) and then fails the foreign key on the way in.
     */
    await publishRuleset();
    const { id } = await account(200);
    const before = await balanceOf(id);
    const missing = '00000000-0000-4000-8000-0000000000ff';

    await expect(startFor(id, missing)).rejects.toThrow();

    // Not reserved, not captured, not "released later": never left the wallet.
    expect(await balanceOf(id)).toBe(before);
    expect(await photoRows(missing)).toHaveLength(0);
    // And the slot is free, so the customer is not locked out by the failure.
    expect((await startFor(id, (await companion(id)).id)).kind).toBe('started');
  });

  it('frees the slot once the render has settled', async () => {
    await publishRuleset();
    const { id } = await account(200);
    const her = await companion(id, { grant: { photosRemaining: 2 } });

    const first = await startFor(id, her.id);
    expect(first.kind).toBe('started');
    await q(`UPDATE user_companion_photos SET status = 'ready' WHERE companion_id = $1`, [her.id]);

    expect((await startFor(id, her.id)).kind).toBe('started');
    expect(await photoRows(her.id)).toHaveLength(2);
  });
});

describe('one photograph per request, however many times it is sent', () => {
  it('answers a repeated request with the photograph it already made', async () => {
    await publishRuleset();
    const { id } = await account(200);
    const her = await companion(id);

    const first = await startFor(id, her.id, { requestKey: 'tap-0001-aaaa' });
    expect(first.kind).toBe('started');

    const again = await startFor(id, her.id, { requestKey: 'tap-0001-aaaa' });
    expect(again.kind).toBe('replayed');
    expect(again.kind === 'replayed' && again.photo.id).toBe(
      first.kind === 'started' ? first.photo.id : null,
    );

    // One render to pay for, and the entitlement spent once.
    expect(await photoRows(her.id)).toHaveLength(1);
    expect((await offerRow(her.id)).offer_photos_remaining).toBe(0);
  });

  it('does not charge the replay', async () => {
    /*
     * The case that costs money: the offer is spent, so a second render would
     * be billed at the ordinary price. A retried POST must not buy one.
     */
    await publishRuleset();
    const { id } = await account(200);
    const her = await companion(id, { grant: { photosRemaining: 0 } });
    const before = await balanceOf(id);

    expect((await startFor(id, her.id, { requestKey: 'tap-0002-bbbb' })).kind).toBe('started');
    const charged = await balanceOf(id);
    expect(charged).toBe(before - PHOTO_PRICE);

    expect((await startFor(id, her.id, { requestKey: 'tap-0002-bbbb' })).kind).toBe('replayed');
    // Not a second reservation.
    expect(await balanceOf(id)).toBe(charged);
    expect(await photoRows(her.id)).toHaveLength(1);
  });

  it('is not defeated by two copies of one submission arriving together', async () => {
    /*
     * The dedupe read happens UNDER the account lock, so the second copy
     * cannot miss a row the first has not committed yet. Without the lock this
     * is the case that produces two renders and one violated unique index.
     */
    await publishRuleset();
    const { id } = await account(200);
    const her = await companion(id);

    const [a, b] = await Promise.all([
      startFor(id, her.id, { requestKey: 'tap-0003-cccc' }),
      startFor(id, her.id, { requestKey: 'tap-0003-cccc' }),
    ]);

    expect([a.kind, b.kind].sort()).toEqual(['replayed', 'started']);
    expect(await photoRows(her.id)).toHaveLength(1);
    expect((await offerRow(her.id)).offer_photos_remaining).toBe(0);
  });

  it('still lets somebody have a SECOND photograph on purpose', async () => {
    /*
     * The requirement idempotency most easily breaks. A different key is a
     * different intention and renders again -- otherwise the feature is "you
     * may have one photograph, ever", which is not what was asked for.
     */
    await publishRuleset();
    const { id } = await account(200);
    const her = await companion(id, { grant: { photosRemaining: 2 } });

    expect((await startFor(id, her.id, { requestKey: 'tap-0004-dddd' })).kind).toBe('started');
    await q(`UPDATE user_companion_photos SET status = 'ready' WHERE companion_id = $1`, [her.id]);

    const second = await startFor(id, her.id, { requestKey: 'tap-0005-eeee' });
    expect(second.kind).toBe('started');
    expect(await photoRows(her.id)).toHaveLength(2);
    expect((await offerRow(her.id)).offer_photos_remaining).toBe(0);
  });

  it('keeps a key to its own companion', async () => {
    // Keys are scoped per companion, so the same one on a different companion
    // is a different intention rather than a collision.
    await publishRuleset();
    const { id } = await account(200);
    const one = await companion(id);
    const two = await companion(id);

    expect((await startFor(id, one.id, { requestKey: 'tap-0006-ffff' })).kind).toBe('started');
    await q(`UPDATE user_companion_photos SET status = 'ready'`);
    expect((await startFor(id, two.id, { requestKey: 'tap-0006-ffff' })).kind).toBe('started');
  });

  it('deduplicates nothing when no key is sent, as it always did', async () => {
    /*
     * BACKWARD COMPATIBILITY. A caller that sends no key gets what every
     * caller got before this existed: no deduplication, and a NULL that the
     * partial index ignores rather than collides on.
     */
    await publishRuleset();
    const { id } = await account(200);
    const her = await companion(id, { grant: { photosRemaining: 2 } });

    expect((await startFor(id, her.id)).kind).toBe('started');
    await q(`UPDATE user_companion_photos SET status = 'ready' WHERE companion_id = $1`, [her.id]);
    expect((await startFor(id, her.id)).kind).toBe('started');

    const rows = await photoRows(her.id);
    expect(rows).toHaveLength(2);
    expect(rows.every((r) => r.request_key === null)).toBe(true);
  });

  it('is backed by the database, not only by the read', async () => {
    // The read under the lock is what makes a replay fast; this index is what
    // makes it true even if somebody later removes the lock.
    await publishRuleset();
    const { id } = await account(200);
    const her = await companion(id);
    await startFor(id, her.id, { requestKey: 'tap-0007-gggg' });

    await expect(
      q(
        `INSERT INTO user_companion_photos (companion_id, prompt, style, status, request_key)
         VALUES ($1, 'x', 'glam', 'generating', 'tap-0007-gggg')`,
        [her.id],
      ),
    ).rejects.toThrow(/user_companion_photos_request_key_idx|duplicate key/);
  });

  it('refuses a malformed key at the column, not just in the validator', async () => {
    const { id } = await account(0);
    const her = await companion(id);
    for (const bad of ['short', '', 'has space in it', 'a'.repeat(101)]) {
      await expect(
        q(
          `INSERT INTO user_companion_photos (companion_id, prompt, style, status, request_key)
           VALUES ($1, 'x', 'glam', 'generating', $2)`,
          [her.id, bad],
        ),
      ).rejects.toThrow(/request_key_format/);
    }
  });
});

describe('the offer records how long it was granted for', () => {
  it('carries the configured duration onto the grant', async () => {
    /*
     * THE NUMBER THE CUSTOMER READS, traced from the operator's field to the
     * grant. It used to be inferred client-side from `expiresAt - createdAt`,
     * which is the configured window plus the provider's save time -- so the
     * sentence was a guess about a value typed exactly.
     */
    const { grantFrom, readMyAiEconomy } = await import(
      '../services/my-ai/my-ai-economy.js'
    );
    for (const minutes of [1_440, 360, 65, 1]) {
      await truncateAll(ctx);
      await publishRuleset({ offer: { minutes } });
      const economy = await readMyAiEconomy(ctx.db, { enabled: true });
      const madeAt = new Date('2026-12-11T09:00:00.000Z');
      const grant = grantFrom(economy, madeAt)!;

      expect(grant.durationMinutes).toBe(minutes);
      // And the expiry is still that duration from the stamp, as before.
      expect(grant.expiresAt.getTime() - madeAt.getTime()).toBe(minutes * 60_000);
    }
  });

  it('sends the stored duration to the customer, exactly', async () => {
    const { toWire } = await import('../services/my-ai/my-ai-service.js');
    await publishRuleset();
    const { id } = await account(0);
    const her = await companion(id, { grant: { durationMinutes: 360 } });

    const wire = toWire(her, new Date(), 20);
    expect(wire.offer).not.toBeNull();
    expect(wire.offer!.durationMinutes).toBe(360);
    expect(wire.offer!.expiresAt).toBe(her.offerExpiresAt!.toISOString());
  });

  it('leaves an older grant intact, with no duration invented for it', async () => {
    /*
     * BACKWARD COMPATIBILITY, which is the reason this column is outside the
     * all-or-none check on the other five. Every grant already in the database
     * has a real offer and no recorded duration. It must still be an offer,
     * still count down, and still refuse to pretend it knows its own length --
     * backfilling one would mean storing the inference that was removed.
     */
    const { toWire } = await import('../services/my-ai/my-ai-service.js');
    await publishRuleset();
    const { id } = await account(0);
    const her = await companion(id, { grant: { durationMinutes: null } });

    expect((await offerRow(her.id)).offer_duration_minutes).toBeNull();

    const wire = toWire(her, new Date(), 20);
    expect(wire.offer).not.toBeNull();
    expect(wire.offer!.durationMinutes).toBeNull();
    expect(wire.offer!.photosRemaining).toBe(1);
    expect(wire.offer!.creditCost).toBe(0);
  });

  it("still spends an older grant's entitlement normally", async () => {
    // The offer columns that DO exist are untouched by this change, so a grant
    // made before it works exactly as it did.
    await publishRuleset();
    const { id } = await account(200);
    const her = await companion(id, { grant: { durationMinutes: null } });
    const before = await balanceOf(id);

    const started = await startFor(id, her.id);
    expect(started.kind).toBe('started');
    expect((await offerRow(her.id)).offer_photos_remaining).toBe(0);
    // Free, because her grant says zero -- not charged for want of a duration.
    expect(await balanceOf(id)).toBe(before);
  });

  it('refuses a duration that is not a real length', async () => {
    const { id } = await account(0);
    const her = await companion(id);
    for (const bad of [0, -1, -1_440]) {
      await expect(
        q(`UPDATE user_companions SET offer_duration_minutes = $2 WHERE id = $1`, [her.id, bad]),
      ).rejects.toThrow(/offer_duration_minutes/);
    }
  });
});
