import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  MY_AI_INTRO_OUTFITS,
  MY_AI_OUTFITS,
  msUntil,
  offerTimeLeft,
  offerWindowLabel,
  outfitLabel,
  outfitSetting,
} from '@over18/shared';
import { galleryOrder } from '../components/my-ai/PhotoGrid';
import { landedPhoto } from './myAiRender';
import type { MyAiPhoto } from '@over18/shared';

/**
 * THE GALLERY, AND THE FOUR THINGS IT MUST NOT GET WRONG.
 *
 * Source-text assertions where the promise is a layout or a word somebody
 * reads, and real behaviour where there is behaviour to check. Line endings
 * are normalised because git checks this repository out with CRLF on Windows
 * and LF on CI, and a multi-line match without that passes in one place and
 * fails in the other for no reason to do with the code.
 */
const read = (rel: string) =>
  readFileSync(new URL(rel, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

const photo = (over: Partial<MyAiPhoto> = {}): MyAiPhoto =>
  ({
    id: over.id ?? 'p1',
    prompt: '',
    style: 'glam',
    outfit: null,
    status: 'ready',
    url: '/api/my-ai/c/photos/p1/image',
    createdAt: '2026-12-11T00:00:00.000Z',
    ...over,
  }) as MyAiPhoto;

describe('the order photographs are shown in', () => {
  it('puts the one she arrived with last, however the API ordered them', () => {
    /*
     * The API hands the original back FIRST, because it is her oldest. A
     * gallery reads newest-first, so the page re-orders -- and both the grid
     * and the viewer page through this one list, or an index would mean one
     * photograph in the grid and a different one in the viewer.
     */
    const ordered = galleryOrder([
      photo({ id: 'original', isReference: true }),
      photo({ id: 'newest' }),
      photo({ id: 'older' }),
    ]);
    expect(ordered.map((p) => p.id)).toEqual(['newest', 'older', 'original']);
  });

  it('copes with her having no original left', () => {
    const ordered = galleryOrder([photo({ id: 'a' }), photo({ id: 'b' })]);
    expect(ordered.map((p) => p.id)).toEqual(['a', 'b']);
  });

  it('copes with her having nothing but the original', () => {
    const ordered = galleryOrder([photo({ id: 'original', isReference: true })]);
    expect(ordered.map((p) => p.id)).toEqual(['original']);
  });
});

describe('every outfit says where she is', () => {
  it('has a setting for all of them, so no tile reads as a bare garment', () => {
    for (const o of MY_AI_OUTFITS) {
      expect(outfitSetting(o.id), o.id).toBeTruthy();
      expect(outfitLabel(o.id), o.id).toBe(o.label);
    }
  });

  it('says nothing rather than guessing for an outfit it does not know', () => {
    /* Older photographs may carry a key that has since been renamed. */
    expect(outfitSetting('wingsuit')).toBeNull();
    expect(outfitLabel('wingsuit')).toBeNull();
  });

  it('offers exactly the three agreed outfits in the invitation', () => {
    expect([...MY_AI_INTRO_OUTFITS]).toEqual(['bikini', 'nightdress', 'summerdress']);
    for (const id of MY_AI_INTRO_OUTFITS) {
      expect(MY_AI_OUTFITS.some((o) => o.id === id), id).toBe(true);
    }
  });
});

describe('nobody finds out what a photograph costs by being refused one', () => {
  const picker = () => read('../components/my-ai/OutfitPicker.tsx');

  it('puts the price on the button before it is pressed', () => {
    const page = picker();
    expect(page).toContain('Create free photo');
    expect(page).toContain('`Generate photo · ${price} ${price === 1 ? \'Credit\' : \'Credits\'}`');
  });

  it('takes the price from her offer when one is open, and the list price when not', () => {
    expect(picker()).toContain('const price = offerOpen ? companion.offer!.creditCost : companion.photoCredits;');
  });

  it('treats an unpriced photo as unavailable, never as free', () => {
    /*
     * The October chat outage in miniature: nothing priced the action, and the
     * screen that assumed zero offered a button the server would refuse.
     */
    const page = picker();
    expect(page).toContain('const unpriced = price === null;');
    expect(page).toContain('Photos are unavailable');
  });

  it('offers the store rather than a dead button when the balance is short', () => {
    const page = picker();
    expect(page).toContain('balance !== null && balance < price');
    expect(page).toContain('Not enough Credits');
    expect(page).toContain('to="/credits"');
  });

  it('stops offering the offer price the moment the countdown reaches zero', () => {
    // The server would charge by then, so the screen must say so too.
    expect(picker()).toContain('msLeft !== null && msLeft > 0 && companion.offer !== null');
  });
});

describe('the invitation', () => {
  const intro = () => read('../components/my-ai/IntroOfferPopup.tsx');

  it('can be closed without spending or forfeiting anything', () => {
    const page = intro();
    expect(page).toContain('Maybe later');
    // The offer lives on her record, so dismissing cannot consume it.
    expect(page).not.toContain('redeem');
  });

  it('says how long the offer runs from her own grant, not from a constant', () => {
    /*
     * "Available for 24 hours" is `welcome_wardrobe.durationMinutes`, which an
     * operator can change. Measured off her own grant, so it follows.
     */
    expect(intro()).toContain('offerWindowLabel(companion.offer.expiresAt, companion.createdAt)');
  });

  it('explains that a gallery exists, which is the other half of its job', () => {
    expect(intro()).toContain('All photos are saved automatically');
  });

  /**
   * THE OUTFIT THE BUTTON SENDS IS THE ONE ON SCREEN.
   *
   * It used to send `MY_AI_INTRO_OUTFITS[0]` whatever had been tapped, so
   * picking "Summer dress" and pressing the button spent her one free
   * photograph on a bikini. A tile selects; the button acts on the selection.
   */
  it('acts on the outfit that is selected, not on the first one', () => {
    const page = intro();
    expect(page).toContain('await onPick(selected)');
    expect(page).toContain('onClick={() => setSelected(o.id)}');
    expect(page).not.toContain('onPick(MY_AI_INTRO_OUTFITS[0])');
  });

  it('marks the selected tile for a reader, not only for a screen reader', () => {
    const page = intro();
    expect(page).toContain('aria-checked={picked}');
    // A ring alone is a colour cue; the tick survives a colour-blind reader.
    expect(page).toContain('<CheckIcon');
  });

  /**
   * It interrupts on purpose -- that is what "capture the moment" means -- so
   * every way back out of it has to be free and obvious.
   */
  it('interrupts as a sheet, and every way out of it costs nothing', () => {
    const page = intro();
    expect(page).toContain('fixed inset-0');
    expect(page).toContain("event.key === 'Escape'");
    expect(page).toContain('onDismiss');
    expect(page).not.toContain('redeem');
  });

  it('scrolls rather than hiding its own buttons on a short phone', () => {
    const page = intro();
    expect(page).toContain('max-h-[92dvh]');
    expect(page).toContain('overflow-y-auto');
  });

  /**
   * The old `msLeft` prop was only as live as the page's last render, so the
   * clock in the sheet sat frozen at whatever it was when it opened.
   */
  it('runs the countdown off the server clock on its own tick', () => {
    const page = intro();
    expect(page).toContain('offerTimeLeft(deadline, madeAt, clock)');
    expect(page).toContain('window.setInterval');
    expect(page).not.toContain('msLeft: number | null;');
  });
});

describe('the photo-ready notice', () => {
  const toast = () => read('../components/my-ai/PhotoReadyToast.tsx');

  it('is in-app only -- nothing asks for a push permission', () => {
    const page = toast();
    expect(page).not.toContain('Notification');
    expect(page).not.toContain('requestPermission');
    expect(page).not.toContain('serviceWorker');
  });

  it('can be dismissed by hand as well as by itself', () => {
    const page = toast();
    expect(page).toContain('setTimeout(onDismiss');
    expect(page).toContain("aria-label=\"Dismiss\"");
  });
});

/*
 * ── THE SCREEN THE ADVICE SENDS THEM TO ───────────────────────────────────
 *
 * The picker tells its customer the photograph takes a minute and to carry on
 * chatting. Chat is therefore the screen most likely to be open when it
 * lands, and for a while it was the one screen that never mentioned it: no
 * poll, no pending state, no notice. These guard the fix.
 */
describe('a photograph being made while she is being talked to', () => {
  const chat = () => read('../pages/MyAiChatPage.tsx');

  it('asks after the photograph from the chat screen too', () => {
    const page = chat();
    expect(page).toContain('myAiApi.photos(id)');
    // Her own portrait is not a row in `photos`; it lands on her record.
    expect(page).toContain("companion.portraitStatus === 'pending'");
  });

  it('bounds the poll, so a forgotten tab cannot heat a phone', () => {
    const page = chat();
    expect(page).toContain('attempts < POLL_MAX_ATTEMPTS');
    expect(page).toContain('window.clearTimeout(timer)');
  });

  it('announces only what landed while they were watching', () => {
    const page = chat();
    // The first load fills the gallery WITHOUT announcing it: a photograph
    // finished before this screen opened is not news.
    expect(page).toContain('setPhotos(gallery.photos);');
    // The comparison that decides it is `landedPhoto`, shared with her page
    // and the shell's watcher -- see "the same photograph is never announced
    // twice", which exercises the rule rather than reading it.
    expect(page).toContain('landedPhoto(before, gallery.photos)');
    expect(page).toContain('setArrived(landed)');
  });

  it('says a photograph is coming, without inventing a percentage', () => {
    const page = chat();
    expect(page).toContain('is being made');
    // No bar, no share, no guess at how long is left.
    expect(page).not.toMatch(/progress/i);
    expect(page).not.toMatch(/\bETA\b|remaining|seconds left/i);
  });

  it('sends View to her gallery, which is where the photograph is', () => {
    const page = chat();
    expect(page).toContain('<PhotoReadyToast');
    expect(page).toContain('navigate(`/my-ai/${id}`)');
  });
});

describe('the same photograph is never announced twice', () => {
  /*
   * THREE SCREENS CAN ANNOUNCE A PHOTOGRAPH NOW: her own page, her chat, and
   * the shell's watcher for everywhere else. Three implementations of "it
   * landed" would be three chances to disagree, so there is one -- and these
   * exercise it rather than reading it.
   *
   * What stops a toast every three seconds is that the comparison needs the
   * PREVIOUS status to have been 'generating': once it reads 'ready' on both
   * sides it can never match again. That is the kind of condition somebody
   * simplifies into a bug.
   */
  const ready = (id: string) => photo({ id, status: 'ready' });
  const making = (id: string) => photo({ id, status: 'generating' });

  it('announces a landing only against what was on screen before it', () => {
    expect(landedPhoto([making('a')], [ready('a')])?.id).toBe('a');
    // Ready on both sides: announced a poll ago, never again.
    expect(landedPhoto([ready('a')], [ready('a')])).toBeNull();
    // A new row arrives `generating`, so an arrival is not a landing.
    expect(landedPhoto([], [making('b')])).toBeNull();
  });

  it('says nothing about a photograph that was already finished', () => {
    // The first load has nothing to compare against and must not announce.
    expect(landedPhoto(null, [ready('a'), ready('b')])).toBeNull();
  });

  it('announces at most one photograph per poll', () => {
    // `find`, not `filter`: two landing together is one notice, not two.
    const landed = landedPhoto([making('a'), making('b')], [ready('a'), ready('b')]);
    expect(landed).not.toBeNull();
    expect(Array.isArray(landed)).toBe(false);
  });

  const screens = [
    ['her own page', '../pages/MyAiCompanionPage.tsx'],
    ['the chat screen', '../pages/MyAiChatPage.tsx'],
  ] as const;

  for (const [where, file] of screens) {
    it(`uses that one rule rather than its own, on ${where}`, () => {
      const page = read(file);
      expect(page).toContain('landedPhoto(before, gallery.photos)');
      // No second implementation of the comparison anywhere.
      expect(page).not.toMatch(/was\.get\(\w+\.id\) === 'generating'/);
      // And never a bare "it is ready" test, which would fire every poll.
      expect(page).not.toMatch(/if \(\w+\.status === 'ready'\) set[A-Za-z]*rrived/);
    });

    it(`holds one announcement at a time, on ${where}`, () => {
      const page = read(file);
      // A single slot, so a second landing replaces the notice rather than
      // stacking another toast on top of it.
      expect(page).toMatch(/const \[arrived, setArrived\] = useState<MyAiPhoto \| null>\(null\)/);
    });

    it(`releases the watcher's slot once it has told them, on ${where}`, () => {
      /*
       * Standing down is only half of it. A photograph announced here would
       * be announced AGAIN the moment the customer wandered to a screen the
       * watcher covers, because the watcher would pick the slot up and find a
       * photograph that is ready. Whoever announces it releases it.
       */
      const page = read(file);
      expect(page).toContain('const watching = watchedRender();');
      expect(page).toContain("mine.status !== 'generating'");
      expect(page).toContain('stopWatchingRender(id)');
    });
  }
});

describe('the invitation renders, rather than passing somebody on', () => {
  const intro = () => read('../components/my-ai/IntroOfferPopup.tsx');
  const page = () => read('../pages/MyAiCompanionPage.tsx');

  /**
   * The sheet's whole claim is that another photograph of her is one tap. It
   * used to open the wardrobe with the outfit preselected, which is two taps
   * and a second screen asking the question that had just been answered.
   */
  it('starts the render from the sheet, with no second screen in between', () => {
    expect(page()).toContain("onPick={(outfit) => createPhoto({ style: 'glam', outfit })}");
    // The hand-off to the wardrobe, and the state that carried it, are gone.
    expect(page()).not.toContain('setPickedOutfit');
    expect(read('../components/my-ai/OutfitPicker.tsx')).not.toContain('initialOutfit');
  });

  it('closes on acceptance and stays open, with the reason, on refusal', () => {
    /*
     * `createPhoto` clears the invitation on success, which unmounts the
     * sheet. A refusal comes back instead of only landing in the page's own
     * notice, which sits behind the backdrop where nobody can read it.
     */
    expect(page()).toContain('return { ok: true };');
    expect(page()).toContain('return { ok: false, message, needsCredits };');
    expect(intro()).toContain('setFailure({ message: result.message, needsCredits: result.needsCredits })');
    expect(intro()).toContain('role="alert"');
  });

  /**
   * TWO TAPS MUST NOT BE TWO RENDERS. Each would be a provider bill and, on
   * her welcome offer, a second claim against an allotment of one.
   */
  it('cannot be double-tapped into two renders', () => {
    // A ref, because `submitting`/`starting` state is a render behind: two
    // taps inside one frame both read it as false.
    expect(intro()).toContain('if (inFlight.current) return;');
    expect(intro()).toContain('inFlight.current = true;');
    // And the page guards every surface, not just this one.
    expect(page()).toContain('if (creating.current) return PHOTO_ALREADY_IN_FLIGHT;');
    expect(page()).toContain('creating.current = true;');
  });

  /**
   * HER OPENING PORTRAIT IS A RENDER TOO, and not a row in her gallery -- so
   * the sheet, which can open during the minute it takes, is the only thing
   * that can stop a tap starting a second concurrent one. It did not matter
   * while the button merely opened the wardrobe, which refuses in place.
   */
  it('will not start a second render alongside one already running', () => {
    const file = intro();
    expect(file).toContain('const ready = companion.canAddPhotos && !renderInProgress;');
    expect(file).toContain('disabled={locked || unpriced || !ready}');
    // Told apart, because they are different facts and a customer can tell.
    expect(file).toContain("'Her first photo is on its way…'");
    expect(file).toContain("'Finishing her off…'");
    expect(page()).toContain('renderInProgress={busy}');
  });

  it('says nothing at all when a duplicate tap is what was refused', () => {
    // Reporting our own brake as the customer's error would be a lie.
    expect(intro()).toContain('result.message !== null');
  });

  it('leaves the offer alone when it is dismissed', () => {
    const file = intro();
    expect(file).toContain('Maybe later');
    // Nothing here spends, forfeits or shortens anything: the grant is on her
    // row and only the server touches it.
    expect(file).not.toContain('redeem');
    expect(file).not.toContain('expiresAt =');
    expect(file).not.toContain('myAiApi');
  });
});

describe('the invitation prices the button it is about to charge for', () => {
  const intro = () => read('../components/my-ai/IntroOfferPopup.tsx');

  /**
   * The moment the button spends money instead of opening a picker, it
   * inherits the wardrobe's rule: nobody finds out what a photograph costs by
   * being refused one.
   */
  it('takes the price from her grant inside the window and the ruleset outside it', () => {
    expect(intro()).toContain(
      'const price = offerOpen ? companion.offer!.creditCost : companion.photoCredits;',
    );
  });

  it('names the price on the button when the offer is not a free one', () => {
    const file = intro();
    expect(file).toContain("`Create photo · ${price} ${price === 1 ? 'Credit' : 'Credits'}`");
    // "FREE" is only ever said when the configured price really is zero.
    expect(file).toContain('const free = !unpriced && price === 0;');
  });

  it('reflects how many photographs the offer actually covers', () => {
    // `photoCount` is configured too, so "your first new photo" is not a fact.
    expect(intro()).toContain('`Your next ${remaining} photos are FREE`');
  });

  it('treats an unpriced photo as unavailable, never as free', () => {
    const file = intro();
    expect(file).toContain('const unpriced = price === null;');
    expect(file).toContain('New photos are not available right now.');
  });

  it('offers the store rather than a button the server would refuse', () => {
    const file = intro();
    expect(file).toContain('balance !== null && balance < price');
    expect(file).toContain('to="/credits"');
  });
});

describe('how long the offer runs, in words', () => {
  /*
   * The grant is stamped when the provider finishes saving her, a little after
   * her row was inserted -- so every measurement below carries the lag a real
   * one does, and must still read as the number an operator typed.
   */
  const made = '2026-12-11T09:00:00.000Z';
  const after = (minutes: number, lagSeconds = 41) =>
    new Date(Date.parse(made) + minutes * 60_000 + lagSeconds * 1_000).toISOString();

  it('reads back the configured window rather than a constant', () => {
    expect(offerWindowLabel(after(1_440), made)).toBe('24 hours');
    expect(offerWindowLabel(after(360), made)).toBe('6 hours');
    expect(offerWindowLabel(after(60), made)).toBe('1 hour');
  });

  it('does not turn a 30-minute offer into "31 minutes"', () => {
    expect(offerWindowLabel(after(30), made)).toBe('30 minutes');
    expect(offerWindowLabel(after(15), made)).toBe('15 minutes');
    expect(offerWindowLabel(after(5), made)).toBe('5 minutes');
  });

  it('says days once hours stop being a number anybody can read', () => {
    expect(offerWindowLabel(after(2_880), made)).toBe('2 days');
    expect(offerWindowLabel(after(4_320), made)).toBe('3 days');
    // 36 hours is not a whole number of days, so it stays in hours.
    expect(offerWindowLabel(after(2_160), made)).toBe('36 hours');
  });

  /**
   * The lag is the PROVIDER's time, not ours, and a bad day is not bounded by
   * a good one. A save that took three minutes must not turn a day-long offer
   * into "Available for 1443 minutes".
   */
  it('absorbs a slow save without reporting the lag as the offer', () => {
    expect(offerWindowLabel(after(1_440, 180), made)).toBe('24 hours');
    expect(offerWindowLabel(after(1_440, 420), made)).toBe('24 hours');
    expect(offerWindowLabel(after(720, 180), made)).toBe('12 hours');
  });

  it('still reports an operator\'s odd number rather than rounding it away', () => {
    // The tolerance has a floor, so a short window keeps its exact value.
    expect(offerWindowLabel(after(65), made)).toBe('65 minutes');
    expect(offerWindowLabel(after(90), made)).toBe('90 minutes');
    expect(offerWindowLabel(after(45), made)).toBe('45 minutes');
  });

  it('says nothing at all rather than "Available for 0 hours"', () => {
    expect(offerWindowLabel(made, made)).toBeNull();
    expect(offerWindowLabel(after(-60), made)).toBeNull();
    expect(offerWindowLabel('not a date', made)).toBeNull();
    expect(offerWindowLabel(after(60), 'not a date')).toBeNull();
  });
});

describe('a render that outlives the screen that started it', () => {
  it('announces a photograph exactly once, on the one transition that can', () => {
    const before = [photo({ id: 'a', status: 'generating' })];
    const after = [photo({ id: 'a', status: 'ready' })];
    expect(landedPhoto(before, after)?.id).toBe('a');
    // Already ready a poll ago: announced then, not again now.
    expect(landedPhoto(after, after)).toBeNull();
    // Brand new rows arrive `generating`, so an arrival is not a landing.
    expect(landedPhoto([], [photo({ id: 'b', status: 'generating' })])).toBeNull();
    // Nothing to compare against on the very first load.
    expect(landedPhoto(null, after)).toBeNull();
  });

  it('watches the photograph by id, so a reloaded tab still answers', () => {
    /*
     * Not "has her gallery changed", which needs a before-and-after no cold
     * start has. The accepted render answers with its row, so the id is known.
     */
    expect(read('../pages/MyAiCompanionPage.tsx')).toContain(
      "watchRender({ companionId: id, name: companion?.name ?? '', photoId: photo.id })",
    );
    expect(read('../components/my-ai/RenderWatcher.tsx')).toContain(
      'photos.find((p) => p.id === watched.photoId)',
    );
  });

  it('is mounted in the shell, so navigating away does not kill it', () => {
    expect(read('../components/AppShell.tsx')).toContain('<RenderWatcher />');
  });

  it('never announces the same photograph twice', () => {
    const watcher = read('../components/my-ai/RenderWatcher.tsx');
    /*
     * Her own screens -- her page and her chat -- poll her gallery and
     * announce for themselves, her page with the viewer one tap away. So the
     * shell's watcher stands down on any route about her, and whichever
     * screen announces it releases the slot. Both halves are needed: standing
     * down alone would still let this announce it again on the next screen.
     * Pinned properly in "the shell watcher and her own screens never both
     * announce".
     */
    expect(watcher).toContain('onHerScreens');
    expect(read('../pages/MyAiCompanionPage.tsx')).toContain('stopWatchingRender(id)');
    expect(read('../pages/MyAiChatPage.tsx')).toContain('stopWatchingRender(id)');
  });

  it('stops polling, on every way a render can end', () => {
    const watcher = read('../components/my-ai/RenderWatcher.tsx');
    expect(watcher).toContain("mine === undefined || mine.status === 'failed'");
    expect(watcher).toContain('attempts < POLL_MAX_ATTEMPTS');
  });

  it('says nothing when a render failed, because there is nothing to act on', () => {
    /*
     * The server has already handed the entitlement back -- a promotional
     * photograph returns to her remaining count without moving the expiry --
     * and her page shows the failure in place. A toast about it on an
     * unrelated screen is an interruption with no action in it.
     */
    const watcher = read('../components/my-ai/RenderWatcher.tsx');
    const failed = watcher.indexOf("mine.status === 'failed'");
    const ready = watcher.indexOf("mine.status === 'ready'");
    expect(failed).toBeGreaterThan(0);
    expect(failed).toBeLessThan(ready);
    expect(watcher.slice(failed, ready)).toContain('stopWatchingRender');
    expect(watcher.slice(failed, ready)).not.toContain('setLanded');
  });
});

describe('the countdown is capped at the window it belongs to', () => {
  /*
   * `expiresAt - createdAt` is always the configured window PLUS the seconds
   * the provider took to save her, because the offer is stamped at the save.
   * The sentence snaps those seconds away; the clock has to as well, or a
   * screen states 24 hours and then counts down from more than 24 hours.
   */
  const made = '2026-12-11T09:00:00.000Z';
  const madeMs = Date.parse(made);
  const LAG = 41_000;
  const noSkew = { skewMs: 0 };
  const expiry = (minutes: number) => new Date(madeMs + minutes * 60_000 + LAG).toISOString();

  it('never reports more than the configured duration, at the worst instant there is', () => {
    // Read at the very moment her row was inserted: before the stamp, even.
    expect(offerTimeLeft(expiry(1_440), made, noSkew, madeMs)).toBe(1_440 * 60_000);
    expect(offerTimeLeft(expiry(360), made, noSkew, madeMs)).toBe(360 * 60_000);
    expect(offerTimeLeft(expiry(30), made, noSkew, madeMs)).toBe(30 * 60_000);
    // Uncapped, every one of those would have been the window plus 41 seconds.
    expect(msUntil(expiry(1_440), noSkew, madeMs)).toBe(1_440 * 60_000 + LAG);
  });

  it('only ever takes time away -- it cannot extend an offer', () => {
    const halfway = madeMs + 12 * 3_600_000;
    expect(offerTimeLeft(expiry(1_440), made, noSkew, halfway)).toBe(
      msUntil(expiry(1_440), noSkew, halfway),
    );
  });

  it('still reaches zero exactly when the server says the offer is over', () => {
    const ends = madeMs + 1_440 * 60_000 + LAG;
    expect(offerTimeLeft(expiry(1_440), made, noSkew, ends)).toBe(0);
    expect(offerTimeLeft(expiry(1_440), made, noSkew, ends + 60_000)).toBe(0);
  });

  it('falls back to the plain remaining time when the window is unreadable', () => {
    const at = madeMs + 1_000;
    expect(offerTimeLeft(expiry(1_440), 'not a date', noSkew, at)).toBe(
      msUntil(expiry(1_440), noSkew, at),
    );
  });

  it('is what both surfaces that show a clock actually use', () => {
    const intro = read('../components/my-ai/IntroOfferPopup.tsx');
    const tile = read('../components/my-ai/OfferCountdown.tsx');
    expect(intro).toContain('offerTimeLeft(deadline, madeAt, clock)');
    expect(intro).not.toContain('msUntil(deadline, clock)');
    expect(tile).toContain('offerTimeLeft(expiresAt, grantedAfter, clock)');
    expect(tile).not.toContain('msUntil(expiresAt, clock)');
    expect(read('../components/my-ai/CompanionTile.tsx')).toContain(
      'grantedAfter={companion.createdAt}',
    );
  });
});

describe('the shell watcher and her own screens never both announce', () => {
  const watcher = () => read('../components/my-ai/RenderWatcher.tsx');
  const page = () => read('../pages/MyAiCompanionPage.tsx');

  /**
   * THREE SCREENS POLL HER GALLERY, AND NEVER TWO AT ONCE.
   *
   * Her page and her chat both poll -- each has a pending state of its own to
   * keep -- and this watcher covers every screen that has neither. They are
   * mutually exclusive by route, so the customer's device is never making two
   * sets of these requests. If a fourth poller ever appears, this is where the
   * question gets asked again.
   */
  it('counts the pollers, so a fourth cannot arrive unnoticed', () => {
    const pollers = [
      '../pages/MyAiCompanionPage.tsx',
      '../pages/MyAiChatPage.tsx',
      '../components/my-ai/RenderWatcher.tsx',
    ];
    for (const file of pollers) expect(read(file)).toContain('POLL_INTERVAL_MS');
    // Nothing else in the customer app asks the network on a timer.
    expect(read('../components/AppShell.tsx')).not.toContain('POLL_INTERVAL_MS');
  });

  it('stands down on every route that is about her, not just her page', () => {
    /*
     * Her chat is one of her screens and polls for itself. Matched on her id
     * rather than on a route list, so a screen added under her later is
     * covered without anybody remembering to come back here.
     */
    const file = watcher();
    expect(file).toContain('pathname.startsWith(`/my-ai/${watched.companionId}`)');
    expect(file).toContain('if (watched === null || onHerScreens) return;');
  });

  it('hands the announcement to whichever screen is actually on', () => {
    // Both of her screens release the slot once they have seen it settle.
    expect(page()).toContain('stopWatchingRender(id)');
    expect(read('../pages/MyAiChatPage.tsx')).toContain('stopWatchingRender(id)');
  });

  /**
   * THE HAND-OVER RACE, in both directions.
   *
   * Walking to the chat as the photograph lands: the page's poll resolves
   * after it has unmounted, and must NOT release the slot the watcher now
   * owns -- or nothing announces at all.
   *
   * Walking back as it lands: the watcher's poll resolves after it has stood
   * down, and must NOT announce -- or it announces over the page's own notice.
   */
  it('drops the answer to a poll that outlived its screen, on both sides', () => {
    // The page: every line that touches the slot is after the liveness guard.
    const file = page();
    const guard = file.indexOf('if (!live.current) return;');
    expect(guard).toBeGreaterThan(0);
    expect(file.indexOf('stopWatchingRender(id)')).toBeGreaterThan(guard);
    // The watcher: a cancelled effect neither announces nor reschedules.
    expect(watcher()).toContain('if (cancelled) return;');
    expect(watcher()).toContain('cancelled = true;');
  });

  /**
   * `attempts` is local to the effect and the effect restarts on every
   * navigation, so without releasing the slot a render stuck at the provider
   * would be picked up again, from zero, by every screen the customer opened.
   */
  it('gives up for good rather than once per screen', () => {
    const file = watcher();
    const cap = file.indexOf('attempts < POLL_MAX_ATTEMPTS');
    expect(file.slice(cap)).toContain('stopWatchingRender(watched.companionId)');
  });

  it('keeps one slot, so a second render cannot be forgotten behind a first', () => {
    // The server refuses a second render per account anyway (409), so one
    // slot is the shape of the thing rather than a simplification.
    const store = read('./myAiRender.ts');
    expect(store).toContain('let current: WatchedRender | null | undefined;');
    expect(store).toContain('export function stopWatchingRender(companionId?: string)');
    // Releasing names the companion, so one page cannot cancel another's render.
    expect(store).toContain('if (companionId !== undefined && watched.companionId !== companionId) return;');
  });
});
