import { existsSync, readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import {
  MY_AI_ART_STYLES,
  MY_AI_HAIR_COLOURS,
  MY_AI_EYE_COLOURS,
  MY_AI_DRAWN_HAIR_COLOURS,
  MY_AI_DRAWN_EYE_COLOURS,
  hairColoursFor,
  eyeColoursFor,
  tileSetFor,
  myAiTileUrl,
  MY_AI_CHOICES,
  MY_AI_ETHNICITIES,
  MY_AI_INTERESTS,
  MY_AI_MAX_INTERESTS,
  MY_AI_MAX_AGE,
  MY_AI_MIN_AGE,
  MY_AI_PHOTO_FIELDS,
  myAiDraftProblems,
  myAiEthnicityTileUrl,
  type MyAiDraft,
  type MyAiEthnicity,
  normaliseArtStyle,
} from '@over18/shared';
import { API_URL } from './api';
import { MY_AI_OUTFITS, MY_AI_PHOTO_IDEAS, myAiPhotoProblems } from '@over18/shared';
import { absoluteMediaUrl } from './media';

const COMPLETE: MyAiDraft = {
  artStyle: 'realistic',
  conversationStyle: 'flirty',
  relationshipStatus: '',
  ethnicity: 'latina',
  hairColour: 'blonde',
  hairStyle: 'shoulder',
  eyeColour: 'green',
  figure: 'curvy',
  breasts: 'large',
  butt: 'medium',
  personality: 'flirty',
  relationship: 'girlfriend',
  age: 24,
  name: 'Lisa',
  voice: 'Serena',
  job: 'nurse',
  interests: ['yoga', 'travel'],
};

/**
 * THE ETHNICITY RULE.
 *
 * "The selections throughout the creation flow correspond to the ethnicity
 * selection" is the product requirement this whole asset layout exists for, so
 * it is asserted directly rather than left to the component that happens to
 * call these functions today.
 */
describe('tiles follow the chosen ethnicity', () => {
  it('resolves every attribute tile inside the chosen ethnicity', () => {
    for (const ethnicity of MY_AI_ETHNICITIES) {
      for (const field of MY_AI_PHOTO_FIELDS) {
        for (const option of MY_AI_CHOICES[field]) {
          const url = myAiTileUrl(field, option.id, ethnicity.id);
          expect(url).toContain(`/create/realistic/${ethnicity.id}/`);
        }
      }
    }
  });

  it('changes every tile when the ethnicity changes, and nothing else', () => {
    const before = MY_AI_PHOTO_FIELDS.flatMap((field) =>
      MY_AI_CHOICES[field].map((o) => myAiTileUrl(field, o.id, 'white')),
    );
    const after = MY_AI_PHOTO_FIELDS.flatMap((field) =>
      MY_AI_CHOICES[field].map((o) => myAiTileUrl(field, o.id, 'asian')),
    );

    expect(before).toHaveLength(after.length);
    // Not one tile survives the switch — there is no shared/default set.
    expect(before.some((url) => after.includes(url))).toBe(false);
    // The option a user already picked is untouched by the switch: a choice is
    // a value, the photograph is only a view of it.
    expect(after[0].endsWith('hairColour-blonde.jpg')).toBe(true);
  });

  it('offers an identical option set whichever ethnicity is chosen', () => {
    // No ethnicity may be a narrower flow than another.
    for (const field of MY_AI_PHOTO_FIELDS) {
      const ids = MY_AI_CHOICES[field].map((o) => o.id);
      for (const ethnicity of MY_AI_ETHNICITIES) {
        const urls = ids.map((id) => myAiTileUrl(field, id, ethnicity.id));
        expect(new Set(urls).size).toBe(ids.length);
      }
    }
  });

  it('gives each ethnicity its own step-2 tile', () => {
    const urls = MY_AI_ETHNICITIES.map((e) => myAiEthnicityTileUrl(e.id));
    expect(new Set(urls).size).toBe(MY_AI_ETHNICITIES.length);
  });
});

describe('option lists', () => {
  it('has unique ids within every group', () => {
    for (const [field, options] of Object.entries(MY_AI_CHOICES)) {
      const ids = options.map((o) => o.id);
      expect(new Set(ids).size, `${field} has a duplicate id`).toBe(ids.length);
    }
    const interestIds = MY_AI_INTERESTS.map((o) => o.id);
    expect(new Set(interestIds).size).toBe(interestIds.length);
  });
});

describe('draft validation', () => {
  it('accepts a complete draft', () => {
    expect(myAiDraftProblems(COMPLETE)).toEqual([]);
  });

  it('reports every missing field on an empty draft', () => {
    // 11 single-choice fields + name + age + interests + artStyle.
    expect(myAiDraftProblems({})).toHaveLength(Object.keys(MY_AI_CHOICES).length + 4);
  });

  /*
   * Her style is checked on its own, OUTSIDE `MY_AI_CHOICES`, because it is
   * not an attribute the tiles can show: it is the medium the rest is drawn
   * in. These pin that it is genuinely required and genuinely closed, since
   * the provider answers an unknown style with a 400 rather than a default.
   */
  it('requires a style, and only one the provider will accept', () => {
    expect(myAiDraftProblems({ ...COMPLETE, artStyle: undefined })).toEqual(['artStyle']);
    expect(myAiDraftProblems({ ...COMPLETE, artStyle: 'hentai' })).toEqual(['artStyle']);
    for (const style of MY_AI_ART_STYLES) {
      expect(myAiDraftProblems({ ...COMPLETE, artStyle: style.id })).toEqual([]);
    }
  });

  it('refuses an id that is not on the list', () => {
    expect(myAiDraftProblems({ ...COMPLETE, breasts: 'enormous' })).toEqual(['breasts']);
    expect(myAiDraftProblems({ ...COMPLETE, ethnicity: 'martian' })).toEqual(['ethnicity']);
  });

  /*
   * The provider refuses under 21 server-side, so the wizard must refuse it
   * too — otherwise the flow fails at the last step for a reason the user was
   * never shown.
   */
  it('holds the 21 floor', () => {
    expect(myAiDraftProblems({ ...COMPLETE, age: MY_AI_MIN_AGE - 1 })).toEqual(['age']);
    expect(myAiDraftProblems({ ...COMPLETE, age: MY_AI_MIN_AGE })).toEqual([]);
    expect(myAiDraftProblems({ ...COMPLETE, age: 24.5 })).toEqual(['age']);
  });

  it('caps and de-duplicates interests, and allows none', () => {
    const tooMany = MY_AI_INTERESTS.slice(0, MY_AI_MAX_INTERESTS + 1).map((o) => o.id);
    expect(myAiDraftProblems({ ...COMPLETE, interests: tooMany })).toEqual(['interests']);
    expect(myAiDraftProblems({ ...COMPLETE, interests: ['yoga', 'yoga'] })).toEqual(['interests']);
    expect(myAiDraftProblems({ ...COMPLETE, interests: ['nothing-like-this'] })).toEqual([
      'interests',
    ]);
    expect(myAiDraftProblems({ ...COMPLETE, interests: [] })).toEqual([]);
  });

  it('requires a name with something in it', () => {
    expect(myAiDraftProblems({ ...COMPLETE, name: '   ' })).toEqual(['name']);
    expect(myAiDraftProblems({ ...COMPLETE, name: 'x'.repeat(200) })).toEqual(['name']);
  });
});

describe('asset addressing', () => {
  it('maps eye colour to the eyes- file stem', () => {
    // The draft field and the filename differ here and only here; a rename on
    // either side without the other silently 404s 25 tiles.
    expect(myAiTileUrl('eyeColour', 'blue', 'white' as MyAiEthnicity)).toBe(
      '/create/realistic/white/eyes-blue.jpg',
    );
  });
});

describe('her portrait is fetched from the API, not the web host', () => {
  /*
   * THE FIRST FINISHED COMPANION CAME OUT AS A BROKEN-IMAGE ICON.
   *
   * Her picture had downloaded and her row said ready; the card asked the
   * WEB host for `/api/my-ai/:id/image`, which is a static server with no
   * such route, and got HTML back. Every image in this app is addressed
   * through `absoluteMediaUrl` for exactly this reason, and the one new
   * surface that forgot is the one that broke.
   */
  it('every surface that shows her puts her through absoluteMediaUrl', () => {
    // The grid tile and her own page: the two places her picture is addressed.
    const tile = readFileSync(
      new URL('../components/my-ai/CompanionTile.tsx', import.meta.url),
      'utf8',
    );
    /*
     * The tile asks via `tileSrc` now, for a tile-sized copy rather than the
     * 720x1280 original -- which is what stopped her portrait blinking on
     * Android Chrome. That is still `absoluteMediaUrl` underneath, and the
     * assertion below pins it, so this indirection cannot quietly become a
     * second way of addressing an image that forgets the API host again.
     */
    expect(tile).toContain("import { tileSrc } from '../../lib/media'");
    expect(tile).toContain('src={tileSrc(companion.imageUrl)}');

    const media = readFileSync(new URL('./media.ts', import.meta.url), 'utf8');
    expect(media).toMatch(/export function tileSrc[\s\S]*?absoluteMediaUrl\(raw\)/);

    const her = readFileSync(new URL('../pages/MyAiCompanionPage.tsx', import.meta.url), 'utf8');
    expect(her).toContain('absoluteMediaUrl(companion.imageUrl)');

    // Never the bare path, which is what resolved against the wrong origin.
    for (const source of [tile, her]) expect(source).not.toContain('src={companion.imageUrl}');
  });

  it('the helper keeps an /api/ path pointed at the API', () => {
    // Guards the assumption above: the route the server hands back starts
    // with /api/, which is the only prefix the helper rewrites.
    expect(absoluteMediaUrl('/api/my-ai/abc/image')).toBe(`${API_URL}/api/my-ai/abc/image`);
  });
});

describe('her age', () => {
  it('runs from 21 to 55', () => {
    expect(MY_AI_MIN_AGE).toBe(21);
    expect(MY_AI_MAX_AGE).toBe(55);
    expect(myAiDraftProblems({ ...COMPLETE, age: MY_AI_MAX_AGE })).toEqual([]);
    expect(myAiDraftProblems({ ...COMPLETE, age: MY_AI_MAX_AGE + 1 })).toEqual(['age']);
  });
});

describe('naming her is a step, not a row on the review', () => {
  /*
   * Name and age were pre-filled tap-to-expand rows on the confirm screen,
   * and the flow read as having no way to name her at all -- reported after
   * using it. A decision the user is meant to make needs a heading.
   */
  it('step 5 asks for both, and will not continue without a name', () => {
    const flow = readFileSync(
      new URL('../components/my-ai/CreateFlow.tsx', import.meta.url),
      'utf8',
    );
    expect(flow).toContain(
      "['name', 'age', 'personality', 'conversationStyle', 'relationship'],",
    );
    expect(flow).toContain('id="my-ai-name"');
    expect(flow).toContain('id="my-ai-age"');
  });

  it('an empty name is a problem the step can see', () => {
    // Which is what makes Continue go dim rather than failing at the end.
    expect(myAiDraftProblems({ ...COMPLETE, name: '' })).toEqual(['name']);
  });
});

describe('being short of Credits', () => {
  /*
   * The one refusal a customer can actually do something about. Before photos
   * cost anything this state did not exist; now it does, and a bare sentence
   * in a red box is a dead end. It carries a way to the store, and ONLY for
   * this refusal -- "Get Credits" under "we could not delete that photo" would
   * be nonsense.
   */
  const her = () => readFileSync(new URL('../pages/MyAiCompanionPage.tsx', import.meta.url), 'utf8').replace(/\r\n/g, '\n');

  it('offers a way to the Credits store, and only for that refusal', () => {
    const page = her();
    expect(page).toContain("err.code === 'insufficient_credits'");
    expect(page).toContain('{noticeNeedsCredits && (');
    expect(page).toContain('to="/credits"');
    expect(page).toContain('Get Credits');
  });

  it('never leaves the link on an unrelated message', () => {
    /*
     * Every place that puts a message in that box clears the flag first. A
     * stale link would send someone to buy Credits because a delete failed.
     */
    const page = her();
    const notices = [...page.matchAll(/setNotice\(/g)].length;
    const clears = [...page.matchAll(/setNoticeNeedsCredits\(/g)].length;
    expect(notices).toBeGreaterThan(0);
    // One set per notice-raising path, plus the one that sets it true.
    expect(clears).toBeGreaterThanOrEqual(4);
  });
});

describe('deleting, which is permanent', () => {
  /*
   * Deleting moved OFF the feed card when the feed became full-bleed: a
   * picture you scroll past should not carry a destructive control, and the
   * actions that are about HER belong on her own page.
   */
  const her = () =>
    readFileSync(new URL('../pages/MyAiCompanionPage.tsx', import.meta.url), 'utf8');

  it('asks before deleting her, and says what else goes', () => {
    const page = her();
    expect(page).toContain('Delete {companion.name}?');
    expect(page).toContain('of her photos go. This cannot be undone.');
    expect(page).toContain('Keep her');
  });

  /*
   * THE PER-PHOTO DELETE MOVED INTO THE VIEWER when the gallery became a
   * grid. A destructive control on a thumbnail three-across is a control
   * somebody hits with their thumb while scrolling; it now sits on the
   * full-screen photograph, where it is unambiguous which one goes.
   *
   * The PROMISE is unchanged, which is why this test followed it rather than
   * being deleted with the old layout: nothing is deleted without asking.
   */
  const viewer = () =>
    readFileSync(new URL('../components/my-ai/PhotoViewer.tsx', import.meta.url), 'utf8');

  it('asks before deleting one photo, on that photograph', () => {
    const page = viewer();
    expect(page).toContain('aria-label={`Delete this photo of ${name}`}');
    expect(page).toContain('onClick={() => setConfirming(true)}');
    expect(page).toContain('Delete this photo?');
  });

  it('cannot carry a primed Delete onto the next photograph', () => {
    // Paging with the question up would arm it over somebody else's picture.
    expect(viewer()).toContain('setConfirming(false);');
  });

  it('says plainly that deleting her original picture does not delete her', () => {
    // She survives it: the provider keeps its own reference, so new photos
    // still work. Somebody about to press a permanent button deserves that.
    expect(viewer()).toContain('stays, and you can still make new photos of her');
  });

  it('has client calls for both', () => {
    const api = readFileSync(new URL('./api.ts', import.meta.url), 'utf8');
    expect(api).toContain('remove(id: string): Promise<void>');
    expect(api).toContain('removePhoto(id: string, photoId: string): Promise<void>');
  });

  it('the feed card carries no destructive control at all', () => {
    const feed = readFileSync(new URL('../pages/MyAiPage.tsx', import.meta.url), 'utf8');
    expect(feed).not.toContain('TrashIcon');
    expect(feed).not.toContain('myAiApi.remove');
  });
});

describe('the review step shows its choices instead of hiding them', () => {
  /*
   * Voice, job and interests were collapsed rows: a pre-filled value and a
   * chevron. Reported twice over, in two different forms -- "there is no way
   * to name her", then "I cannot see that I can edit these". A chevron says
   * something is hidden; it does not invite anyone to look.
   */
  const flow = () =>
    readFileSync(new URL('../components/my-ai/CreateFlow.tsx', import.meta.url), 'utf8');

  it('lays voice, job and interests out in the open', () => {
    const source = flow();
    expect(source).toContain('<VoicePicker value={draft.voice}');
    expect(source).toContain('<OptionChips label="Job"');
    expect(source).toContain('label="Interests"');
    // None of the three is behind a fold any more.
    expect(source).not.toContain("term=\"Voice\"");
    expect(source).not.toContain("term=\"Job\"");
    expect(source).not.toContain("term=\"Interests\"");
  });

  it('plays the sample from the API, by the name the wizard shows', () => {
    const picker = readFileSync(
      new URL('../components/my-ai/VoicePicker.tsx', import.meta.url),
      'utf8',
    );
    // The API host, not the web host -- same trap as her portrait.
    expect(picker).toContain('`${API_URL}/api/voice-samples/${encodeURIComponent(voice)}`');
    // Choosing and hearing are one tap: a separate play button makes hearing
    // the voice an optional extra step, and optional extra steps go untaken.
    expect(picker).toContain('onClick={() => pick(voice.id)}');
    expect(picker).toContain('onChange(voice);');
    // A voice with no sample stays selectable.
    expect(picker).toContain('setSilent((prev) => new Set(prev).add(voice));');
  });
});

describe('asking for another photo of her', () => {
  const composer = () =>
    readFileSync(new URL('../components/my-ai/PhotoComposer.tsx', import.meta.url), 'utf8');

  it('is a menu AND a box, and the box is still the one that decides', () => {
    /*
     * There are outfit chips now, because picking one has to bring a setting
     * that suits it and that is not work worth handing to someone who just
     * wants to see her in a dress.
     *
     * But the box stays, and this holds it there. The feature was asked for
     * as "any clothes and background of their choosing", and a menu that
     * REPLACED the box would be a smaller feature wearing this one's name.
     */
    const source = composer();
    expect(source).toContain('<textarea');
    expect(source).toContain('MY_AI_OUTFITS.map');
    expect(source).toContain(
      "onCreate(outfit ? { outfit, style } : { prompt: prompt.trim(), style })",
    );
  });

  it('offers starting points that only fill the box', () => {
    // One tap replaces a blank box with an editable sentence; nothing locks.
    // Picking one also clears any chosen outfit, since only one is ever sent.
    expect(composer()).toContain('setPrompt(idea);');
    expect(MY_AI_PHOTO_IDEAS.length).toBeGreaterThan(4);
  });

  it('lets the two choices clear each other, so neither is sent by accident', () => {
    const source = composer();
    // Typing wins over a lit chip, and a chip clears the box.
    expect(source).toContain('setOutfit(null);');
    expect(source).toContain('setPrompt(\'\');');
    // Tapping the lit chip again unpicks it — the only way back to the box
    // without deleting a sentence.
    expect(source).toContain('setOutfit((current) => (current === id ? null : id));');
  });

  it('refuses an empty or oversized description, on both sides', () => {
    expect(myAiPhotoProblems({ prompt: '', style: 'glam' })).toContain('prompt');
    expect(myAiPhotoProblems({ prompt: '  ', style: 'glam' })).toContain('prompt');
    expect(myAiPhotoProblems({ prompt: 'x'.repeat(400), style: 'glam' })).toContain('prompt');
    expect(myAiPhotoProblems({ prompt: 'In a red bikini', style: 'glam' })).toEqual([]);
  });

  it('accepts only the provider’s two looks', () => {
    expect(myAiPhotoProblems({ prompt: 'ok then', style: 'amateur' })).toEqual([]);
    expect(myAiPhotoProblems({ prompt: 'ok then', style: 'cinematic' })).toContain('style');
    expect(myAiPhotoProblems({ prompt: 'ok then' })).toContain('style');
  });

  /*
   * ONE AT A TIME, SAID RATHER THAN ENFORCED BY A DEAD BUTTON.
   *
   * The guard moved with the control: there is no "New photo" button any more,
   * there is a + Add tab. Opening it while a render is running shows what is
   * happening instead of a wardrobe whose Create the server would refuse.
   */
  it('makes one at a time, and says so while one is running', () => {
    const page = readFileSync(new URL('../pages/MyAiCompanionPage.tsx', import.meta.url), 'utf8');
    expect(page).toContain("'A photo is being made. You can add another as soon as it lands.'");
    // The wardrobe is behind the check, not beside it.
    expect(page).toMatch(/tab === 'add' \? \(\s*\n\s*busy \? \(/);
  });

  /*
   * HER OPENING PHOTOGRAPH IS ONE OF THE ONES BEING MADE.
   *
   * She is reachable about a minute before it lands, so this page is now
   * routinely open while that render is running. Her portrait is not a row in
   * `photos` — it lands on her own record — so without `portraitStatus` the
   * button would look available, and pressing it would either be refused or
   * start a second provider render alongside the first.
   */
  it('counts her first photograph as one being made', () => {
    const page = readFileSync(new URL('../pages/MyAiCompanionPage.tsx', import.meta.url), 'utf8');
    expect(page).toContain("const portraitPending = companion.portraitStatus === 'pending';");
    expect(page).toContain('const busy = portraitPending ||');
    // Her own render is named as the reason, not lumped in with a photograph.
    expect(page).toContain('Her first photo lands in about a minute.');
  });
});

describe('nothing crops her face', () => {
  /*
   * REPORTED FROM THE LIVE FEED: "we cut the head of the characters."
   *
   * The frames were `aspect-[3/4]` with `object-cover`, the provider returns
   * 720x1280 (9:16), and a taller picture poured into a shorter box is cropped
   * top AND bottom in equal measure. The top of a portrait is somebody's head.
   *
   * ── WHY THE RULE IS NOT "NEVER CROP" ANY MORE ────────────────────────────
   *
   * It was, for a while, because the feed was a stack of full-bleed cards and
   * a picture there could simply set its own height. The feed is now the same
   * 3:4 grid Favourites uses, and uniform tiles of a 9:16 render CANNOT all
   * show the whole picture -- that is what makes a grid a grid.
   *
   * So the rule is the one that actually prevents the reported defect, and it
   * is now enforced everywhere rather than in one component: a cover-crop of a
   * companion's picture is ANCHORED TO THE TOP. What goes is her feet. The
   * whole photograph is never more than a tap away, in a viewer that contains
   * it rather than covering it.
   */
  const surfaces = [
    '../pages/MyAiPage.tsx',
    '../pages/MyAiCompanionPage.tsx',
    '../components/my-ai/CompanionTile.tsx',
    '../components/my-ai/PhotoGrid.tsx',
  ];

  it('never crops a companion picture from the centre, on any surface', () => {
    for (const rel of surfaces) {
      const source = readFileSync(new URL(rel, import.meta.url), 'utf8');
      // A bare `object-cover` IS the centred crop that cut heads.
      expect(source, rel).not.toMatch(/className="[^"]*object-cover(?! object-top)/);
    }
  });

  /*
   * THE HERO IS THE THIRD PLACE SHE IS CROPPED, and it was missed the first
   * time: the profile hero reaches `object-position` through `HeroMedia`'s
   * `focal` prop rather than a class, so the class-level guards above never
   * saw it. Its frame is 4/5 and her portrait is 9:16, and the centre anchor
   * it used for stills took the surplus half off the top -- which is her head.
   *
   * Found on staging, on a companion created a minute earlier.
   */
  it('anchors her hero to the top too, which no class-level check would catch', () => {
    expect(readFileSync(new URL('../pages/MyAiCompanionPage.tsx', import.meta.url), 'utf8'))
      .toContain('imageFocal="upper"');
  });

  it('anchors the grid and the tile to the top, so a face is never what goes', () => {
    for (const rel of ['../components/my-ai/CompanionTile.tsx', '../components/my-ai/PhotoGrid.tsx']) {
      const source = readFileSync(new URL(rel, import.meta.url), 'utf8');
      expect(source, rel).toMatch(/className="[^"]*object-cover object-top/);
    }
  });

  it('keeps a shape on the tile, so a companion still being drawn holds her place', () => {
    // The placeholder has no intrinsic size, and a tile that collapsed while
    // she was being made would reflow the whole grid when she landed.
    const tile = readFileSync(
      new URL('../components/my-ai/CompanionTile.tsx', import.meta.url),
      'utf8',
    );
    expect(tile).toContain('aspect-[3/4]');
  });

  it('shows the photograph whole in the viewer, at whatever ratio came back', () => {
    const page = readFileSync(
      new URL('../components/my-ai/PhotoViewer.tsx', import.meta.url),
      'utf8',
    );
    expect(page).toContain('object-contain');
    expect(page).not.toMatch(/className="[^"]*object-cover/);
  });
});

describe('nobody loses her while she is made', () => {
  /*
   * Creating a companion is two provider jobs — she is drawn, then she is
   * photographed — and they cannot be collapsed: the photograph is generated
   * FROM her, so she has to exist first.
   *
   * THE WAIT USED TO BE HIDDEN, and that was the wrong trade. Dropping onto
   * the grid meant her first minute was a shimmering placeholder among
   * finished companions, which reads as a broken tile rather than as hers
   * being made. The wait has a screen of its own again — see the handover
   * tests in myAiGallery.test.ts for the sequencing.
   *
   * What has NOT changed, and is what this block defends, is that she is on
   * the list from the moment the request is accepted. The handover is a view
   * of her, never the only place she exists: skip it, reload, or tap another
   * tab and she is still there.
   */
  const page = () => readFileSync(new URL('../pages/MyAiPage.tsx', import.meta.url), 'utf8');

  it('puts her on the list before showing anybody anything', () => {
    const source = page();
    expect(source).toContain('setCompanions((prev) => [companion, ...(prev ?? [])]);');
    // The handover holds an id and reads her back out of the polled list; it
    // never holds the only copy of her.
    expect(source).toContain('setJustMade(companion.id);');
    expect(source).toContain("companions?.find((c) => c.id === justMade)");
  });

  /*
   * ── IT WATCHES THE PICTURE, NOT HER ───────────────────────────────────────
   *
   * `status` reaches 'ready' as soon as she is DRAWN, which is about a minute
   * before her opening photograph arrives. Polling on `status` alone would
   * therefore stop at the earlier of the two waits and her picture would
   * never appear without a reload — so the condition is the photograph's own
   * progress, which covers both at once.
   */
  it('keeps the list fresh until her picture has settled, not just until she exists', () => {
    const source = page();
    expect(source).toContain("c.status === 'generating' || c.portraitStatus === 'pending'");
    expect(source).toContain(
      'const waiting = (companions?.some(outstanding) ?? false) || handingOver;',
    );
    expect(source).toContain('if (!waiting) return;');
    expect(source).toContain('if (!unsettled(next, justMade)) return;');
    // And it is bounded: an unbounded poll is a tab that heats a phone.
    expect(source).toContain('attempts < POLL_MAX_ATTEMPTS');
  });

  /*
   * A LOST PHOTOGRAPH MUST NOT READ AS ONE STILL COMING. 'pending' and
   * 'failed' are distinct for exactly this reason: if they collapsed, a
   * companion whose picture failed would be polled for until the tab closed.
   */
  it('tells a developing photograph apart from one that will never arrive', () => {
    // On the tile now, which is where a companion on the list is drawn.
    const source = readFileSync(
      new URL('../components/my-ai/CompanionTile.tsx', import.meta.url),
      'utf8',
    );
    expect(source).toContain("companion.portraitStatus === 'pending' ?");
    expect(source).toContain(
      "label={companion.status === 'ready' ? 'Her photo is developing' : 'Creating…'}",
    );
    expect(source).toContain('No photo yet');
  });
});

/**
 * ── DRESSING HER ────────────────────────────────────────────────────────────
 *
 * An outfit is a TAP that has to produce a garment and a setting that suits
 * it, so it crosses the wire as an id and the server composes both. A
 * description is anything the user says in their own words. The box does not
 * go away: a menu that replaced it would be a smaller feature wearing this
 * one's name.
 */
describe('choosing what she wears', () => {
  it('takes an outfit on its own', () => {
    expect(myAiPhotoProblems({ outfit: 'lingerie', style: 'glam' })).toEqual([]);
    expect(myAiPhotoProblems({ outfit: 'bikini', style: 'amateur' })).toEqual([]);
  });

  it('accepts every outfit the picker can show', () => {
    // A chip the validator rejects is a button that cannot be pressed.
    for (const { id } of MY_AI_OUTFITS) {
      expect(myAiPhotoProblems({ outfit: id, style: 'glam' }), id).toEqual([]);
    }
  });

  it('rejects an outfit that is not one of ours', () => {
    expect(myAiPhotoProblems({ outfit: 'spacesuit', style: 'glam' })).toContain('outfit');
    expect(myAiPhotoProblems({ outfit: 42, style: 'glam' })).toContain('outfit');
  });

  it('refuses both at once rather than guessing which setting wins', () => {
    const problems = myAiPhotoProblems({
      outfit: 'bikini',
      prompt: 'In a ballgown at the opera',
      style: 'glam',
    });
    expect(problems).toContain('outfit');
    expect(problems).toContain('prompt');
  });

  it('still wants one of them', () => {
    expect(myAiPhotoProblems({ style: 'glam' })).toContain('prompt');
    expect(myAiPhotoProblems({ outfit: '', prompt: '', style: 'glam' })).toContain('prompt');
  });

  it('keeps the box, and keeps it working', () => {
    const composer = readFileSync(
      new URL('../components/my-ai/PhotoComposer.tsx', import.meta.url),
      'utf8',
    );
    // Chips above, box below — not instead of.
    expect(composer).toContain('Dress her in');
    expect(composer).toContain('or describe it yourself');
    expect(composer).toContain('MY_AI_OUTFITS.map');
    expect(composer).toContain('MY_AI_PHOTO_IDEAS.map');
    // Exactly one of the two is ever sent.
    expect(composer).toContain(
      "onCreate(outfit ? { outfit, style } : { prompt: prompt.trim(), style })",
    );
  });

  it('offers only clothed outfits in the prompt that says “dress her up”', () => {
    /*
     * Explicit requests are not removed from the product — they are typed
     * into the box, in the user's own words, rather than tapped from a list
     * the app put in front of them right after she was created.
     */
    for (const { label } of MY_AI_OUTFITS) {
      expect(label).not.toMatch(/nude|naked|topless/i);
    }
  });

  it('will not offer a photo button that is certain to fail', () => {
    /*
     * Her picture arrives before the provider finishes saving her, and the
     * image endpoint takes only the id that save mints. So the invitation
     * waits on `canAddPhotos` rather than on her being `ready`.
     */
    const prompt = readFileSync(
      new URL('../components/my-ai/DressHerPrompt.tsx', import.meta.url),
      'utf8',
    );
    expect(prompt).toContain('disabled={!canAddPhotos}');
    expect(prompt).toContain('Finishing her off');
  });

  it('asks once per companion, not once per visit', () => {
    const prompt = readFileSync(
      new URL('../components/my-ai/DressHerPrompt.tsx', import.meta.url),
      'utf8',
    );
    expect(prompt).toContain('wasDressPromptDismissed');
    expect(prompt).toContain('rememberDressPromptDismissed');
    // Storage can throw or come back empty in a private window; a prompt that
    // cannot remember must still be dismissible.
    expect(prompt.match(/try \{/g)?.length ?? 0).toBeGreaterThanOrEqual(2);
    expect(prompt).toContain('catch {');
  });
});

/*
 * ── THE TWO-LEVEL STYLE QUESTION ────────────────────────────────────────────
 *
 * Source guards, because this repo has no DOM test stack on purpose (see
 * apps/web/vitest.config.ts) and the thing worth protecting here is a
 * STRUCTURE: that the first screen asks photograph-or-drawing and nothing
 * else. It once offered five side-by-side cards, which asked everyone to
 * rank watercolour against a photograph -- not a comparison anyone is
 * making -- and later two cards plus a sub-question that opened in place
 * under only one of them. There is now one drawn style, so there is one
 * question.
 */
describe('choosing how she is drawn', () => {
  const flow = readFileSync(
    new URL('../components/my-ai/CreateFlow.tsx', import.meta.url),
    'utf8',
  );

  it('asks one question: photograph or drawing', () => {
    expect(flow).not.toContain('DRAWN_STYLES');
    expect(flow).not.toContain('Which kind?');
  });

  it('leaves the realistic path exactly one tap, as it has always been', () => {
    expect(flow).toContain("onPick={() => set('artStyle', 'realistic')}");
  });

  it('picks the one drawn style there is', () => {
    expect(flow).toContain("const DRAWN = 'anime' as const;");
    expect(flow).toContain("onPick={() => set('artStyle', DRAWN)}");
  });

  it('has one drawn style and one photographed, each with its own tiles', () => {
    expect(MY_AI_ART_STYLES.filter((s) => s.drawn).map((s) => s.id)).toEqual(['anime']);
    expect(MY_AI_ART_STYLES.filter((s) => !s.drawn).map((s) => s.id)).toEqual(['realistic']);
  });

  it('carries a sample for every style, so no card is a blank square', () => {
    for (const style of MY_AI_ART_STYLES) {
      expect(flow).toContain(`${style.id}: '/create/style-${style.id}.jpg'`);
    }
  });
});

/*
 * Her status is the one optional answer in a flow where everything else is
 * required, and it is optional because the question above it already implies
 * an answer. These pin that absence stays absent.
 */
describe('the relationship status override', () => {
  it('treats an unset status as correct, not as a missing answer', () => {
    expect(myAiDraftProblems({ ...COMPLETE, relationshipStatus: '' })).toEqual([]);
    expect(myAiDraftProblems({ ...COMPLETE, relationshipStatus: undefined })).toEqual([]);
  });

  it('still refuses one that is set and not on the list', () => {
    expect(myAiDraftProblems({ ...COMPLETE, relationshipStatus: 'betrothed' })).toEqual([
      'relationshipStatus',
    ]);
  });

  it('never lets the no-override sentinel reach the draft', () => {
    const flow = readFileSync(
      new URL('../components/my-ai/CreateFlow.tsx', import.meta.url),
      'utf8',
    );
    expect(flow).toContain("set('relationshipStatus', v === IMPLIED ? '' : v)");
  });
});

/*
 * ── THE DRAWN LIBRARY ───────────────────────────────────────────────────────
 *
 * Two things are easy to break here and expensive to notice. A photographic
 * companion silently gaining a colour she has no tile for, and the drawn
 * flow asking for tiles down a per-ethnicity path that was never filled.
 */
const idsOf = (options: readonly { id: string }[]): string[] => options.map((o) => o.id);

describe('the colours only a drawing can have', () => {
  it('leaves the photographs exactly as they were', () => {
    expect(hairColoursFor('realistic')).toEqual(MY_AI_HAIR_COLOURS);
    expect(eyeColoursFor('realistic')).toEqual(MY_AI_EYE_COLOURS);
  });

  it('offers the extra colours on every drawn style, not just anime', () => {
    for (const style of MY_AI_ART_STYLES.filter((s) => s.drawn)) {
      const hair = idsOf(hairColoursFor(style.id));
      const eyes = idsOf(eyeColoursFor(style.id));
      expect(hair).toContain('green');
      expect(hair).toContain('white');
      expect(hair).toContain('purple');
      expect(eyes).toContain('red');
      expect(eyes).toContain('yellow');
      expect(eyes).toContain('purple');
    }
  });

  it('keeps the base colours first, so the common answers stay where they were', () => {
    const hair = idsOf(hairColoursFor('anime'));
    expect(hair.slice(0, MY_AI_HAIR_COLOURS.length)).toEqual(idsOf(MY_AI_HAIR_COLOURS));
    expect(hair).toHaveLength(MY_AI_HAIR_COLOURS.length + MY_AI_DRAWN_HAIR_COLOURS.length);
    const eyes = idsOf(eyeColoursFor('anime'));
    expect(eyes).toHaveLength(MY_AI_EYE_COLOURS.length + MY_AI_DRAWN_EYE_COLOURS.length);
  });

  it('accepts green hair on a drawing and refuses it on a photograph', () => {
    expect(myAiDraftProblems({ ...COMPLETE, artStyle: 'anime', hairColour: 'green' })).toEqual([]);
    expect(myAiDraftProblems({ ...COMPLETE, artStyle: 'realistic', hairColour: 'green' })).toEqual([
      'hairColour',
    ]);
  });

  it('accepts red eyes on a drawing and refuses them on a photograph', () => {
    expect(myAiDraftProblems({ ...COMPLETE, artStyle: 'anime', eyeColour: 'red' })).toEqual([]);
    expect(myAiDraftProblems({ ...COMPLETE, artStyle: 'realistic', eyeColour: 'red' })).toEqual([
      'eyeColour',
    ]);
  });
});

describe('where a drawn tile is looked for', () => {
  it('gives every style its own library -- no style borrows another', () => {
    expect(tileSetFor('realistic')).toBe('realistic');
    expect(tileSetFor('anime')).toBe('anime');
    // The reason the other drawn styles went: each would need 42 tiles of
    // its own, and without them it shows anime art to someone who did not
    // ask for anime.
    expect(MY_AI_ART_STYLES.map((s) => s.id)).toEqual(['realistic', 'anime']);
  });

  it('resolves a withdrawn drawn style to anime, never to a photograph', () => {
    for (const gone of ['webtoon', 'watercolour', 'artificial']) {
      expect(normaliseArtStyle(gone)).toBe('anime');
    }
    expect(normaliseArtStyle('realistic')).toBe('realistic');
    expect(normaliseArtStyle('anime')).toBe('anime');
    expect(normaliseArtStyle(undefined)).toBe('realistic');
    expect(normaliseArtStyle('nonsense')).toBe('realistic');
  });

  it('keeps the ethnicity on a drawn path as well as a photographic one', () => {
    expect(myAiTileUrl('hairColour', 'green', 'asian', 'anime')).toBe(
      '/create/anime/asian/hairColour-green.jpg',
    );
    expect(myAiTileUrl('hairColour', 'blonde', 'asian', 'realistic')).toBe(
      '/create/realistic/asian/hairColour-blonde.jpg',
    );
  });

  it('gives every ethnicity its own drawn tile for anything showing a body', () => {
    for (const field of MY_AI_PHOTO_FIELDS) {
      if (field === 'eyeColour') continue;
      const urls = MY_AI_ETHNICITIES.map((e) => myAiTileUrl(field, MY_AI_CHOICES[field][0].id, e.id, 'anime'));
      expect(new Set(urls).size).toBe(MY_AI_ETHNICITIES.length);
    }
  });

  it('shares the drawn eye tiles, because a crop of one eye barely shows skin', () => {
    const urls = MY_AI_ETHNICITIES.map((e) => myAiTileUrl('eyeColour', 'blue', e.id, 'anime'));
    expect(new Set(urls).size).toBe(1);
    expect(urls[0]).toBe('/create/anime/eyes-blue.jpg');
    // The photographic eye tiles are NOT shared -- only the drawn ones.
    const photo = MY_AI_ETHNICITIES.map((e) => myAiTileUrl('eyeColour', 'blue', e.id, 'realistic'));
    expect(new Set(photo).size).toBe(MY_AI_ETHNICITIES.length);
  });

  /*
   * The resolver is only half the promise. A path it returns that has no file
   * behind it is a broken tile in the wizard, and nothing else in the suite
   * would notice -- a missing picture is not a type error and not a failed
   * render, it is a 404 the operator finds by eye. So walk every path the
   * resolver can produce, for every style, ethnicity and option, and open it.
   */
  it('has a real file behind every tile path the resolver can produce', () => {
    const missing: string[] = [];
    for (const style of MY_AI_ART_STYLES) {
      for (const ethnicity of MY_AI_ETHNICITIES) {
        for (const field of MY_AI_PHOTO_FIELDS) {
          for (const option of MY_AI_CHOICES[field]) {
            const url = myAiTileUrl(field, option.id, ethnicity.id, style.id);
            const file = new URL(`../../public${url}`, import.meta.url);
            if (!existsSync(file)) missing.push(url);
          }
        }
        const eth = myAiEthnicityTileUrl(ethnicity.id, style.id);
        if (!existsSync(new URL(`../../public${eth}`, import.meta.url))) missing.push(eth);
      }
    }
    expect([...new Set(missing)]).toEqual([]);
  });

  it('warms the tiles for the style being drawn, not for the photographs', () => {
    const flow = readFileSync(
      new URL('../components/my-ai/CreateFlow.tsx', import.meta.url),
      'utf8',
    );
    expect(flow).toContain('myAiTileUrl(field, option.id, ethnicity, artStyle)');
  });
});
