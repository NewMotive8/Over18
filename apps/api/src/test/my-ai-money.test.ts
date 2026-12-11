import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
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
  } = {},
) {
  const { rows } = await q<{ id: string }>(
    `INSERT INTO economy_rulesets (version) VALUES (1) RETURNING id`,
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
    grant?: { expiresAt?: Date; photosRemaining?: number; creditCost?: number } | null;
  } = {},
) {
  const grant = over.grant === null ? null : {
    expiresAt: over.grant?.expiresAt ?? new Date(Date.now() + 60 * 60 * 1000),
    photosRemaining: over.grant?.photosRemaining ?? 1,
    creditCost: over.grant?.creditCost ?? 0,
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
 * ── MORE THAN ONE PHOTOGRAPH IN FLIGHT ────────────────────────────────────
 *
 * The double-tap on ONE companion's offer is covered above. These are the
 * other shapes of the same worry: two companions of the same account being
 * photographed at the same moment, and an ordinary photograph asked for twice.
 * They share a wallet and nothing else, and that is the line that has to hold.
 */
describe('two photographs at once', () => {
  it('keeps each companion’s welcome photograph to herself', async () => {
    await publishRuleset();
    const me = await account(500);
    const her = await companion(me.id);
    const other = await companion(me.id);

    const both = await Promise.all([chargeFor(me.id, her.id), chargeFor(me.id, other.id)]);

    // Two grants, two free photographs. One cannot be spent on the other.
    expect(both.map((r) => (r.ok ? r.charge.kind : `refused:${r.refusal.error}`))).toEqual([
      'offer',
      'offer',
    ]);
    expect(await balanceOf(me.id)).toBe(500);
    expect((await grantOf(her.id)).remaining).toBe(0);
    expect((await grantOf(other.id)).remaining).toBe(0);
  });

  it('charges once for each of two companions, not once for both', async () => {
    await publishRuleset();
    const me = await account(500);
    const her = await companion(me.id, { grant: null });
    const other = await companion(me.id, { grant: null });

    const both = await Promise.all([chargeFor(me.id, her.id), chargeFor(me.id, other.id)]);

    expect(both.every((r) => r.ok && r.charge.kind === 'paid')).toBe(true);
    expect(await balanceOf(me.id)).toBe(500 - 2 * PHOTO_PRICE);
  });

  /*
   * TWO TAPS ON A PRICED PHOTOGRAPH ARE TWO PHOTOGRAPHS. Nothing here is
   * deduplicated: the customer asked twice and is owed twice. What must not
   * happen is the two of them settling against one reservation.
   */
  it('charges a second ordinary photograph of the same companion', async () => {
    await publishRuleset();
    const me = await account(500);
    const her = await companion(me.id, { grant: null });

    const both = await Promise.all([chargeFor(me.id, her.id), chargeFor(me.id, her.id)]);

    expect(both.every((r) => r.ok && r.charge.kind === 'paid')).toBe(true);
    expect(await balanceOf(me.id)).toBe(500 - 2 * PHOTO_PRICE);
  });

  /*
   * THE OVERDRAW. Enough for exactly one, asked for twice at once. A
   * read-then-write would let both through and leave the wallet negative.
   */
  it('never lets concurrent requests take more than there is', async () => {
    await publishRuleset();
    const me = await account(PHOTO_PRICE);
    const her = await companion(me.id, { grant: null });
    const other = await companion(me.id, { grant: null });

    const both = await Promise.all([chargeFor(me.id, her.id), chargeFor(me.id, other.id)]);

    expect(both.filter((r) => r.ok).length).toBe(1);
    const left = await balanceOf(me.id);
    expect(left).toBe(0);
    expect(left).toBeGreaterThanOrEqual(0);
  });

  it('spends a free photograph on one and charges the other, when only one has an offer', async () => {
    await publishRuleset();
    const me = await account(500);
    const her = await companion(me.id);
    const other = await companion(me.id, { grant: null });

    const both = await Promise.all([chargeFor(me.id, her.id), chargeFor(me.id, other.id)]);

    expect(both.map((r) => (r.ok ? r.charge.kind : 'refused')).sort()).toEqual(['offer', 'paid']);
    expect(await balanceOf(me.id)).toBe(500 - PHOTO_PRICE);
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
        offer: { expiresAt: string; photosRemaining: number; creditCost: number } | null;
        photoCredits: number | null;
      }[];
      serverTime: string;
    }>();

    expect(body.companions[0]!.offer).toEqual({
      expiresAt: her.offerExpiresAt!.toISOString(),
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
