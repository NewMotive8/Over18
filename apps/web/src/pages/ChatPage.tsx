import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import {
  deriveMediaContext,
  detectMediaRequest,
  MESSAGE_MAX_LENGTH,
  type ChatMessage,
  type ConversationSummary,
  type SendMessageResult,
} from '@over18/shared';
import { ApiRequestError, charactersApi, conversationsApi, messagesApi, type PublicClip } from '../lib/api';
import { absoluteMediaUrl, characterHeaderItems } from '../lib/media';
import { createChatSendController, IDLE_SEND_STATE, type ChatSendState } from '../lib/chatSend';
import { createPacedSend } from '../lib/chatPacing';
import { createScrollFollower } from '../lib/chatScroll';
import { createViewportAnchor, type ViewportAnchor } from '../lib/chatViewport';
import { mergeOpeningMessage, shouldRequestOpening } from '../lib/chatOpening';
import MessageMedia from '../components/MessageMedia';
import { PaidActionButton } from '../components/CustomerEconomy';
import CreditsPill from '../components/CreditsPill';
import { getAction, useCustomerEconomy } from '../lib/customerEconomy';
import { lastCharacter } from '../lib/creditsStore';
import CallOverlay, { CallButton } from '../components/CallOverlay';
import {
  FOLLOW_UP_POLL_ATTEMPTS,
  FOLLOW_UP_POLL_MS,
  callJustFinished,
  mergeFetchedMessages,
} from '../lib/chatFollowUp';
import { useVoiceCall } from '../hooks/useVoiceCall';
import CharacterAvatar from '../components/CharacterAvatar';

type ChatState =
  | { status: 'loading' }
  | { status: 'not-found' }
  | { status: 'error' }
  | { status: 'ready'; conversation: ConversationSummary };

/**
 * Basic chat interface (US-07): persisted message history, send box,
 * differentiated bubbles, "{Character} is typing…" while waiting for the
 * reply, and error handling that never loses the user's draft.
 */
export default function ChatPage() {
  const { conversationId } = useParams<{ conversationId: string }>();
  const [state, setState] = useState<ChatState>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  /**
   * The voice call. Keyed on the route's conversation id, so navigating to a
   * different chat tears down any call in progress rather than carrying the
   * microphone across to somebody else's conversation.
   */
  const call = useVoiceCall(conversationId ?? '');

  /**
   * Her own released clips, for the call screen's backdrop -- the same list her
   * profile header plays. Fetched the first time a call starts (most chats
   * never call), and kept per character so a second call does not refetch.
   */
  const callCharacterId = state.status === 'ready' ? state.conversation.character.id : null;
  const onCall = call.state.phase !== 'idle';

  /**
   * SHE MAY HAVE SAID SOMETHING WHILE THE CALL WAS CLOSING.
   *
   * After a call that nobody spoke in, or one that fell over, the server
   * writes her a message -- but it does that after the socket has gone, on a
   * model round trip nobody is waiting for. This screen fetched its history
   * once on mount, so without this it would sit there one message short and
   * never ask again.
   *
   * Bounded, and only on the edge into a finished call: eighteen seconds of
   * looking, then it stops whether or not anything arrived. Most calls end
   * normally and produce nothing, and a chat that polls for ever to catch the
   * few that do is a cost every customer pays.
   */
  const lastCallPhase = useRef<string | undefined>(undefined);
  useEffect(() => {
    const previous = lastCallPhase.current;
    const phase = call.state.phase;
    lastCallPhase.current = phase;
    if (!conversationId || !callJustFinished(previous, phase)) return;

    let cancelled = false;
    let attempts = 0;
    let timer = 0;
    const look = async () => {
      if (cancelled) return;
      attempts += 1;
      try {
        const history = await messagesApi.list(conversationId);
        if (cancelled) return;
        // Nothing to show is the ordinary answer; `mergeFetchedMessages`
        // returns the same array, so this does not re-render for it.
        setMessages((prev) => mergeFetchedMessages(prev, history));
      } catch {
        // A blip between looks is not a failure anybody needs to hear about:
        // nothing of his was lost, and the attempt cap ends this either way.
      }
      if (attempts < FOLLOW_UP_POLL_ATTEMPTS && !cancelled) {
        timer = window.setTimeout(look, FOLLOW_UP_POLL_MS);
      }
    };
    timer = window.setTimeout(look, FOLLOW_UP_POLL_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [call.state.phase, conversationId]);
  const [callClips, setCallClips] = useState<{ characterId: string; clips: PublicClip[] } | null>(null);
  useEffect(() => {
    if (!onCall || !callCharacterId || callClips?.characterId === callCharacterId) return;
    let cancelled = false;
    charactersApi
      .clips(callCharacterId)
      .then((res) => !cancelled && setCallClips({ characterId: callCharacterId, clips: res.clips }))
      // No clips: her portrait or initial stands in. Never an error on a call.
      .catch(() => !cancelled && setCallClips({ characterId: callCharacterId, clips: [] }));
    return () => {
      cancelled = true;
    };
  }, [onCall, callCharacterId, callClips]);

  /**
   * Arriving from the profile's phone button, which navigates here with
   * `state.autoCall` because a call needs a conversation and that page may not
   * have had one.
   *
   * Fired once and then forgotten: the history entry is replaced so that going
   * back, or refreshing, does not place a second call. `autoCalledRef` guards
   * the same tick, since React may run this effect twice in development.
   */
  const location = useLocation();
  const navigate = useNavigate();
  const autoCalledRef = useRef(false);
  const autoCall = (location.state as { autoCall?: boolean } | null)?.autoCall === true;

  useEffect(() => {
    if (!autoCall || autoCalledRef.current || !conversationId) return;
    autoCalledRef.current = true;
    navigate(location.pathname, { replace: true, state: null });
    call.start();
  }, [autoCall, conversationId, navigate, location.pathname, call]);
  const [economyState] = useCustomerEconomy();

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  // Latest history for the media-context read inside the memoised send
  // closure. A ref, not a dependency: rebuilding the controller on every new
  // message would discard its in-flight timers and break the 2s/5s pacing.
  const messagesRef = useRef<ChatMessage[]>(messages);
  messagesRef.current = messages;
  const [draft, setDraft] = useState('');
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const [sendError, setSendError] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  // Follow-the-bottom policy (lib/chatScroll.ts). A ref, not state: scrolling
  // must never trigger a re-render of the conversation.
  const follower = useRef(createScrollFollower()).current;

  /**
   * THE COMPOSER GROWS WITH WHAT IS BEING WRITTEN.
   *
   * It is a one-row textarea with `max-h-32` -- a cap that had nothing to cap,
   * because nothing ever changed its height. Past the first line the text
   * scrolled inside 44 pixels: the writer could see the line they were on and
   * a sliver of the one above it, with everything earlier out of sight. At a
   * 2000-character limit that is most of a message they cannot read back.
   *
   * `height = auto` FIRST, then `scrollHeight`. Without the reset the element
   * can only ever grow, because `scrollHeight` of an already-tall box includes
   * the height it was given -- so deleting a line would leave the gap behind.
   *
   * IT GROWS BY THE ROW, AND THE CONVERSATION YIELDS. The section is a flex
   * column whose message list is `flex-1 overflow-y-auto`, so every row the
   * composer gains is a row the list gives up -- the list keeps its own
   * scroll, and the send button never moves out of reach. That is what makes
   * growing safe here, and it is why the cap can be generous.
   *
   * HALF THE *DYNAMIC* VIEWPORT. `dvh` tracks the viewport the keyboard leaves
   * behind; `vh` is a percentage of the large viewport and ignores it. A `vh`
   * cap therefore lets the box grow to half the WHOLE screen while only part of
   * it is visible -- the composer eating the room it is supposed to be typing
   * in. On a 390x844 phone the cap is 422px with the keyboard closed and 212px
   * with the dynamic viewport down to 424px.
   *
   * NOT REPRODUCIBLE ON A DESKTOP. Resizing a window shrinks the large viewport
   * too, so `vh` and `dvh` measure the same there and the bug disappears in
   * emulation. The difference only exists where a soft keyboard does.
   *
   * THE CAP IS HALF THE VIEWPORT, NOT FOUR LINES. `max-h-32` was 128px: it
   * showed four rows and hid the rest, which is the same complaint as the
   * original bug wearing a larger box. Half the screen holds twenty-odd rows
   * -- more than any realistic message -- while still leaving the other half
   * for what she said. Uncapped is the one thing it must not be: a 2000
   * character message on a narrow phone is taller than the screen, and the
   * composer is not the flexible item, so it would push its own send button
   * out of view.
   *
   * Keyed on `draft`, so clearing it after a send collapses the box back to
   * one row without anything having to remember to.
   */
  useEffect(() => {
    const el = composerRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [draft]);

  // Optimistic send + delayed typing indicator. `pending` is held OUTSIDE
  // `messages` on purpose: `messages` only ever contains server-persisted
  // rows, so when the response arrives the canonical userMessage is appended
  // and the optimistic one is dropped in the same render — the bubble can
  // never duplicate. See lib/chatSend.ts for the timing rules.
  const [send, setSend] = useState<ChatSendState>(IDLE_SEND_STATE);
  const { pending, showTyping, sending } = send;

  /**
   * SHE SPEAKS FIRST, in a conversation nobody has spoken in yet.
   *
   * 'waiting' means a greeting has been asked for and the typing indicator is
   * up. It is display state only -- the promise that at most one greeting is
   * ever created belongs to the server, under a per-conversation lock, because
   * two tabs and a mid-flight refresh are races no client state can settle.
   */
  const [greeting, setGreeting] = useState<'idle' | 'waiting'>('idle');
  /**
   * One request per (conversation, load attempt). Purely to avoid paying for a
   * generation twice when React double-invokes this effect in development --
   * NOT the duplicate guarantee, which the server already holds. Keyed on the
   * attempt so Retry after a failed load is still allowed to ask again.
   */
  const openingRequestedFor = useRef<string | null>(null);

  // Load the conversation and its full history together.
  useEffect(() => {
    if (!conversationId) return;
    let cancelled = false;
    setState({ status: 'loading' });
    setGreeting('idle');
    Promise.all([conversationsApi.get(conversationId), messagesApi.list(conversationId)])
      .then(([conversation, history]) => {
        if (cancelled) return;
        setMessages(history);
        setState({ status: 'ready', conversation });
        // Who the Credits Store opens on, when the customer goes there next.
        lastCharacter.set(conversation.character.id);
        if (!shouldRequestOpening(history)) return;

        const key = `${conversationId}:${attempt}`;
        if (openingRequestedFor.current === key) return;
        openingRequestedFor.current = key;

        setGreeting('waiting');
        conversationsApi
          .opening(conversationId)
          .then((result) => {
            // `created: false` is the ordinary answer when somebody had already
            // spoken, another tab got there first, or generation failed. There
            // is simply nothing to show, and nothing to say about it.
            const opening = result.message;
            if (cancelled || !result.created || !opening) return;
            setMessages((prev) => mergeOpeningMessage(prev, opening));
          })
          // A GREETING IS NEVER AN ERROR HE SEES. Unlike a message he sent
          // himself, nothing of his was lost, and an error banner over an empty
          // chat would invent a problem out of a missing courtesy. The screen
          // simply looks like it did before the feature existed.
          .catch(() => {})
          .finally(() => {
            if (!cancelled) setGreeting('idle');
          });
      })
      .catch((err) => {
        if (cancelled) return;
        setState(
          err instanceof ApiRequestError && err.status === 404
            ? { status: 'not-found' }
            : { status: 'error' },
        );
      });
    return () => {
      cancelled = true;
    };
  }, [conversationId, attempt]);

  /**
   * Keeps the conversation pinned to its newest content.
   *
   * The previous version scrolled `listRef` itself. Measured in Chromium, that
   * element is not a scroll container at all (scrollHeight === clientHeight),
   * so the call moved nothing and the follower always read "at the bottom"
   * while the real scroller — the document — sat over a thousand pixels away.
   * chatViewport resolves whatever actually scrolls and drives that instead.
   */
  const anchor = useRef<ViewportAnchor | null>(null);
  if (anchor.current === null) {
    anchor.current = createViewportAnchor({
      getList: () => listRef.current,
      shouldFollow: () => follower.shouldAutoScroll(),
      onScroll: (metrics) => follower.handleScroll(metrics),
    });
  }

  // Bind once the list exists (i.e. once the conversation has rendered), and
  // tear every listener down on unmount.
  useEffect(() => {
    if (state.status !== 'ready') return;
    const current = anchor.current!;
    current.attach();
    current.pin();
    return () => current.dispose();
  }, [state.status, conversationId]);

  // One effect, one mechanism: content changes re-pin through the same guarded
  // path as resizes, so nothing competes to move the viewport.
  useEffect(() => {
    anchor.current?.pin();
  }, [messages.length, pending, showTyping, greeting]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  // US-14: one send path shared by the form and the Retry button. On failure
  // the optimistic message stays visible and Retry re-sends that exact content
  // — the server's atomic transaction guarantees the failed attempt persisted
  // no user (or character) message, so no duplicates arise.
  const controller = useMemo(
    () =>
      createChatSendController({
        // POC media trigger. Pure functions over the text just typed plus the
        // recent conversation (@over18/shared): the context lets follow-ups
        // like "what about a video?" or "another one?" resolve, and only ever
        // decides the TYPE asked for — the server still chooses the asset, and
        // ignores this entirely unless CHAT_MEDIA_ENABLED is on. Undefined for
        // ordinary messages, so the request is byte-identical to before.
        //
        // Context is read through a ref because this closure is memoised on
        // conversationId; reading `messages` directly would capture the list as
        // it was when the conversation loaded and follow-ups would never fire.
        //
        // chatSend.ts is untouched: the 2s indicator, the 5s reveal floor and
        // the scroll anchor never see any of this.
        //
        // createPacedSend wraps — never replaces — that request. The call still
        // fires immediately; only its RESOLUTION is held back, by 0ms for a
        // short text reply, 2.5s for a longer one and 3s for one carrying
        // media. To the controller that is simply a request that took a moment
        // longer, so its own timing rules apply unchanged and the net effect is
        // reveal = max(5s, response time) + hold. See chatPacing.ts.
        send: createPacedSend<SendMessageResult>({
          send: (content: string) =>
            messagesApi.send(
              conversationId!,
              content,
              detectMediaRequest(content, deriveMediaContext(messagesRef.current)) ?? undefined,
            ),
        }),
        onState: setSend,
        onResult: (result) => {
          // The canonical rows replace the optimistic bubble in one render.
          setMessages((prev) => [...prev, result.userMessage, result.characterMessage]);
        },
        onError: (err) => {
          // Prefer the API's understandable message (timeout / unavailable /
          // not-configured); fall back for a network error with no response.
          setSendError(
            err instanceof ApiRequestError
              ? err.message
              : "Couldn't reach the server. Check your connection and try again.",
          );
        },
      }),
    [conversationId],
  );

  // No timer may outlive the screen, or a superseded conversation.
  useEffect(() => () => controller.dispose(), [controller]);

  const sendContent = useCallback(
    async (content: string) => {
      if (!content || !conversationId) return;
      setSendError(null);
      await controller.send(content);
    },
    [conversationId, controller],
  );

  async function handleSend(event: FormEvent) {
    event.preventDefault();
    if (sending) return;
    const content = draft.trim();
    if (!content) return;
    setDraft(''); // composer clears immediately; `pending` now holds the text
    follower.resume(); // sending is an explicit "take me to the newest message"
    await sendContent(content);
  }

  // Retry re-sends the preserved pending message — no retyping required.
  const retrySend = useCallback(() => {
    if (sending || !pending) return;
    void sendContent(pending);
  }, [sending, pending, sendContent]);

  if (state.status === 'loading') {
    return (
      <div className="flex flex-col gap-4" aria-busy>
        <div className="flex animate-pulse items-center gap-3">
          <div className="h-12 w-12 rounded-full bg-zinc-800" />
          <div className="h-5 w-32 rounded bg-zinc-800" />
        </div>
        <div className="flex flex-col gap-3">
          <div className="h-10 w-3/5 animate-pulse self-start rounded-2xl bg-zinc-900" />
          <div className="h-10 w-1/2 animate-pulse self-end rounded-2xl bg-zinc-900" />
          <div className="h-10 w-2/3 animate-pulse self-start rounded-2xl bg-zinc-900" />
        </div>
      </div>
    );
  }

  if (state.status === 'not-found') {
    return (
      <div className="flex flex-col items-center gap-3 rounded-2xl border border-zinc-800 bg-zinc-900/60 px-6 py-14 text-center">
        <span aria-hidden className="text-3xl">
          ☾
        </span>
        <div>
          <p className="font-medium">Conversation not found</p>
          <p className="mt-1 text-sm text-zinc-400">
            It may belong to another account. Pick a character to start your own.
          </p>
        </div>
        <Link
          to="/characters"
          className="rounded-lg bg-rose-600 px-5 py-2 text-sm font-semibold text-white transition-colors hover:bg-rose-500"
        >
          Browse characters
        </Link>
      </div>
    );
  }

  if (state.status === 'error') {
    return (
      <div className="flex flex-col items-center gap-4 rounded-2xl border border-zinc-800 bg-zinc-900/60 px-6 py-14 text-center">
        <span aria-hidden className="text-3xl">
          ⚠
        </span>
        <div>
          <p className="font-medium">Couldn't load this conversation</p>
          <p className="mt-1 text-sm text-zinc-400">Check your connection and try again.</p>
        </div>
        <button
          type="button"
          onClick={retry}
          className="rounded-lg bg-rose-600 px-5 py-2 text-sm font-semibold text-white transition-colors hover:bg-rose-500"
        >
          Retry
        </button>
      </div>
    );
  }

  const { character } = state.conversation;
  // Ordinary text chat is not a paid action: only a server quote for a voice
  // call is ever shown here, and `getAction` answers null without one.
  const voiceAction = economyState.status === 'ready' ? getAction(economyState.overview, 'voice_call') : null;
  // P0.2: the portrait is a canonical `/api/...` route on the API origin, or a
  // legacy locator on the web origin. `absoluteMediaUrl` sends each to the
  // right server; used raw, a canonical route was requested from the web host.
  const avatar = absoluteMediaUrl(character.profileImage);

  /*
   * THE SECTION FILLS THE ROOM THE SHELL GIVES IT, AND NO MORE.
   *
   * On the chat route `AppShell` is exactly the dynamic viewport (`h-dvh`) --
   * the viewport the on-screen keyboard leaves, because `index.html` sets
   * `interactive-widget=resizes-content`. This section is `flex-1 min-h-0`
   * inside it, so it is as tall as the space between the app header and the
   * navigation and shrinks with the keyboard: her header stays at the top, the
   * composer stays above the keyboard, and only the message list scrolls.
   *
   * It used to carry a minimum height of its own while the DOCUMENT scrolled,
   * and keeping the newest message in view meant scrolling the whole page to
   * its end -- so the chat opened part-way down, with her header off the top.
   */
  return (
    <section className="flex min-h-0 flex-1 flex-col">
      <header className="flex items-center justify-between gap-3 border-b border-zinc-800 pb-3">
        <Link
          to={`/characters/${character.id}`}
          aria-label={`View ${character.displayName}'s profile`}
          className="flex min-w-0 items-center gap-3"
        >
          <CharacterAvatar name={character.displayName} src={avatar} size="sm" />
          <div className="min-w-0">
            <h2 className="truncate font-semibold leading-tight">{character.displayName}</h2>
            <p className="text-xs text-zinc-500">Tap to view profile</p>
          </div>
        </Link>
        <div className="flex shrink-0 items-center gap-2">
          <CallButton state={call.state} characterName={character.displayName} onStart={call.start} />
          {/* ONE BALANCE ON THIS SCREEN, NOT TWO -- AND THE ROOM CALL NEEDED.
              On a phone the app bar sitting directly above this header already
              carries the Credits pill, so a second identical pill here was a
              duplicate a thumb's width from the first, and it was the loudest
              thing in the row: Call had to be small to fit beside it. From `lg`
              the app bar is gone and the desktop header leaves its own pill out
              for this route (AppShell's `pageShowsCredits`), so from there this
              is the one that shows the balance.
              Re-reads on navigation, on a purchase or spend, and on return to
              the tab. */}
          <span className="hidden lg:block">
            <CreditsPill />
          </span>
        </div>
      </header>

      {/* Renders nothing while idle; it is a full-screen dialog once a call
          starts. Kept here rather than at the app root so it is unmounted -- and
          therefore cleaned up -- by the same navigation that leaves this chat. */}
      <CallOverlay
        state={call.state}
        characterName={character.displayName}
        media={characterHeaderItems(character, callClips?.characterId === character.id ? callClips.clips : [])[0]?.media ?? null}
        onStart={call.start}
        onHangUp={call.hangUp}
        onClose={call.close}
      />

      {/* THE ONLY THING ON THIS SCREEN THAT SCROLLS. The shell is exactly the
          viewport on the chat route (see AppShell), so this list is bounded:
          `min-h-0` lets it shrink inside the flex column and `overflow-y-auto`
          then scrolls it, with her header above and the composer below staying
          put. The scroll listener is attached by chatViewport, which resolves
          whichever element really scrolls -- this one, once it overflows. */}
      <div ref={listRef} data-testid="chat-messages" className="min-h-0 flex-1 overflow-y-auto overscroll-contain py-4">
        {messages.length === 0 && pending === null && greeting === 'idle' ? (
          <div className="flex flex-col items-center gap-2 py-10 text-center">
            <p className="text-sm text-zinc-400">
              This is the beginning of your conversation with {character.displayName}.
            </p>
            <p className="text-xs text-zinc-500">Say hi — she's waiting.</p>
          </div>
        ) : (
          <ul className="flex flex-col gap-2">
            {messages.map((message) => (
              <li
                key={message.id}
                className={`max-w-[80%] rounded-2xl px-3.5 py-2 text-sm leading-relaxed ${
                  message.sender === 'user'
                    ? 'self-end rounded-br-md bg-rose-600 text-white'
                    : 'self-start rounded-bl-md bg-zinc-800 text-zinc-100'
                }`}
              >
                {message.content}
                {/* Attached media is part of the SAME message, so it is
                    revealed by the same transition as the text — the existing
                    2s/5s timing needs no change. The bubble itself is
                    unchanged; this only adds a child when media is present. */}
                {message.media && (
                  <div className="mt-1.5">
                    <MessageMedia media={message.media} characterName={character.displayName} />
                  </div>
                )}
              </li>
            ))}
            {pending !== null && (
              <li className="max-w-[80%] self-end rounded-2xl rounded-br-md bg-rose-600 px-3.5 py-2 text-sm leading-relaxed text-white">
                {pending}
              </li>
            )}
            {(showTyping || greeting === 'waiting') && (
              /* The SAME indicator element as before — same bubble, position and
                 aria-live — with the ellipsis replaced by three animating dots.
                 Tailwind's animate-bounce is already used elsewhere in the app,
                 so this needs no new CSS or keyframes. The label stays for
                 screen readers, which get no benefit from motion. */
              <li
                aria-live="polite"
                aria-label={`${character.displayName} is typing`}
                className="flex max-w-[80%] items-center gap-2 self-start rounded-2xl rounded-bl-md bg-zinc-800/70 px-3.5 py-2 text-sm italic text-zinc-400"
              >
                <span>{character.displayName} is typing</span>
                <span aria-hidden className="flex items-end gap-1 pb-0.5">
                  {[0, 150, 300].map((delay) => (
                    <span
                      key={delay}
                      className="inline-block h-1.5 w-1.5 animate-bounce rounded-full bg-zinc-400"
                      style={{ animationDelay: `${delay}ms` }}
                    />
                  ))}
                </span>
              </li>
            )}
          </ul>
        )}
      </div>

      {sendError && (
        <div
          role="alert"
          className="mb-2 flex items-center justify-between gap-3 rounded-lg border border-red-900 bg-red-950/60 px-3 py-2 text-sm text-red-300"
        >
          <span>{sendError}</span>
          <button
            type="button"
            onClick={retrySend}
            disabled={sending || pending === null}
            className="shrink-0 rounded-md bg-red-800/70 px-3 py-1 text-xs font-semibold text-red-50 transition-colors hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {sending ? 'Retrying…' : 'Retry'}
          </button>
        </div>
      )}

      {voiceAction && (
        <div className="mb-3">
          <PaidActionButton action={voiceAction} />
        </div>
      )}

      <form onSubmit={handleSend} className="flex items-end gap-2 border-t border-zinc-800 pt-3">
        <textarea
          ref={composerRef}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              e.currentTarget.form?.requestSubmit();
            }
          }}
          rows={1}
          maxLength={MESSAGE_MAX_LENGTH}
          placeholder={`Message ${character.displayName}…`}
          disabled={sending}
          className="max-h-[50dvh] min-h-11 flex-1 resize-none overflow-y-auto rounded-xl border border-zinc-700 bg-zinc-900 px-3.5 py-2.5 text-sm text-zinc-100 placeholder-zinc-500 outline-none focus:border-rose-500 disabled:opacity-60"
        />
        <button
          type="submit"
          disabled={sending || draft.trim().length === 0}
          aria-label="Send message"
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-rose-600 text-lg text-white transition-colors hover:bg-rose-500 disabled:cursor-not-allowed disabled:opacity-40"
        >
          ➤
        </button>
      </form>
    </section>
  );
}
