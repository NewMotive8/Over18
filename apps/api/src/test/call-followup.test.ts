import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import {
  callSessions,
  callTranscriptTurns,
  conversations,
  messages,
  users,
} from '../db/schema.js';
import { SEED_CHARACTERS } from '../db/seed-data.js';
import { seedCharacters } from '../db/seed.js';
import {
  QUIET_HOURS,
  followUpReasonFor,
  sendCallFollowUp,
} from '../services/call-followup-service.js';
import {
  createTestContext,
  destroyTestContext,
  migrateTestDb,
  truncateAll,
  type TestContext,
} from './helpers.js';

/**
 * SHE SAYS SOMETHING AFTER A CALL THAT DID NOT HAPPEN.
 *
 * The behaviour these protect is not "a message gets written" -- that part is
 * three lines. It is the two ways this feature goes wrong in front of a
 * customer: speaking when nothing went wrong, and speaking repeatedly.
 *
 * NO MODEL IS EVER CONTACTED. Every test injects a provider that returns a
 * fixed string, so what is measured is the decision, not the prose.
 */

const LUNA_ID = SEED_CHARACTERS.find((c) => c.name === 'luna')!.id;
const HER_WORDS = 'hey, what happened?';

describe('call follow-up: which endings she asks about', () => {
  const base = {
    status: 'ended',
    startedAt: new Date(),
    terminationReason: 'client_disconnected',
    userTurns: 3,
  };

  it('asks after a call nobody spoke in', () => {
    expect(followUpReasonFor({ ...base, userTurns: 0 })).toBe('silent');
  });

  it('asks after a call that never connected, and does not blame him for it', () => {
    // `silent` would say "you rang and hung up without a word", which is false
    // when he never got through -- the call failed, not him.
    expect(followUpReasonFor({ ...base, status: 'failed', userTurns: 0 })).toBe('dropped');
    expect(followUpReasonFor({ ...base, status: 'ended', startedAt: null, userTurns: 0 })).toBe(
      'dropped',
    );
  });

  it('asks after a call that ran out or fell over', () => {
    expect(followUpReasonFor({ ...base, status: 'expired' })).toBe('dropped');
    expect(followUpReasonFor({ ...base, status: 'ended', terminationReason: 'client_socket_error' })).toBe('dropped');
    expect(followUpReasonFor({ ...base, status: 'ended', terminationReason: 'provider_timeout' })).toBe('dropped');
    expect(followUpReasonFor({ ...base, status: 'ended', terminationReason: 'orphan_risk_unexpected' })).toBe('dropped');
  });

  it('SAYS NOTHING after a call that went fine and was ended on purpose', () => {
    /*
     * The one that matters most. A socket close after a real conversation is
     * what a normal goodbye looks like from the server -- the client sends no
     * hang-up event, so this is indistinguishable from a dropped connection.
     * Asking "what happened?" here reads as not having been listening.
     */
    expect(followUpReasonFor({ ...base, status: 'ended', terminationReason: 'client_disconnected' })).toBeNull();
    expect(followUpReasonFor({ ...base, status: 'ended', terminationReason: 'provider_disconnected' })).toBeNull();
  });
});

describe('call follow-up: what she actually sends', () => {
  let ctx: TestContext;
  let userId: string;
  let conversationId: string;

  const provider = async () => HER_WORDS;

  beforeAll(async () => {
    await migrateTestDb();
    ctx = await createTestContext({});
  });
  afterAll(async () => {
    await destroyTestContext(ctx);
  });

  beforeEach(async () => {
    await truncateAll(ctx);
    await seedCharacters(ctx.db);
    const [user] = await ctx.db
      .insert(users)
      .values({ email: `followup-${Math.random()}@example.com`, passwordHash: 'x' })
      .returning({ id: users.id });
    userId = user!.id;
    const [conversation] = await ctx.db
      .insert(conversations)
      .values({ userId, characterId: LUNA_ID })
      .returning({ id: conversations.id });
    conversationId = conversation!.id;
  });

  /** A finished call, with however many of his turns the test wants. */
  async function endedCall(over: {
    status?: 'ended' | 'failed' | 'expired';
    terminationReason?: string;
    userTurns?: number;
    startedAt?: Date | null;
  } = {}): Promise<string> {
    const [call] = await ctx.db
      .insert(callSessions)
      .values({
        userId,
        conversationId,
        characterId: LUNA_ID,
        provider: 'stub',
        voice: 'serena',
        status: over.status ?? 'ended',
        maxSeconds: 780,
        startedAt: over.startedAt === undefined ? new Date() : over.startedAt,
        endedAt: new Date(),
        terminationReason: over.terminationReason ?? 'client_disconnected',
      })
      .returning({ id: callSessions.id });
    for (let i = 0; i < (over.userTurns ?? 0); i += 1) {
      await ctx.db.insert(callTranscriptTurns).values({
        callSessionId: call!.id,
        speaker: 'user',
        content: 'hello',
      });
    }
    return call!.id;
  }

  const chat = () =>
    ctx.db
      .select({ sender: messages.sender, content: messages.content })
      .from(messages)
      .where(eq(messages.conversationId, conversationId))
      .orderBy(messages.seq);

  it('messages him after he rang and said nothing', async () => {
    const callId = await endedCall({ userTurns: 0 });
    const result = await sendCallFollowUp(ctx.db, callId, { providerFor: () => provider });

    expect(result).toMatchObject({ status: 'sent', reason: 'silent' });
    expect(await chat()).toEqual([{ sender: 'character', content: HER_WORDS }]);
  });

  it('stays silent after a call that went fine', async () => {
    const callId = await endedCall({ userTurns: 4 });
    const result = await sendCallFollowUp(ctx.db, callId, { providerFor: () => provider });

    expect(result).toEqual({ status: 'skipped', why: 'not_a_failed_call' });
    expect(await chat()).toEqual([]);
  });

  it('writes one message however many times the teardown fires', async () => {
    /*
     * Teardown is single-entry per socket, but a crash, a retry or a second
     * process can still arrive here twice for one call. The claim is what makes
     * that safe, so it is asserted rather than assumed.
     */
    const callId = await endedCall({ userTurns: 0 });
    const results = await Promise.all([
      sendCallFollowUp(ctx.db, callId, { providerFor: () => provider }),
      sendCallFollowUp(ctx.db, callId, { providerFor: () => provider }),
      sendCallFollowUp(ctx.db, callId, { providerFor: () => provider }),
    ]);

    expect(results.filter((r) => r.status === 'sent')).toHaveLength(1);
    expect(await chat()).toHaveLength(1);
  });

  it('does not ask twice while she is still waiting for an answer', async () => {
    // Three taps on the call button in a minute is one question, not three.
    const first = await sendCallFollowUp(ctx.db, await endedCall({ userTurns: 0 }), {
      providerFor: () => provider,
    });
    expect(first.status).toBe('sent');

    const second = await sendCallFollowUp(ctx.db, await endedCall({ userTurns: 0 }), {
      providerFor: () => provider,
    });

    expect(second).toEqual({ status: 'skipped', why: 'already_asked' });
    expect(await chat()).toHaveLength(1);
  });

  it('asks once when two calls end at the same moment', async () => {
    /*
     * The race the conditional claim does NOT close: two different calls, two
     * teardowns, both reading "she has not asked yet" before either writes.
     * Somebody jabbing the call button produces exactly this, and it is the
     * case the quiet rule exists for.
     */
    const [a, b] = await Promise.all([endedCall({ userTurns: 0 }), endedCall({ userTurns: 0 })]);
    const results = await Promise.all([
      sendCallFollowUp(ctx.db, a, { providerFor: () => provider }),
      sendCallFollowUp(ctx.db, b, { providerFor: () => provider }),
    ]);

    expect(results.filter((r) => r.status === 'sent')).toHaveLength(1);
    expect(await chat()).toHaveLength(1);
  });

  it('asks again once he has answered her', async () => {
    await sendCallFollowUp(ctx.db, await endedCall({ userTurns: 0 }), { providerFor: () => provider });
    await ctx.db
      .insert(messages)
      .values({ conversationId, sender: 'user', content: 'sorry, dropped my phone' });

    const again = await sendCallFollowUp(ctx.db, await endedCall({ userTurns: 0 }), {
      providerFor: () => provider,
    });

    expect(again.status).toBe('sent');
    expect(await chat()).toHaveLength(3);
  });

  it('asks again the next day even if he never answered', async () => {
    // The quiet rule exists to stop a burst, not to make her give up for good.
    const firstCall = await endedCall({ userTurns: 0 });
    await sendCallFollowUp(ctx.db, firstCall, { providerFor: () => provider });
    const longAgo = new Date(Date.now() - (QUIET_HOURS + 1) * 3_600_000);
    await ctx.db
      .update(callSessions)
      .set({ followupSentAt: longAgo })
      .where(eq(callSessions.id, firstCall));

    const again = await sendCallFollowUp(ctx.db, await endedCall({ userTurns: 0 }), {
      providerFor: () => provider,
    });

    expect(again.status).toBe('sent');
  });

  it('writes nothing when the model returns nothing, and does not try again', async () => {
    const callId = await endedCall({ userTurns: 0 });
    const empty = await sendCallFollowUp(ctx.db, callId, { providerFor: () => async () => '   ' });

    expect(empty).toEqual({ status: 'skipped', why: 'no_message' });
    expect(await chat()).toEqual([]);

    // Claimed regardless: a retry an hour later asks about a forgotten call.
    const retry = await sendCallFollowUp(ctx.db, callId, { providerFor: () => provider });
    expect(retry).toEqual({ status: 'skipped', why: 'already_handled' });
  });

  it('survives a model that throws', async () => {
    const callId = await endedCall({ userTurns: 0 });
    const result = await sendCallFollowUp(ctx.db, callId, {
      providerFor: () => async () => {
        throw new Error('model is down');
      },
    });

    expect(result).toEqual({ status: 'skipped', why: 'no_message' });
    expect(await chat()).toEqual([]);
  });

  it('records which message it was, so the quiet rule has something to read', async () => {
    const callId = await endedCall({ userTurns: 0 });
    await sendCallFollowUp(ctx.db, callId, { providerFor: () => provider });

    const [row] = await ctx.db
      .select({ sentAt: callSessions.followupSentAt, messageId: callSessions.followupMessageId })
      .from(callSessions)
      .where(eq(callSessions.id, callId));
    expect(row!.sentAt).not.toBeNull();
    expect(row!.messageId).not.toBeNull();

    const [written] = await ctx.db
      .select({ sender: messages.sender })
      .from(messages)
      .where(and(eq(messages.id, row!.messageId!), eq(messages.conversationId, conversationId)));
    expect(written!.sender).toBe('character');
  });
});
