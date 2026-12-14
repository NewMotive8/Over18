import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  MY_AI_INTRO_OUTFITS,
  MY_AI_OUTFITS,
  msUntil,
  outfitLabel,
  outfitSetting,
} from '@over18/shared';
import { galleryOrder } from '../components/my-ai/PhotoGrid';
import { landedPhoto, stillSettling } from './myAiRender';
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

  /*
   * This used to assert the OPPOSITE -- that the popup subtracted her creation
   * time from the deadline and divided by an hour. That arithmetic looked like
   * the duration and was not: the grant is stamped when her render finishes,
   * so it also carried the provider's time that day, and rounding to the
   * nearest hour hid the error on a 24-hour window while breaking a 90-minute
   * one. The server stores the configured duration now, so the popper reads it.
   */
  it('says how long the offer runs by reading her grant, not by deriving it', () => {
    const page = intro();
    expect(page).toContain('companion.offer.durationMinutes');
    expect(page).toContain('myAiOfferDuration(');
  });

  it('does no arithmetic on the deadline at all', () => {
    const page = intro();
    // No inference...
    expect(page).not.toContain('companion.createdAt');
    // ...no snapping to the hour...
    expect(page).not.toContain('3_600_000');
    expect(page).not.toContain('Math.round');
    // ...and no floor that promises an hour the offer never had.
    expect(page).not.toContain('Math.max(');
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
    expect(page).toContain('msUntil(deadline, clock)');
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

describe('the countdown runs to her grant, and nothing adjusts it', () => {
  /*
   * ── WHY THERE IS NOTHING LEFT TO CAP ──────────────────────────────────────
   *
   * This block used to guard a clamp. The duration was inferred from
   * `expiresAt - createdAt` -- the configured window plus the seconds the
   * provider took to save her -- so the sentence snapped the lag away and the
   * clock had to be capped to the same snapped value, or a screen stated 24
   * hours over a clock reading 24:00:41.
   *
   * The server records the configured duration now. The sentence reads that
   * number and the clock runs to the grant's own expiry, so the two cannot
   * disagree and there is nothing to reconcile. These hold that: the clock is
   * the plain remaining time, and no inference has crept back in.
   */
  const made = '2026-12-11T09:00:00.000Z';
  const madeMs = Date.parse(made);
  const noSkew = { skewMs: 0 };
  const ends = new Date(madeMs + 24 * 3_600_000).toISOString();

  it('shows the plain time until the instant the grant ends', () => {
    expect(msUntil(ends, noSkew, madeMs)).toBe(24 * 3_600_000);
    expect(msUntil(ends, noSkew, madeMs + 12 * 3_600_000)).toBe(12 * 3_600_000);
  });

  it('reaches zero exactly when the server says the offer is over', () => {
    expect(msUntil(ends, noSkew, madeMs + 24 * 3_600_000)).toBe(0);
    expect(msUntil(ends, noSkew, madeMs + 25 * 3_600_000)).toBe(0);
  });

  it('is measured against the SERVER clock, not the phone in the hand', () => {
    // A device two minutes fast must not retire the offer two minutes early.
    expect(msUntil(ends, { skewMs: 120_000 }, madeMs)).toBe(24 * 3_600_000 + 120_000);
  });

  it('is what both surfaces that show a clock actually use', () => {
    const intro = read('../components/my-ai/IntroOfferPopup.tsx');
    const tile = read('../components/my-ai/OfferCountdown.tsx');
    expect(intro).toContain('msUntil(deadline, clock)');
    expect(tile).toContain('msUntil(expiresAt, clock)');
  });

  it('has no inference, snapping or tolerance anywhere near it', () => {
    /*
     * Named rather than described: these are the identifiers the removed
     * machinery had, and the point of the fix is that they are gone from the
     * shared package rather than merely unused by these two screens.
     */
    const shared = read('../../../../packages/shared/src/myAi.ts');
    // Gone as code. The words survive only in the note explaining the removal,
    // so the check is on what is callable, not on what is written.
    expect(shared).not.toMatch(/export function offerWindowMinutes/);
    expect(shared).not.toMatch(/export function offerTimeLeft/);
    expect(shared).not.toMatch(/const tolerance|Math\.min\(left/);
    // What replaced them takes the stored minutes, not two instants to
    // subtract. The server records the duration, so nothing has to infer it.
    expect(shared).toContain('export function myAiOfferDuration(minutes: number)');
  });

  it('reads the duration off her grant, where the server put it', () => {
    const intro = read('../components/my-ai/IntroOfferPopup.tsx');
    expect(intro).toContain('myAiOfferDuration(companion.offer.durationMinutes)');
    // Her creation time is no longer part of any offer arithmetic.
    expect(intro).not.toContain('companion.createdAt');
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

/*
 * THE STALL. She is `ready`, nothing is generating, and the provider id that
 * lets her be photographed has not been minted yet. Both of the conditions
 * the page used to poll on are false in that window, so it stopped polling
 * and the offer sheet's button stayed dead against a live offer until the
 * customer reloaded. Measured on staging: stuck for at least ninety seconds.
 */
describe('stillSettling', () => {
  it('keeps polling while she cannot be photographed yet', () => {
    expect(
      stillSettling({ portraitStatus: 'ready', canAddPhotos: false, photoStatuses: [] }),
    ).toBe(true);
  });

  it('keeps polling while her portrait is still being drawn', () => {
    expect(stillSettling({ portraitStatus: 'pending', canAddPhotos: false })).toBe(true);
  });

  it('keeps polling while a photograph is generating', () => {
    expect(
      stillSettling({ portraitStatus: 'ready', canAddPhotos: true, photoStatuses: ['ready', 'generating'] }),
    ).toBe(true);
  });

  it('stops once she is ready, photographable and nothing is in flight', () => {
    expect(
      stillSettling({ portraitStatus: 'ready', canAddPhotos: true, photoStatuses: ['ready'] }),
    ).toBe(false);
  });

  it('does not poll for ever on a record it has not read yet', () => {
    expect(stillSettling({})).toBe(false);
  });
});
/**
 * THE HANDOVER, AND WHY IT IS THREE BEATS AND NOT ONE.
 *
 * Creating a companion used to drop straight onto the grid, so her first
 * minute was a shimmering placeholder among finished companions and the
 * invitation that tells somebody a gallery exists was reachable only by
 * finding her profile and landing on the right tab. The order a customer was
 * promised is: the wait, then the invitation, then the grid.
 *
 * These are source assertions because the sequencing IS the behaviour, and
 * this suite runs in node with no DOM to render it in.
 */
describe('the handover from the wizard', () => {
  const page = () => read('../pages/MyAiPage.tsx');

  it('keeps the screen with her instead of falling through to the grid', () => {
    const file = page();
    expect(file).toContain('setJustMade(companion.id);');
    // The comment that described the removed handover is gone with it.
    expect(file).not.toContain('No handover');
  });

  it('waits for the provider SAVE, not merely for her photograph', () => {
    /*
     * She can be photographed only once the save has minted her numeric id,
     * and the welcome offer is granted by that same save. Ending the wait at
     * the portrait opens the invitation on an offer that does not exist yet,
     * behind a button certain to fail -- the window `stillSettling` covers.
     */
    const file = page();
    expect(file).toContain(
      'stillSettling({ portraitStatus: her.portraitStatus, canAddPhotos: her.canAddPhotos })',
    );
    expect(file).toContain('const waiting = (companions?.some(outstanding) ?? false) || handingOver;');
  });

  /**
   * THE FROZEN HANDOVER, which staging caught and this suite had not.
   *
   * The screen waited for the provider save; the poll stopped one beat
   * earlier, when her portrait landed. `waiting` was already true, so the
   * effect never re-ran, and the handover sat against data that could no
   * longer change -- measured frozen at 2m53s on a companion the database had
   * finished with. The bug was not in either condition; it was in there being
   * TWO of them. So the test is that there is one.
   */
  it('polls on the same rule the screen waits on, not a shorter one', () => {
    const file = page();
    expect(file).toContain('if (!unsettled(next, justMade)) return;');
    // The old stop condition must not come back.
    expect(file).not.toContain('if (!next.some(outstanding)) return;');
    // And the effect re-reads justMade, so it restarts when that changes.
    expect(file).toContain('}, [waiting, justMade]);');
  });

  /**
   * SHE IS SEEN BEFORE SHE IS SOLD TO.
   *
   * The invitation opens with "<name> is ready!", which means nothing to
   * somebody who has not been shown her. It used to open the instant the
   * wait ended, over the GRID -- so the first sight of the companion they
   * had just spent a minute making was a sheet covering her up, and on a
   * phone the sheet is nearly the whole screen. Reported from staging by
   * the person who built the feature, looking at his own companion.
   *
   * Three beats now, on one screen: the wait, the reveal, the invitation
   * over her.
   */
  it('reveals her in the frame the spinner was holding', () => {
    const file = page();
    // Same screen, same frame: the spinner is swapped for her picture.
    expect(file).toContain('const ready = !handingOver;');
    expect(file).toContain('const portrait = absoluteMediaUrl(her.imageUrl);');
    expect(file).toContain('title={ready ? `${her.name} is ready` : `Making ${her.name}`}');
    // The hero frame takes the full picture, not the tile-sized copy.
    expect(file).not.toContain('src={tileSrc(');
  });

  it('gives her the screen to herself before the invitation opens', () => {
    const file = page();
    expect(file).toContain('{ready && invited && (');
    expect(file).toContain('setTimeout(() => setInvited(true), REVEAL_MS)');
    // Reset whenever the handover is not open, so returning never finds a
    // sheet already up; keyed on her id so a second companion gets the beat.
    expect(file).toContain('if (herId === null || handingOver) {');
    expect(file).toContain('}, [herId, handingOver]);');
  });

  it('never opens the invitation over the grid of everybody else', () => {
    const file = page();
    // One sheet, inside the handover's own return, which comes before the
    // grid's. If a second ever appears under the grid, this fails.
    expect(file.match(/<IntroOfferPopup/g) ?? []).toHaveLength(1);
    expect(file.indexOf('<IntroOfferPopup')).toBeLessThan(
      file.indexOf('<div className="grid grid-cols-2'),
    );
  });

  it('leaves a way off the waiting screen', () => {
    // The poll behind it is bounded, so a stalled provider job must not
    // leave somebody on a screen with no exit. She is already on the list.
    expect(page()).toContain('Skip to my companions');
  });

  it('gives the sheet the server clock, not a number that freezes', () => {
    // Same rule the sheet's own header sets out: a precomputed msLeft is
    // only as live as its parent's last render.
    const file = page();
    expect(file).toContain('<IntroOfferPopup');
    expect(file).toContain('clock={clock}');
    expect(file).not.toContain('msLeft=');
  });

  it('stops inviting on both ways out, so her own page does not ask again', () => {
    // Taken or declined, the invitation has been seen. Her page reads the
    // same record, and being asked twice is how an invitation becomes a nag.
    const file = page();
    expect(file.match(/rememberDressPromptDismissed\(/g) ?? []).toHaveLength(2);
  });
});

/**
 * THE FOURTH POLLER THAT MUST NOT APPEAR.
 *
 * The grid can now START a render -- the invitation opens there. It must not
 * also WATCH one. `RenderWatcher` stands down only on routes about her
 * (`/my-ai/<id>`), and the grid is not one, so the watcher is armed on this
 * very screen: a second announcement here would put two notices for one
 * photograph at the same fixed position, which is the bug that watcher was
 * built to end.
 */
describe('the grid starts a render and never announces one', () => {
  const page = () => read('../pages/MyAiPage.tsx');

  it('hands the render to the shell watcher', () => {
    expect(page()).toContain('watchRender({ companionId, name, photoId: photo.id });');
  });

  it('does not poll her gallery', () => {
    // Its own poll asks for the companion LIST. Asking for photographs here
    // would make it the fourth gallery poller and break the route-exclusion.
    const file = page();
    expect(file).toContain('myAiApi.list()');
    expect(file).not.toContain('myAiApi.photos(');
  });

  it('does not announce a landed photograph', () => {
    const file = page();
    expect(file).not.toContain('landedPhoto');
    expect(file).not.toContain('PhotoReadyToast');
  });

  it('does not release the slot it just filled', () => {
    // Releasing here would silence the watcher that is about to announce it.
    expect(page()).not.toContain('stopWatchingRender');
  });

  /**
   * ACCEPTING MOVES; BEING REFUSED DOES NOT.
   *
   * The grid cannot draw a wardrobe photograph being made -- a tile knows
   * about her portrait, and the companion record carries no status for a
   * gallery photograph -- so closing the sheet onto it would look exactly
   * like closing it onto nothing. Her page already draws it developing, so
   * that is where accepting goes.
   *
   * A REFUSAL MUST NOT MOVE ANYBODY. The sheet renders its own failure and
   * stays open, which is the only place a 402, a 409 or a 503 can be read;
   * navigating first would unmount it before onPick resolved and carry the
   * reason away with it. So the navigate sits on the success path only,
   * after the row is committed.
   */
  it('goes to her page once the photograph is commissioned', () => {
    const file = page();
    expect(file).toContain('navigate(`/my-ai/${companionId}`);');
    // After the POST resolved and the watch was set, never before.
    const commissioned = file.indexOf('watchRender({ companionId');
    const moved = file.indexOf('navigate(`/my-ai/${companionId}`);');
    expect(commissioned).toBeGreaterThan(-1);
    expect(moved).toBeGreaterThan(commissioned);
  });

  it('leaves a refused tap exactly where it was, with the sheet open', () => {
    const file = page();
    // The failure path returns the reason for the sheet to render; it does
    // not navigate, and it does not steal the notice into the page behind.
    expect(file).toContain('return { ok: false, message, needsCredits };');
    expect(file.match(/navigate\(/g) ?? []).toHaveLength(1);
  });

  it('asks the server for one render at a time, before it spends', () => {
    // The account-wide refusal is a 409; the button should know first.
    const file = page();
    expect(file).toContain('renderInProgress={renderRunning}');
    expect(file).toContain('if (creating.current) return PHOTO_ALREADY_IN_FLIGHT;');
  });
});
