import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  MY_AI_MESSAGE_MAX_LENGTH,
  type MyAiCompanion,
  type MyAiMessage,
  type MyAiPhoto,
} from '@over18/shared';
import { ApiRequestError, myAiApi } from '../lib/api';
import { absoluteMediaUrl } from '../lib/media';
import { ChevronLeftIcon } from '../components/icons';
import PhotoReadyToast from '../components/my-ai/PhotoReadyToast';
import { landedPhoto, stopWatchingRender, watchedRender } from '../lib/myAiRender';

/* The gallery's cadence, because it is the same wait being watched. */
const POLL_INTERVAL_MS = 3_000;
const POLL_MAX_ATTEMPTS = 100;

/** Still being drawn, and therefore still worth asking about. */
const outstanding = (photo: MyAiPhoto) => photo.status === 'generating';

/**
 * Talking to a companion you made.
 *
 * ── SHE IS THE THREAD ───────────────────────────────────────────────────────
 *
 * There is no conversation id in this screen, because there is none in the
 * API: a companion belongs to exactly one account, so her id IS the
 * conversation. One fewer thing to own, and one fewer place for ownership to
 * be got wrong.
 *
 * ── SENDING IS SYNCHRONOUS ──────────────────────────────────────────────────
 *
 * Unlike making a picture, a reply comes back in a second or two, so the
 * request returns both messages and there is nothing to poll. What the screen
 * does do is show the sent message IMMEDIATELY, before the server confirms
 * it: a chat that swallows your words for two seconds feels broken, and the
 * only thing at risk is a line that gets replaced by the real one moments
 * later.
 */
export default function MyAiChatPage() {
  const { id = '' } = useParams();

  const [companion, setCompanion] = useState<MyAiCompanion | null>(null);
  const [messages, setMessages] = useState<MyAiMessage[] | null>(null);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);

  /*
   * ── SHE IS BEING PHOTOGRAPHED WHILE YOU TALK TO HER ─────────────────────
   *
   * Commissioning a photograph takes about a minute, and the screen that
   * takes the order says to carry on chatting meanwhile. Somebody who takes
   * that advice is HERE when it lands, so this is where they have to be told
   * -- otherwise the one piece of advice the product gives is the one that
   * loses them the news.
   */
  const [photos, setPhotos] = useState<MyAiPhoto[] | null>(null);
  const [arrived, setArrived] = useState<MyAiPhoto | null>(null);

  const navigate = useNavigate();

  const live = useRef(true);
  const bottom = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  useEffect(() => {
    Promise.all([myAiApi.get(id), myAiApi.messages(id), myAiApi.photos(id)])
      .then(([her, thread, gallery]) => {
        if (!live.current) return;
        setCompanion(her.companion);
        setMessages(thread.messages);
        /*
         * Set, never announced. A photograph that was already finished before
         * this screen opened is not news, and a toast about it would be a
         * notification for something its owner has very likely already seen.
         */
        setPhotos(gallery.photos);
      })
      .catch((err) => {
        if (!live.current) return;
        if (err instanceof ApiRequestError && (err.status === 404 || err.status === 401)) {
          setMissing(true);
        } else {
          setNotice('We could not open this conversation.');
        }
      });
  }, [id]);

  /* The newest line is the one being read; keep it in view. */
  useEffect(() => {
    bottom.current?.scrollIntoView({ block: 'end' });
  }, [messages, sending]);

  /*
   * Her record is reloaded along with her gallery because her OWN portrait is
   * not a row in `photos` -- it lands on her, and it is the one most often
   * still running while this screen is open.
   */
  const refresh = useCallback(async () => {
    const [her, gallery] = await Promise.all([myAiApi.get(id), myAiApi.photos(id)]);
    if (!live.current) return;
    setCompanion(her.companion);
    setPhotos((before) => {
      /*
       * ONE RULE, SHARED WITH HER PAGE AND THE SHELL'S WATCHER. Compared
       * against what was on screen a moment ago rather than against a
       * timestamp: a poll is the only thing that can turn 'generating' into
       * 'ready', so it is the one place the change can be noticed without
       * guessing at clocks. See `landedPhoto` -- three screens announcing a
       * photograph is three chances to disagree about what "it landed" means.
       */
      const landed = landedPhoto(before, gallery.photos);
      if (landed) setArrived(landed);
      return gallery.photos;
    });

    /*
     * ── THIS SCREEN HAS TOLD THEM, SO NOTHING ELSE MAY ──────────────────────
     *
     * The shell's watcher covers the screens that cannot say it themselves --
     * Home, the lobby, the store. It stands down while the customer is on one
     * of HER screens, but standing down is not enough on its own: a render
     * that landed here and was announced here would be announced a second
     * time the moment they wandered off, because the watcher would pick the
     * slot up and find a photograph that is ready. So whoever announces it
     * releases it. Her own page does exactly the same.
     */
    const watching = watchedRender();
    if (watching !== null && watching.companionId === id) {
      const mine = gallery.photos.find((photo) => photo.id === watching.photoId);
      if (mine === undefined || mine.status !== 'generating') stopWatchingRender(id);
    }
  }, [id]);

  /* Bounded on purpose: an unbounded poll is a tab that heats a phone. */
  useEffect(() => {
    const stillGoing =
      companion?.portraitStatus === 'pending' || (photos?.some(outstanding) ?? false);
    if (!stillGoing) return;

    let attempts = 0;
    let timer = 0;
    const tick = async () => {
      if (!live.current) return;
      attempts += 1;
      try {
        await refresh();
      } catch {
        // A blip between polls is not a failure; the attempt cap ends it.
      }
      if (attempts < POLL_MAX_ATTEMPTS && live.current) {
        timer = window.setTimeout(tick, POLL_INTERVAL_MS);
      }
    };
    timer = window.setTimeout(tick, POLL_INTERVAL_MS);
    return () => window.clearTimeout(timer);
  }, [refresh, companion?.portraitStatus, photos]);

  const send = async () => {
    const body = draft.trim();
    if (!body || sending) return;

    /*
     * Shown before the server has it. The id is a placeholder and is replaced
     * by the real row when the reply lands — nothing reads it in between.
     */
    const pending: MyAiMessage = {
      id: `pending-${Date.now()}`,
      sender: 'user',
      body,
      createdAt: new Date().toISOString(),
    };
    setMessages((prev) => [...(prev ?? []), pending]);
    setDraft('');
    setSending(true);
    setNotice(null);

    try {
      const { messages: pair } = await myAiApi.say(id, body);
      if (!live.current) return;
      setMessages((prev) => [...(prev ?? []).filter((m) => m.id !== pending.id), ...pair]);
    } catch (err) {
      if (!live.current) return;
      // Take the unsent line back out and give the words back, rather than
      // leaving something on screen that she never received.
      setMessages((prev) => (prev ?? []).filter((m) => m.id !== pending.id));
      setDraft(body);
      setNotice(
        err instanceof ApiRequestError ? err.message : 'She could not answer just now.',
      );
    } finally {
      if (live.current) setSending(false);
    }
  };

  if (missing) {
    return (
      <section className="flex flex-col items-center gap-4 py-16 text-center">
        <p className="text-sm text-zinc-400">She is not here.</p>
        <Link to="/my-ai" className="rounded-xl bg-rose-600 px-5 py-2.5 text-sm font-semibold text-white">
          Back to My AI
        </Link>
      </section>
    );
  }

  if (!companion || !messages) {
    return <div className="py-16 text-center text-sm text-zinc-500">Loading…</div>;
  }

  /*
   * Her portrait counts. It is a photograph of her being made like any other,
   * and on a newly created companion it is usually the one in flight while
   * her owner is here saying hello.
   */
  const making =
    companion.portraitStatus === 'pending' || (photos?.some(outstanding) ?? false);

  return (
    /* pb-28 reserves the composer's height so the last line can be scrolled
       clear of it rather than sitting underneath. */
    <section className="flex flex-col gap-4 pb-28">
      <div className="flex items-center gap-3">
        <Link
          to={`/my-ai/${id}`}
          aria-label={`Back to ${companion.name}`}
          className="text-zinc-400 transition-colors hover:text-zinc-200"
        >
          <ChevronLeftIcon className="h-5 w-5" />
        </Link>
        {companion.imageUrl ? (
          <img
            src={absoluteMediaUrl(companion.imageUrl)}
            alt=""
            className="h-10 w-10 rounded-full object-cover"
          />
        ) : (
          <span className="h-10 w-10 rounded-full bg-zinc-800" />
        )}
        <div>
          <p className="text-base font-semibold text-white">{companion.name}</p>
          <p className="text-xs text-zinc-500">Only you can see this</p>
        </div>
      </div>

      {notice && (
        <p
          role="alert"
          className="rounded-lg border border-rose-900 bg-rose-950/40 px-3 py-2 text-sm text-rose-200"
        >
          {notice}
        </p>
      )}

      {messages.length === 0 && !sending && (
        <p className="py-10 text-center text-sm text-zinc-500">
          Say hello to {companion.name}.
        </p>
      )}

      <div className="flex flex-col gap-3">
        {messages.map((message) => (
          <div
            key={message.id}
            className={message.sender === 'user' ? 'flex justify-end' : 'flex justify-start'}
          >
            <p
              className={`max-w-[80%] whitespace-pre-wrap rounded-2xl px-4 py-2.5 text-sm leading-relaxed ${
                message.sender === 'user'
                  ? 'rounded-br-md bg-rose-600 text-white'
                  : 'rounded-bl-md bg-zinc-800 text-zinc-100'
              }`}
            >
              {message.body}
            </p>
          </div>
        ))}

        {sending && (
          <div className="flex justify-start">
            <span className="flex items-center gap-1 rounded-2xl rounded-bl-md bg-zinc-800 px-4 py-3">
              {[0, 150, 300].map((delay) => (
                <span
                  key={delay}
                  style={{ animationDelay: `${delay}ms` }}
                  className="h-1.5 w-1.5 rounded-full bg-zinc-500 motion-safe:animate-bounce"
                />
              ))}
            </span>
          </div>
        )}
        <div ref={bottom} />
      </div>

      <div className="fixed inset-x-0 bottom-[calc(3.5rem+env(safe-area-inset-bottom))] z-20 mx-auto w-full max-w-lg lg:bottom-0">
        {making && (
          /*
           * NO PERCENTAGE AND NO ESTIMATE. Neither is known, and a bar that
           * invents one is a bar that will be wrong in front of somebody.
           */
          <p
            role="status"
            className="flex items-center gap-2 border-t border-zinc-800 bg-zinc-950/95 px-4 pt-2 text-xs text-zinc-400 backdrop-blur"
          >
            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-rose-500 motion-safe:animate-pulse" />
            A new photo of {companion.name} is being made. Carry on — we&apos;ll tell you.
          </p>
        )}
        <div
          className={`flex items-end gap-2 bg-zinc-950/95 px-4 py-3 backdrop-blur ${
            making ? '' : 'border-t border-zinc-800'
          }`}
        >
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value.slice(0, MY_AI_MESSAGE_MAX_LENGTH))}
            onKeyDown={(e) => {
              // Enter sends; Shift+Enter is a new line. On a phone the button
              // is what gets used, and the key handler costs nothing there.
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void send();
              }
            }}
            rows={1}
            placeholder={`Message ${companion.name}`}
            aria-label={`Message ${companion.name}`}
            /* text-base: under 16px and iOS zooms the page in on focus. */
            className="max-h-32 min-h-[2.75rem] flex-1 resize-none rounded-2xl border border-zinc-700 bg-zinc-900 px-4 py-2.5 text-base text-white placeholder-zinc-600 outline-none focus:border-rose-500"
          />
          <button
            type="button"
            onClick={send}
            disabled={!draft.trim() || sending}
            className="rounded-2xl bg-rose-600 px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-rose-500 disabled:cursor-not-allowed disabled:bg-zinc-800 disabled:text-zinc-500"
          >
            Send
          </button>
        </div>
      </div>

      {arrived && (
        <PhotoReadyToast
          photo={arrived}
          name={companion.name}
          /* Her own page is where the gallery lives; this screen has no viewer. */
          onView={() => {
            setArrived(null);
            navigate(`/my-ai/${id}`);
          }}
          onDismiss={() => setArrived(null)}
        />
      )}
    </section>
  );
}
