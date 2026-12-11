import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { MyAiRequestKeys, mintKey } from './myAiRequestKey';
import { myAiRequestKeyProblem, MY_AI_REQUEST_KEY_MAX, myAiOfferDuration } from '@over18/shared';

const here = dirname(fileURLToPath(import.meta.url));
const read = (p: string) => readFileSync(resolve(here, p), 'utf8');

/*
 * ── THE KEY THAT MAKES A RETRY FREE ─────────────────────────────────────────
 *
 * The rule is: one tap, one photograph, one charge -- however many times the
 * request reaches the server. These test the half of that which lives in the
 * browser, which is the only part that can tell a retry from a second tap.
 */
describe('one key per tap', () => {
  it('hands back the same key while the attempt is unresolved', () => {
    const keys = new MyAiRequestKeys();
    const first = keys.take('photo:her');
    expect(keys.take('photo:her')).toBe(first);
    expect(keys.take('photo:her')).toBe(first);
  });

  it('mints a new one once the server has the last', () => {
    const keys = new MyAiRequestKeys();
    const first = keys.take('photo:her');
    keys.retire('photo:her');
    const second = keys.take('photo:her');
    // A genuine second photograph of her in the same dress is not a duplicate.
    expect(second).not.toBe(first);
  });

  it('keeps her companions apart', () => {
    const keys = new MyAiRequestKeys();
    expect(keys.take('photo:ada')).not.toBe(keys.take('photo:grace'));
  });

  it('keeps making her apart from photographing her', () => {
    const keys = new MyAiRequestKeys();
    expect(keys.take('create')).not.toBe(keys.take('photo:ada'));
  });

  it('retiring one intent leaves the others alone', () => {
    const keys = new MyAiRequestKeys();
    const ada = keys.take('photo:ada');
    const grace = keys.take('photo:grace');
    keys.retire('photo:ada');
    expect(keys.take('photo:grace')).toBe(grace);
    expect(keys.take('photo:ada')).not.toBe(ada);
  });

  it('mints keys that do not collide', () => {
    const seen = new Set(Array.from({ length: 500 }, () => mintKey()));
    expect(seen.size).toBe(500);
  });

  it('mints keys the server will accept', () => {
    for (let i = 0; i < 20; i += 1) {
      expect(myAiRequestKeyProblem(mintKey())).toBeNull();
    }
    expect(mintKey().length).toBeLessThanOrEqual(MY_AI_REQUEST_KEY_MAX);
  });

  it('is never derived from what is being asked for', () => {
    /*
     * A key made from the request's contents would be stable across retries
     * AND across every later photograph of her in that dress -- making the
     * second one free and the third impossible. Only the tap may decide.
     *
     * Comments stripped first: this is about what the code does, and the file
     * explains at length why it does not do this.
     */
    const code = read('./myAiRequestKey.ts')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/.*/g, '');
    expect(code).not.toContain('outfit');
    expect(code).not.toContain('prompt');
    expect(code).not.toContain('JSON.stringify');
    // What it DOES use is randomness and nothing else.
    expect(code).toContain('randomUUID');
  });
});

describe('the pages hold their key across a failure', () => {
  for (const [name, path, intent] of [
    ['her page', '../pages/MyAiCompanionPage.tsx', 'photo:${id}'],
    ['the wizard', '../pages/MyAiPage.tsx', "'create'"],
  ] as const) {
    it(`${name} takes a key before the request and retires it only on success`, () => {
      const src = read(path);
      expect(src).toContain('requestKeys.current.take(');
      expect(src).toContain('requestKeys.current.retire(');
      expect(src).toContain(intent);

      /*
       * RETIRED INSIDE THE `try`, after the call resolved. Retiring in a
       * `finally` would throw the key away on the very failure a retry needs
       * it for, which is the whole point of keeping it.
       */
      const retire = src.indexOf('requestKeys.current.retire(');
      const finallyAt = src.indexOf('} finally {', src.indexOf('requestKeys.current.take('));
      if (finallyAt !== -1) expect(retire).toBeLessThan(finallyAt);
      const catchAt = src.indexOf('} catch', src.indexOf('requestKeys.current.take('));
      if (catchAt !== -1) expect(retire).toBeLessThan(catchAt);
    });
  }

  it('survives a re-render, or it is no use at all', () => {
    for (const path of ['../pages/MyAiCompanionPage.tsx', '../pages/MyAiPage.tsx']) {
      expect(read(path)).toContain('useRef(new MyAiRequestKeys())');
    }
  });

  it('sends the key with the request', () => {
    const api = read('./api.ts');
    expect(api).toContain('JSON.stringify({ ...draft, requestKey })');
    expect(api).toContain('JSON.stringify({ ...body, requestKey })');
  });
});

/*
 * ── THE DURATION, SAID EXACTLY ──────────────────────────────────────────────
 *
 * "Remove any remaining inference, snapping or tolerance" -- so every part of
 * the configured window is said, and nothing is rounded away.
 */
describe('how long the offer runs, in words', () => {
  it('says the ordinary day as a day', () => {
    expect(myAiOfferDuration(1440)).toBe('1 day');
  });

  it('says every part that is there', () => {
    expect(myAiOfferDuration(90)).toBe('1 hour 30 minutes');
    expect(myAiOfferDuration(1500)).toBe('1 day 1 hour');
    expect(myAiOfferDuration(2910)).toBe('2 days 0 hours 30 minutes'.replace(' 0 hours', ''));
    expect(myAiOfferDuration(37)).toBe('37 minutes');
  });

  it('never rounds a window up to the next hour', () => {
    // The old popup floored anything under 90 minutes to "1 hour".
    expect(myAiOfferDuration(29)).toBe('29 minutes');
    expect(myAiOfferDuration(1)).toBe('1 minute');
    expect(myAiOfferDuration(59)).toBe('59 minutes');
    expect(myAiOfferDuration(61)).toBe('1 hour 1 minute');
  });

  it('leaves out the parts that are zero', () => {
    expect(myAiOfferDuration(120)).toBe('2 hours');
    expect(myAiOfferDuration(2880)).toBe('2 days');
  });

  it('counts a long window in days rather than wrapping', () => {
    expect(myAiOfferDuration(4320)).toBe('3 days');
    expect(myAiOfferDuration(10080)).toBe('7 days');
  });

  it('says nothing at all rather than guessing', () => {
    expect(myAiOfferDuration(0)).toBe('');
    expect(myAiOfferDuration(-5)).toBe('');
    expect(myAiOfferDuration(Number.NaN)).toBe('');
  });
});
