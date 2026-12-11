import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  MY_AI_INTRO_OUTFITS,
  MY_AI_OUTFITS,
  formatCountdown,
  msUntil,
  myAiOfferDuration,
} from '@over18/shared';
import type { MyAiCompanion, ServerClock } from '@over18/shared';
import type { MyAiPhotoAttempt } from '../../lib/myAiRender';
import { CheckIcon, ClockIcon, ImageIcon, MoonIcon, SparkleIcon, SunIcon, WavesIcon } from '../icons';

/**
 * ── "SHE IS READY" ──────────────────────────────────────────────────────────
 *
 * Shown once, straight after a companion is made. It has one job beyond
 * delight: tell somebody that a gallery exists and that their first wardrobe
 * photograph is on the house for a while, BEFORE they navigate away and never
 * find either.
 *
 * CLOSING IT COSTS NOTHING. The offer lives on her record, not on this popup,
 * so "Maybe later" leaves the countdown running on her card. That is the whole
 * reason the offer was moved onto the server in the first place.
 *
 * Three outfits, not eight: this is an invitation, and a wall of choices is
 * how an invitation becomes a form. The full wardrobe is one tap further on.
 *
 * ── IT IS A SHEET, NOT A CARD IN THE PAGE ───────────────────────────────────
 *
 * It used to render inline, in the flow, under the hero -- so the moment it
 * exists to mark arrived as another panel to scroll past. It is now the
 * app's bottom sheet (`UnlockSheet`'s shell: backdrop, Esc, click-away,
 * focus returned), because interrupting is the point. The one thing it must
 * not do is interrupt EXPENSIVELY, so the safe action takes focus and every
 * way out is free.
 *
 * ── PICKING IS NOT BUYING; THE BUTTON IS ────────────────────────────────────
 *
 * A tile SELECTS; the button at the bottom STARTS THE RENDER. It no longer
 * hands over to the wardrobe with the outfit preselected -- the point of the
 * sheet is that making another photograph of her is one tap, and a tap that
 * only opens a second screen asking the same question is not that.
 *
 * What makes a one-tap render honest is that the sheet says what it will do
 * before it is pressed: the outfit is visibly chosen, and THE PRICE IS ON THE
 * BUTTON. See below -- that part is not decoration.
 *
 * It also fixes a real bug: the button used to send `MY_AI_INTRO_OUTFITS[0]`
 * whatever had been tapped, so choosing "Summer dress" and pressing it
 * produced a bikini.
 *
 * ── NOBODY FINDS OUT WHAT A PHOTOGRAPH COSTS BY BEING REFUSED ONE ───────────
 *
 * The moment this button spends money rather than opening a picker, it
 * inherits the rule the wardrobe has always kept. Every number on it is read
 * from data an operator configured and the server will actually charge:
 *
 *   her offer is open   -> the PROMOTIONAL price from her own grant, which is
 *                          usually but not always zero, and how many it covers
 *   no offer            -> the ordinary `my_ai_photo` price, and the balance
 *   nothing is priced   -> unavailable, said plainly. NEVER free: that is the
 *                          October chat outage in miniature
 *   not enough Credits  -> the store, instead of a button the server refuses
 *
 * The offer's LENGTH is configured too (`welcome_wardrobe.durationMinutes`).
 * It travels ON her grant, so the sentence about it is read rather than
 * inferred, and the clock beside it runs to her grant's own expiry -- see
 * `offerWindowLabel`.
 *
 * ── ONE RENDER, HOWEVER MANY TIMES IT IS PRESSED ────────────────────────────
 *
 * Three guards, because this is the tap that costs money and an impatient
 * double-tap on a slow connection is the ordinary case, not the exotic one:
 *
 *   a ref, checked before anything is sent, so two taps in one tick cannot
 *   both start a request -- `submitting` state is a render behind
 *
 *   the page's own in-flight guard, which covers the wardrobe and the composer
 *   as well as this sheet
 *
 *   the server, which refuses a second render per ACCOUNT with 409
 *   `already_generating` before it charges anything at all
 *
 * A refusal is shown HERE rather than in the page behind the backdrop, which
 * nobody can read.
 */

/** Her setting, as an icon. A garment is unreadable at this size; a mood is not. */
const OUTFIT_ICONS: Record<string, typeof WavesIcon> = {
  bikini: WavesIcon,
  nightdress: MoonIcon,
  summerdress: SunIcon,
};

export default function IntroOfferPopup({
  companion,
  clock,
  balance,
  renderInProgress,
  busy,
  onPick,
  onDismiss,
}: {
  companion: MyAiCompanion;
  /**
   * The server's clock, which owns the deadline.
   *
   * It is read on a one-second tick rather than taken as a number from the
   * page: a `msLeft` prop is only as live as its parent's last render, and
   * this one sat frozen at whatever it was when the sheet opened. The rule is
   * the same one `OfferCountdown` follows -- the deadline is the server's
   * instant, the remaining time is measured against the server's clock, and
   * nothing here remembers a start time.
   *
   * Measured to her grant's expiry, exactly. This screen states the duration
   * AND counts it down in the same breath, and the two agree because both now
   * come from the grant: the sentence from the minutes it recorded, the clock
   * from the instant it ends. Nothing is derived from the other.
   */
  clock: ServerClock | null;
  /** Spendable Credits, or null while unknown. Only matters off-offer. */
  balance: number | null;
  /**
   * A PROVIDER RENDER IS ALREADY RUNNING FOR THIS ACCOUNT.
   *
   * Her opening portrait, almost always: the sheet can open during the minute
   * it takes, and that render is not a row in her gallery, so nothing else
   * here would know about it. This button renders on the spot now, so without
   * this it would start a second concurrent render -- two provider bills, and
   * the 409 the wardrobe screen was careful never to walk into.
   */
  renderInProgress: boolean;
  busy: boolean;
  /**
   * Start the render. Resolves when the server has accepted it or refused it;
   * on acceptance the page closes this sheet, so there is nothing to do here.
   */
  onPick: (outfit: string) => Promise<MyAiPhotoAttempt>;
  onDismiss: () => void;
}) {
  const [selected, setSelected] = useState<string>(MY_AI_INTRO_OUTFITS[0]);
  const [submitting, setSubmitting] = useState(false);
  const [failure, setFailure] = useState<{ message: string; needsCredits: boolean } | null>(null);
  /** Checked before anything is sent: `submitting` is one render too late. */
  const inFlight = useRef(false);
  const dismissRef = useRef<HTMLButtonElement>(null);
  const restoreTo = useRef<Element | null>(null);

  const deadline = companion.offer?.expiresAt ?? null;
  const [msLeft, setMsLeft] = useState<number | null>(() =>
    deadline && clock ? msUntil(deadline, clock) : null,
  );

  useEffect(() => {
    if (!deadline || !clock) {
      setMsLeft(null);
      return;
    }
    // Re-seeded on every change of deadline or clock, so a fresh response
    // corrects any drift that built up between ticks.
    setMsLeft(msUntil(deadline, clock));
    const id = window.setInterval(() => {
      const left = msUntil(deadline, clock);
      setMsLeft(left);
      if (left <= 0) window.clearInterval(id);
    }, 1000);
    return () => window.clearInterval(id);
  }, [deadline, clock]);

  useEffect(() => {
    restoreTo.current = document.activeElement;
    // The free action takes focus, as in the Credits sheet.
    dismissRef.current?.focus();
    return () => {
      if (restoreTo.current instanceof HTMLElement) restoreTo.current.focus();
    };
  }, []);

  /*
   * LOCKED ONLY WHILE A REQUEST IS ACTUALLY IN FLIGHT. Every exit is free the
   * rest of the time, and a render already accepted has closed this sheet by
   * then anyway -- so this never traps anybody for longer than one request.
   */
  const locked = busy || submitting;

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !locked) onDismiss();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [locked, onDismiss]);

  const offerOpen = msLeft !== null && msLeft > 0 && companion.offer !== null;
  /*
   * THE PRICE THE SERVER WILL CHARGE, chosen the same way `OutfitPicker`
   * chooses it: her grant inside the window, the live ruleset outside it.
   * Null is not zero -- see the header.
   */
  const price = offerOpen ? companion.offer!.creditCost : companion.photoCredits;
  const unpriced = price === null;
  const free = !unpriced && price === 0;
  const short = !unpriced && price > 0 && balance !== null && balance < price;
  const remaining = offerOpen ? companion.offer!.photosRemaining : 0;

  /**
   * How long the offer RUNS, read off her grant rather than inferred from it.
   * An operator can change it to ninety minutes or three days and this
   * sentence follows with no deploy. Empty only if a grant somehow carries a
   * nonsense duration, in which case the sentence is omitted and the clock
   * still runs -- the countdown never depends on this number.
   */
  const runsFor = companion.offer !== null ? myAiOfferDuration(companion.offer.durationMinutes) : '';

  const tiles = MY_AI_INTRO_OUTFITS.map((id) => MY_AI_OUTFITS.find((o) => o.id === id)).filter(
    (o): o is (typeof MY_AI_OUTFITS)[number] => o !== undefined,
  );

  const headline = free
    ? remaining > 1
      ? `Your next ${remaining} photos are FREE`
      : 'Your first new photo is FREE'
    : remaining > 1
      ? `Your next ${remaining} photos are ${price} Credits each`
      : `Your first new photo is ${price} ${price === 1 ? 'Credit' : 'Credits'}`;

  /*
   * The two reasons a render cannot start yet are kept apart, because they are
   * different facts and a customer can tell: she is not saved at the provider
   * yet, or something is already being drawn.
   */
  const ready = companion.canAddPhotos && !renderInProgress;

  const cta = !companion.canAddPhotos
    ? 'Finishing her off…'
    : renderInProgress
      ? 'Her first photo is on its way…'
      : unpriced
        ? 'Photos are unavailable'
        : submitting
          ? 'Starting…'
          : free
            ? 'Create free photo'
            : `Create photo · ${price} ${price === 1 ? 'Credit' : 'Credits'}`;

  const submit = async () => {
    /* Two taps in one tick cannot both reach the server. */
    if (inFlight.current) return;
    inFlight.current = true;
    setSubmitting(true);
    setFailure(null);
    try {
      const result = await onPick(selected);
      /*
       * `message: null` is the page's own guard reporting a duplicate tap.
       * Nothing was sent and nothing charged, so there is nothing to say --
       * showing an error there would blame the customer for our own brake.
       */
      if (!result.ok && result.message !== null) {
        setFailure({ message: result.message, needsCredits: result.needsCredits });
      }
    } finally {
      inFlight.current = false;
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="my-ai-intro-title"
      data-testid="my-ai-intro-offer"
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/80 p-0 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={() => {
        if (!locked) onDismiss();
      }}
    >
      <div
        /*
         * It scrolls rather than clips. Measured at 589px tall, which clears a
         * 640px phone by 52px and overflows a 568px one -- and a sheet whose
         * only two ways out are below the fold is a trap, not an invitation.
         */
        className="relative max-h-[92dvh] w-full max-w-md overflow-y-auto rounded-t-3xl border border-zinc-800 bg-gradient-to-b from-zinc-900 to-zinc-950 px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-3 sm:rounded-3xl"
        onClick={(event) => event.stopPropagation()}
      >
        {/* The grabber: this reads as a sheet before a word of it is read. */}
        <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-zinc-700" aria-hidden="true" />

        <button
          type="button"
          onClick={onDismiss}
          disabled={locked}
          aria-label="Close"
          className="absolute right-4 top-5 rounded-full p-1 text-zinc-500 transition-colors hover:text-zinc-200 disabled:opacity-40"
        >
          <svg width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden="true">
            <path d="M6 6l12 12M18 6 6 18" />
          </svg>
        </button>

        <h3 id="my-ai-intro-title" className="pr-8 text-2xl font-bold text-white">
          {companion.name} is ready!
        </h3>
        <p className="mt-1.5 text-sm leading-relaxed text-zinc-400">
          Give her a new look and start building your personal photo collection.
        </p>

        {offerOpen ? (
          <div className="mt-4">
            <p className="flex items-center gap-1.5 text-sm font-semibold text-rose-300">
              <SparkleIcon className="h-4 w-4 shrink-0" />
              {headline}
            </p>
            <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-zinc-500">
              {runsFor !== '' && <span>Available for {runsFor}</span>}
              <span className="inline-flex items-center gap-1 rounded-full bg-zinc-800 px-2 py-0.5 text-zinc-300">
                <ClockIcon className="h-3 w-3 shrink-0" />
                <span role="timer" aria-label="Time left on your offer" className="font-mono tabular-nums">
                  {formatCountdown(msLeft!)}
                </span>
                <span>left</span>
              </span>
            </p>
          </div>
        ) : unpriced ? (
          /* Nothing prices a photograph here. Said, rather than discovered. */
          <p className="mt-4 text-sm text-zinc-400">New photos are not available right now.</p>
        ) : (
          <p className="mt-4 text-sm text-zinc-300">
            A new photo is{' '}
            <span className="font-semibold text-white">
              {price} {price === 1 ? 'Credit' : 'Credits'}
            </span>
            {balance !== null && <span className="text-zinc-500"> · your balance: {balance}</span>}
          </p>
        )}

        <div role="radiogroup" aria-label="Outfit" className="mt-4 grid grid-cols-3 gap-2.5">
          {tiles.map((o) => {
            const Icon = OUTFIT_ICONS[o.id] ?? SparkleIcon;
            const picked = o.id === selected;
            return (
              <button
                key={o.id}
                type="button"
                role="radio"
                aria-checked={picked}
                onClick={() => setSelected(o.id)}
                disabled={locked || !ready}
                className={`relative flex flex-col items-center gap-2 rounded-2xl border px-2 py-4 text-center transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                  picked
                    ? 'border-rose-500 bg-rose-950/30'
                    : 'border-zinc-700 bg-zinc-900/40 hover:border-zinc-600'
                }`}
              >
                {picked && (
                  <span className="absolute right-1.5 top-1.5 flex h-4 w-4 items-center justify-center rounded-full bg-rose-500 text-white">
                    <CheckIcon className="h-2.5 w-2.5" strokeWidth={3} />
                  </span>
                )}
                <Icon className={`h-7 w-7 ${picked ? 'text-rose-300' : 'text-zinc-400'}`} />
                <span className="block text-sm font-medium leading-tight text-zinc-100">{o.label}</span>
                <span className="block text-xs leading-tight text-zinc-500">{o.setting}</span>
              </button>
            );
          })}
        </div>

        <div className="mt-4 rounded-2xl border border-zinc-800 bg-zinc-950/60 px-3.5 py-3">
          <p className="flex items-center gap-2 text-sm font-semibold text-zinc-200">
            <ImageIcon className="h-4 w-4 shrink-0 text-zinc-400" />
            Your personal gallery
          </p>
          <p className="mt-1 text-xs leading-relaxed text-zinc-400">
            All photos are saved automatically. Create, view or delete them anytime.
          </p>
          <p className="mt-1.5 text-xs text-rose-300/80">My AI → {companion.name} → Gallery</p>
        </div>

        {/*
          * THE REFUSAL GOES HERE, not in the page behind the backdrop.
          * Short of Credits is the one that has a useful next step rather than
          * a retry, so it carries the way to the store.
          */}
        {failure && (
          <p
            role="alert"
            className="mt-4 rounded-xl border border-rose-900 bg-rose-950/40 px-3 py-2 text-xs leading-relaxed text-rose-200"
          >
            {failure.message}
            {failure.needsCredits && (
              <>
                {' '}
                <Link to="/credits" className="font-semibold text-rose-100 underline underline-offset-2">
                  Get Credits
                </Link>
              </>
            )}
          </p>
        )}

        {short ? (
          /* A button the server would refuse is worse than no button. */
          <Link
            to="/credits"
            className="mt-5 block w-full rounded-2xl bg-rose-600 px-4 py-3.5 text-center text-base font-semibold text-white transition-colors hover:bg-rose-500"
          >
            Get Credits
          </Link>
        ) : (
          <button
            type="button"
            onClick={submit}
            disabled={locked || unpriced || !ready}
            className="mt-5 w-full rounded-2xl bg-rose-600 px-4 py-3.5 text-base font-semibold text-white transition-colors hover:bg-rose-500 disabled:cursor-not-allowed disabled:bg-zinc-800 disabled:text-zinc-500"
          >
            {cta}
          </button>
        )}

        <button
          ref={dismissRef}
          type="button"
          onClick={onDismiss}
          disabled={locked}
          className="mt-1 w-full rounded-xl px-4 py-3 text-sm font-medium text-zinc-400 transition-colors hover:text-zinc-200 disabled:opacity-40"
        >
          Maybe later
        </button>
      </div>
    </div>
  );
}
