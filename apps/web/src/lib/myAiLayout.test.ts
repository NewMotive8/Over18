import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * MY AI, LAID OUT LIKE THE REST OF THE APP.
 *
 * Two screens changed shape: the list became the 3:4 grid Favourites uses,
 * and a companion's own page became the character profile — the same hero,
 * identity, actions row and pill tab bar, with + Add where About would be.
 *
 * These are source-text assertions because what is being promised IS the
 * layout: that the two grids are the same grid, that the profile parts are
 * the shared ones rather than lookalikes, and that the words in the tab bar
 * are the agreed words. Line endings are normalised because git checks this
 * repository out with CRLF on Windows and LF on CI, and a multi-line match
 * without that passes in one place and fails in the other for no reason to do
 * with the code.
 */
const read = (rel: string) =>
  readFileSync(new URL(rel, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

/**
 * The same file with its block comments taken out.
 *
 * For the handful of assertions that say a word must NOT appear: these
 * components explain in prose exactly why they do not have an About tab or a
 * Posts label, so matching the raw file would fail on the explanation and
 * reward deleting it.
 */
const code = (rel: string) => read(rel).replace(/\/\*[\s\S]*?\*\//g, '');

const list = () => read('../pages/MyAiPage.tsx');
const tile = () => read('../components/my-ai/CompanionTile.tsx');
const her = () => read('../pages/MyAiCompanionPage.tsx');
const tabs = () => read('../components/my-ai/CompanionTabs.tsx');

describe('the list is the Favourites grid', () => {
  /*
   * They hold the same kind of thing — characters that are mine — and used to
   * present it as two different kinds of screen: a grid you take in at a
   * glance, and a stack of full-bleed cards you scrolled one companion at a
   * time. With five companions the fifth was four screens down.
   */
  it('uses the same columns and the same gap as Favourites', () => {
    const grid = 'grid grid-cols-2 gap-3 sm:grid-cols-3';
    expect(read('../pages/FavouritesPage.tsx')).toContain(grid);
    expect(list()).toContain(grid);
  });

  it('uses the same tile frame as a Favourites tile', () => {
    const frame = 'aspect-[3/4] overflow-hidden rounded-2xl border border-white/5 bg-zinc-900';
    expect(read('../pages/FavouritesPage.tsx')).toContain(frame);
    expect(tile()).toContain(frame);
  });

  it('names her the way every other card in the app names a character', () => {
    // `CardNameAge` is the one component that decides how a name and an age
    // sit together on a card. Five surfaces had drifted into four answers
    // before it existed; a sixth writing its own markup would start that again.
    expect(tile()).toContain("import CardNameAge, { cardAriaLabel } from '../lobby/CardNameAge'");
    expect(tile()).toContain('<CardNameAge name={companion.name} age={companion.age} />');
  });

  it('keeps Create New at the top right, beside the heading', () => {
    const source = list();
    expect(source).toContain('Create New');
    // Beside the title, not stretched across the screen above the tiles.
    expect(source).toContain('<div className="flex items-start justify-between gap-3">');
    expect(source).not.toContain('Create new AI');
  });

  it('still shows a companion who has no picture, rather than dropping her', () => {
    /*
     * A favourite with nothing publishable is not shown at all. A companion
     * always is: she is theirs, including in the minute she is being drawn and
     * including when her photograph failed. Vanishing would read as lost.
     */
    const source = tile();
    expect(source).toContain("companion.status === 'failed'");
    expect(source).toContain("companion.portraitStatus === 'pending'");
    expect(source).toContain('No photo yet');
  });

  it('shrinks the countdown to fit a tile instead of overflowing it', () => {
    // The full pill is wider than a tile in a two-up grid.
    expect(tile()).toContain('compact');
    expect(read('../components/my-ai/OfferCountdown.tsx')).toContain('compact?: boolean;');
  });
});

describe('her page is the character profile', () => {
  it('is built from the shared profile parts, not lookalikes of them', () => {
    const source = her();
    for (const part of ['ProfileHero', 'ProfileIdentity', 'ProfileActions']) {
      expect(source, part).toContain(`import ${part} from '../components/profile/${part}'`);
    }
  });

  it('uses the same two-column desktop split as a character page', () => {
    const split =
      'lg:grid lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:items-start lg:gap-10';
    expect(read('../pages/CharacterDetailPage.tsx')).toContain(split);
    expect(her()).toContain(split);
  });

  it('gets the shell chrome a profile gets, so its hero is full-bleed', () => {
    /*
     * `<main>` adds `px-4` on an ordinary screen, which inset the hero by a
     * thumb's width on each side and put a brand bar above a header that
     * already had its own Back control.
     */
    const shell = read('../components/AppShell.tsx');
    expect(shell).toContain('/^\\/my-ai\\/[^/]+$/.test(pathname)');
    // Anchored at both ends: her page, never her chat.
    expect(shell).not.toContain("pathname.startsWith('/my-ai/')");
  });

  it('offers no Call, because a companion has no call route behind her', () => {
    const source = her();
    expect(source).toContain('<ProfileActions onChat=');
    expect(source).not.toContain('onCall');
    // And the shared row has to tolerate that rather than render a dead button.
    expect(read('../components/profile/ProfileActions.tsx')).toContain('onCall?: () => void;');
    expect(read('../components/profile/ProfileActions.tsx')).toContain('{onCall && (');
  });

  it('offers no Premium either: she is already theirs', () => {
    expect(her()).not.toContain('onUpgrade');
  });

  it('says Private where a catalogue character says VIP', () => {
    /*
     * Her page used to carry "only you can see her" in a subtitle. The profile
     * layout has no subtitle, so rather than lose the one fact that matters
     * about her it moved into the badge slot — which is exactly where somebody
     * looks for "what kind of character is this".
     */
    const source = her();
    expect(source).toContain('badge="private"');
    expect(read('../components/profile/IdentityBadge.tsx')).toContain('Private');
    // The crown is still the default, so no catalogue character loses it.
    expect(read('../components/profile/ProfileHero.tsx')).toContain("badge = 'vip'");
  });

  it('holds the hero frame open while she is being drawn', () => {
    // Without a placeholder an empty scroller collapses the hero to a strip of
    // gradient with a Back button floating in it.
    expect(read('../components/profile/ProfileHero.tsx')).toContain('placeholder?: ReactNode;');
    expect(her()).toContain('placeholder={');
  });

  it('opens the viewer on the photograph the hero is actually showing', () => {
    // Not on index 0, which is a different picture whenever she has a chosen
    // profile photograph.
    expect(her()).toContain('const heroIndex');
    expect(her()).toContain('onOpen={() => ordered.length > 0 && setViewing(heroIndex)}');
  });
});

describe('+ Add and Gallery', () => {
  it('has no About tab, and + Add in its place', () => {
    /*
     * About is the story an operator wrote about a catalogue character. The
     * person reading this page chose every attribute of hers two screens ago,
     * so the tab would be their own form read back at them.
     */
    expect(tabs()).toContain("{ key: 'add', label: '+ Add' }");
    expect(code('../components/my-ai/CompanionTabs.tsx')).not.toContain('About');
    expect(code('../pages/MyAiCompanionPage.tsx')).not.toContain('AboutTab');
  });

  it('calls it Gallery, and leaves a catalogue character saying Posts', () => {
    expect(tabs()).toContain('`Gallery · ${photoCount}`');
    expect(code('../components/my-ai/CompanionTabs.tsx')).not.toContain('Posts');
    // Unchanged for everybody else: these photographs are private and always
    // were, so "posted" would be the wrong promise — only here.
    expect(read('../components/profile/ProfileTabs.tsx')).toContain('`Posts · ${postsCount}`');
  });

  it('is the same bar as the character page, not a copy of it', () => {
    // Two bars that look almost the same is worse than two that look different.
    for (const rel of ['../components/profile/ProfileTabs.tsx', '../components/my-ai/CompanionTabs.tsx']) {
      expect(read(rel), rel).toContain("import TabSwitch from '");
    }
  });

  it('opens on the gallery, and on + Add only when sent there by the free-photo offer', () => {
    const source = her();
    expect(source).toContain("search.get('dress') === 'free' ? 'add' : 'gallery'");
  });

  it('goes back to the gallery once a photograph is made', () => {
    // Staying on the wardrobe would hide the thing they just made.
    expect(her()).toContain("setTab('gallery');");
  });
});
