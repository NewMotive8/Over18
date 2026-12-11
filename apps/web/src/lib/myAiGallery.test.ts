import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MY_AI_INTRO_OUTFITS, MY_AI_OUTFITS, outfitLabel, outfitSetting } from '@over18/shared';
import { galleryOrder } from '../components/my-ai/PhotoGrid';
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
    expect(page).toContain("photo.status === 'ready' && was.get(photo.id) === 'generating'");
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

/*
 * ── TOLD ONCE, NOT ONCE A POLL ────────────────────────────────────────────
 *
 * Both screens that announce a photograph poll every three seconds. The thing
 * that stops a toast every three seconds is that the comparison needs the
 * PREVIOUS status to have been 'generating' -- once it reads 'ready' on both
 * sides it can never match again. These hold that shape on both screens,
 * because it is the kind of condition somebody simplifies into a bug.
 */
describe('the same photograph is never announced twice', () => {
  const screens = [
    ['her own page', '../pages/MyAiCompanionPage.tsx'],
    ['the chat screen', '../pages/MyAiChatPage.tsx'],
  ] as const;

  for (const [where, file] of screens) {
    it(`announces a landing only against what was on screen before it, on ${where}`, () => {
      const page = read(file);
      expect(page).toMatch(/was\.get\(\w+\.id\) === 'generating'/);
      // A photograph is announced only from inside the comparison, never from
      // a bare "it is ready" test.
      expect(page).not.toMatch(/if \(\w+\.status === 'ready'\) set[A-Za-z]*rrived/);
    });

    it(`announces at most one photograph per poll, on ${where}`, () => {
      const page = read(file);
      // `find`, not `filter`: two landing together is one notice, not two.
      expect(page).toMatch(/const landed = \w+\.photos\.find\(/);
      expect(page).not.toContain('photos.filter((photo) => photo.status === \'ready\'');
    });

    it(`holds one announcement at a time, on ${where}`, () => {
      const page = read(file);
      // A single slot, so a second landing replaces the notice rather than
      // stacking another toast on top of it.
      expect(page).toMatch(/const \[arrived, setArrived\] = useState<MyAiPhoto \| null>\(null\)/);
    });

    it(`says nothing about a photograph that was already finished, on ${where}`, () => {
      const page = read(file);
      // The first load has nothing to compare against and must not announce.
      expect(page).toContain('if (before) {');
    });
  }
});
