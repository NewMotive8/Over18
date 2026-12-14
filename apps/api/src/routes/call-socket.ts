import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { WebSocket as FastifyWebSocket } from '@fastify/websocket';
import type { Db } from '../db/client.js';
import {
  activateConnected,
  beginConnect,
  buildProviderSessionRequest,
  failConnect,
  getCallSessionForUser,
  recordProviderSession,
  recordTranscriptTurn,
  settleCall,
  type SettleStatus,
  type TranscriptSpeaker,
} from '../services/call-session-service.js';
import type { CommerceEnv } from '../env.js';
import { sendCallFollowUp } from '../services/call-followup-service.js';
import type { ReplyProvider } from '../services/character-reply.js';
import type { CallFollowUpReason } from '../services/prompt-builder.js';
import {
  CALL_MINUTE_SECONDS,
  CallCreditError,
  chargeCallMinute,
  withFirstCallMinute,
} from '../services/paid-call-service.js';
import {
  decideClientFrame,
  describeError,
  sanitiseProviderFrame,
  RELAY_EVENTS,
  UPSTREAM_CONNECT_TIMEOUT_MS,
  callOpeningItemFrame,
  callOpeningResponseFrame,
  isOpeningError,
} from '../voice/relay-protocol.js';
import {
  VoiceProviderError,
  providerFailureLogFields,
  type VoiceSessionProvider,
} from '../voice/types.js';
import { extractCallMemories, ELIGIBLE_STATUSES } from '../services/call-memory-service.js';
import { DEFAULT_MEMORY_MAX_STORED } from '../services/memory-service.js';
import { noopMemoryExtractor, type MemoryExtractor } from '../services/memory-extractor.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Backoff between transcript write attempts: three attempts in total.
 *
 * BOUNDED SO THE CHAIN ALWAYS SETTLES. Retries happen inside the serial write
 * chain, which is what keeps a retried turn ahead of the turns spoken after it
 * -- so every millisecond spent here delays the rest of the transcript. Half a
 * second covers the fault this is actually for, a connection blip, and refuses
 * to sit through an outage: a transcript that is one turn short is a far better
 * outcome than one that arrives minutes late or not at all.
 */
const TRANSCRIPT_RETRY_DELAYS_MS = [100, 400] as const;

/**
 * The voice relay: browser <-> this server <-> the provider.
 *
 * ── WHY THE BROWSER TALKS TO US AND NOT TO THE PROVIDER ──────────────────────
 *
 * A probe of the live API established that the provider returns the session
 * `instructions` -- the compiled persona -- to any connected client that sends
 * `session.update`, including the entirely legitimate turn-detection one. A
 * browser holding the provider's URL and client secret could therefore read the
 * persona. So it never holds them: this server opens the upstream socket, and
 * every frame in either direction is rebuilt rather than forwarded.
 *
 * ── THE PROVIDER SESSION IS CREATED HERE, NOT AT POST TIME ───────────────────
 *
 * `POST /call` only claims a row. The provider's client secret lives sixty
 * seconds, so creating the session before anyone is listening produced a paid
 * session that nothing would ever use or close. Creating it at the moment a
 * socket connects means the credentials never outlive the function holding
 * them, and an abandoned claim simply expires.
 *
 * ── EVERY CHECK HAPPENS BEFORE THE PROVIDER IS TOUCHED ───────────────────────
 *
 * Origin, authentication, ownership, the feature gate, the call's state, and
 * the single-socket claim are all settled first. Only then does anything reach
 * the network.
 */
export default async function callSocketRoutes(
  app: FastifyInstance,
  opts: {
    db: Db;
    provider: VoiceSessionProvider;
    enabled: boolean;
    /** Comma-separated list, as CORS_ORIGIN is written. */
    allowedOrigin: string;
    /**
     * Turns a finished call's transcript into remembered facts. The SAME seam the
     * text chat uses, so both channels fill one memory. Defaults to the noop, so
     * a caller that wires nothing extracts nothing rather than guessing.
     */
    memoryExtractor?: MemoryExtractor;
    /** Per-(user, character) memory cap, as the message path configures it. */
    memoryMaxStored?: number;
    /**
     * Builds the provider for her message after a call that did not happen.
     *
     * Injected rather than read from `env`, like `memoryExtractor` beside it,
     * so this route keeps no opinion about which model answers. Absent means
     * she says nothing -- a caller that wires no provider gets no follow-up,
     * which is the right default for a route that is also mounted in tests.
     */
    callFollowUpProvider?: (reason: CallFollowUpReason) => ReplyProvider;
    /**
     * Whether a call costs Credits. While the economy is off a call is not a
     * paid action; while it is on, a call that cannot be priced never starts.
     */
    commerce: Pick<CommerceEnv, 'enabled'>;
  },
) {
  const allowedOrigins = new Set(
    opts.allowedOrigin
      .split(',')
      .map((o) => o.trim().replace(/\/$/, ''))
      .filter(Boolean),
  );

  /**
   * The browser's own origin check, because CORS does not apply to WebSockets.
   *
   * A cross-origin page can open a WebSocket to us and the browser will happily
   * attach the session cookie -- SameSite=none is required for the API to work
   * at all. So the handshake is refused unless the Origin header is one we
   * already trust for HTTP. No wildcard, and a missing Origin is refused too:
   * every real browser sends one.
   */
  const originAllowed = (request: FastifyRequest): boolean => {
    const origin = request.headers.origin;
    if (typeof origin !== 'string') return false;
    return allowedOrigins.has(origin.replace(/\/$/, ''));
  };

  app.get<{ Params: { callSessionId: string } }>(
    '/api/calls/:callSessionId/socket',
    { websocket: true, preHandler: app.requireAuth },
    async (socket: FastifyWebSocket, request) => {
      const { callSessionId } = request.params;

      /* ---------------------------------------------------------------- *
       * State and listeners FIRST, before anything can be awaited
       * ---------------------------------------------------------------- */

      let upstream: WebSocket | null = null;
      let closed = false;
      /** True once the upstream socket opened and the row went `active`. */
      let connected = false;
      /**
       * SHE SPEAKS FIRST -- once per call, when the call is genuinely usable.
       *
       * The CUE is sent the moment the call is active (`connected`: the upstream
       * socket is open and the row went active) -- NOT on `session.created`.
       * Measured on Staging (2026-10-03): the provider accepts a cue sent on
       * open, confirms it ~0.4s sooner than one sent on `session.created`, and
       * still greets in the session's voice and persona. Every second of
       * silence after "Connected" is felt, so it goes as early as it can.
       *
       * The RESPONSE only once the provider confirms the cue joined the
       * conversation (`conversation.item.created`) -- sent together, the
       * response arrives first and is refused, which is why the first version
       * stayed silent (see `callOpeningItemFrame`).
       *
       * `openingStage` makes it once per socket -- a call is one socket, so no
       * rerender or retry in the browser can trigger it again. If he starts
       * talking before the cue is confirmed, the opening is dropped: he spoke
       * first, and her answer to him is the right first line.
       * `openingPending` is the window in which a provider error about it is
       * held back; see `isOpeningError`.
       */
      let openingStage: 'none' | 'cue_sent' | 'done' = 'none';
      let openingPending = false;
      const sendUpstream = (frame: string): boolean => {
        if (upstream?.readyState !== WebSocket.OPEN) return false;
        try {
          upstream.send(frame);
          return true;
        } catch {
          return false;
        }
      };
      const sendOpeningCue = (): void => {
        if (openingStage !== 'none' || closed || !connected) return;
        if (upstream?.readyState !== WebSocket.OPEN) return;
        openingStage = 'cue_sent';
        openingPending = true;
        // Not delivered: the call carries on and he simply speaks first.
        if (!sendUpstream(callOpeningItemFrame())) {
          openingStage = 'done';
          openingPending = false;
        }
      };
      const sendOpeningResponse = (): void => {
        if (openingStage !== 'cue_sent' || closed) return;
        openingStage = 'done';
        if (!sendUpstream(callOpeningResponseFrame())) openingPending = false;
      };
      /**
       * True once THIS socket won `beginConnect`.
       *
       * Teardown settles the row only when it is set. Before the claim the row
       * is the pending call `POST /call` created and is not ours to end -- the
       * visitor may simply reconnect, and the sixty-second deadline is what
       * settles it if they do not.
       */
      let claimed = false;
      let durationTimer: ReturnType<typeof setTimeout> | null = null;
      let connectTimer: ReturnType<typeof setTimeout> | null = null;
      /** Charges each started minute after the first; cleared with the call. */
      let minuteTimer: ReturnType<typeof setInterval> | null = null;
      /** Minutes charged so far. Minute 1 is paid before the session exists. */
      let minutesCharged = 1;

      /**
       * The transcript writes, as a single chain rather than a scatter.
       *
       * ORDER IS THE WHOLE REASON THIS IS NOT `void insert(...)`. `seq` is
       * assigned by the database at insert time, so the order these inserts
       * REACH the database is the order the transcript will read in. Firing them
       * independently from a synchronous event handler lets two overlap, and a
       * reply that was spoken second can be numbered first -- which is exactly
       * the kind of defect that only shows up on a fast exchange in production.
       *
       * Chaining makes arrival order the write order by construction. Each link
       * swallows its own failure so one bad write cannot break the chain for the
       * turns behind it, and nothing ever awaits this from the audio path.
       */
      let transcriptWrites: Promise<void> = Promise.resolve();

      /**
       * Resolves once every turn queued BEFORE this call has been written.
       *
       * This is the hook the memory-extraction step needs: extraction must read a
       * finished transcript, and the writes are deliberately not awaited by the
       * audio path, so without this it would read whatever happened to have
       * landed. The semantics are precisely "what was queued by now" -- a turn
       * arriving after the call is not waited for, because there is no moment at
       * which a live conversation is guaranteed to have stopped producing them.
       *
       * Cannot hang: each link's retries are bounded by
       * TRANSCRIPT_RETRY_DELAYS_MS, so the chain always settles. Cannot reject:
       * the links swallow their own failures, and this absorbs anything that
       * somehow escaped rather than handing a rejection to its caller.
       */
      const flushTranscripts = (): Promise<void> =>
        transcriptWrites.then(
          () => undefined,
          () => undefined,
        );

      /**
       * Transcript item ids whose turn is known to be STORED.
       *
       * Added only after a successful write, deliberately. Marking an event
       * handled the moment it arrived meant a turn whose insert then failed was
       * recorded as dealt with and could never be written by anything -- the
       * failure was final twice over.
       *
       * Per-socket, which is the whole lifetime that matters: a call has exactly
       * one socket -- the `connect_claimed_at` claim refuses a second -- so there
       * is no reconnect through which an earlier turn could arrive again.
       */
      const seenTranscriptIds = new Set<string>();

      /**
       * Event id -> the row id chosen for it, while that turn is still in flight.
       *
       * THE SAME EVENT ARRIVING TWICE BEFORE THE FIRST WRITE FINISHES must not
       * become two rows. It cannot be caught by `seenTranscriptIds`, which is
       * empty until the write succeeds, so the second arrival is given the SAME
       * row id as the first and the insert's conflict clause absorbs it.
       */
      const inFlightTurnIds = new Map<string, string>();

      /**
       * Close everything, once.
       *
       * Competing close, error and timeout events all land here, from both
       * sockets, and any of them may fire more than once. The `closed` flag
       * makes every call after the first a no-op, so the FIRST reason wins --
       * without it a provider error arriving during a browser disconnect would
       * settle the row twice and overwrite the real cause.
       */
      const teardown = async (
        reason: string,
        settle?: { status: SettleStatus; reason: string },
      ): Promise<void> => {
        if (closed) return;
        closed = true;
        if (connectTimer) clearTimeout(connectTimer);
        if (durationTimer) clearTimeout(durationTimer);
        if (minuteTimer) clearInterval(minuteTimer);
        try {
          upstream?.close();
        } catch {
          /* already gone */
        }
        try {
          socket.send(JSON.stringify(RELAY_EVENTS.closed(reason)));
        } catch {
          /* already gone */
        }
        try {
          socket.close(1000, reason);
        } catch {
          /* already gone */
        }
        /**
         * The transcript is finished before the call is recorded as finished.
         *
         * Writes are queued and never awaited by the audio path, so without this
         * the row could settle while the last turns of the conversation were
         * still in flight -- and the extraction step, which keys off a settled
         * call, would read a transcript missing its ending. The socket is already
         * closed by this point, so nobody is kept waiting by it.
         */
        await flushTranscripts();

        if (settle && claimed) {
          /**
           * GUARDED HERE AS WELL AS INSIDE settleCall, deliberately.
           *
           * Seven fire-and-forget callers and the activation flow all depend on
           * this function never rejecting. Relying on a `try` in another module
           * made that guarantee non-local: a future change making `settleCall`
           * propagate its errors -- a reasonable thing to want, so a caller can
           * log them -- would have silently turned every one of those call sites
           * back into a process-killing unhandled rejection. The guarantee now
           * lives where the callers can see it.
           *
           * A failure to write leaves the row live on purpose; the pending and
           * duration deadlines settle it. Throwing instead would replace the
           * reason the call ended with "and the database was also unreachable".
           */
          let settled: Awaited<ReturnType<typeof settleCall>> = null;
          try {
            settled = await settleCall(opts.db, callSessionId, settle.status, settle.reason);
          } catch {
            /* left for the deadline sweep */
          }

          /**
           * THE CALL IS OVER, SO NOW SHE CAN REMEMBER IT.
           *
           * Fired here and nowhere else, which gives it the three properties it
           * needs. It runs only after `flushTranscripts()` above, so the
           * transcript it reads is complete. It runs only when `settled` is a
           * row, so a call whose settlement failed is not treated as finished --
           * it keeps a null `memories_extracted_at` and stays eligible. And
           * teardown is single-entry, so it fires once per call however many
           * close, error and timeout events arrive.
           *
           * NOT AWAITED, deliberately: this is an LLM round trip and the person's
           * socket is already closed. Awaiting it would hold teardown open for
           * seconds after the call for no one's benefit. The `.catch` is what
           * keeps a fire-and-forget promise from reaching Node's
           * unhandled-rejection handler -- `extractCallMemories` does not throw,
           * and this does not depend on that remaining true.
           */
          if (settled && (ELIGIBLE_STATUSES as readonly string[]).includes(settled.status)) {
            void extractCallMemories(
              opts.db,
              callSessionId,
              {
                extractor: opts.memoryExtractor ?? noopMemoryExtractor,
                maxStored: opts.memoryMaxStored ?? DEFAULT_MEMORY_MAX_STORED,
              },
              request.log,
            ).catch(() => {
              /* already logged inside; nothing is owed to this socket */
            });

            /**
             * AND SHE NOTICES THAT IT WENT WRONG.
             *
             * Same place, same conditions and the same fire-and-forget as the
             * memories above, for the same three reasons: the transcript is
             * complete by here, settlement has produced a row, and teardown is
             * single-entry so this cannot fire twice for one call.
             *
             * It decides for itself whether the ending was one worth asking
             * about -- most are not -- and it never throws. Deliberately NOT
             * chained onto the extraction promise: the two are independent, and
             * a failure to remember the call should not also cost him the
             * message.
             */
            const followUpProvider = opts.callFollowUpProvider;
            if (followUpProvider) {
              void sendCallFollowUp(
                opts.db,
                callSessionId,
                { providerFor: followUpProvider },
                request.log,
              ).catch(() => {
                /* never throws by contract; this is the belt to that braces */
              });
            }
          }
        }
      };

      /**
       * Teardown for the callers that cannot await it.
       *
       * Close events, socket errors and both timers all have to fire and forget.
       * `teardown` is written so it cannot reject, and this adds the belt to that
       * braces: if it ever did, the rejection is absorbed here instead of
       * reaching Node's unhandled-rejection handler, whose default is to end the
       * process and take every unrelated request with it.
       */
      const closeQuietly = (
        reason: string,
        settle?: { status: SettleStatus; reason: string },
      ): void => {
        void teardown(reason, settle).catch(() => {
          /* nothing left to do: the call is already going away */
        });
      };

      /**
       * A disconnect after a good call is an ENDING, not a failure.
       *
       * Both sides hang up normally all the time -- the visitor closes the tab,
       * the provider finishes. Recording those as `failed` would drown the
       * genuine failures in noise.
       */
      const settleForDisconnect = (reason: string) =>
        connected
          ? ({ status: 'ended', reason } as const)
          : ({ status: 'failed', reason: `${reason}_before_connect` } as const);

      /**
       * REGISTERED BEFORE THE FIRST AWAIT, and that ordering is the fix.
       *
       * The handler awaits three database round trips before it reaches the
       * provider. A visitor closing the tab during them used to go unnoticed,
       * because `ws` had already emitted `close` by the time a later listener
       * was attached: `closed` stayed false, a provider session was created for
       * a socket that no longer existed, and the call sat `active` for the full
       * thirteen minutes. Listening from the first line closes that window.
       */
      socket.on('close', () => closeQuietly('client_closed', settleForDisconnect('client_disconnected')));
      socket.on('error', () => closeQuietly('client_error', settleForDisconnect('client_socket_error')));

      /** One reason slug, then the socket goes. Never a provider message. */
      const refuse = (reason: string): void => {
        // Marked closed first so the close listener's teardown is a no-op:
        // nothing is open yet, and a refusal is not a call that ended.
        closed = true;
        try {
          socket.send(JSON.stringify(RELAY_EVENTS.error(reason)));
        } catch {
          /* already gone */
        }
        socket.close(1008, reason);
      };

      /** True while the browser socket is genuinely still there. */
      const clientGone = (): boolean => closed || socket.readyState !== socket.OPEN;

      /**
       * Queues one finished turn for storage. Never awaited by the audio path.
       *
       * A FAILURE TO STORE A TURN IS NOT A REASON TO DROP A CALL. The person is
       * mid-conversation, and losing a line of transcript is a far smaller harm
       * than hanging up on them. So the write is retried a bounded number of
       * times and then given up on, and the call carries on either way.
       *
       * Nothing here is awaited by the audio path, and nothing here can reject:
       * the link catches its own failures, so the chain survives a bad write and
       * the turns behind it still go in.
       */
      const persistTurn = (speaker: TranscriptSpeaker, transcript: unknown, id?: unknown): void => {
        if (typeof transcript !== 'string' || transcript.trim().length === 0) return;

        const eventId = typeof id === 'string' && id.length > 0 ? id : null;
        // Already stored. Nothing to do, and no second row to risk.
        if (eventId && seenTranscriptIds.has(eventId)) return;

        /**
         * ONE ROW ID FOR EVERY ATTEMPT AT THIS TURN, chosen here rather than by
         * the database. An insert can fail after it has committed, and a retry
         * under a fresh id would duplicate the turn in exactly that case; under
         * the same id it conflicts and does nothing. A repeat of the same event
         * arriving while the first is still in flight reuses the same id too.
         */
        const turnId = (eventId && inFlightTurnIds.get(eventId)) || randomUUID();
        if (eventId) inFlightTurnIds.set(eventId, turnId);

        transcriptWrites = transcriptWrites.then(async () => {
          for (let attempt = 0; ; attempt += 1) {
            try {
              const outcome = await recordTranscriptTurn(opts.db, {
                id: turnId,
                callSessionId,
                speaker,
                content: transcript,
              });
              if (eventId) {
                seenTranscriptIds.add(eventId);
                inFlightTurnIds.delete(eventId);
              }
              if (outcome.truncated) {
                // The length, never the words: a transcript is what was said in
                // confidence and does not belong in an application log.
                request.log.warn(
                  { voiceRelay: { callSessionId, speaker, length: outcome.length } },
                  'voice relay: transcript turn truncated to the limit',
                );
              }
              return;
            } catch (error) {
              const backoff = TRANSCRIPT_RETRY_DELAYS_MS[attempt];
              if (backoff === undefined) {
                /**
                 * Given up on. The turn is lost and the call continues.
                 *
                 * Two log lines on purpose: one naming WHICH turn went missing,
                 * in facts that are safe to write down -- the call, the speaker,
                 * how much was said -- and one naming the failure class through
                 * `describeError`, because a drizzle message is the statement and
                 * its bound parameters. Neither carries a word of the transcript.
                 */
                request.log.warn(
                  {
                    voiceRelay: {
                      callSessionId,
                      speaker,
                      length: transcript.trim().length,
                      attempts: TRANSCRIPT_RETRY_DELAYS_MS.length + 1,
                    },
                  },
                  'voice relay: transcript turn was not stored after retries',
                );
                request.log.error(
                  { voiceRelay: describeError(error) },
                  'voice relay: transcript write failed',
                );
                return;
              }
              await new Promise((resolve) => setTimeout(resolve, backoff));
            }
          }
        });
      };

      if (!originAllowed(request)) return refuse('forbidden_origin');
      if (!opts.enabled) return refuse('voice_unavailable');

      // Malformed, unknown and somebody else's are one answer, as everywhere.
      if (!UUID_RE.test(callSessionId)) return refuse('not_found');

      const userId = request.currentUser!.id;
      const owned = await getCallSessionForUser(opts.db, userId, callSessionId);
      if (!owned) return refuse('not_found');

      /**
       * Nothing is claimed for a browser that has already gone.
       *
       * No settle here on purpose: the row is still the pending call `POST
       * /call` created and nothing has taken ownership of it, so the visitor may
       * reconnect and the sixty-second deadline settles it if they do not.
       */
      if (clientGone()) {
        await teardown('client_gone_during_setup');
        return;
      }

      // One socket per call: the loser of this race is refused outright rather
      // than being allowed to create a second provider session.
      const claim = await beginConnect(opts.db, userId, callSessionId);
      if (claim.status === 'not_found') return refuse('not_found');
      if (claim.status === 'unavailable') {
        return refuse(claim.reason === 'already_connecting' ? 'already_connecting' : 'invalid_state');
      }

      claimed = true;

      /**
       * A PERSONA THAT CANNOT FIT THE PROVIDER'S INSTRUCTION LIMIT.
       *
       * `buildProviderSessionRequest` refuses rather than handing the provider
       * a prompt it will cut the rules off the end of. That refusal has to be
       * caught HERE for two reasons.
       *
       * The row is already CLAIMED at this point, so an uncaught throw would
       * reach `voiceSocketErrorHandler`, which closes the socket but settles
       * nothing -- leaving the call `connecting` until the pending deadline
       * swept it, and telling the browser only `server_error`. Neither names
       * the cause, and the cause is a content problem an operator can actually
       * fix.
       *
       * ORDER IS WHAT MAKES THIS SAFE, and it is not an accident: this runs
       * BEFORE `withFirstCallMinute` reserves the first minute and before
       * `createSession` is reached, so a persona that will not fit costs the
       * caller nothing and creates nothing upstream. The provider bills a
       * created session whether or not anyone speaks and gives us no way to
       * cancel one, so "fails before either" is the only acceptable shape.
       */
      let request_;
      try {
        request_ = await buildProviderSessionRequest(
          opts.db,
          claim.row,
          // The ACTIVE provider's limit, not a constant belonging to one vendor.
          opts.provider.instructionsMaxChars,
        );
      } catch (error) {
        request.log.error(
          { voiceRelay: describeError(error) },
          'voice relay: compiled instructions exceed the provider limit',
        );
        await failConnect(opts.db, callSessionId, 'provider_instructions_too_long');
        return refuse('character_unavailable');
      }
      if (!request_) {
        await failConnect(opts.db, callSessionId, 'provider_character_missing');
        return refuse('not_found');
      }

      /**
       * NOTHING IS BOUGHT FOR A BROWSER THAT HAS ALREADY GONE.
       *
       * Checked against both the flag and the socket's own state: the flag
       * catches a close our listener saw, `readyState` catches one it somehow
       * did not. A provider session created here would be paid for, unusable,
       * and unclosable.
       */
      if (clientGone()) {
        // Settled here rather than through teardown: the close listener may
        // already have fired, back when the claim was not yet ours to end, and
        // teardown runs once. `failConnect` only moves a row that is still
        // live, so a genuine earlier outcome is not overwritten.
        await failConnect(opts.db, callSessionId, 'client_disconnected_before_connect');
        await teardown('client_gone_during_setup');
        return;
      }

      /* ---------------------------------------------------------------- *
       * The provider session, created now that everything has passed
       * ---------------------------------------------------------------- */
      let session;
      try {
        /**
         * THE FIRST MINUTE IS RESERVED BEFORE THE SESSION EXISTS.
         *
         * A caller who cannot afford a minute is refused here, and
         * `createSession` is never reached -- the provider bills a created
         * session whether or not anyone speaks and gives us no way to cancel
         * one, so an unaffordable call must not become one. If creation then
         * fails, the reservation is released and the caller keeps the Credit.
         */
        session = await withFirstCallMinute(
          opts.db,
          opts.commerce,
          { userId, callSessionId, requestId: request.id },
          () => opts.provider.createSession(request_),
        );
      } catch (error) {
        if (error instanceof CallCreditError) {
          // Nothing upstream was created and nothing was charged. Settled as a
          // failure with a reason that names the cause, never the wallet's
          // numbers.
          request.log.info(
            { callCreditRefusal: error.code, callCreditReason: error.reason },
            'voice relay: call refused before any provider session was created',
          );
          await teardown(error.code, { status: 'failed', reason: `credits_${error.code}` });
          return;
        }
        const kind = error instanceof VoiceProviderError ? error.kind : 'unexpected';
        const ambiguous = !(error instanceof VoiceProviderError && error.definitelyCreatedNothing);
        /**
         * Kind AND status, never the body. The body can quote the request and the
         * request carried the persona; a status code cannot. `providerFailureLogFields`
         * is the single place that decides which of the two that is.
         */
        request.log.warn(
          providerFailureLogFields(error),
          'voice relay: provider session creation failed',
        );
        /**
         * A content refusal is told apart from everything else, because the two
         * call for opposite advice. `provider_unavailable` renders as "she could
         * not be reached, try again in a moment" -- true of a fault that may
         * clear, and misleading for a refusal that will repeat identically. The
         * browser already knows `content_blocked`; only the server never said it.
         *
         * The settle reason is untouched: `content_blocked` is a kind, so the
         * existing template already writes `provider_content_blocked`, which is
         * exactly the short code the column documents.
         */
        await teardown(kind === 'content_blocked' ? 'content_blocked' : 'provider_unavailable', {
          status: 'failed',
          reason: `${ambiguous ? 'orphan_risk' : 'provider'}_${kind}`,
        });
        return;
      }

      // Recorded before anything else, so a crash from here leaves a row that
      // can still name the upstream session.
      await recordHandle(opts.db, callSessionId, session.providerSessionId);

      if (closed) {
        // The browser left while the session was being created. Nothing to
        // relay; the row is settled as a failed connect.
        await failConnect(opts.db, callSessionId, 'client_gone_before_connect');
        return;
      }

      /* ---------------------------------------------------------------- *
       * Upstream socket
       * ---------------------------------------------------------------- */
      /**
       * The subprotocol is how a provider that does not put its credential in
       * the URL authenticates.
       *
       * SpicyAPI returns a signed URL and supplies no subprotocols, so this is
       * `new WebSocket(url)` exactly as before. xAI returns a bare endpoint and
       * an ephemeral token, which the WHATWG WebSocket API can only carry as a
       * subprotocol -- it cannot set an `Authorization` header. Passing the
       * array through is therefore the whole of the transport change, and it
       * avoids replacing the global WebSocket with a library that can set
       * headers.
       */
      upstream = session.subprotocols
        ? new WebSocket(session.url, [...session.subprotocols])
        : new WebSocket(session.url);

      connectTimer = setTimeout(() => {
        closeQuietly('provider_timeout', {
          status: 'failed',
          reason: 'orphan_risk_connect_timeout',
        });
      }, UPSTREAM_CONNECT_TIMEOUT_MS);

      upstream.addEventListener('open', () => {
        if (connectTimer) clearTimeout(connectTimer);
        if (closed) {
          try {
            upstream?.close();
          } catch {
            /* already gone */
          }
          return;
        }

        void (async () => {
          try {
            // ACTIVE ONLY NOW: the upstream socket is genuinely open.
            const activated = await activateConnected(opts.db, callSessionId, session.maxSeconds);
            if (!activated) {
              // Ended or swept underneath us. Never report a live call, and do
              // not settle: whatever moved the row already recorded why.
              closeQuietly('invalid_state');
              return;
            }
            connected = true;
            try {
              socket.send(JSON.stringify(RELAY_EVENTS.connected()));
            } catch {
              /* already gone */
            }
            /**
             * CONFIGURE THE SESSION BEFORE CUEING HER, when the provider needs
             * it.
             *
             * SpicyAPI already has the persona -- it arrived in the body of the
             * call that created the session -- and supplies no frames, so this
             * loop does nothing and the ordering below is unchanged. xAI has no
             * such call: the persona arrives here, as `session.update`, and it
             * MUST precede the cue. Cueing an unconfigured session would have
             * her answer the phone as a default assistant, with her persona
             * installed a moment later -- the first thing the caller hears
             * would be the wrong character.
             *
             * These frames carry the persona, so they are written and dropped:
             * never logged, and `session.update` stays off the browser's
             * allowlist so no client can send one.
             */
            for (const frame of session.onOpenFrames ?? []) {
              if (!sendUpstream(frame)) {
                closeQuietly('provider_closed');
                return;
              }
            }
            sendOpeningCue();
            // The provider's own ceiling, enforced locally too: a socket
            // that outlives it is closed rather than left running. Reaching
            // the ceiling is an expiry, not a failure: the call did everything
            // it was allowed to do.
            durationTimer = setTimeout(
              () => closeQuietly('max_duration', { status: 'expired', reason: 'max_duration' }),
              session.maxSeconds * 1000,
            );

            /**
             * EVERY MINUTE AFTER THE FIRST, CHARGED AS IT STARTS.
             *
             * Minute 1 was paid for before the session was created, so the
             * first tick is minute 2. When the Credits run out the call ENDS
             * rather than continuing unpaid -- an expiry, like reaching the
             * provider's ceiling: the call had everything it was paid for.
             *
             * A genuine fault (a database outage, say) is NOT treated as an
             * empty wallet: `chargeCallMinute` throws for those, and the call is
             * ended as a failure instead, so nobody is hung up on for being out
             * of Credits when they are not.
             */
            minuteTimer = setInterval(() => {
              void (async () => {
                if (closed) return;
                const next = minutesCharged + 1;
                let outcome;
                try {
                  outcome = await chargeCallMinute(
                    opts.db,
                    opts.commerce,
                    { userId, callSessionId, requestId: request.id },
                    next,
                  );
                } catch {
                  // Never the error itself: it can carry the failing statement.
                  closeQuietly('billing_unavailable', { status: 'failed', reason: 'credits_charge_failed' });
                  return;
                }
                if (!outcome.charged) {
                  request.log.info(
                    { callCreditRefusal: outcome.reason, minute: next },
                    'voice relay: call ended because the Credits ran out',
                  );
                  closeQuietly('out_of_credits', { status: 'expired', reason: 'out_of_credits' });
                  return;
                }
                minutesCharged = next;
              })().catch(() => {
                // This promise is deliberately not awaited: a rejection escaping
                // it would have nowhere to go but the process.
              });
            }, CALL_MINUTE_SECONDS * 1000);
          } catch {
            /**
             * THE WRITE FAILED WITH A LIVE PROVIDER SESSION ON THE OTHER END.
             *
             * Unguarded, this rejection escaped into `void` and Node's default
             * for an unhandled rejection is to terminate the process -- one
             * database blip would have taken down the whole API, every request
             * and every other call with it.
             *
             * The error itself is never logged: it can carry the failing
             * statement and its parameters. The session is real and we could
             * not record that it started, so it is marked as a possible orphan.
             * Teardown's `closed` flag means a terminal outcome that already
             * won is not overwritten.
             */
            closeQuietly('activation_failed', {
              status: 'failed',
              reason: 'orphan_risk_activation_unwritten',
            });
          }
        })().catch(() => {
          // Unreachable while the body's own catch holds, and attached anyway:
          // this promise is deliberately not awaited by anyone, so a rejection
          // escaping it would have nowhere to go but the process.
        });
      });

      upstream.addEventListener('message', (event) => {
        if (closed) return;
        if (typeof event.data !== 'string') return; // transport is json
        // A refused opening must not end the call: held back, and he speaks first.
        if (isOpeningError(event.data, openingPending)) {
          openingPending = false;
          return;
        }
        const decision = sanitiseProviderFrame(event.data);
        // Read BEFORE the drop: the cue's confirmation is not a browser event.
        if (decision.type === 'conversation.item.created') sendOpeningResponse();
        if (decision.action === 'drop') return;
        try {
          socket.send(JSON.stringify(decision.payload));
        } catch {
          /* browser gone; its close handler tears down */
        }
        if (decision.type === 'input_audio_buffer.speech_started' && openingStage === 'cue_sent') {
          // He spoke before the cue landed: no opening, his turn is first.
          openingStage = 'done';
          openingPending = false;
        } else if (decision.type === 'response.created') {
          openingPending = false;
        }

        /**
         * THE TRANSCRIPT IS STORED FROM THE SANITISED PAYLOAD, NOT THE RAW FRAME.
         *
         * Reading the provider's own object here would put a second, unfiltered
         * path into the system -- one that could carry a field nobody reviewed
         * into a durable table. The sanitiser already rebuilt these two events
         * from named primitives, and what it produced is all the transcript
         * needs, so there is no reason to reach past it.
         *
         * ONLY THE FINISHED TURNS. The `.delta` events still reach the browser
         * so it can show speech as it arrives, and are never stored: they are
         * fragments of the same sentence, and writing them would record each
         * turn several times over, in pieces.
         */
        if (decision.type === 'conversation.item.input_audio_transcription.completed') {
          persistTurn('user', decision.payload.transcript, decision.payload.item_id);
        } else if (decision.type === 'response.audio_transcript.done') {
          persistTurn('character', decision.payload.transcript);
        }
      });

      upstream.addEventListener('error', () => {
        closeQuietly('provider_error', { status: 'failed', reason: 'provider_socket_error' });
      });

      upstream.addEventListener('close', () => {
        closeQuietly('provider_closed', settleForDisconnect('provider_disconnected'));
      });

      /* ---------------------------------------------------------------- *
       * Browser -> provider
       * ---------------------------------------------------------------- */
      socket.on('message', (raw: Buffer | string) => {
        if (closed) return;
        // Binary is never expected: the session uses the json transport.
        const text = typeof raw === 'string' ? raw : raw.toString('utf8');
        const decision = decideClientFrame(text);
        if (decision.action === 'drop') {
          if (decision.reason === 'too_large') {
            // Oversized is treated as hostile rather than clumsy: a client that
            // can send 64 KiB frames can exhaust us with them.
            closeQuietly('frame_too_large');
          }
          return;
        }
        if (upstream?.readyState === WebSocket.OPEN) upstream.send(text);
      });
    },
  );
}

/**
 * The relay's own handler for anything the socket route throws.
 *
 * WITHOUT THIS, @fastify/websocket's default runs: `request.log.error(error)`
 * followed by `socket.terminate()`. The relay awaits three database round trips
 * before it reaches the provider, and a fault in any of them rejects the
 * handler's promise -- so the default would write the failing statement and its
 * bound parameters into the application log, in full, on an ordinary database
 * blip. That is the whole reason this exists.
 *
 * The process is never at risk either way: the plugin attaches its own `.catch`
 * to the handler's promise, so this replaces WHAT IS LOGGED, not whether the
 * rejection is caught.
 *
 * `close` rather than `terminate`, because terminate destroys the transport
 * immediately and the generic frame queued just above it would never flush --
 * the browser would see a bare 1006 and learn nothing. A clean close carries
 * both. `terminate` remains the fallback if the clean path throws, so the
 * socket cannot be left open either way.
 *
 * Deliberately NOT a global `setErrorHandler`: this is scoped to the voice
 * plugin alone, so no unrelated route's error handling changes. Authentication
 * and authorisation are untouched -- `requireAuth` is a preHandler that rejects
 * before the upgrade, through the normal HTTP path, and never reaches here.
 */
export function voiceSocketErrorHandler(
  error: Error,
  socket: FastifyWebSocket,
  request: FastifyRequest,
): void {
  // Two fields, both safe, and never the message or the stack: see describeError.
  request.log.error(
    { voiceRelay: describeError(error) },
    'voice relay: socket handler failed',
  );
  try {
    socket.send(JSON.stringify(RELAY_EVENTS.error('server_error')));
  } catch {
    /* already gone */
  }
  try {
    socket.close(1011, 'server_error');
  } catch {
    try {
      socket.terminate();
    } catch {
      /* already gone */
    }
  }
}

/**
 * Records the provider handle, swallowing a failure to do so.
 *
 * If this write fails the row stays `pending` and the sixty-second deadline
 * sweeps it. Throwing instead would replace the reason the call is ending with
 * "and the database was also unreachable", which is the less useful of the two.
 */
async function recordHandle(db: Db, callSessionId: string, providerSessionId: string): Promise<void> {
  try {
    await recordProviderSession(db, callSessionId, providerSessionId);
  } catch {
    /* swept by the pending deadline */
  }
}
