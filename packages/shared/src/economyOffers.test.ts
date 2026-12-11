import { describe, expect, it } from 'vitest';
import {
  ECONOMY_ACTION_CATALOGUE,
  ECONOMY_ALLOWANCE_CATALOGUE,
  ECONOMY_ALLOWANCE_KEYS,
  allowanceEntry,
  allowanceZeroIsUnlimited,
  ECONOMY_OFFER_CATALOGUE,
  ECONOMY_OFFER_ELIGIBILITIES,
  ECONOMY_OFFER_KEYS,
  grantedOfferOpen,
  offerDurationFromMinutes,
  offerDurationToMinutes,
} from './economy.js';

describe('the allowance catalogue', () => {
  it('names every allowance a ruleset may carry', () => {
    // A key with no name would reach an operator as `my_ai_max_companions`.
    for (const key of ECONOMY_ALLOWANCE_KEYS) {
      expect(allowanceEntry(key).label).not.toBe(key);
      expect(allowanceEntry(key).describes.length).toBeGreaterThan(0);
    }
    expect(Object.keys(ECONOMY_ALLOWANCE_CATALOGUE).sort()).toEqual([...ECONOMY_ALLOWANCE_KEYS].sort());
  });

  it('calls the companion cap what the product calls it', () => {
    expect(allowanceEntry('my_ai_max_companions').label).toBe('Maximum characters per account');
  });

  /*
   * The cap is the only allowance whose zero means "no limit" rather than
   * "none at all". Declaring it is what lets the Admin screen offer Unlimited
   * as a choice instead of expecting somebody to know the convention.
   */
  it('declares the one allowance whose zero means unlimited', () => {
    expect(allowanceZeroIsUnlimited('my_ai_max_companions')).toBe(true);
    for (const key of ECONOMY_ALLOWANCE_KEYS.filter((k) => k !== 'my_ai_max_companions')) {
      expect(allowanceZeroIsUnlimited(key)).toBe(false);
    }
  });

  it('shows a retired key as itself rather than dropping a value somebody is reading', () => {
    expect(allowanceEntry('some_old_key').label).toBe('some_old_key');
    expect(allowanceZeroIsUnlimited('some_old_key')).toBe(false);
  });
});

describe('the offer catalogue', () => {
  it('holds the welcome wardrobe offer, and says which action it pays for', () => {
    expect(ECONOMY_OFFER_KEYS).toEqual(['welcome_wardrobe']);
    expect(ECONOMY_OFFER_CATALOGUE.welcome_wardrobe.grants).toBe('my_ai_photo');
  });

  it('only ever grants an action that exists', () => {
    // An offer naming an action nobody prices would be an offer of nothing.
    for (const key of ECONOMY_OFFER_KEYS) {
      expect(ECONOMY_ACTION_CATALOGUE).toHaveProperty(ECONOMY_OFFER_CATALOGUE[key].grants);
    }
  });

  it('offers All, Premium only and Free only', () => {
    expect([...ECONOMY_OFFER_ELIGIBILITIES]).toEqual(['all', 'premium', 'free']);
  });

  it('no longer carries the free-photo window as an allowance', () => {
    /*
     * It moved into the offer. Two places to set one window is how an
     * operator ends up changing the one that is not being read.
     */
    expect(ECONOMY_ALLOWANCE_KEYS).not.toContain('my_ai_free_photo_hours');
    // The cap is NOT an offer: it is a limit on the account, so it stayed.
    expect(ECONOMY_ALLOWANCE_KEYS).toContain('my_ai_max_companions');
  });
});

describe('zero-Credit character creation', () => {
  it('is a price of zero, not a switched-off action', () => {
    /*
     * The user's requirement, and the reason the catalogue carries a per-action
     * opt-in: an operator must be able to see "0 Credits, enabled" and have it
     * be true, rather than inferring free from an action that looks disabled.
     */
    expect(ECONOMY_ACTION_CATALOGUE.my_ai_companion.zeroCost).toBe('allowed');
  });

  it('is the only action allowed to do that', () => {
    // Everything consumable keeps the guard: a 0 nobody set is a provider bill.
    const allowed = Object.entries(ECONOMY_ACTION_CATALOGUE)
      .filter(([, spec]) => 'zeroCost' in spec && spec.zeroCost === 'allowed')
      .map(([type]) => type);
    expect(allowed).toEqual(['my_ai_companion']);
  });
});

describe('expressing a window', () => {
  it('converts each unit to the minutes it is stored in', () => {
    expect(offerDurationToMinutes(90, 'minutes')).toBe(90);
    expect(offerDurationToMinutes(24, 'hours')).toBe(1440);
    expect(offerDurationToMinutes(3, 'days')).toBe(4320);
  });

  it('shows 24 hours as one day, which is what the default means', () => {
    expect(offerDurationFromMinutes(1440)).toEqual({ value: 1, unit: 'days' });
  });

  it('keeps a window that no larger unit divides exactly', () => {
    // 90 must not become a rounded "1 hour" that changes the offer on save.
    expect(offerDurationFromMinutes(90)).toEqual({ value: 90, unit: 'minutes' });
    expect(offerDurationFromMinutes(120)).toEqual({ value: 2, unit: 'hours' });
    expect(offerDurationFromMinutes(0)).toEqual({ value: 0, unit: 'days' });
  });

  it('survives a round trip in every unit', () => {
    for (const [value, unit] of [[45, 'minutes'], [6, 'hours'], [2, 'days']] as const) {
      const minutes = offerDurationToMinutes(value, unit);
      expect(offerDurationToMinutes(
        offerDurationFromMinutes(minutes).value,
        offerDurationFromMinutes(minutes).unit,
      )).toBe(minutes);
    }
  });
});

describe('a granted offer', () => {
  const now = Date.parse('2026-12-11T12:00:00.000Z');
  const inAnHour = new Date(now + 3_600_000).toISOString();

  it('is open while the window runs and photographs remain', () => {
    expect(grantedOfferOpen({ expiresAt: inAnHour, photosRemaining: 1 }, now)).toBe(true);
  });

  it('closes when the photographs run out, however long is left', () => {
    expect(grantedOfferOpen({ expiresAt: inAnHour, photosRemaining: 0 }, now)).toBe(false);
  });

  it('closes when the window ends, however many are left', () => {
    const anHourAgo = new Date(now - 3_600_000).toISOString();
    expect(grantedOfferOpen({ expiresAt: anHourAgo, photosRemaining: 5 }, now)).toBe(false);
  });

  it('is shut at the instant it expires, not a second after', () => {
    expect(grantedOfferOpen({ expiresAt: new Date(now).toISOString(), photosRemaining: 1 }, now)).toBe(false);
  });

  it('fails closed on a deadline it cannot read', () => {
    // Never a free render because a timestamp was unparseable.
    expect(grantedOfferOpen({ expiresAt: 'whenever', photosRemaining: 1 }, now)).toBe(false);
  });

  it('refuses a negative count, which only a bug could produce', () => {
    expect(grantedOfferOpen({ expiresAt: inAnHour, photosRemaining: -1 }, now)).toBe(false);
  });
});
