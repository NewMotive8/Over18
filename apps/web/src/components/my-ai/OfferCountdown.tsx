import { useEffect, useState } from 'react';
import { formatCountdown, offerTimeLeft, type ServerClock } from '@over18/shared';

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
  /**
   * When she was made -- the other end of the window.
   *
   * Needed so the clock can be capped at the duration an operator configured.
   * The offer is stamped when the provider finishes saving her, a little after
   * her row is inserted, so `expiresAt - createdAt` is the configured window
   * plus that lag; left alone, a 24-hour offer counts down from 24:00:41.
   * See `offerTimeLeft`.
   */
  grantedAfter: string;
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
  /**
   * The grid-tile size: the clock, and "FREE" only when it is free.
   *
   * A tile in a two-up grid is about 170px across. The full pill -- dot,
   * "Photo · 20 Credits (2 left)", and a running clock -- is wider than that,
   * so on a tile it either wrapped into three lines over her face or ran off
   * the edge. What survives is what the tile has to convey: that there is a
   * clock on this companion, and how long is left. The terms are on her page,
   * one tap away, where there is room to state them properly.
   */
  compact?: boolean;
}

export default function OfferCountdown({
  expiresAt,
  grantedAfter,
  clock,
  credits = 0,
  photosRemaining = 1,
  onExpired,
  compact = false,
}: OfferCountdownProps) {
  const [remaining, setRemaining] = useState(() => offerTimeLeft(expiresAt, grantedAfter, clock));

  useEffect(() => {
    // Re-seeded on every change of deadline or clock, so a fresh list response
    // corrects any drift that built up between ticks.
    setRemaining(offerTimeLeft(expiresAt, grantedAfter, clock));

    /*
     * A WHOLE SECOND, not a smoother interval. The display has no field
     * smaller than a second, so anything faster is work nobody can see — and
     * on a long window this ticks for 24 hours in a visible tab.
     */
    const id = window.setInterval(() => {
      const left = offerTimeLeft(expiresAt, grantedAfter, clock);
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
  }, [expiresAt, grantedAfter, clock.skewMs]);

  if (remaining <= 0) return null;

  const free = credits === 0;
  const label = free ? 'Free photo' : `Photo · ${credits} ${credits === 1 ? 'Credit' : 'Credits'}`;
  // Only worth saying when there is more than one, which is the uncommon case.
  const left = photosRemaining > 1 ? ` (${photosRemaining} left)` : '';

  return (
    <div
      className={`pointer-events-none absolute flex items-center rounded-full bg-black/70 backdrop-blur-sm ${
        compact ? 'left-2 top-2 gap-1.5 px-2 py-1' : 'left-3 top-3 gap-2 px-3 py-1.5'
      }`}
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
      {/* On a tile the word is worth the pixels only when it says "free". */}
      {(!compact || free) && (
        <span
          className={`font-semibold uppercase tracking-wide text-rose-200 ${
            compact ? 'text-[10px]' : 'text-xs'
          }`}
        >
          {compact ? 'Free' : label}
          {compact ? '' : left}
        </span>
      )}
      <span
        className={`font-mono font-semibold tabular-nums text-white ${
          compact ? 'text-[10px]' : 'text-xs'
        }`}
      >
        {formatCountdown(remaining)}
      </span>
    </div>
  );
}
