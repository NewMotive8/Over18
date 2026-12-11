import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MY_AI_INTRO_OUTFITS, outfitLabel, type MyAiCompanion } from '@over18/shared';
import IntroOfferPopup from './IntroOfferPopup';

/**
 * THE SHEET, IN EVERY STATE THE SERVER CAN PUT IT IN, RENDERED FOR REAL.
 *
 * Its button starts a provider render and spends Credits, so what it SAYS
 * about the price is not decoration — it is the only thing standing between a
 * customer and a charge they did not see. Source-text assertions cannot catch
 * a branch that never fires, so each state below is built from server-shaped
 * data and the markup is read back.
 *
 * Every price, count and window here is data an operator configured. None of
 * it is a constant in the component, which is the whole point.
 */

const HOUR = 3_600_000;

/**
 * HOW A REAL COMPANION IS SHAPED, LAG AND ALL.
 *
 * Her row is inserted, the provider takes some seconds to save her, and the
 * offer is stamped THEN -- so `expiresAt` is `createdAt` plus the configured
 * window plus that lag, and the sheet is never seen before the stamp. 90
 * seconds old puts the viewer a realistic way INTO the window rather than
 * before the start of it.
 */
const GRANT_LAG_MS = 41_000;

const her = (over: Partial<MyAiCompanion> = {}): MyAiCompanion => {
  const madeAt = new Date(Date.now() - 90_000);
  return {
    id: 'c1',
    name: 'Sophia',
    age: 24,
    status: 'ready',
    portraitStatus: 'ready',
    imageUrl: '/api/my-ai/c1/image',
    profilePhotoId: null,
    canAddPhotos: true,
    /*
     * The grant is stamped when the provider finishes saving her, so a real
     * 24-hour window measures a little over 24 hours from her row's creation.
     * Carried here deliberately: the sentence must still read the CONFIGURED
     * window, which `myAiOfferDuration` words as "1 day" for 1440 minutes.
     */
    offer: {
      expiresAt: new Date(madeAt.getTime() + 24 * HOUR + GRANT_LAG_MS).toISOString(),
      // Recorded by the server at grant time, not derived from the instants.
      durationMinutes: 24 * 60,
      photosRemaining: 1,
      creditCost: 0,
    },
    photoCredits: 12,
    createdAt: madeAt.toISOString(),
    ...over,
  } as MyAiCompanion;
};

const sheet = (
  companion: MyAiCompanion,
  props: { balance?: number | null; renderInProgress?: boolean; busy?: boolean } = {},
) =>
  renderToStaticMarkup(
    <MemoryRouter>
      <IntroOfferPopup
        companion={companion}
        clock={{ skewMs: 0 }}
        balance={props.balance ?? null}
        renderInProgress={props.renderInProgress ?? false}
        busy={props.busy ?? false}
        onPick={async () => ({ ok: true })}
        onDismiss={() => {}}
      />
    </MemoryRouter>,
  );

describe('what the sheet promises while her welcome offer is open', () => {
  it('says FREE only when the configured price really is zero', () => {
    const html = sheet(her());
    expect(html).toContain('Your first new photo is FREE');
    expect(html).toContain('Create free photo');
  });

  it('names the promotional price when an operator set one above zero', () => {
    const html = sheet(her({
      offer: { ...her().offer!, creditCost: 5 },
    }));
    expect(html).toContain('Your first new photo is 5 Credits');
    expect(html).toContain('Create photo · 5 Credits');
    expect(html).not.toContain('FREE');
    expect(html).not.toContain('Create free photo');
  });

  it('counts a Credit singular, because one Credit is not "1 Credits"', () => {
    const html = sheet(her({ offer: { ...her().offer!, creditCost: 1 } }));
    expect(html).toContain('Your first new photo is 1 Credit');
    expect(html).toContain('Create photo · 1 Credit');
  });

  it('reflects an offer that covers more than one photograph', () => {
    const html = sheet(her({ offer: { ...her().offer!, photosRemaining: 3 } }));
    expect(html).toContain('Your next 3 photos are FREE');
  });

  it('reads the window off her grant rather than off a constant', () => {
    expect(sheet(her())).toContain('Available for 1 day');
    const shorter = her();
    const madeAt = Date.parse(shorter.createdAt);
    expect(
      sheet(
        her({
          offer: {
            ...shorter.offer!,
            expiresAt: new Date(madeAt + 6 * HOUR + GRANT_LAG_MS).toISOString(),
            durationMinutes: 6 * 60,
          },
        }),
      ),
    ).toContain('Available for 6 hours');
  });

  it('shows a countdown rather than a number that was true once', () => {
    const html = sheet(her());
    expect(html).toContain('role="timer"');
    expect(html).toContain('left');
  });
});

/**
 * ── THE CLOCK AND THE SENTENCE COME FROM THE SAME PLACE NOW ─────────────────
 *
 * The sheet states the duration AND counts it down in the same breath, so a
 * clock reading more than the stated window contradicts the screen it is on.
 * That was reachable while the duration was inferred from `expiresAt -
 * createdAt`: the measurement carried the provider's save lag, the sentence
 * snapped it away, and the clock did not.
 *
 * Both now read the grant: the sentence takes the minutes the server recorded,
 * the clock runs to the instant it ends. Time is frozen at the worst instant
 * there is -- the moment her row was inserted, before the offer was stamped --
 * and the clock still cannot exceed the words, because the lag is no longer
 * part of either number.
 */
describe('the countdown agrees with the duration beside it', () => {
  afterEach(() => vi.useRealTimers());

  const atWorstInstant = (windowHours: number) => {
    const madeAt = new Date('2026-12-11T09:00:00.000Z');
    vi.useFakeTimers();
    vi.setSystemTime(madeAt);
    return sheet(
      her({
        createdAt: madeAt.toISOString(),
        offer: {
          /*
           * A REAL grant: stamped `GRANT_LAG_MS` after her row was inserted,
           * so it ends that much after the configured window from here -- and
           * carrying the configured duration, which is what the sentence uses.
           */
          expiresAt: new Date(madeAt.getTime() + windowHours * HOUR + GRANT_LAG_MS).toISOString(),
          durationMinutes: windowHours * 60,
          photosRemaining: 1,
          creditCost: 0,
        },
      }),
    );
  };

  it('states the configured window, not the 24:00:41 the grant measures', () => {
    const html = atWorstInstant(24);
    expect(html).toContain('Available for 1 day');
    // The clock is the honest time to the grant's expiry, to the second.
    expect(html).toContain('24:00:41');
    // And the SENTENCE is not that number, which is the whole fix.
    expect(html).not.toContain('Available for 1441 minutes');
  });

  it('states a 6-hour offer as 6 hours', () => {
    const html = atWorstInstant(6);
    expect(html).toContain('Available for 6 hours');
    expect(html).toContain('06:00:41');
  });

  it('never states a duration the clock can exceed by more than the save', () => {
    /*
     * The clock may read a few seconds over the stated window at this
     * instant, because it is counting to a real expiry that was stamped a few
     * seconds after her row. What it may never do is disagree about WHICH
     * window: a day-long offer must not be described in minutes, nor an
     * hour-long one as a day.
     */
    for (const hours of [1, 6, 12, 24, 48]) {
      const html = atWorstInstant(hours);
      const stated = html.match(/Available for ([^<]+)</)![1]!;
      const clock = html.match(/(\d\d):(\d\d):(\d\d)/)!;
      const shownMinutes = Number(clock[1]) * 60 + Number(clock[2]) + Number(clock[3]) / 60;
      const statedMinutes = stated.includes('day')
        ? parseInt(stated, 10) * 1_440
        : parseInt(stated, 10) * 60;
      expect(statedMinutes).toBe(hours * 60);
      expect(shownMinutes - statedMinutes).toBeLessThan(1);
      vi.useRealTimers();
    }
  });

  it('says an odd window exactly, rather than rounding it to something tidy', () => {
    /*
     * REPLACES a test for a grant that had no recorded duration. That state
     * is now unreachable: the duration joined the all-or-none check on the
     * offer columns and existing grants were backfilled from the ruleset each
     * was granted under, so an offer without one cannot be stored. What is
     * worth pinning instead is the case the old arithmetic got wrong -- a
     * window that is not a whole number of hours, which used to be rounded
     * up into a promise the offer never made.
     */
    const madeAt = new Date('2026-12-11T09:00:00.000Z');
    vi.useFakeTimers();
    vi.setSystemTime(madeAt);
    const html = sheet(
      her({
        createdAt: madeAt.toISOString(),
        offer: {
          expiresAt: new Date(madeAt.getTime() + 90 * 60 * 1_000).toISOString(),
          durationMinutes: 90,
          photosRemaining: 1,
          creditCost: 0,
        },
      }),
    );
    expect(html).toContain('Available for 1 hour 30 minutes');
    expect(html).not.toContain('2 hours');
    expect(html).toContain('01:30:00');
    expect(html).toContain('FREE');
    vi.useRealTimers();
  });
});

describe('what the sheet promises once the offer is gone', () => {
  const noOffer = (over: Partial<MyAiCompanion> = {}) => her({ offer: null, ...over });

  it('falls back to the ordinary price, with the balance beside it', () => {
    const html = sheet(noOffer(), { balance: 40 });
    expect(html).toContain('A new photo is');
    expect(html).toContain('12 Credits');
    expect(html).toContain('your balance: 40');
    expect(html).toContain('Create photo · 12 Credits');
    expect(html).not.toContain('FREE');
  });

  /**
   * THE OCTOBER CHAT OUTAGE IN MINIATURE. Nothing priced the action, a screen
   * assumed zero, and every tap was refused. An absent price means nobody has
   * decided — not that a render we pay a provider for is on the house.
   */
  it('treats an unpriced photograph as unavailable, never as free', () => {
    const html = sheet(noOffer({ photoCredits: null }));
    expect(html).toContain('New photos are not available right now.');
    expect(html).toContain('Photos are unavailable');
    expect(html).toContain('disabled=""');
    expect(html).not.toContain('FREE');
  });

  it('offers the store instead of a button the server would refuse', () => {
    const html = sheet(noOffer(), { balance: 3 });
    expect(html).toContain('Get Credits');
    expect(html).toContain('href="/credits"');
    expect(html).not.toContain('Create photo · 12 Credits');
  });

  it('does not ask for Credits she does not cost, inside a free window', () => {
    // Zero is never "short", however empty the wallet is.
    const html = sheet(her(), { balance: 0 });
    expect(html).toContain('Create free photo');
    expect(html).not.toContain('Get Credits');
  });
});

describe('the sheet will not start a render it cannot finish', () => {
  it('waits while the provider is still saving her', () => {
    const html = sheet(her({ canAddPhotos: false }));
    expect(html).toContain('Finishing her off…');
    expect(html).toContain('disabled=""');
  });

  /*
   * Her opening portrait is a provider render and NOT a row in her gallery, so
   * nothing else on this screen knows about it. Tapping through it would start
   * a second concurrent render.
   */
  it('waits while her opening portrait is still being drawn', () => {
    const html = sheet(her(), { renderInProgress: true });
    expect(html).toContain('Her first photo is on its way…');
    expect(html).toContain('disabled=""');
    expect(html).not.toContain('Create free photo');
  });
});

describe('the sheet always offers a way out', () => {
  it('keeps both free exits on screen in every state', () => {
    for (const html of [
      sheet(her()),
      sheet(her({ offer: null, photoCredits: null })),
      sheet(her({ canAddPhotos: false })),
      sheet(her({ offer: null }), { balance: 0 }),
    ]) {
      expect(html).toContain('Maybe later');
      expect(html).toContain('aria-label="Close"');
    }
  });

  it('opens with the first outfit chosen, and says which one for a reader', () => {
    const html = sheet(her());
    expect(html).toContain('aria-checked="true"');
    expect(html).toContain(outfitLabel(MY_AI_INTRO_OUTFITS[0]));
    // One selection, not three.
    expect(html.match(/aria-checked="true"/g)).toHaveLength(1);
  });
});
