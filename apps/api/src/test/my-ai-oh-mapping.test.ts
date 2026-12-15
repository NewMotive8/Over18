import { describe, it, expect } from 'vitest';
import type { MyAiAttributes } from '@over18/shared';
import {
  MY_AI_BREASTS,
  MY_AI_BUTTS,
  MY_AI_ETHNICITIES,
  MY_AI_FIGURES,
  hairColoursFor,
  eyeColoursFor,
  MY_AI_HAIR_STYLES,
  MY_AI_INTERESTS,
  MY_AI_JOBS,
  MY_AI_PERSONALITIES,
  MY_AI_RELATIONSHIPS,
  MY_AI_OUTFITS,
} from '@over18/shared';
import {
  KNOWN_OUTFITS,
  PORTRAIT_OUTFIT,
  PORTRAIT_SCENES,
  PROPORTION_THRESHOLD,
  fullnessScore,
  outfitPhotoPrompt,
  dateOfBirthForAge,
  openingPhotoPrompt,
  mediumClause,
  portraitSceneFor,
  toOhPayload,
} from '../services/my-ai/oh-mapping.js';

/**
 * The provider vocabulary, which is the one part of My AI that cannot be
 * checked by reading it.
 *
 * These values were read from OhAPI's live lookup endpoints, and the whole
 * risk is that one of them is subtly wrong — `Medium` where OH says `Average`,
 * a capital L in `loving` — because the failure mode is a 400 at the end of a
 * flow the user has already finished. No database here: this is pure mapping.
 */

const BASE: MyAiAttributes = {
  artStyle: 'realistic',
  conversationStyle: 'flirty',
  relationshipStatus: '',
  ethnicity: 'latina',
  hairColour: 'blonde',
  hairStyle: 'wavy',
  eyeColour: 'green',
  figure: 'curvy',
  breasts: 'huge',
  butt: 'medium',
  personality: 'loving',
  relationship: 'girlfriend',
  job: 'nurse',
  interests: ['anime', 'netflix', 'wine'],
};

const build = (over: Partial<MyAiAttributes> = {}, age = 24) =>
  toOhPayload({ name: 'Lisa', age, attributes: { ...BASE, ...over } });

describe('every option the wizard can produce is mappable', () => {
  /*
   * THE POINT OF THIS TEST. The wizard offers these lists; the mapping must
   * cover all of them. A missing entry throws, which is far better than being
   * dropped, but it still only shows up when a user happens to pick it — so
   * every value is exercised here instead.
   */
  const everyOption: [keyof MyAiAttributes, readonly { id: string }[]][] = [
    ['ethnicity', MY_AI_ETHNICITIES],
    ['hairColour', hairColoursFor('anime')],
    ['hairStyle', MY_AI_HAIR_STYLES],
    ['eyeColour', eyeColoursFor('anime')],
    ['figure', MY_AI_FIGURES],
    ['breasts', MY_AI_BREASTS],
    ['butt', MY_AI_BUTTS],
    ['personality', MY_AI_PERSONALITIES],
    ['relationship', MY_AI_RELATIONSHIPS],
    ['job', MY_AI_JOBS],
  ];

  for (const [field, options] of everyOption) {
    it(`maps every ${field}`, () => {
      for (const option of options) {
        expect(() => build({ [field]: option.id } as Partial<MyAiAttributes>)).not.toThrow();
      }
    });
  }

  it('maps every interest', () => {
    for (const interest of MY_AI_INTERESTS) {
      const payload = build({ interests: [interest.id] });
      expect(payload.interests).toHaveLength(1);
    }
  });

  it('throws rather than silently dropping an unknown id', () => {
    // A dropped attribute is a companion who comes back subtly wrong with
    // nothing in the logs to say why.
    expect(() => build({ breasts: 'enormous' })).toThrow(/breasts/);
    expect(() => build({ interests: ['quidditch'] })).toThrow(/quidditch/);
  });
});

describe('the values OhAPI actually uses', () => {
  it('sends the exact strings, oddities included', () => {
    const payload = build({
      breasts: 'huge',
      butt: 'medium',
      hairColour: 'black',
      hairStyle: 'bob',
      personality: 'loving',
    });
    expect(payload.breastSize).toBe('Huge Boobs');
    expect(payload.buttSize).toBe('Average'); // NOT "Medium"
    expect(payload.hairColour).toBe('Black Hair');
    expect(payload.hairLength).toBe('Chin-length bob');
    expect(payload.personality).toEqual(['loving']); // lower-case, on purpose
  });

  it('corrects the two interest values that do not exist in OH', () => {
    // "Anime & manga" and "Netflix nights" would 400 the create.
    const payload = build({ interests: ['anime', 'netflix'] });
    expect(payload.interests).toEqual(['Anime', 'Netflix']);
  });

  it('carries the required fields OH refuses a create without', () => {
    const payload = build();
    expect(payload.firstName).toBe('Lisa');
    // Non-empty because OH answers `400 lastName should not be empty`, but a
    // placeholder rather than a name: the flow asks for one name, and a drawn-
    // at-random surname once made a Black American companion "Jannet Sato".
    expect(payload.lastName).toBe('.');
    expect(payload.gender).toBe('Female');
    expect(payload.ethnicity).toBe('Latina');
    expect(payload.nationality).toBeTruthy();
    expect(payload.dateOfBirth).toMatch(/^\d{4}-01-01$/);
  });
});

describe('hair style, which OhAPI has no field for', () => {
  /*
   * The whole point of the revised list: a style is a value OH stores, or it
   * is not offered. Prose reached one render and was never kept, so the style
   * vanished from every photograph after the first.
   */
  const EXPECTED: Record<string, string> = {
    straight: 'Long, Straight Hair',
    bob: 'Chin-length bob',
    pixie: 'Pixie cut',
    braids: 'Short braids',
    afro: 'Short afro',
    shoulder: 'Shoulder-Length Hair',
    waist: 'Waist-Length Hair',
    shaggy: 'Shag',
  };

  it('maps every offered style to a real hairLength value', () => {
    for (const option of MY_AI_HAIR_STYLES) {
      expect(EXPECTED[option.id]).toBeTruthy();
      expect(build({ hairStyle: option.id }).hairLength).toBe(EXPECTED[option.id]);
    }
  });

  it('offers exactly the eight that OH can render, and no others', () => {
    expect(MY_AI_HAIR_STYLES.map((o) => o.id).sort()).toEqual(Object.keys(EXPECTED).sort());
  });

  it('sends no free text for any style at all', () => {
    // Neither channel works: `additionalDescription` is not stored and
    // `physicalCharacteristics` is discarded and replaced with ["Tattoos"].
    for (const option of MY_AI_HAIR_STYLES) {
      const payload = build({ hairStyle: option.id });
      expect(payload.additionalDescription).toBeUndefined();
      expect(payload.physicalCharacteristics).toBeUndefined();
    }
  });

  it('still answers for the four ids retired from the wizard', () => {
    // Companions created before the change carry these, and a throw here
    // would be a crash rather than a migration.
    for (const id of ['wavy', 'curly', 'ponytail', 'bun']) {
      expect(build({ hairStyle: id }).hairLength).toBeTruthy();
    }
  });
});

/*
 * Each of these was measured wrong on a live companion before it was sent.
 * They are regression guards for a specific defect, not taste: see
 * `docs/my-ai-oh-mapping-audit.md`.
 */
describe('the fields the provider invents when we say nothing', () => {
  it('pairs a skin tone with every ethnicity, which is the whole of the reported defect', () => {
    const tones: Record<string, string> = {
      white: 'Warm Ivory',
      latina: 'Golden Olive',
      black: 'Rich Brown',
      mideast: 'Olive',
      asian: 'Light',
    };
    for (const [id, tone] of Object.entries(tones)) {
      expect(build({ ethnicity: id }).skinTone).toBe(tone);
    }
  });

  it('never lets an ethnicity travel without its skin tone', () => {
    // The defect was not a wrong value, it was a missing one: `Black` alone
    // came back `Light Olive`.
    for (const id of ['white', 'latina', 'black', 'mideast', 'asian']) {
      const payload = build({ ethnicity: id });
      expect(payload.ethnicity).toBeTruthy();
      expect(payload.skinTone).toBeTruthy();
      expect(payload.nippleColour).toBeTruthy();
    }
  });

  it('pairs a body shape with every figure, so the two cannot contradict', () => {
    // Observed before the fix: `Slim` build, `Thick hourglass` shape.
    for (const id of ['petite', 'slim', 'athletic', 'curvy', 'voluptuous']) {
      const payload = build({ figure: id });
      expect(payload.bodyBuild).toBeTruthy();
      expect(payload.bodyShape).toBeTruthy();
    }
  });

  it('states her relationship status for every dynamic, not just the three with a style', () => {
    // Observed before the fix: a companion chosen as a colleague came back
    // `Open relationship`, and another `Married`.
    const dynamics = ['girlfriend', 'wife', 'fwb', 'roommate', 'colleague',
      'bestfriend', 'classmate', 'stranger', 'tutor'];
    for (const id of dynamics) {
      expect(build({ relationship: id }).relationshipStatus).toBeTruthy();
    }
    expect(build({ relationship: 'wife' }).relationshipStatus).toBe('Married');
    expect(build({ relationship: 'colleague' }).relationshipStatus).toBe('Single');
  });

  it('sends a personality for all thirteen, not an attitude alone', () => {
    // `innocent`, `obsessed` and `sassy` used to send only an attitude, while
    // matching values sat unused in OH's 181-value personality list.
    const all = ['bratty', 'innocent', 'seductive', 'dominant', 'submissive', 'loving',
      'flirty', 'nurturing', 'silly', 'romantic', 'bimbo', 'obsessed', 'sassy'];
    for (const id of all) {
      expect(build({ personality: id }).personality?.length).toBeGreaterThan(0);
    }
  });

  it('nails down the attributes nobody chose, so unselected is not unpredictable', () => {
    const payload = build();
    expect(payload.height).toBe("5'6\"");
    expect(payload.orientation).toBe('Straight');
    expect(payload.vaginaSize).toBe('Average');
    expect(payload.sexDrive).toBe('Average');
    expect(payload.sexualExperience).toBe('Moderate');
    expect(payload.tattoos).toBe('None');
  });

  it('sends a non-empty kinks list, because an empty one is ignored', () => {
    // Verified live twice: `[]` came back with five invented kinks, among them
    // public sex and a corruption kink. A list sent is a list kept.
    expect(build().kinks?.length).toBeGreaterThan(0);
  });

  it('gives every companion the same neutral nationality', () => {
    // It used to vary by ethnicity, and the provider turned that into a home
    // town nobody chose: Mexico City, Beirut.
    const seen = new Set(
      ['white', 'latina', 'black', 'mideast', 'asian'].map((id) => build({ ethnicity: id }).nationality),
    );
    expect(seen.size).toBe(1);
  });
});

describe('relationship', () => {
  it('uses a real relationshipStyle for the three OH models', () => {
    expect(build({ relationship: 'girlfriend' }).relationshipStyle).toBe('Monogamous girlfriend');
    expect(build({ relationship: 'wife' }).relationshipStyle).toBe('Newlywed wife');
    expect(build({ relationship: 'fwb' }).relationshipStyle).toBe('Casual FWB');
  });

  it('puts the other six in backstory and claims no relationshipStyle', () => {
    // Pretending OH models "roommate" is how you end up explaining why she
    // does not behave like one.
    const payload = build({ relationship: 'roommate' });
    expect(payload.relationshipStyle).toBeUndefined();
    expect(payload.backstory).toContain('roommate');
  });
});

describe('date of birth', () => {
  const now = new Date('2026-11-15T00:00:00Z');

  it('produces the age the user chose', () => {
    expect(dateOfBirthForAge(24, now)).toBe('2002-01-01');
    expect(dateOfBirthForAge(21, now)).toBe('2005-01-01');
  });

  it('dates to 1 January so no birthday can pass and change her age', () => {
    // The number beside her name and the date we send are one fact. A DOB
    // with a real birthday makes them disagree the day after it.
    expect(dateOfBirthForAge(30, now).endsWith('-01-01')).toBe(true);
  });

  it('never yields a date OH would reject as under 21', () => {
    const year = Number(dateOfBirthForAge(21, now).slice(0, 4));
    expect(now.getUTCFullYear() - year).toBe(21);
  });
});

describe('what she wears, and where she stands', () => {
  /*
   * HONDA CAME BACK NAKED, with `contentLevel: 'Sexy'` and "wearing a bikini"
   * in `additionalDescription`. Neither dresses anybody: that field is
   * documented as traits the structured fields cannot express — a piercing,
   * freckles, a tattoo — and contentLevel is a ceiling on what she will
   * ENGAGE with, not an instruction about what to draw.
   *
   * So the outfit left the character request entirely. It lives on the image
   * request, which is the only one that takes a description of a picture.
   */
  it('puts no outfit and no setting on the character request', () => {
    const text = build().additionalDescription ?? '';
    expect(text).not.toContain('bikini');
    for (const scene of PORTRAIT_SCENES) expect(text).not.toContain(scene);
  });

  it('keeps the ceiling low on the character, which is all it is for', () => {
    expect(build().contentLevel).toBe('Sexy');
  });

  it('dresses every companion in her OPENING PHOTO instead', () => {
    for (const name of ['Maya', 'Honda', 'Zara']) {
      const prompt = openingPhotoPrompt({ name, age: 24, attributes: BASE } as never);
      expect(prompt).toContain(PORTRAIT_OUTFIT);
      expect(PORTRAIT_SCENES.some((scene) => prompt.includes(scene))).toBe(true);
      // The things worth guaranteeing on a card.
      expect(prompt).toContain('full body');
      expect(prompt).toContain('face clearly visible');
      expect(prompt).toContain('natural proportions');
    }
  });

  /*
   * OhAPI HAS NO FACE, HEAD OR SHOULDER FIELD. All 67 were checked against
   * their live schema: the only anatomy controls are build, shape, bust,
   * bottom, pertness and height. So when someone picks the full end of those
   * the model enlarges the torso and leaves the head alone, and the only
   * channel left to say otherwise is the image request.
   *
   * CONDITIONAL, and that is the point of most of these. The slim end comes
   * back fine. Arguing proportion at a figure someone deliberately chose as
   * petite would be read as a pull toward average and take away the thing
   * they picked.
   */
  describe('proportion', () => {
    const framingOf = (over: Partial<MyAiAttributes>) =>
      openingPhotoPrompt({ name: 'Maya', attributes: { ...BASE, ...over } });

    it('says it for the full end, where the face comes out small', () => {
      for (const over of [
        { figure: 'voluptuous', breasts: 'huge', butt: 'huge' }, // the reported case
        { figure: 'slim', breasts: 'huge', butt: 'small' }, // one top choice is enough
        { figure: 'curvy', breasts: 'large', butt: 'large' },
      ] as Partial<MyAiAttributes>[]) {
        expect(framingOf(over)).toContain('head neck and shoulders in scale with her figure');
      }
    });

    it('SAYS NOTHING for the slim end, which already comes back right', () => {
      for (const over of [
        { figure: 'petite', breasts: 'small', butt: 'small' },
        { figure: 'slim', breasts: 'medium', butt: 'medium' },
        { figure: 'athletic', breasts: 'large', butt: 'medium' },
        { figure: 'voluptuous', breasts: 'medium', butt: 'medium' },
      ] as Partial<MyAiAttributes>[]) {
        const prompt = framingOf(over);
        expect(prompt).not.toContain('proportions');
        // Still framed, though: only the proportion clause is conditional.
        expect(prompt).toContain('full body');
        expect(prompt).toContain('face clearly visible');
      }
    });

    it('scores the reported companion above the threshold and a petite one at nothing', () => {
      const bomba: MyAiAttributes = {
        ...BASE,
        figure: 'voluptuous',
        breasts: 'huge',
        butt: 'huge',
      };
      expect(fullnessScore(bomba)).toBeGreaterThanOrEqual(PROPORTION_THRESHOLD);
      expect(
        fullnessScore({ ...BASE, figure: 'petite', breasts: 'small', butt: 'small' }),
      ).toBe(0);
    });

    it('says it as a quality she has, never as a fault to avoid', () => {
      /*
       * These models answer to what a picture IS. A negation tends to summon
       * the thing it names, so "not distorted" would be worse than silence.
       */
      const prompt = framingOf({ figure: 'voluptuous', breasts: 'huge', butt: 'huge' });
      for (const negation of ['not distorted', 'no distortion', 'avoid', 'deformed']) {
        expect(prompt).not.toContain(negation);
      }
    });

    it('carries to every outfit after it, not just the opening portrait', () => {
      const full: MyAiAttributes = {
        ...BASE,
        figure: 'voluptuous',
        breasts: 'huge',
        butt: 'huge',
      };
      for (const outfit of KNOWN_OUTFITS) {
        expect(
          outfitPhotoPrompt({ outfit, companionId: 'c-1', attributes: full }),
        ).toContain('head neck and shoulders in scale with her figure');
      }
    });
  });

  it('gives the same companion the same setting every time', () => {
    const once = openingPhotoPrompt({ name: 'Maya', attributes: BASE });
    expect(openingPhotoPrompt({ name: 'Maya', attributes: BASE })).toBe(once);
    expect(portraitSceneFor('maya|curvy|blonde|flirty')).toBe(
      portraitSceneFor('maya|curvy|blonde|flirty'),
    );
  });

  it('does not put every companion in the same place', () => {
    const seen = new Set(
      ['Maya', 'Lisa', 'Nora', 'Zara', 'Elena', 'Ivy', 'Sofia', 'Luna', 'Jade', 'Mia'].map(
        (name) => openingPhotoPrompt({ name, attributes: BASE }),
      ),
    );
    expect(seen.size).toBeGreaterThan(1);
  });

  it('stays inside the provider’s 1,000-character limit with everything on', () => {
    expect((build({ hairStyle: 'braids' }).additionalDescription ?? '').length).toBeLessThan(1000);
  });
});

/**
 * ── EVERY OUTFIT BRINGS ITS OWN BACKGROUND ──────────────────────────────────
 *
 * The reason an outfit is an ID and not a sentence the browser types. Picking
 * a garment has to pick a place that suits it: nothing in the provider's
 * request does that for us (an unprompted photograph arrives against a studio
 * void), and a shared pool of scenes would put lingerie on a beach.
 */
describe('dressing her', () => {
  const attributes = (): MyAiAttributes => ({
    artStyle: 'realistic',
    conversationStyle: 'flirty',
    relationshipStatus: '',
    ethnicity: 'latina', hairColour: 'blonde', hairStyle: 'wavy', eyeColour: 'green',
    figure: 'curvy', breasts: 'large', butt: 'medium', personality: 'flirty',
    relationship: 'girlfriend', job: 'nurse', interests: ['yoga'],
  });

  it('knows every outfit the browser can offer, and nothing else', () => {
    // The shared list is what the UI renders; this file is what renders the
    // picture. A value in one and not the other is a button that 500s.
    expect([...KNOWN_OUTFITS].sort()).toEqual([...MY_AI_OUTFITS.map((o) => o.id)].sort());
  });

  it('refuses an outfit it has no mapping for, rather than guessing', () => {
    expect(() =>
      outfitPhotoPrompt({ outfit: 'spacesuit', companionId: 'c1', attributes: attributes() }),
    ).toThrow(/no outfit mapping/);
  });

  it('puts her somewhere that suits what she is wearing', () => {
    const indoors = /bedroom|bed|hotel|suite|window|doorway|kitchen|balcony/;

    const lingerie = outfitPhotoPrompt({
      outfit: 'lingerie', companionId: 'c1', attributes: attributes(),
    });
    expect(lingerie).toContain('wearing lingerie');
    expect(lingerie).toMatch(indoors);
    // The thing this test exists to stop.
    expect(lingerie).not.toMatch(/beach|swimming pool|jetty|palm/);

    const bikini = outfitPhotoPrompt({
      outfit: 'bikini', companionId: 'c1', attributes: attributes(),
    });
    expect(bikini).toContain('wearing a bikini');
    expect(bikini).toMatch(/beach|pool|balcony|terrace|jetty/);

    const gym = outfitPhotoPrompt({ outfit: 'gym', companionId: 'c1', attributes: attributes() });
    expect(gym).toMatch(/gym|yoga studio|running track|mat/);
    expect(gym).not.toMatch(/bed\b|cocktail/);
  });

  it('frames her the way the opening portrait did, because heads were cropped', () => {
    for (const { id } of MY_AI_OUTFITS) {
      const prompt = outfitPhotoPrompt({ outfit: id, companionId: 'c1', attributes: attributes() });
      expect(prompt, id).toContain('full body');
      expect(prompt, id).toContain('her face clearly visible');
    }
  });

  it('gives one companion a different place for each outfit', () => {
    // Seeded on companion AND outfit, so a gallery of her in four things is
    // not four photographs taken in the same room.
    const places = new Set(
      ['bikini', 'lingerie', 'nightdress', 'blackdress'].map((outfit) =>
        outfitPhotoPrompt({ outfit, companionId: 'same-her', attributes: attributes() }),
      ),
    );
    expect(places.size).toBe(4);
  });

  it('is deterministic, so asking twice does not move her', () => {
    const once = outfitPhotoPrompt({ outfit: 'bikini', companionId: 'c9', attributes: attributes() });
    const twice = outfitPhotoPrompt({ outfit: 'bikini', companionId: 'c9', attributes: attributes() });
    expect(once).toBe(twice);
  });

  it('spreads companions across the scenes rather than stacking them', () => {
    const seen = new Set(
      Array.from({ length: 40 }, (_, i) =>
        outfitPhotoPrompt({ outfit: 'bikini', companionId: `c${i}`, attributes: attributes() }),
      ),
    );
    expect(seen.size).toBeGreaterThan(1);
  });

  it('every outfit offered is clothed, because the prompt says "dress her up"', () => {
    // Explicit requests are not removed from the product — they are typed
    // into the box, in the user's own words, rather than tapped from a list
    // the app put in front of them.
    for (const { id } of MY_AI_OUTFITS) {
      const prompt = outfitPhotoPrompt({ outfit: id, companionId: 'c1', attributes: attributes() });
      expect(prompt, id).not.toMatch(/\bnude\b|\bnaked\b|topless/i);
    }
  });
});

/*
 * ── THE DRAWN-ONLY COLOURS ──────────────────────────────────────────────────
 *
 * Each string was confirmed against the live provider on 2026-12-14: sent,
 * read back unchanged, and the render looked at. They are pinned verbatim
 * because the provider's vocabulary is inconsistent in ways no rule predicts
 * -- `Red Eyes` carries the word "Eyes" while `Yellow` and `Purple` do not,
 * and `White Hair` carries "Hair" while `Blonde` does not. Anyone tidying
 * these into a pattern would be sending colours that do not exist.
 */
describe('the colours only a drawing can have', () => {
  const drawn = (overrides: Partial<MyAiAttributes>) =>
    toOhPayload({
      name: 'Nova',
      age: 24,
      attributes: { ...BASE, artStyle: 'anime', ...overrides },
      now: new Date(),
    });

  it('sends the provider its own spelling for each hair colour', () => {
    expect(drawn({ hairColour: 'white' }).hairColour).toBe('White Hair');
    expect(drawn({ hairColour: 'green' }).hairColour).toBe('Green Hair');
    expect(drawn({ hairColour: 'purple' }).hairColour).toBe('Purple Hair');
  });

  it('sends the provider its own spelling for each eye colour', () => {
    expect(drawn({ eyeColour: 'red' }).eyeColour).toBe('Red Eyes');
    expect(drawn({ eyeColour: 'yellow' }).eyeColour).toBe('Yellow');
    expect(drawn({ eyeColour: 'purple' }).eyeColour).toBe('Purple');
  });

  it('leaves the photographic colours untouched', () => {
    expect(drawn({ hairColour: 'blonde' }).hairColour).toBe('Blonde');
    expect(drawn({ eyeColour: 'brown' }).eyeColour).toBe('Brown');
  });
});

/*
 * ── THE MEDIUM HAS TO BE IN THE PROMPT ──────────────────────────────────────
 *
 * OhAPI holds the art style on the character and claims every later picture
 * follows it. It drifts: about one render in fifteen of the drawn tile
 * library came back a photograph. Saying it in the prompt as well is the
 * only thing that reliably held the medium -- and saying it must not change
 * one character of what the photographic flow sends.
 */
describe('the medium, said on every drawn request', () => {
  const anime: MyAiAttributes = { ...BASE, artStyle: 'anime' };

  it('adds nothing at all to a photograph', () => {
    expect(mediumClause('realistic')).toBe('');
    expect(openingPhotoPrompt({ name: 'Maya', attributes: BASE })).not.toMatch(/anime|photograph/i);
  });

  it('names the medium, and denies the one it keeps drifting to', () => {
    const clause = mediumClause('anime');
    expect(clause).toContain('Japanese anime');
    expect(clause).toContain('NOT a photograph');
  });

  it('puts the medium first, where the prompt enhancer weighs it most', () => {
    const prompt = openingPhotoPrompt({ name: 'Maya', attributes: anime });
    expect(prompt.startsWith(mediumClause('anime'))).toBe(true);
  });

  it('says it for an outfit the user asked for, not just the opening photo', () => {
    const prompt = outfitPhotoPrompt({ outfit: 'bikini', companionId: 'c-1', attributes: anime });
    expect(prompt.startsWith(mediumClause('anime'))).toBe(true);
  });

  it('keeps the request itself unchanged -- the clause is a prefix, not a rewrite', () => {
    const plain = openingPhotoPrompt({ name: 'Maya', attributes: BASE });
    const drawnPrompt = openingPhotoPrompt({ name: 'Maya', attributes: anime });
    expect(drawnPrompt).toBe(`${mediumClause('anime')}, ${plain}`);
  });

  it('treats a withdrawn drawn style as drawn, not as a photograph', () => {
    // A companion saved as watercolour must keep getting drawings.
    expect(mediumClause('watercolour')).toBe(mediumClause('anime'));
    expect(mediumClause('webtoon')).not.toBe('');
    expect(mediumClause(undefined)).toBe('');
  });
});
