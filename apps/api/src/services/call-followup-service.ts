import { and, desc, eq, gt, isNotNull, sql } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import {
  callSessions,
  callTranscriptTurns,
  characterPersonas,
  characters,
  messages,
} from '../db/schema.js';
import { getConversationForUser } from './conversation-service.js';
import { deterministicReplyProvider, type ReplyProvider } from './character-reply.js';
import { openingLockKey } from './conversation-opening-service.js';
import type { CallFollowUpReason } from './prompt-builder.js';

/**
 * SHE SAYS SOMETHING AFTER A CALL THAT DID NOT HAPPEN.
 *
 * Two endings qualify. Somebody rang and hung up without saying a word, and a
 * call that fell over on its own. Both leave a person back on the chat screen
 * with nothing to show for it, and in both cases she would notice.
 *
 * ── WHAT THIS DELIBERATELY DOES NOT DO ──────────────────────────────────────
 *
 * It does not fire after a call that went fine and was ended on purpose. The
 * product cannot actually tell that apart from a tab being closed -- the
 * client sends no hang-up event, so both arrive as a socket close -- which is
 * exactly why "he was talking and then the socket shut" is left alone. Asking
 * "what happened?" after a proper goodbye reads as not having been listening.
 *
 * ── WHY IT CANNOT SPEAK TWICE ───────────────────────────────────────────────
 *
 * Two guards, for two different problems. `followup_sent_at` is claimed
 * conditionally, which stops ONE call being followed up twice by concurrent
 * teardowns. The quiet rule below stops SEVERAL calls each producing their own
 * message: if she has already asked and he has not answered, she waits.
 * Without the second, three taps on the call button in a minute put three
 * near-identical messages in his chat, which is how a character stops reading
 * as a person.
 */

/** Her unanswered question stands for this long before she would ask again. */
export const QUIET_HOURS = 24;

export type CallFollowUpOutcome =
  | { status: 'sent'; messageId: string; reason: CallFollowUpReason }
  /** The call ended normally with things said: nothing went wrong to ask about. */
  | { status: 'skipped'; why: 'not_a_failed_call' }
  /** She has already asked and is still waiting for an answer. */
  | { status: 'skipped'; why: 'already_asked' }
  /** This call was already followed up, or another teardown claimed it. */
  | { status: 'skipped'; why: 'already_handled' }
  /** The conversation or call is gone, or belongs to nobody we can serve. */
  | { status: 'skipped'; why: 'not_found' }
  /** Claimed, then the model gave nothing. Not retried: see `followup_sent_at`. */
  | { status: 'skipped'; why: 'no_message' };

export interface CallFollowUpDeps {
  /** Built per reason, because the instruction differs. */
  providerFor: (reason: CallFollowUpReason) => ReplyProvider;
}

export const DEFAULT_CALL_FOLLOWUP_DEPS: CallFollowUpDeps = {
  providerFor: () => deterministicReplyProvider,
};

/**
 * Which endings are something to ask about.
 *
 * `null` means "nothing went wrong here" and is the common answer: a call that
 * connected, had the person speaking in it, and then stopped.
 *
 * THE ORDER MATTERS. A call that never connected is `dropped` even though
 * nobody said anything in it, because "you rang and hung up without a word" is
 * false when he never got through -- the thing that failed was the call, not
 * him.
 */
/**
 * What the end of an ordinary, successful call looks like from the server.
 *
 * Both are a socket closing. The client sends no hang-up event, so a person
 * deciding they are done and a person losing signal are the same bytes -- and
 * since the two cannot be told apart, the one that must not misfire wins.
 */
const ENDED_NORMALLY = new Set(['client_disconnected', 'provider_disconnected']);

export function followUpReasonFor(input: {
  status: string;
  startedAt: Date | null;
  terminationReason: string | null;
  userTurns: number;
}): CallFollowUpReason | null {
  const reason = input.terminationReason ?? '';
  const neverConnected = input.status === 'failed' || input.startedAt === null;
  if (neverConnected) return 'dropped';
  if (input.userTurns === 0) return 'silent';
  /*
   * He spoke, so this only qualifies if the ending itself was abnormal.
   *
   * THE TWO NORMAL SHAPES ARE NAMED, not pattern-matched, and they have to be:
   * `provider_disconnected` shares its prefix with `provider_<kind>`, which
   * `terminationReasonFor` builds out of real errors. A `startsWith` here
   * swept up every properly finished call, because the provider hanging up at
   * the end of one looks exactly like the provider failing.
   */
  // Status first: a call that ran past its own deadline ended badly whatever
  // the reason slug then recorded about how the socket went.
  if (input.status === 'expired') return 'dropped';
  if (ENDED_NORMALLY.has(reason)) return null;
  if (reason === 'client_socket_error') return 'dropped';
  if (reason.startsWith('provider_') || reason.startsWith('orphan_risk_')) return 'dropped';
  return null;
}

/**
 * Has she already asked, without an answer, recently enough to stay quiet?
 *
 * Looks for the most recent follow-up in this conversation, then asks whether
 * anything he said came AFTER it. `seq` and not timestamps: messages written
 * in one transaction share a timestamp, and sequence is what orders a chat.
 *
 * Past `QUIET_HOURS` she asks again regardless. An unanswered question from
 * yesterday is not a reason to say nothing today -- the point of the rule is
 * to stop a burst, not to make her give up.
 */
export async function alreadyAsked(db: Db, conversationId: string, now: Date): Promise<boolean> {
  /*
   * EVERY CLAIMED CALL COUNTS, not only the ones that produced a message.
   *
   * Filtering on `followupMessageId` looked right and was the whole bug: the
   * claim is written before the model is asked, so a follow-up still being
   * generated has a timestamp and no message yet. Two calls ending together
   * both read "nobody has asked", and she asked twice. The claim is the fact
   * worth reading here; the message is just what came of it.
   */
  const [last] = await db
    .select({ sentAt: callSessions.followupSentAt, messageId: callSessions.followupMessageId })
    .from(callSessions)
    .where(
      and(eq(callSessions.conversationId, conversationId), isNotNull(callSessions.followupSentAt)),
    )
    .orderBy(desc(callSessions.followupSentAt))
    .limit(1);
  if (!last?.sentAt) return false;

  const hoursSince = (now.getTime() - last.sentAt.getTime()) / 3_600_000;
  if (hoursSince >= QUIET_HOURS) return false;

  /*
   * Claimed, but nothing was ever written: either a generation in flight or
   * one that failed. Both mean she has just tried, and neither leaves a
   * message to measure his silence against, so the quiet spell holds.
   */
  if (!last.messageId) return true;

  const [herMessage] = await db
    .select({ seq: messages.seq })
    .from(messages)
    .where(eq(messages.id, last.messageId));
  if (!herMessage) return false;

  const [reply] = await db
    .select({ id: messages.id })
    .from(messages)
    .where(
      and(
        eq(messages.conversationId, conversationId),
        eq(messages.sender, 'user'),
        gt(messages.seq, herMessage.seq),
      ),
    )
    .limit(1);
  return reply === undefined;
}

/**
 * Sends her message about one finished call, at most once, if it qualifies.
 *
 * Never throws: it is fired from socket teardown, where there is nobody left
 * to receive an error and the call itself has already been settled correctly.
 */
export async function sendCallFollowUp(
  db: Db,
  callSessionId: string,
  deps: CallFollowUpDeps = DEFAULT_CALL_FOLLOWUP_DEPS,
  log?: { info: (o: object, m: string) => void; warn: (o: object, m: string) => void },
  now: Date = new Date(),
): Promise<CallFollowUpOutcome> {
  const [call] = await db
    .select({
      userId: callSessions.userId,
      conversationId: callSessions.conversationId,
      status: callSessions.status,
      startedAt: callSessions.startedAt,
      terminationReason: callSessions.terminationReason,
      followupSentAt: callSessions.followupSentAt,
    })
    .from(callSessions)
    .where(eq(callSessions.id, callSessionId));
  if (!call) return { status: 'skipped', why: 'not_found' };
  if (call.followupSentAt) return { status: 'skipped', why: 'already_handled' };

  const [turns] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(callTranscriptTurns)
    .where(
      and(
        eq(callTranscriptTurns.callSessionId, callSessionId),
        eq(callTranscriptTurns.speaker, 'user'),
      ),
    );

  const reason = followUpReasonFor({
    status: call.status,
    startedAt: call.startedAt,
    terminationReason: call.terminationReason,
    userTurns: turns?.n ?? 0,
  });
  if (reason === null) return { status: 'skipped', why: 'not_a_failed_call' };

  /*
   * DECIDE AND CLAIM UNDER ONE LOCK, BEFORE GENERATING.
   *
   * Two different races, and only the lock closes both. The conditional claim
   * alone stops ONE call being followed up twice; it does nothing about TWO
   * calls ending together, where both teardowns read "she has not asked yet"
   * and both then ask. Calls are serialised per conversation, so that needs a
   * near-simultaneous pair -- which is exactly what somebody jabbing the call
   * button produces, and exactly what the quiet rule exists to prevent.
   *
   * Claiming before the model call is the opposite of the opening message, and
   * right for the opposite reason: the opening generates first because a
   * visitor is waiting on the screen, and here nobody is -- the socket is
   * already gone -- so the thing worth protecting is the inference bill.
   *
   * It is also why a failed generation is never retried: the claim is set by
   * the time the model is asked. Deliberate. A retry an hour later would ask
   * him about a call he has stopped thinking about.
   */
  const decision = await db.transaction(async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${openingLockKey(call.conversationId)}, 0))`,
    );
    const [fresh] = await tx
      .select({ sentAt: callSessions.followupSentAt })
      .from(callSessions)
      .where(eq(callSessions.id, callSessionId));
    if (!fresh) return 'not_found' as const;
    if (fresh.sentAt) return 'already_handled' as const;
    if (await alreadyAsked(tx as unknown as Db, call.conversationId, now)) {
      return 'already_asked' as const;
    }
    await tx
      .update(callSessions)
      .set({ followupSentAt: now })
      .where(eq(callSessions.id, callSessionId));
    return 'claimed' as const;
  });
  if (decision !== 'claimed') return { status: 'skipped', why: decision };

  const conversation = await getConversationForUser(db, call.userId, call.conversationId);
  if (!conversation) return { status: 'skipped', why: 'not_found' };

  const [personaRow] = await db
    .select({ systemPrompt: characters.systemPrompt })
    .from(characters)
    .where(eq(characters.id, conversation.character.id));
  const [avatarPersonaRow] = await db
    .select({ persona: characterPersonas.persona })
    .from(characterPersonas)
    .where(eq(characterPersonas.characterId, conversation.character.id));

  /*
   * `id` and `createdAt` are selected because `ChatMessage` carries them, not
   * because the prompt uses them -- the builder reads `sender` and `content`
   * and nothing else. Selected rather than faked so that history handed to the
   * model is the same shape every other reply path hands it.
   */
  const history = await db
    .select({
      id: messages.id,
      sender: messages.sender,
      content: messages.content,
      createdAt: sql<string>`${messages.createdAt}::text`,
    })
    .from(messages)
    .where(eq(messages.conversationId, call.conversationId))
    .orderBy(messages.seq);

  let content = '';
  try {
    content = await deps.providerFor(reason)({
      character: conversation.character,
      systemPrompt: personaRow?.systemPrompt ?? '',
      persona: avatarPersonaRow?.persona ?? null,
      history,
      priorMessageCount: history.length,
      // No newest turn: `buildCallFollowUpMessages` drops it and appends the
      // instruction instead. Present only because ReplyContext requires it.
      userMessage: '',
    });
  } catch (error) {
    log?.warn({ callSessionId, err: String(error) }, 'call follow-up: generation failed');
    return { status: 'skipped', why: 'no_message' };
  }

  const trimmed = content.trim();
  // A provider that returns nothing is a failed generation, not a silent
  // message: an empty bubble arriving unprompted is worse than no bubble.
  if (trimmed === '') return { status: 'skipped', why: 'no_message' };

  const messageId = await db.transaction(async (tx) => {
    /*
     * The same lock the greeting and the send path take, for the same reason:
     * this writes a character message into a conversation somebody may be
     * typing in. Without it her "what happened?" can land after a message he
     * sent in the meantime, answering something nobody asked.
     */
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${openingLockKey(call.conversationId)}, 0))`,
    );
    const [row] = await tx
      .insert(messages)
      .values({ conversationId: call.conversationId, sender: 'character', content: trimmed })
      .returning({ id: messages.id });
    await tx
      .update(callSessions)
      .set({ followupMessageId: row!.id })
      .where(eq(callSessions.id, callSessionId));
    return row!.id;
  });

  log?.info({ callSessionId, reason, messageId }, 'call follow-up: she asked what happened');
  return { status: 'sent', messageId, reason };
}
