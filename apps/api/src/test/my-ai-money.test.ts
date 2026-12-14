import { randomUUID } from 'node:crypto';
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
    /** Priced creation. Left out, creation is free, as it is on staging. */
    creationCredits?: number;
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

  /*
   * `my_ai_companion` is the one action an operator may enable at zero, so a
   * test that needs creation to COST something has to say so.
   */
  if (over.creationCredits !== undefined) {
    await q(
      `INSERT INTO economy_ruleset_action_costs (ruleset_id, action_type, unit, credit_cost, enabled)
       VALUES ($1, 'my_ai_companion', 'per_action', $2, true)`,
      [id, over.creationCredits],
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
      durationMinutes?: number;
    } | null;
    requestKey?: string;
  } = {},
) {
  const grant = over.grant === null ? null : {
    expiresAt: over.grant?.expiresAt ?? new Date(Date.now() + 60 * 60 * 1000),
    photosRemaining: over.grant?.photosRemaining ?? 1,
    creditCost: over.grant?.creditCost ?? 0,
    // Part of the same set of terms, so the database requires it whenever the
    // rest of the grant is there.
    durationMinutes: over.grant?.durationMinutes ?? 1440,
  };
  const [row] = await ctx.db
    .insert(userCompanions)
    .values({
      userId,
      name: 'Mara',
      age: 24,
      voice: 'Serena',
      attributes: {
        artStyle: 'realistic',
        conversationStyle: 'flirty',
        relationshipStatus: '',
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
      requestKey: over.requestKey ?? null,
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

/*
 * ── ONE TAP, HOWEVER MANY TIMES IT ARRIVES ──────────────────────────────────
 *
 * Mirrors the photos route exactly: the key is looked up FIRST, under the
 * account's lock, then the one-at-a-time rule, then the money, then the row.
 * Going through the route itself is not possible in a provider-less suite --
 * it answers 503 before reaching any of this, by design -- so the order is
 * reproduced here and pinned against the real file in `my-ai-charging.test.ts`.
 */
const startPhotoWithKey = async (userId: string, companionId: string, requestKey: string) => {
  const { inGenerationSlot, createPhoto, photoByRequestKey } = await import(
    '../services/my-ai/my-ai-photos.js'
  );
  const { chargePhoto } = await import('../services/my-ai/my-ai-charging.js');

  return inGenerationSlot(
    ctx.db,
    userId,
    async (tx) => {
      const charged = await chargePhoto(tx, { enabled: true }, {
        userId,
        companionId,
        requestKey,
      });
      if (!charged.ok) return { ok: false as const, refused: charged.refusal };
      const made = await createPhoto(tx, companionId, {
        prompt: 'In a summer dress, in a park',
        style: 'glam',
        offerClaim: charged.charge.kind === 'offer',
        requestKey,
      });
      return { ok: true as const, made };
    },
    async (tx) => {
      const already = await photoByRequestKey(tx, companionId, requestKey);
      return already ? { ok: true as const, made: already } : null;
    },
  );
};

/** How many photographs she actually has, whatever anybody was told. */
const photosOf = async (companionId: string) => {
  const { rows } = await q<{ n: string }>(
    `SELECT count(*) AS n FROM user_companion_photos WHERE companion_id = $1`,
    [companionId],
  );
  return Number(rows[0]!.n);
};

/** How many paid actions this customer has, which is what a double charge looks like. */
const paidActionsOf = async (userId: string) => {
  const { rows } = await q<{ n: string }>(
    `SELECT count(*) AS n FROM paid_actions WHERE user_id = $1`,
    [userId],
  );
  return Number(rows[0]!.n);
};

describe('the same tap, arriving twice', () => {
  it('makes one photograph and charges once, while the first is still running', async () => {
    await publishRuleset();
    const me = await account(500);
    const her = await companion(me.id, { grant: null });

    const first = await startPhotoWithKey(me.id, her.id, 'tap-1');
    const again = await startPhotoWithKey(me.id, her.id, 'tap-1');

    expect(first.busy).toBe(false);
    expect(again.busy).toBe(false);
    // The SAME photograph, not a second one -- and not a 409 either: a retry
    // must never be refused as a collision with its own original.
    expect((again as { value: { made: { id: string } } }).value.made.id).toBe(
      (first as { value: { made: { id: string } } }).value.made.id,
    );
    expect(await photosOf(her.id)).toBe(1);
    expect(await balanceOf(me.id)).toBe(500 - PHOTO_PRICE);
    expect(await paidActionsOf(me.id)).toBe(1);
  });

  /*
   * THE CASE THE LOCK CANNOT COVER, and the reason this work was asked for.
   * Once the first render has finished there is nothing in flight to collide
   * with, so only the key can tell a retry from a second request.
   */
  it('makes one photograph and charges once, long after the first finished', async () => {
    await publishRuleset();
    const me = await account(500);
    const her = await companion(me.id, { grant: null });

    const first = await startPhotoWithKey(me.id, her.id, 'tap-1');
    const photoId = (first as { value: { made: { id: string } } }).value.made.id;
    // The render lands. Nothing is in flight any more.
    await q(`UPDATE user_companion_photos SET status = 'ready' WHERE id = $1`, [photoId]);

    const again = await startPhotoWithKey(me.id, her.id, 'tap-1');

    expect((again as { value: { made: { id: string } } }).value.made.id).toBe(photoId);
    expect(await photosOf(her.id)).toBe(1);
    expect(await balanceOf(me.id)).toBe(500 - PHOTO_PRICE);
    expect(await paidActionsOf(me.id)).toBe(1);
  });

  it('still lets her owner buy a genuine second photograph', async () => {
    await publishRuleset();
    const me = await account(500);
    const her = await companion(me.id, { grant: null });

    const first = await startPhotoWithKey(me.id, her.id, 'tap-1');
    await q(`UPDATE user_companion_photos SET status = 'ready' WHERE id = $1`, [
      (first as { value: { made: { id: string } } }).value.made.id,
    ]);
    // A NEW tap, so a new key. This is a second photograph, and it is paid for.
    const second = await startPhotoWithKey(me.id, her.id, 'tap-2');

    expect((second as { value: { made: { id: string } } }).value.made.id).not.toBe(
      (first as { value: { made: { id: string } } }).value.made.id,
    );
    expect(await photosOf(her.id)).toBe(2);
    expect(await balanceOf(me.id)).toBe(500 - PHOTO_PRICE * 2);
  });

  it('does not spend her welcome photograph twice', async () => {
    await publishRuleset();
    const me = await account(0);
    const her = await companion(me.id, { grant: { photosRemaining: 1 } });

    await startPhotoWithKey(me.id, her.id, 'tap-1');
    expect((await grantOf(her.id)).remaining).toBe(0);

    // The retry takes nothing further: she had one, and it bought one.
    await startPhotoWithKey(me.id, her.id, 'tap-1');
    expect((await grantOf(her.id)).remaining).toBe(0);
    expect(await photosOf(her.id)).toBe(1);
    // And no Credits were reached for either, which a customer with none
    // would otherwise have been refused for.
    expect(await balanceOf(me.id)).toBe(0);
  });

  it('is scoped to the companion, so her sister is not mistaken for a retry', async () => {
    await publishRuleset();
    const me = await account(500);
    const ada = await companion(me.id, { grant: null });
    const mara = await companion(me.id, { grant: null });

    const first = await startPhotoWithKey(me.id, ada.id, 'same-key');
    await q(`UPDATE user_companion_photos SET status = 'ready' WHERE companion_id = $1`, [ada.id]);
    const other = await startPhotoWithKey(me.id, mara.id, 'same-key');

    expect(other.busy).toBe(false);
    expect((other as { value: { made: { id: string } } }).value.made.id).not.toBe(
      (first as { value: { made: { id: string } } }).value.made.id,
    );
    expect(await photosOf(mara.id)).toBe(1);
  });

  it('refuses a duplicate key at the database, not just at the lookup', async () => {
    await publishRuleset();
    const me = await account(500);
    const her = await companion(me.id, { grant: null });
    const { createPhoto } = await import('../services/my-ai/my-ai-photos.js');

    await createPhoto(ctx.db, her.id, { prompt: 'one', style: 'glam', requestKey: 'tap-1' });
    /*
     * The lookup that precedes an insert can always be raced. The unique index
     * is what makes "one tap, one photograph" true rather than likely -- so it
     * is asserted directly, by going round the lookup entirely.
     */
    await expect(
      createPhoto(ctx.db, her.id, { prompt: 'two', style: 'glam', requestKey: 'tap-1' }),
    ).rejects.toThrow();
    expect(await photosOf(her.id)).toBe(1);
  });

  it('leaves a key off a photograph nobody keyed, without colliding', async () => {
    await publishRuleset();
    const me = await account(500);
    const her = await companion(me.id, { grant: null });
    const { createPhoto } = await import('../services/my-ai/my-ai-photos.js');

    // Two unkeyed photographs. A plain unique index would call these a clash.
    await createPhoto(ctx.db, her.id, { prompt: 'one', style: 'glam' });
    await createPhoto(ctx.db, her.id, { prompt: 'two', style: 'glam' });
    expect(await photosOf(her.id)).toBe(2);
  });
});

describe('the same tap making her, arriving twice', () => {
  const madeBy = async (userId: string) => {
    const { rows } = await q<{ n: string }>(
      `SELECT count(*) AS n FROM user_companions WHERE user_id = $1`,
      [userId],
    );
    return Number(rows[0]!.n);
  };

  it('builds one companion and charges once', async () => {
    /*
     * Creation has to COST something for a double charge to be visible at all.
     * Staging leaves it free, which is why the fixture does.
     */
    await publishRuleset({ creationCredits: 5 });
    const me = await account(500);
    const { inAccountSlot } = await import('../services/my-ai/my-ai-slot.js');
    const { companionByRequestKey, createCompanion } = await import(
      '../services/my-ai/my-ai-service.js'
    );
    const { chargeCompanionCreation } = await import('../services/my-ai/my-ai-charging.js');

    const draft = {
      name: 'Ada', age: 24, voice: 'Serena',
      artStyle: 'realistic',
      conversationStyle: 'flirty',
      relationshipStatus: '',
      ethnicity: 'latina', hairColour: 'blonde', hairStyle: 'shoulder', eyeColour: 'green',
      figure: 'curvy', breasts: 'large', butt: 'medium',
      personality: 'flirty', relationship: 'girlfriend', job: 'nurse', interests: ['yoga'],
    } as never;

    const attempt = () =>
      inAccountSlot<{ id: string }>(ctx.db, {
        key: 'my-ai-companion',
        userId: me.id,
        replay: async (tx) => companionByRequestKey(tx, me.id, 'tap-1'),
        busy: async () => false,
        run: async (tx) => {
          await chargeCompanionCreation(tx, { enabled: true }, me.id, null, 'tap-1');
          return createCompanion(tx, me.id, draft, 'tap-1');
        },
      });

    const first = await attempt();
    const again = await attempt();

    expect((again as { value: { id: string } }).value.id).toBe(
      (first as { value: { id: string } }).value.id,
    );
    expect(await madeBy(me.id)).toBe(1);
    expect(await paidActionsOf(me.id)).toBe(1);
  });

  it('refuses a duplicate key at the database too', async () => {
    const me = await account(0);
    const { createCompanion } = await import('../services/my-ai/my-ai-service.js');
    const draft = {
      name: 'Ada', age: 24, voice: 'Serena',
      artStyle: 'realistic',
      conversationStyle: 'flirty',
      relationshipStatus: '',
      ethnicity: 'latina', hairColour: 'blonde', hairStyle: 'shoulder', eyeColour: 'green',
      figure: 'curvy', breasts: 'large', butt: 'medium',
      personality: 'flirty', relationship: 'girlfriend', job: 'nurse', interests: ['yoga'],
    } as never;

    await createCompanion(ctx.db, me.id, draft, 'tap-1');
    await expect(createCompanion(ctx.db, me.id, draft, 'tap-1')).rejects.toThrow();
    expect(await madeBy(me.id)).toBe(1);
  });

  it('is scoped to the customer, so two people may tap the same key', async () => {
    const me = await account(0);
    const you = await account(0);
    const { createCompanion } = await import('../services/my-ai/my-ai-service.js');
    const draft = {
      name: 'Ada', age: 24, voice: 'Serena',
      artStyle: 'realistic',
      conversationStyle: 'flirty',
      relationshipStatus: '',
      ethnicity: 'latina', hairColour: 'blonde', hairStyle: 'shoulder', eyeColour: 'green',
      figure: 'curvy', breasts: 'large', butt: 'medium',
      personality: 'flirty', relationship: 'girlfriend', job: 'nurse', interests: ['yoga'],
    } as never;

    await createCompanion(ctx.db, me.id, draft, 'tap-1');
    await createCompanion(ctx.db, you.id, draft, 'tap-1');
    expect(await madeBy(me.id)).toBe(1);
    expect(await madeBy(you.id)).toBe(1);
  });
});

/*
 * ── THE WINDOW, STORED AND REPORTED AS CONFIGURED ───────────────────────────
 *
 * "Remove any remaining duration inference, snapping or tolerance." So the
 * number an operator typed is the number stored, and the number reported.
 */
describe('the configured duration, carried whole', () => {
  const minutesOn = async (companionId: string) => {
    const { rows } = await q<{ m: number }>(
      `SELECT offer_duration_minutes AS m FROM user_companions WHERE id = $1`,
      [companionId],
    );
    return rows[0]!.m;
  };

  it('stores the ordinary day exactly', async () => {
    const { readMyAiEconomy } = await import('../services/my-ai/my-ai-economy.js');
    const { grantFrom } = await import('../services/my-ai/my-ai-economy.js');
    await publishRuleset({ offer: { minutes: 1440 } });
    const economy = await readMyAiEconomy(ctx.db, { enabled: true });
    const grant = grantFrom(economy, new Date());
    expect(grant!.durationMinutes).toBe(1440);
  });

  it('stores an awkward window without snapping it to the hour', async () => {
    const { readMyAiEconomy, grantFrom } = await import('../services/my-ai/my-ai-economy.js');
    /*
     * A new VERSION each time, not a delete: a published ruleset cannot be
     * deleted, which is the audit rule that makes "what was on offer when she
     * was made" answerable. `readMyAiEconomy` reads the newest.
     */
    for (const [i, minutes] of [1, 29, 37, 90, 1_501, 4_320].entries()) {
      await publishRuleset({ offer: { minutes }, version: i + 1 });
      const economy = await readMyAiEconomy(ctx.db, { enabled: true });
      const grant = grantFrom(economy, new Date());
      expect(grant!.durationMinutes).toBe(minutes);
      // And the deadline still agrees with it, to the millisecond.
      const madeAt = new Date();
      const again = grantFrom(economy, madeAt);
      expect(again!.expiresAt.getTime() - madeAt.getTime()).toBe(minutes * 60 * 1000);
    }
  });

  it('writes it onto her, beside the deadline it produced', async () => {
    await publishRuleset({ offer: { minutes: 90 } });
    const me = await account(0);
    const madeAt = new Date();
    const her = await companion(me.id, {
      grant: { durationMinutes: 90, expiresAt: new Date(madeAt.getTime() + 90 * 60 * 1000) },
    });
    expect(await minutesOn(her.id)).toBe(90);
    // The two agree, which is what makes the stored number trustworthy -- but
    // the stored number is what is reported, not this subtraction.
    const grant = await grantOf(her.id);
    expect(grant.expires!.getTime() - madeAt.getTime()).toBe(90 * 60 * 1000);
  });

  it('reports it on the wire, so no client has to subtract anything', async () => {
    await publishRuleset({ offer: { minutes: 90 } });
    const me = await account(0);
    const her = await companion(me.id, { grant: { durationMinutes: 90 } });
    const { toWire } = await import('../services/my-ai/my-ai-service.js');
    const wire = toWire(await ctx.db
      .select()
      .from(userCompanions)
      .where(eq(userCompanions.id, her.id))
      .then((r) => r[0]!));
    expect(wire.offer!.durationMinutes).toBe(90);
  });

  it('withholds the whole offer rather than a duration nobody configured', async () => {
    const me = await account(0);
    const her = await companion(me.id, { grant: null });
    const { toWire } = await import('../services/my-ai/my-ai-service.js');
    const wire = toWire(await ctx.db
      .select()
      .from(userCompanions)
      .where(eq(userCompanions.id, her.id))
      .then((r) => r[0]!));
    expect(wire.offer).toBeNull();
  });

  it('will not store half a set of terms', async () => {
    const me = await account(0);
    /*
     * The database refuses a grant with a deadline but no duration. An offer
     * is a set of terms and half a set is a bug, not a weaker offer -- which
     * is what makes the wire's non-null check safe rather than hopeful.
     */
    await expect(
      q(
        `INSERT INTO user_companions
           (user_id, name, age, voice, attributes, status, offer_key,
            offer_ruleset_version, offer_expires_at, offer_photos_remaining, offer_credit_cost)
         VALUES ($1, 'Half', 24, 'Serena', '{}', 'ready', 'welcome_wardrobe', 1, now(), 1, 0)`,
        [me.id],
      ),
    ).rejects.toThrow();
  });
});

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
 * These go through `inGenerationSlot` exactly as the route does, because the
 * guarantee lives in the lock and not in the handler: a count on its own is a
 * read, and a read cannot stop the request racing it.
 */
describe('one photograph at a time, per account', () => {
  /** What the route does inside the slot: charge, then record the row. */
  const startPhoto = async (userId: string, companionId: string) => {
    const { inGenerationSlot, createPhoto } = await import('../services/my-ai/my-ai-photos.js');
    const { chargePhoto } = await import('../services/my-ai/my-ai-charging.js');
    return inGenerationSlot(ctx.db, userId, async (tx) => {
      const charged = await chargePhoto(tx, { enabled: true }, { userId, companionId });
      if (!charged.ok) return { ok: false as const, refusal: charged.refusal };
      const made = await createPhoto(tx, companionId, {
        prompt: 'In a summer dress, in a park',
        style: 'glam',
        offerClaim: charged.charge.kind === 'offer',
      });
      return { ok: true as const, made, charge: charged.charge };
    });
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
          durationMinutes: number;
          photosRemaining: number;
          creditCost: number;
        } | null;
        photoCredits: number | null;
      }[];
      serverTime: string;
    }>();

    expect(body.companions[0]!.offer).toEqual({
      expiresAt: her.offerExpiresAt!.toISOString(),
      // Reported from her grant, so the introduction needs no arithmetic.
      durationMinutes: 1440,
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
        requestKey: randomUUID(),
        name: 'Third',
        age: 24,
        voice: 'Serena',
        artStyle: 'realistic',
        conversationStyle: 'flirty',
        relationshipStatus: '',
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
      // No key either, which is one more reason this is an invalid draft.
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
        requestKey: randomUUID(),
        name: 'Nadia',
        age: 24,
        voice: 'Serena',
        artStyle: 'realistic',
        conversationStyle: 'flirty',
        relationshipStatus: '',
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
