import { describe, it, expect } from 'vitest';
import {
  formatCountdown,
  offerOpen,
  msUntil,
  serverClockFrom,
  type MyAiCompanion,
} from '@over18/shared';

/**
 * THE FREE-PHOTO COUNTDOWN.
 *
 * It decides whether a button appears that charges nobody, so every edge here
 * is either money or a broken promise: a timer that runs fast closes an offer
 * early, one that runs slow offers a free photo that the server then charges
 * for, and one that disagrees between two devices breaks the thing that was
 * asked for by name — "persists across sessions, devices and page refreshes".
 */
describe('the free-photo countdown', () => {
  describe('borrowing the server’s clock', () => {
    /*
     * ── IT CAN NEVER PROMISE MORE TIME THAN WAS CONFIGURED ─────────────────
     *
     * The deadline is the instant she was finished plus the window, so the
     * time left is at most the window itself. The thing that could break it
     * is the skew correction: a device far enough behind could, if the
     * correction had the wrong sign, be told its window is longer than the
     * operator ever offered. These pin the ceiling from both directions.
     */
    const WINDOW_MS = 24 * 60 * 60 * 1000;

    for (const [device, driftMs] of [
      ['a device in step with the server', 0],
      ['a device running an hour slow', -60 * 60 * 1000],
      ['a device running an hour fast', 60 * 60 * 1000],
      ['a device whose clock is days out', 5 * 24 * 60 * 60 * 1000],
    ] as const) {
      it(`never shows more than the configured window on ${device}`, () => {
        const serverNow = Date.UTC(2026, 5, 1, 12, 0, 0);
        const madeAt = serverNow;
        const expiresAt = new Date(madeAt + WINDOW_MS).toISOString();

        // The clock is sampled with the device's own drift in play.
        const clock = serverClockFrom(new Date(serverNow).toISOString(), serverNow + driftMs);

        // Read it again at the same instant, and later in the window.
        for (const elapsed of [0, 1, 60_000, WINDOW_MS / 2, WINDOW_MS - 1]) {
          const left = msUntil(expiresAt, clock, serverNow + driftMs + elapsed);
          expect(left).toBeLessThanOrEqual(WINDOW_MS);
          expect(left).toBe(WINDOW_MS - elapsed);
        }
      });
    }

    it('reaches zero at the deadline and never counts upward past it', () => {
      const serverNow = Date.UTC(2026, 5, 1, 12, 0, 0);
      const expiresAt = new Date(serverNow + WINDOW_MS).toISOString();
      const clock = serverClockFrom(new Date(serverNow).toISOString(), serverNow);

      expect(msUntil(expiresAt, clock, serverNow + WINDOW_MS)).toBe(0);
      expect(msUntil(expiresAt, clock, serverNow + WINDOW_MS + 60_000)).toBe(0);
    });

    it('measures against the server, not the device', () => {
      /*
       * THE CASE THIS EXISTS FOR. A phone two minutes fast would otherwise
       * retire the offer two minutes early, and show a different number from
       * the same account's other phone.
       */
      const serverNow = '2026-12-11T12:00:00.000Z';
      const deviceNow = Date.parse('2026-12-11T12:02:00.000Z'); // two minutes fast
      const clock = serverClockFrom(serverNow, deviceNow);
      expect(clock.skewMs).toBe(120_000);

      // An hour of server time left, read on a device that thinks it is later.
      const expires = '2026-12-11T13:00:00.000Z';
      expect(msUntil(expires, clock, deviceNow)).toBe(60 * 60 * 1000);
    });

    it('works on a device running slow, too', () => {
      const clock = serverClockFrom('2026-12-11T12:00:00.000Z', Date.parse('2026-12-11T11:55:00.000Z'));
      expect(clock.skewMs).toBe(-300_000);
      expect(msUntil('2026-12-11T12:30:00.000Z', clock, Date.parse('2026-12-11T11:55:00.000Z'))).toBe(
        30 * 60 * 1000,
      );
    });

    it('falls back to no correction rather than stopping the clock', () => {
      // An older API that sends no `serverTime`, or a garbled one. The
      // countdown must still run — uncorrected is how it behaved before this
      // existed, and is far better than a timer stuck at zero.
      expect(serverClockFrom('', 1_000).skewMs).toBe(0);
      expect(serverClockFrom('not a date', 1_000).skewMs).toBe(0);
    });

    it('never reports negative time left', () => {
      const clock = { skewMs: 0 };
      expect(msUntil('2026-12-11T12:00:00.000Z', clock, Date.parse('2026-12-11T18:00:00.000Z'))).toBe(0);
    });

    it('treats an unreadable deadline as over, not as forever', () => {
      // Fail closed: an offer nobody can date is not an offer that never ends.
      expect(msUntil('rubbish', { skewMs: 0 }, Date.now())).toBe(0);
    });
  });

  describe('HH:MM:SS', () => {
    it('reads as hours, minutes and seconds', () => {
      expect(formatCountdown(0)).toBe('00:00:00');
      expect(formatCountdown(1_000)).toBe('00:00:01');
      expect(formatCountdown(59_000)).toBe('00:00:59');
      expect(formatCountdown(60_000)).toBe('00:01:00');
      expect(formatCountdown(23 * 3600_000 + 59 * 60_000 + 59_000)).toBe('23:59:59');
    });

    it('does not wrap past a day, which would promise half the time left', () => {
      // A 36-hour window is configurable, so this is reachable. Wrapping to
      // 12:00:00 would understate the offer by a full day.
      expect(formatCountdown(36 * 3600_000)).toBe('36:00:00');
      expect(formatCountdown(24 * 3600_000)).toBe('24:00:00');
    });

    it('rounds up, so it reaches zero only when the offer is really over', () => {
      /*
       * A timer sitting on 00:00:00 while the offer is still live invites the
       * tap it then refuses. Rounding up keeps the last second on screen for
       * the whole of that second.
       */
      expect(formatCountdown(1)).toBe('00:00:01');
      expect(formatCountdown(999)).toBe('00:00:01');
      expect(formatCountdown(1_001)).toBe('00:00:02');
    });

    it('shows zero for an elapsed offer rather than counting upward', () => {
      expect(formatCountdown(-5_000)).toBe('00:00:00');
    });
  });

  describe('whether the offer is on', () => {
    const her = (
      expiresAt: string | null,
      photosRemaining = 1,
    ): Pick<MyAiCompanion, 'offer'> => ({
      offer:
        expiresAt === null
          ? null
          : { expiresAt, durationMinutes: 1_440, photosRemaining, creditCost: 0 },
    });

    it('is on while there is time, and off the moment there is not', () => {
      const clock = { skewMs: 0 };
      const now = Date.parse('2026-12-11T12:00:00.000Z');
      expect(offerOpen(her('2026-12-11T12:00:01.000Z'), clock, now)).toBe(true);
      expect(offerOpen(her('2026-12-11T12:00:00.000Z'), clock, now)).toBe(false);
      expect(offerOpen(her('2026-12-11T11:59:59.000Z'), clock, now)).toBe(false);
    });

    it('is off for a companion with no offer at all', () => {
      // The server withholds the offer once it is spent or expired, and for
      // anyone who predates the feature. A null is the whole signal.
      expect(offerOpen(her(null), { skewMs: 0 })).toBe(false);
    });

    it('is off when the photographs have run out, however long is left', () => {
      /*
       * Both halves matter. An offer may grant several photographs, so time
       * remaining is not the same question as anything remaining -- and a
       * response that lands while the last one is being spent must not show
       * an offer of nothing.
       */
      const clock = { skewMs: 0 };
      const now = Date.parse('2026-12-11T12:00:00.000Z');
      expect(offerOpen(her('2026-12-12T12:00:00.000Z', 0), clock, now)).toBe(false);
      expect(offerOpen(her('2026-12-12T12:00:00.000Z', 2), clock, now)).toBe(true);
    });
  });
});
