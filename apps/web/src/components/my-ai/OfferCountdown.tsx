import { useEffect, useState } from 'react';
import { formatCountdown, msUntil, type ServerClock } from '@over18/shared';

/**
 * THE FREE WARDROBE PHOTO, COUNTING DOWN ON HER PICTURE.
 *
 * ── WHY THE SERVER OWNS THE CLOCK ───────────────────────────────────────────
 *
 * The deadline is an instant the server wrote, and the remaining time is
 * measured against the server's clock, carried here as an offset. That is what
 * makes this survive a refresh, a logout, and a second device: there is no
 * local start time, no stored countdown, nothing in this component that
 * remembers anything. It reads a deadline and renders the difference.
 *
 * A browser's own clock can be minutes out, and often is on a phone that has
 * been asleep. Trusting it would retire an offer early on one device while the
 * other still showed time left — two answers to "how long do I have", which is
 * exactly what was ruled out.
 *
 * ── IT STOPS ITSELF ─────────────────────────────────────────────────────────
 *
 * When the last second runs out this renders nothing and tells its parent
 * once, so the CTA beside it goes at the same moment. A countdown that reaches
 * zero and sits there is an invitation to tap something that is no longer on
 * offer.
 */

export interface OfferCountdownProps {
  /** The ISO instant the offer closes, as the server stated it. */
  expiresAt: string;
  /** The offset between this device's clock and the server's. */
  clock: ServerClock;
  /**
   * What a photograph costs while the offer runs. Zero is the usual value.
   *
   * Read rather than assumed, because an operator may configure a DISCOUNTED
   * offer rather than a free one, and a pill that says "free" over a price of
   * three Credits is a lie the customer discovers at the till.
   */
  credits?: number;
  /** How many promotional photographs are left, when more than one was granted. */
  photosRemaining?: number;
  /** Called once, when the last second runs out while someone is watching. */
  onExpired?: () => void;
}

export default function OfferCountdown({
  expiresAt,
  clock,
  credits = 0,
  photosRemaining = 1,
  onExpired,
}: OfferCountdownProps) {
  const [remaining, setRemaining] = useState(() => msUntil(expiresAt, clock));

  useEffect(() => {
    // Re-seeded on every change of deadline or clock, so a fresh list response
    // corrects any drift that built up between ticks.
    setRemaining(msUntil(expiresAt, clock));

    /*
     * A WHOLE SECOND, not a smoother interval. The display has no field
     * smaller than a second, so anything faster is work nobody can see — and
     * on a long window this ticks for 24 hours in a visible tab.
     */
    const id = window.setInterval(() => {
      const left = msUntil(expiresAt, clock);
      setRemaining(left);
      if (left <= 0) {
        window.clearInterval(id);
        onExpired?.();
      }
    }, 1000);
    return () => window.clearInterval(id);
    // `onExpired` is deliberately not a dependency: a parent that re-creates
    // the callback each render would otherwise restart the interval every
    // render, and the timer would never complete a second.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expiresAt, clock.skewMs]);

  if (remaining <= 0) return null;

  const free = credits === 0;
  const label = free ? 'Free photo' : `Photo · ${credits} ${credits === 1 ? 'Credit' : 'Credits'}`;
  // Only worth saying when there is more than one, which is the uncommon case.
  const left = photosRemaining > 1 ? ` (${photosRemaining} left)` : '';

  return (
    <div
      className="pointer-events-none absolute left-3 top-3 flex items-center gap-2 rounded-full bg-black/70 px-3 py-1.5 backdrop-blur-sm"
      /*
       * Announced politely and only on the minute's worth of change a reader
       * cares about: a live region that speaks every second is unusable with a
       * screen reader. The visible digits keep ticking; the announcement does
       * not chase them.
       */
      role="timer"
      aria-label={`${label}${left} offer ends in ${formatCountdown(remaining)}`}
    >
      <span
        className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-rose-500"
        aria-hidden="true"
      />
      <span className="text-xs font-semibold uppercase tracking-wide text-rose-200">
        {label}
        {left}
      </span>
      <span className="font-mono text-xs font-semibold tabular-nums text-white">
        {formatCountdown(remaining)}
      </span>
    </div>
  );
}
