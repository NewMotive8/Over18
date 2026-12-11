import { useState } from 'react';
import { Link } from 'react-router-dom';
import { MY_AI_OUTFITS, formatCountdown } from '@over18/shared';
import type { MyAiCompanion } from '@over18/shared';

/**
 * ── THE WARDROBE, WITH THE PRICE ON IT ──────────────────────────────────────
 *
 * The one rule this screen exists to keep: NOBODY FINDS OUT WHAT A PHOTOGRAPH
 * COSTS BY BEING REFUSED ONE. The price, the balance and the offer are all on
 * the button before it is pressed.
 *
 * Three states, and they are driven by data rather than by a flag the caller
 * sets, so they cannot disagree with what the server will actually charge:
 *
 *   her offer is open   -> the promotional price (often zero), and a countdown
 *   no offer            -> the ordinary price, and the balance
 *   not enough Credits  -> the same, plus a way to the store, button disabled
 *
 * If the offer runs out while this is open, `msLeft` reaches zero and it
 * becomes the paid state with no reload -- which is the honest thing, because
 * the server would charge by then too.
 */
export default function OutfitPicker({
  companion,
  balance,
  msLeft,
  busy,
  initialOutfit,
  onCancel,
  onCreate,
}: {
  companion: MyAiCompanion;
  /** The outfit tapped in the invitation, if the picker was opened from it. */
  initialOutfit?: string | null;
  /** Spendable Credits, or null while unknown. */
  balance: number | null;
  /** Milliseconds left on her offer, or null when she has none. */
  msLeft: number | null;
  busy: boolean;
  onCancel: () => void;
  onCreate: (outfit: string) => void;
}) {
  /*
   * Opened from the invitation, it opens ON THE OUTFIT THAT WAS TAPPED.
   * Landing on a different garment from the one somebody just chose is how an
   * offer gets spent on a photograph nobody asked for.
   */
  const [outfit, setOutfit] = useState<string>(
    initialOutfit && MY_AI_OUTFITS.some((o) => o.id === initialOutfit)
      ? initialOutfit
      : MY_AI_OUTFITS[0].id,
  );
  const chosen = MY_AI_OUTFITS.find((o) => o.id === outfit) ?? MY_AI_OUTFITS[0];

  const offerOpen = msLeft !== null && msLeft > 0 && companion.offer !== null;
  const price = offerOpen ? companion.offer!.creditCost : companion.photoCredits;

  /*
   * Unknown price is NOT free. Nothing prices a photograph in this
   * environment, so the server would refuse -- say so rather than offer a
   * button that cannot work.
   */
  const unpriced = price === null;
  const short = !unpriced && price > 0 && balance !== null && balance < price;

  const label = unpriced
    ? 'Photos are unavailable'
    : price === 0
      ? 'Create free photo'
      : `Generate photo · ${price} ${price === 1 ? 'Credit' : 'Credits'}`;

  return (
    <div className="flex flex-col gap-4 rounded-2xl border border-zinc-800 bg-zinc-900/60 p-4">
      <div>
        <h3 className="text-base font-semibold text-white">New photo for {companion.name}</h3>
        <p className="text-sm text-zinc-400">Pick an outfit. The setting is chosen for you.</p>
      </div>

      <div role="radiogroup" aria-label="Outfit" className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {MY_AI_OUTFITS.map((o) => {
          const selected = o.id === outfit;
          return (
            <button
              key={o.id}
              type="button"
              role="radio"
              aria-checked={selected}
              onClick={() => setOutfit(o.id)}
              className={`rounded-xl border px-3 py-3 text-left transition-colors ${
                selected
                  ? 'border-rose-500 bg-rose-950/30'
                  : 'border-zinc-700 bg-zinc-900/40 hover:border-zinc-600'
              }`}
            >
              <span className="block text-sm font-medium text-zinc-100">{o.label}</span>
              <span className="block text-xs text-zinc-500">{o.setting}</span>
            </button>
          );
        })}
      </div>

      <div className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-3 text-sm">
        <p className="text-zinc-300">
          Selected: <span className="font-medium text-white">{chosen.label}</span> · {chosen.setting}
        </p>

        {offerOpen ? (
          <p className="mt-1 text-xs text-rose-300">
            {price === 0 ? 'Free wardrobe photo' : `Offer price: ${price} Credits`} · ends in{' '}
            <span className="font-mono tabular-nums">{formatCountdown(msLeft!)}</span>
          </p>
        ) : unpriced ? (
          <p className="mt-1 text-xs text-zinc-500">No price is set for photos just now.</p>
        ) : (
          <p className="mt-1 text-xs text-zinc-500">
            Price: {price} {price === 1 ? 'Credit' : 'Credits'}
            {balance !== null && <> · your balance: {balance}</>}
          </p>
        )}

        {short && (
          <div className="mt-2 rounded-lg border border-rose-900 bg-rose-950/40 px-3 py-2">
            <p className="text-xs font-semibold text-rose-200">Not enough Credits</p>
            <p className="text-xs text-rose-300/90">
              This photo costs {price} Credits. Your balance is {balance}.
            </p>
          </div>
        )}
      </div>

      <div className="flex gap-2">
        <button
          type="button"
          onClick={onCancel}
          className="rounded-xl border border-zinc-700 px-4 py-2.5 text-sm font-semibold text-zinc-300"
        >
          Cancel
        </button>
        {short ? (
          <Link
            to="/credits"
            className="flex-1 rounded-xl bg-rose-600 px-4 py-2.5 text-center text-sm font-semibold text-white"
          >
            Get Credits
          </Link>
        ) : (
          <button
            type="button"
            onClick={() => onCreate(outfit)}
            disabled={busy || unpriced || !companion.canAddPhotos}
            className="flex-1 rounded-xl bg-rose-600 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-rose-500 disabled:cursor-not-allowed disabled:bg-zinc-800 disabled:text-zinc-500"
          >
            {busy ? 'Starting…' : label}
          </button>
        )}
      </div>
    </div>
  );
}
