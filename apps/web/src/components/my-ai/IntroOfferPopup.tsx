import { MY_AI_INTRO_OUTFITS, MY_AI_OUTFITS, formatCountdown, myAiOfferDuration } from '@over18/shared';
import type { MyAiCompanion } from '@over18/shared';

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
 */
export default function IntroOfferPopup({
  companion,
  msLeft,
  busy,
  onPick,
  onDismiss,
}: {
  companion: MyAiCompanion;
  /** Milliseconds left on her offer, or null when she has none. */
  msLeft: number | null;
  busy: boolean;
  onPick: (outfit: string) => void;
  onDismiss: () => void;
}) {
  const offerOpen = msLeft !== null && msLeft > 0 && companion.offer !== null;
  const free = offerOpen && companion.offer!.creditCost === 0;

  /*
   * How long the offer RUNS, read from her grant -- not worked out from it.
   *
   * This used to subtract her creation time from the deadline and round to the
   * nearest hour. That is not the duration: the grant is stamped when her
   * render finishes, so the difference also carried however long the provider
   * took, and the rounding hid it. It also turned a 90-minute window into
   * "2 hours" and floored anything under half an hour to "1 hour" -- a
   * promise the offer did not make.
   *
   * The server now stores the configured duration and reports it, so this is
   * the operator's own number, said exactly. An operator can change it to
   * ninety minutes or three days and this sentence follows without a deploy.
   */
  const window =
    companion.offer !== null ? myAiOfferDuration(companion.offer.durationMinutes) : null;

  const tiles = MY_AI_INTRO_OUTFITS.map((id) => MY_AI_OUTFITS.find((o) => o.id === id)).filter(
    (o): o is (typeof MY_AI_OUTFITS)[number] => o !== undefined,
  );

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="my-ai-intro-title"
      className="flex flex-col gap-4 rounded-2xl border border-rose-900/60 bg-zinc-900 p-4"
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 id="my-ai-intro-title" className="text-lg font-semibold text-white">
            {companion.name} is ready!
          </h3>
          <p className="text-sm text-zinc-400">
            Give her a new look and start building your personal photo collection.
          </p>
        </div>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Close"
          className="rounded-full bg-white/10 px-2.5 py-1 text-sm text-zinc-300 transition-colors hover:bg-white/20"
        >
          ×
        </button>
      </div>

      {offerOpen && (
        <div className="rounded-xl border border-rose-800/60 bg-rose-950/30 px-3 py-2 text-center">
          <p className="text-sm font-semibold text-rose-200">
            {free ? 'Your first new photo is FREE' : `Your first new photo is ${companion.offer!.creditCost} Credits`}
          </p>
          <p className="text-xs text-rose-300/90">
            {window && <>Available for {window} · </>}
            <span role="timer" aria-label="Time left on your offer" className="font-mono tabular-nums">
              {formatCountdown(msLeft!)}
            </span>{' '}
            left
          </p>
        </div>
      )}

      <div className="grid grid-cols-3 gap-2">
        {tiles.map((o) => (
          <button
            key={o.id}
            type="button"
            onClick={() => onPick(o.id)}
            disabled={busy || !companion.canAddPhotos}
            className="rounded-xl border border-zinc-700 px-2 py-3 text-center transition-colors hover:border-rose-600 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <span className="block text-sm font-medium text-zinc-100">{o.label}</span>
            <span className="block text-xs text-zinc-500">{o.setting}</span>
          </button>
        ))}
      </div>

      <div className="rounded-xl border border-zinc-800 bg-zinc-950/60 px-3 py-2">
        <p className="text-sm font-semibold text-zinc-200">Your personal gallery</p>
        <p className="text-xs text-zinc-400">
          All photos are saved automatically. Create, view or delete them anytime.
        </p>
        <p className="mt-1 text-xs text-zinc-600">My AI → {companion.name} → Gallery</p>
      </div>

      <div className="flex gap-2">
        <button
          type="button"
          onClick={onDismiss}
          className="rounded-xl border border-zinc-700 px-4 py-2.5 text-sm font-semibold text-zinc-300"
        >
          Maybe later
        </button>
        <button
          type="button"
          onClick={() => onPick(MY_AI_INTRO_OUTFITS[0])}
          disabled={busy || !companion.canAddPhotos}
          className="flex-1 rounded-xl bg-rose-600 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-rose-500 disabled:cursor-not-allowed disabled:bg-zinc-800 disabled:text-zinc-500"
        >
          {!companion.canAddPhotos ? 'Finishing her off…' : free ? 'Create free photo' : 'Choose an outfit'}
        </button>
      </div>
    </div>
  );
}
