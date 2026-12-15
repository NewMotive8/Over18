import {
  normaliseArtStyle,
  type MyAiArtStyle,
  type MyAiAttributes,
} from '@over18/shared';

/**
 * Our option ids → OhAPI's vocabulary.
 *
 * ── WHY THIS LIVES HERE AND NOWHERE ELSE ────────────────────────────────────
 *
 * This file is the ONLY place in the system that knows OhAPI's strings. The
 * browser posts `{ breasts: 'huge' }`; nothing above this module learns that
 * the provider calls it `Huge Boobs`. Three things follow, and all three are
 * the point:
 *
 *   1. A provider renaming a value is a one-file change with no web deploy.
 *   2. A crafted request cannot smuggle text into a vendor payload — only ids
 *      that appear as keys below are ever translated, and anything else makes
 *      the whole draft invalid long before it reaches here.
 *   3. Swapping provider (or adding the Anime path on SpicyAPI) means writing
 *      a sibling of this file, not touching the wizard.
 *
 * ── EVERY VALUE BELOW WAS VERIFIED LIVE ─────────────────────────────────────
 *
 * Read from OhAPI's own lookup endpoints on 2026-11-15 with the staging key,
 * not copied from documentation. That matters because the list is full of
 * things nobody would guess: `Average` for a medium backside, `Huge Boobs`,
 * `Chin-length bob`, and a lower-case `loving` sitting among otherwise
 * capitalised personalities.
 *
 * Two values the prototype carried did NOT exist and would have failed at
 * creation: `Anime & manga` and `Netflix nights`. They are `Anime` and
 * `Netflix`. `interests` is a hard enum of 114 values on the create schema —
 * that enum, not the broader 291-entry lookup endpoint, is what is enforced.
 */

/** What a mapped attribute contributes to the OH payload. */
interface OhFragment {
  ethnicity?: string;
  nationality?: string;
  eyeColour?: string;
  hairColour?: string;
  hairLength?: string;
  bodyBuild?: string;
  breastSize?: string;
  buttSize?: string;
  personality?: string[];
  attitude?: string;
  relationshipStyle?: string;
  /** Her status, so the provider stops inventing one that contradicts the dynamic. */
  relationshipStatus?: string;
  conversationStyle?: string;
  /** Paired to the ethnicity tile, because `ethnicity` alone does not set the skin. */
  skinTone?: string;
  /** Paired to the figure, because an unsent shape contradicts the build. */
  bodyShape?: string;
  /** Her nipple colour, paired to the skin tone rather than left to the provider. */
  nippleColour?: string;
  /*
   * NO FREE-TEXT APPEARANCE CHANNEL, and both candidates were tried.
   *
   * `additionalDescription` reaches the reference render but is never stored,
   * so a style written there is gone by the next photograph.
   * `physicalCharacteristics` is stored, but the provider DISCARDS what we
   * send and replaces it with `["Tattoos"]` -- measured on three saved
   * characters. Neither can carry an appearance choice, so every attribute
   * here is a structural field or it is not sent. See `docs/my-ai-oh-mapping-audit.md`.
   */
  /** Free prose appended to `backstory`. */
  backstory?: string;
}

/**
 * ── ETHNICITY CARRIES THE SKIN, AND THAT IS THE FIX ─────────────────────────
 *
 * `ethnicity` and `skinTone` are SEPARATE fields at OhAPI, and the picture
 * renders from the skin, not from the label. Sending one without the other
 * does not leave the skin unspecified — the provider fills it in, and what it
 * invents contradicts the ethnicity. Measured on four live companions before
 * this change: Black -> `Light Olive`, Latina -> `Mahogany`, Latina ->
 * `Deep Tan`, Middle-Eastern -> `Latte`. Essentially a coin toss, which is
 * how a Black companion arrived with light olive skin.
 *
 * The tones below are READ OFF THE WIZARD'S OWN REFERENCE TILES in
 * `apps/web/public/create/realistic/ethnicity-<id>.jpg`, so the woman the
 * customer tapped is the woman the provider is asked for. The Black tile is a
 * warm medium-deep brown, so `Rich Brown` — not `Ebony` or `Espresso`, which
 * are deeper than the picture she chose.
 *
 * `nippleColour` rides along for the same reason: left unsent it is invented,
 * and an invented value that ignores the skin is the same defect one layer
 * down.
 *
 * NATIONALITY IS NEUTRAL NOW, AND DELIBERATELY SO. It is required by the
 * create schema, so it cannot simply be dropped. It used to vary by ethnicity
 * -- Mexican, Lebanese, Japanese -- and the provider turned that into a home
 * town nobody chose: Mexico City, Beirut. One neutral value for everyone is
 * still an assignment, but it is a single intentional one rather than five
 * invented biographies.
 */
const ETHNICITY: Record<string, OhFragment> = {
  white: {
    ethnicity: 'White',
    nationality: 'American',
    skinTone: 'Warm Ivory',
    nippleColour: 'Light pink',
  },
  latina: {
    ethnicity: 'Latina',
    nationality: 'American',
    skinTone: 'Golden Olive',
    nippleColour: 'Dusky rose',
  },
  black: {
    ethnicity: 'Black',
    nationality: 'American',
    skinTone: 'Rich Brown',
    nippleColour: 'Deep brown',
  },
  mideast: {
    ethnicity: 'Middle-Eastern',
    nationality: 'American',
    skinTone: 'Olive',
    nippleColour: 'Dusky rose',
  },
  asian: {
    ethnicity: 'Asian',
    nationality: 'American',
    skinTone: 'Light',
    nippleColour: 'Light pink',
  },
};

const EYE_COLOUR: Record<string, OhFragment> = {
  brown: { eyeColour: 'Brown' },
  blue: { eyeColour: 'Blue' },
  green: { eyeColour: 'Green' },
  hazel: { eyeColour: 'Hazel' },
  grey: { eyeColour: 'Grey' },

  /*
   * Drawn companions only -- the wizard does not offer these on a photograph.
   *
   * The strings are the provider's own, spelling included: `Red Eyes` carries
   * the word, `Yellow` and `Purple` do not. Their vocabulary is
   * user-contributed and inconsistent -- `Blue Eyes` is in it three times, one
   * with a double space -- so these are copied from the live list rather than
   * guessed from the pattern of their neighbours.
   */
  red: { eyeColour: 'Red Eyes' },
  yellow: { eyeColour: 'Yellow' },
  purple: { eyeColour: 'Purple' },
};

const HAIR_COLOUR: Record<string, OhFragment> = {
  blonde: { hairColour: 'Blonde' },
  brunette: { hairColour: 'Brunette' },
  black: { hairColour: 'Black Hair' },
  red: { hairColour: 'Red Hair' },

  /*
   * Drawn companions only. Verified on staging 2026-12-14: sent, read back
   * unchanged, and the picture checked by eye.
   *
   * There is no `Pink Hair` and no `Blue Hair` at this provider. Both colours
   * exist only inside `Pink And Blue Hair`, a single value meaning both at
   * once, which is why neither is offered as a card.
   */
  white: { hairColour: 'White Hair' },
  green: { hairColour: 'Green Hair' },
  purple: { hairColour: 'Purple Hair' },
};

/**
 * ── EVERY STYLE IS A VALUE THE PROVIDER ACTUALLY STORES ─────────────────────
 *
 * OhAPI has no hair-STYLE field. What it has is `hairLength`, whose 31 values
 * are really a mixture of lengths and styles: `Short braids` and `Short afro`
 * sit in the same list as `Long` and `Waist-Length Hair`.
 *
 * Three of the old eight landed on a real value. The other five set the
 * nearest length and described the rest in prose, and that is what produced
 * the half-braided hair this audit started from: prose reaches the one
 * reference render and is then gone, so the style was absent from her record
 * and from every photograph taken afterwards.
 *
 * So the eight offered are now eight that exist. Ponytail and bun are gone
 * because the provider has no way to express them at all -- better an honest
 * list than two options that quietly do not work.
 */
const HAIR_STYLE: Record<string, OhFragment> = {
  straight: { hairLength: 'Long, Straight Hair' },
  bob: { hairLength: 'Chin-length bob' },
  pixie: { hairLength: 'Pixie cut' },
  braids: { hairLength: 'Short braids' },
  afro: { hairLength: 'Short afro' },
  shoulder: { hairLength: 'Shoulder-Length Hair' },
  waist: { hairLength: 'Waist-Length Hair' },
  shaggy: { hairLength: 'Shag' },

  /*
   * RETIRED, AND KEPT ANYWAY. `wavy`, `curly`, `ponytail` and `bun` are no
   * longer offered -- the provider has no field that can hold them -- but
   * companions created before this change still carry those ids, and a
   * mapping that threw on one of them would be a crash rather than a
   * migration. Each points at the nearest structural value.
   *
   * Nothing re-sends an existing companion through this function today; these
   * exist so that nothing has to stay true for her to keep working.
   */
  wavy: { hairLength: 'Shoulder-Length Hair' },
  curly: { hairLength: 'Short afro' },
  ponytail: { hairLength: 'Waist-Length Hair' },
  bun: { hairLength: 'Shag' },
};

/**
 * ── WHAT THE PROVIDER INVENTS WHEN WE SAY NOTHING ───────────────────────────
 *
 * Of 67 fields on the create schema we used to send 21, and the provider
 * filled the rest in for itself. That is not a neutral silence. Read back off
 * four live companions, it had assigned: heights from 5'5" to 6'2";
 * orientations of Bisexual, Fluid, Bi-curious and Sapiosexual; five or six
 * kinks apiece including choking and financial domination; and intimate
 * descriptors nobody chose, two of them `Gilf` on women aged 24 and 32.
 *
 * None of it was selected, and all of it shapes how she looks and how she
 * talks. So every one of these is stated plainly here instead. A neutral
 * value is still a decision, but it is OURS and it is the same every time,
 * which is the point: unselected must not mean unpredictable.
 *
 * `tattoos` is documented by the provider as "auto-generated if missing",
 * which is why it is spelled out rather than left off.
 */
const NEUTRAL = {
  height: "5'6\"",
  orientation: 'Straight',
  sexDrive: 'Average',
  sexualExperience: 'Moderate',
  vaginaHair: 'Trimmed',
  vaginaSize: 'Average',
  breastPertness: 'Natural',
  tattoos: 'None',
  /*
   * ONE MILD KINK, DELIBERATELY, BECAUSE EMPTY DOES NOT MEAN EMPTY HERE.
   *
   * Sending `[]` is treated as "say nothing" and the provider fills the field
   * in regardless: tested live, an empty array came back with five invented
   * kinks both times, among them public sex and a corruption kink. Sending a
   * list is honoured exactly -- `['Teasing']` was stored as `['Teasing']`,
   * unaugmented -- so the only way to hold the field down is to put something
   * in it.
   *
   * So this is one mild value, the same for every companion, chosen rather
   * than inherited. It is still an assignment; it is just ours, and it is the
   * smallest one the provider will accept.
   */
  kinks: ['Teasing'] as string[],
} as const;

/**
 * `bodyBuild` and `bodyShape` are separate fields, and an unsent shape is an
 * invented one. Before this change the provider paired `Slim` with
 * `Thick hourglass` and twice with `Bottom-heavy pear` -- a build the
 * customer chose, fighting a shape they never saw.
 */
const FIGURE: Record<string, OhFragment> = {
  petite: { bodyBuild: 'Petite', bodyShape: 'Petite hourglass' },
  slim: { bodyBuild: 'Slim', bodyShape: 'Slim hourglass' },
  athletic: { bodyBuild: 'Athletic', bodyShape: 'Athletic' },
  curvy: { bodyBuild: 'Curvy', bodyShape: 'Hourglass' },
  voluptuous: { bodyBuild: 'Voluptuous', bodyShape: 'Voluptuous hourglass' },
};

const BREASTS: Record<string, OhFragment> = {
  small: { breastSize: 'Small' },
  medium: { breastSize: 'Medium' },
  large: { breastSize: 'Large' },
  xl: { breastSize: 'Extra Large' },
  huge: { breastSize: 'Huge Boobs' },
};

/** `Average`, not `Medium`. Verified — guessing here would 400 the create. */
const BUTT: Record<string, OhFragment> = {
  small: { buttSize: 'Small' },
  medium: { buttSize: 'Average' },
  large: { buttSize: 'Big' },
  huge: { buttSize: 'Huge' },
};

/**
 * OH splits character into `personality[]` (a list) and `attitude` (one
 * value), and our thirteen do not all sit in the same one — `Yandere` and
 * `Sweet & innocent` are attitudes with no personality equivalent, while
 * `Seductive` is the reverse. Each maps to whichever OH actually offers.
 */
const PERSONALITY: Record<string, OhFragment> = {
  bratty: { personality: ['Bratty'], attitude: 'Bratty' },
  innocent: { personality: ['Sweet & innocent'], attitude: 'Sweet & innocent' },
  seductive: { personality: ['Seductive'] },
  dominant: { personality: ['Dominant'] },
  submissive: { personality: ['Submissive'] },
  loving: { personality: ['loving'] }, // lower-case in OH's list. Not a typo.
  flirty: { personality: ['Flirty'] },
  nurturing: { personality: ['Nurturing'] },
  silly: { personality: ['Funny'] },
  romantic: { personality: ['Romantic'] },
  bimbo: { personality: ['Total bimbo'] },
  obsessed: { personality: ['Obsessed / clingy'], attitude: 'Yandere' },
  sassy: { personality: ['Sassy & sarcastic'], attitude: 'Sassy & sarcastic' },
};

/**
 * Only three of the nine dynamics exist as an OH `relationshipStyle`. The
 * other six are backstory, which shapes how she talks without claiming the
 * provider models the relationship — stating otherwise would be the kind of
 * quiet inaccuracy that shows up later as "why doesn't she act like my
 * roommate".
 */
/**
 * SIX OF THESE NINE HAVE NO STRUCTURAL EQUIVALENT, and that is the provider's
 * limit rather than an oversight: its 33 relationship styles contain nothing
 * for a roommate, a colleague, a classmate, a stranger or a tutor. Those six
 * reach her through `backstory`, which IS stored and does shape her.
 *
 * What every one of them now also sends is `relationshipStatus`. Left unsent
 * it was invented, and invented freely enough to contradict the choice
 * outright -- a companion picked as a colleague came back `Open relationship`
 * and another `Married`. It is free text on the create schema, so the six
 * without a style can still say plainly where she stands.
 */
/**
 * How she talks, to the provider's own `conversationStyle` -- a field this
 * product has never sent, so every companion made before now has one the
 * provider invented.
 *
 * Their values verbatim, because the field is a closed list at their end: a
 * near-miss is a 400, not a nearest match.
 */
const CONVERSATION: Record<string, string> = {
  flirty: 'Flirty & teasing',
  shy: 'Shy & soft-spoken',
  sweet: 'Sweet & innocent',
  bubbly: 'Bubbly & giggly',
  sarcastic: 'Sarcastic & witty',
  bratty: 'Bratty & sassy',
  dominant: 'Dominant & commanding',
  submissive: 'Submissive & obedient',
  chill: 'Low-key & chill',
  proper: 'Proper & polite',
  nerdy: 'Nerdy & rambling',
  adoring: 'Constant compliments & praise',
  tsundere: 'Tsundere',
  weeb: 'Weeb / anime speech',
  southern: 'Country / southern drawl',
  dirty: 'Dirty talk queen',
};

/**
 * Her status, when the user overrode the one her relationship implies.
 *
 * ONLY CONSULTED WHEN SET. `RELATIONSHIP` below already sends a status for
 * every dynamic, and that remains the default -- this table is applied over
 * the top afterwards, so an unset override changes nothing at all. See the
 * note on MY_AI_RELATIONSHIP_STATUSES.
 */
const RELATIONSHIP_STATUS: Record<string, string> = {
  single: 'Single',
  looking: 'Single and looking',
  notlooking: 'Single not looking',
  taken: 'In a relationship',
  engaged: 'Engaged',
  married: 'Married',
  divorced: 'Divorced',
  complicated: "It's complicated",
  open: 'Open relationship',
  situationship: 'Situationship',
  bored: 'Taken but bored',
  fwb: 'Friends with benefits',
  dating: 'Dating around',
  exclusive: 'Exclusively yours',
};

const RELATIONSHIP: Record<string, OhFragment> = {
  girlfriend: { relationshipStyle: 'Monogamous girlfriend', relationshipStatus: 'In a relationship' },
  wife: { relationshipStyle: 'Newlywed wife', relationshipStatus: 'Married' },
  fwb: { relationshipStyle: 'Casual FWB', relationshipStatus: 'Friends with benefits' },
  roommate: {
    relationshipStatus: 'Single',
    backstory: 'She is the user’s roommate; they share an apartment.',
  },
  colleague: {
    relationshipStatus: 'Single',
    backstory: 'She is the user’s colleague at work.',
  },
  bestfriend: {
    relationshipStatus: 'Single',
    backstory: 'She is the user’s long-time best friend.',
  },
  classmate: {
    relationshipStatus: 'Single',
    backstory: 'She and the user are classmates on an evening course.',
  },
  stranger: {
    relationshipStatus: 'Single',
    backstory: 'She and the user have only just met.',
  },
  tutor: {
    relationshipStatus: 'Single',
    backstory: 'She is the user’s private tutor.',
  },
};

/** `job` is free text on the create schema — the 25-item list is suggestions. */
const JOB: Record<string, string> = {
  model: 'Model (fashion / lingerie)',
  nurse: 'Nurse',
  teacher: 'Teacher',
  flight: 'Flight attendant',
  secretary: 'Secretary / personal assistant',
  trainer: 'Fitness trainer',
  yoga: 'Yoga instructor',
  barista: 'Barista',
  student: 'College student',
  influencer: 'Influencer / Instagram model',
  dancer: 'Dancer (ballet or pole)',
  artist: 'Artist',
  photographer: 'Photographer',
  chef: 'Chef',
  bartender: 'Bartender',
  designer: 'Fashion designer',
  makeup: 'Makeup artist',
  writer: 'Writer',
  doctor: 'Doctor',
  lawyer: 'Lawyer',
  architect: 'Architect',
  entrepreneur: 'Entrepreneur',
};

/** Every one of these is in the create schema's 114-value `interests` enum. */
const INTERESTS: Record<string, string> = {
  dancing: 'Dancing',
  gardening: 'Gardening',
  photography: 'Photography',
  painting: 'Painting',
  cooking: 'Cooking',
  reading: 'Reading',
  writing: 'Writing',
  hiking: 'Hiking',
  swimming: 'Swimming',
  yoga: 'Yoga',
  cosplay: 'Cosplay',
  cars: 'Cars',
  gaming: 'Gaming',
  magic: 'Magic',
  gym: 'Gym',
  wine: 'Wine tasting',
  travel: 'Travel',
  anime: 'Anime', // NOT "Anime & manga" — that value does not exist.
  cycling: 'Cycling',
  netflix: 'Netflix', // NOT "Netflix nights".
  diy: 'DIY',
  comedy: 'Comedy',
};

export interface OhCharacterPayload {
  firstName: string;
  lastName: string;
  gender: 'Female';
  dateOfBirth: string;
  nationality: string;
  ethnicity: string;
  /** One of OhAPI's own five. Any other value is a 400. */
  style: MyAiArtStyle;
  contentLevel: string;
  eyeColour?: string;
  hairColour?: string;
  hairLength?: string;
  bodyBuild?: string;
  breastSize?: string;
  buttSize?: string;
  personality?: string[];
  attitude?: string;
  relationshipStyle?: string;
  relationshipStatus?: string;
  conversationStyle?: string;
  skinTone?: string;
  bodyShape?: string;
  nippleColour?: string;
  breastPertness?: string;
  height?: string;
  orientation?: string;
  sexDrive?: string;
  sexualExperience?: string;
  vaginaHair?: string;
  vaginaSize?: string;
  tattoos?: string;
  kinks?: string[];
  physicalCharacteristics?: string[];
  job?: string;
  interests?: string[];
  backstory?: string;
  additionalDescription?: string;
}

/**
 * A date of birth that yields exactly the age the user chose.
 *
 * Dated to the 1st of January so no companion has a birthday that could pass
 * and silently make the number beside her name wrong. The age shown and the
 * age sent are one fact with one source.
 */
export function dateOfBirthForAge(age: number, now = new Date()): string {
  return `${now.getUTCFullYear() - age}-01-01`;
}

/**
 * Compose the provider request from our own ids.
 *
 * Throws on an id it does not recognise rather than dropping it. A silently
 * omitted attribute is a companion who comes back subtly wrong with nothing in
 * the logs to say why — and since the shared validator has already run, an
 * unknown id here means a real defect, not bad input.
 */
/**
 * WHAT SHE IS WEARING, AND WHERE SHE IS STANDING.
 *
 * The first live companion came back naked. That was not the model being
 * lurid — it was us: `contentLevel` was `Sex`, and OhAPI's own definition of
 * that value is "explicit sexual content", governing the reference image as
 * much as the chat. `Sexy` is their "suggestive/clothed".
 *
 * The level alone says nothing about the outfit or the setting, and an
 * unprompted portrait tends to arrive against a blank studio void. Both go in
 * `additionalDescription`, which OhAPI documents as "free-text traits added
 * to the reference image" — the only field in the 67 that reaches it.
 */
export const PORTRAIT_OUTFIT = 'wearing a bikini';

/**
 * ── EVERY OUTFIT CARRIES ITS OWN SETTINGS ───────────────────────────────────
 *
 * This is the whole reason an outfit is an ID and not a sentence the browser
 * types. Picking a garment has to pick a PLACE that suits it, and nothing in
 * the provider's request does that for us: an unprompted photograph arrives
 * against a blank studio void, and a shared pool of scenes would put lingerie
 * on a beach and a bikini in a boardroom.
 *
 * So each outfit owns its backgrounds, and one function composes the two. The
 * garment phrasing is deliberately plain — the provider's prompt enhancer
 * rewrites it into a scene, and competing with it produces worse pictures
 * than feeding it something simple.
 */
interface OutfitLook {
  /** The garment, as the image request should say it. */
  outfit: string;
  /** Places that suit it. Picked from deterministically, never at random. */
  scenes: readonly string[];
}

const OUTFIT_LOOKS: Record<string, OutfitLook> = {
  bikini: {
    outfit: 'wearing a bikini',
    scenes: [
      'standing on a sunlit beach with the sea behind her',
      'at the edge of a swimming pool in warm afternoon light',
      'on a hotel balcony overlooking the sea',
      'on a sunny terrace with palm trees behind her',
      'on a wooden jetty above clear blue water',
    ],
  },
  lingerie: {
    outfit: 'wearing lingerie',
    scenes: [
      'in a softly lit bedroom',
      'sitting on a bed with white sheets',
      'by a bedroom window in warm morning light',
      'in a quiet hotel suite in the evening',
    ],
  },
  nightdress: {
    outfit: 'wearing a silk night dress',
    scenes: [
      'in a bedroom at night, lit by a bedside lamp',
      'standing in a doorway at night, warm light behind her',
      'on a balcony at dusk, city lights behind her',
      'in a dim kitchen late at night',
    ],
  },
  summerdress: {
    outfit: 'wearing a light summer dress',
    scenes: [
      'in a sunlit park',
      'on a cafe terrace in the afternoon',
      'on a quiet street in golden evening light',
      'in a garden full of flowers',
    ],
  },
  blackdress: {
    outfit: 'wearing an elegant little black dress',
    scenes: [
      'in a dimly lit cocktail bar',
      'at a restaurant table in the evening',
      'in a smart hotel lobby',
      'on a city street at night, lights behind her',
    ],
  },
  gym: {
    outfit: 'wearing fitted gym clothes',
    scenes: [
      'in a modern gym',
      'in a bright yoga studio',
      'on an outdoor running track in morning light',
      'stretching on a mat by a tall window',
    ],
  },
  office: {
    outfit: 'wearing a fitted blouse and skirt',
    scenes: [
      'in a bright office with glass walls',
      'at a desk in the late evening, city lights behind her',
      'in a modern boardroom',
      'in an office corridor by a tall window',
    ],
  },
  jeans: {
    outfit: 'wearing jeans and a fitted top',
    scenes: [
      'on a city street in the afternoon',
      'leaning against a brick wall in soft daylight',
      'in a coffee shop by the window',
      'on a rooftop in the early evening',
    ],
  },
};

/** The outfit ids this file knows how to render. Used by the route's guard. */
export const KNOWN_OUTFITS = Object.keys(OUTFIT_LOOKS);

export const PORTRAIT_SCENES = OUTFIT_LOOKS.bikini.scenes;

/**
 * The same companion always gets the same setting, and two companions rarely
 * get the same one.
 *
 * Deterministic rather than random so a re-run of the same draft produces the
 * same intent — and varied rather than fixed so a grid of companions does not
 * look like five photographs taken in one afternoon. Seeded on what the user
 * chose, never on ethnicity alone: the setting must not become a claim about
 * where somebody of a given background belongs.
 */
export function pickScene(scenes: readonly string[], seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  return scenes[hash % scenes.length];
}

export function portraitSceneFor(seed: string): string {
  return pickScene(PORTRAIT_SCENES, seed);
}

export function toOhPayload(input: {
  name: string;
  age: number;
  attributes: MyAiAttributes;
  now?: Date;
}): OhCharacterPayload {
  const { attributes: a } = input;

  const lookup = (table: Record<string, OhFragment>, key: string, field: string): OhFragment => {
    const found = table[key];
    if (!found) throw new Error(`my-ai: no OH mapping for ${field}="${key}"`);
    return found;
  };

  const fragments: OhFragment[] = [
    lookup(ETHNICITY, a.ethnicity, 'ethnicity'),
    lookup(EYE_COLOUR, a.eyeColour, 'eyeColour'),
    lookup(HAIR_COLOUR, a.hairColour, 'hairColour'),
    lookup(HAIR_STYLE, a.hairStyle, 'hairStyle'),
    lookup(FIGURE, a.figure, 'figure'),
    lookup(BREASTS, a.breasts, 'breasts'),
    lookup(BUTT, a.butt, 'butt'),
    lookup(PERSONALITY, a.personality, 'personality'),
    lookup(RELATIONSHIP, a.relationship, 'relationship'),
  ];

  const merged: OhFragment = {};
  const backstories: string[] = [];
  for (const fragment of fragments) {
    const { backstory, personality, ...rest } = fragment;
    if (backstory) backstories.push(backstory);
    if (personality) merged.personality = [...(merged.personality ?? []), ...personality];
    Object.assign(merged, rest);
  }

  const job = JOB[a.job];
  if (!job) throw new Error(`my-ai: no OH mapping for job="${a.job}"`);

  const interests = a.interests.map((id) => {
    const value = INTERESTS[id];
    if (!value) throw new Error(`my-ai: no OH mapping for interest="${id}"`);
    return value;
  });

  const payload: OhCharacterPayload = {
    firstName: input.name.trim(),
    /*
     * NO SURNAME, as near as the provider allows. The wizard asks for one
     * name and she is given one name. This used to draw at random from a list
     * of twelve with no regard for anything else about her, which is how a
     * Black American companion came back as "Jannet Sato" -- an ethnicity
     * nobody chose, stated in her own name.
     *
     * Empty is refused: the create schema returns `400 lastName should not be
     * empty`, verified against the live API. So it carries a placeholder that
     * asserts nothing about her instead. Nothing in this product ever reads a
     * surname back from the provider -- her name in the app is the one her
     * owner typed -- so this is a provider-side formality and nothing more.
     */
    lastName: '.',
    gender: 'Female',
    dateOfBirth: dateOfBirthForAge(input.age, input.now),
    nationality: merged.nationality!,
    ethnicity: merged.ethnicity!,
    /*
     * HER MEDIUM, and the provider keeps it: their docs say a drawn character
     * holds its art style in every picture afterwards, so this one value
     * decides what every photograph of her will ever look like.
     *
     * Normalised rather than asserted, and that does two jobs. `artStyle`
     * arrived after the first companions were made, so a row written before
     * it has none, and the provider's own default is the honest reading of
     * that absence -- it is what those companions were actually drawn in.
     * And a row holding a WITHDRAWN drawn style resolves to anime instead,
     * because turning a drawn companion photographic would change what every
     * later picture of her looks like.
     */
    style: normaliseArtStyle(a.artStyle),
    /*
     * `Sexy`, the provider's "suggestive/clothed" — NOT `Sex`, which is their
     * "explicit sexual content" and is why the first companion arrived naked.
     * It is a ceiling on text and media alike, and the image is the only part
     * of OhAPI this product uses.
     */
    contentLevel: 'Sexy',
    eyeColour: merged.eyeColour,
    hairColour: merged.hairColour,
    hairLength: merged.hairLength,
    bodyBuild: merged.bodyBuild,
    breastSize: merged.breastSize,
    buttSize: merged.buttSize,
    personality: merged.personality,
    attitude: merged.attitude,
    relationshipStyle: merged.relationshipStyle,
    job,
    /*
     * PAIRED TO A CHOICE THE CUSTOMER MADE. Each of these exists because its
     * partner field alone was not enough: `ethnicity` without `skinTone`
     * rendered the wrong skin, and `bodyBuild` without `bodyShape` rendered a
     * build fighting a shape. See the tables above.
     */
    skinTone: merged.skinTone,
    bodyShape: merged.bodyShape,
    nippleColour: merged.nippleColour,
    /*
     * The dynamic's implied status, UNLESS she was given one of her own.
     * Applied here rather than in the merge so there is one visible place
     * where the override wins, and so an unknown id falls back to the
     * implication instead of sending nothing.
     */
    relationshipStatus:
      RELATIONSHIP_STATUS[a.relationshipStatus ?? ''] ?? merged.relationshipStatus,
    /*
     * Her voice. Absent on every companion made before this field existed,
     * and left to the provider in that case -- exactly as it was for them.
     */
    ...(CONVERSATION[a.conversationStyle ?? '']
      ? { conversationStyle: CONVERSATION[a.conversationStyle] }
      : {}),
    // Stated so the provider cannot invent them. See NEUTRAL.
    height: NEUTRAL.height,
    orientation: NEUTRAL.orientation,
    sexDrive: NEUTRAL.sexDrive,
    sexualExperience: NEUTRAL.sexualExperience,
    vaginaHair: NEUTRAL.vaginaHair,
    vaginaSize: NEUTRAL.vaginaSize,
    breastPertness: NEUTRAL.breastPertness,
    tattoos: NEUTRAL.tattoos,
    kinks: [...NEUTRAL.kinks],
  };

  if (interests.length) payload.interests = interests;
  if (backstories.length) payload.backstory = backstories.join(' ');

  /*
   * NO OUTFIT AND NO SETTING HERE ANY MORE, and that is the lesson Honda
   * taught: this field does not dress anybody. OhAPI documents it as traits
   * the structured fields cannot express — a piercing, freckles, a tattoo,
   * glasses — and "wearing a bikini" sent through it produced a nude
   * reference image exactly as before.
   *
   * Worse than useless, in fact: whatever lands here becomes part of her
   * stored description, so a bikini written into her traits would lean every
   * future photograph toward one even when her owner asks for something
   * else. The outfit belongs on the IMAGE request, which is the only one
   * that takes a description of a picture. See `openingPhotoPrompt`.
   */
  return payload;
}

/**
 * THE PROMPT EVERY COMPANION'S FIRST PHOTOGRAPH IS MADE FROM.
 *
 * Automatic, and never offered as a choice in the flow: whatever anyone
 * picked on the way through, the picture that represents her is a bikini
 * somewhere bright. It is composed here rather than at the call site so
 * there is exactly one place that decides what a new companion looks like.
 *
 * "full body" and "her face clearly visible" are in it because the two
 * things most worth guaranteeing on a card are that she is dressed and that
 * you can see who she is.
 */
/**
 * HOW EVERY PHOTOGRAPH OF A COMPANION IS FRAMED.
 *
 * One place, because both prompts below had the same words copied out and a
 * framing rule that applies to one photograph and not the next is not a rule.
 * It is appended to every image request, so it reaches photographs taken long
 * after she was created -- unlike anything in her character record, which is
 * fixed at creation.
 */
const FRAMING = 'full body, her face clearly visible';

/**
 * ── WHY PROPORTION IS ASKED FOR, AND ONLY SOMETIMES ─────────────────────────
 *
 * OhAPI has no field for a face, a head or shoulders. All 67 were checked
 * against their live schema: the only anatomy controls are build, shape,
 * bust, bottom, pertness and height. So when someone picks the full end of
 * those, the model enlarges the torso and leaves the head at its default
 * scale -- the reported defect, accurately described: her face came out
 * skinny and her shoulders out of proportion to her body.
 *
 * THE SLIM END COMES BACK FINE, which is why this is conditional. A figure
 * someone deliberately chose as petite does not want "proportion" argued at
 * it: the model would read that as a pull toward average and take away the
 * very thing they picked. Said only where it is the fix, said nowhere else.
 *
 * The weights are how far each choice sits from ordinary, and they add up
 * because the fault is cumulative -- Bomba was the top of all three at once.
 * A single top choice still earns it: huge breasts on a slim frame is exactly
 * where a face starts to look small.
 */
const WEIGHTS = {
  figure: { curvy: 1, voluptuous: 2 } as Record<string, number>,
  breasts: { large: 1, xl: 2, huge: 3 } as Record<string, number>,
  butt: { large: 1, huge: 2 } as Record<string, number>,
};

/** At and above this, the head and shoulders need saying out loud. */
export const PROPORTION_THRESHOLD = 3;

export function fullnessScore(a: MyAiAttributes): number {
  return (
    (WEIGHTS.figure[a.figure] ?? 0) +
    (WEIGHTS.breasts[a.breasts] ?? 0) +
    (WEIGHTS.butt[a.butt] ?? 0)
  );
}

/**
 * The framing for one companion's photograph.
 *
 * Kept short on purpose. A prompt listing ten requirements has the model
 * weighing ten things, and the two that matter most -- that she is dressed
 * and that you can see who she is -- were already losing heads before "her
 * face clearly visible" was added.
 */
export function framingFor(attributes: MyAiAttributes): string {
  if (fullnessScore(attributes) < PROPORTION_THRESHOLD) return FRAMING;
  /*
   * Said as a quality she HAS, not as a fault to avoid: these models answer
   * to what a picture is, and a negation tends to summon the thing it names.
   *
   * The neck is named because it is the join: a default-scale head above an
   * enlarged torso meets it through a neck, and a neck left out of the
   * instruction is where the mismatch shows.
   *
   * No comma inside the clause, deliberately. The provider's prompt is read
   * as a comma-separated list of phrases, so "head, neck and shoulders"
   * would break one instruction into two fragments and the scale would stop
   * applying to the head.
   */
  return `${FRAMING}, natural proportions, her head neck and shoulders in scale with her figure`;
}

/**
 * THE MEDIUM, SAID OUT LOUD, ON EVERY DRAWN REQUEST.
 *
 * OhAPI holds the art style on the character, and their docs say every later
 * picture follows it. In practice it DRIFTS: roughly one render in fifteen of
 * the tile library came back a photograph of an anime character, and the
 * stronger the scene wording the likelier it was. The provider's own prompt
 * enhancer is reading a list of phrases, and nothing in that list said how
 * the picture should be drawn, so nothing defended the medium.
 *
 * So it is stated here, every time, as the FIRST phrase -- the enhancer
 * weights the opening of the prompt most heavily.
 *
 * "NOT a photograph" is spelled out despite negations being risky with these
 * models. It was tested both ways on the tile library: without it, anime
 * characters rendered photoreal; with it, they did not. The named medium
 * alone was not enough, because "anime" is a subject these models will
 * happily photograph a cosplayer of.
 *
 * REALISTIC GETS NOTHING ADDED. Its prompts must stay byte-for-byte what they
 * were -- the photographic flow is not being changed, and an empty clause
 * leaves the composed string identical to before.
 */
export function mediumClause(artStyle: unknown): string {
  return normaliseArtStyle(artStyle) === 'realistic'
    ? ''
    : 'authentic Japanese anime illustration, hand-drawn cel animation style, ' +
      'clean black linework, flat cel shading with hard-edged shadows, ' +
      'expressive anime eyes, NOT a photograph, NOT photorealistic, NOT 3D';
}

/** The medium, then the request. Empty for realistic, so nothing changes. */
function withMedium(artStyle: unknown, rest: string): string {
  const medium = mediumClause(artStyle);
  return medium ? `${medium}, ${rest}` : rest;
}

export function openingPhotoPrompt(input: { name: string; attributes: MyAiAttributes }): string {
  const { name, attributes: a } = input;
  const scene = portraitSceneFor(`${name}|${a.figure}|${a.hairColour}|${a.personality}`);
  return withMedium(a.artStyle, `${PORTRAIT_OUTFIT}, ${scene}, ${framingFor(a)}`);
}

/**
 * THE PROMPT FOR A PHOTOGRAPH THE USER ASKED FOR BY OUTFIT.
 *
 * One tap gives a garment AND somewhere that suits it, which is the point of
 * offering outfits rather than leaving everything to the box: "Lingerie" on
 * its own would come back against a studio void, and the beach scenes the
 * opening portrait used would be absurd for it.
 *
 * The scene is seeded on the companion AND the outfit, so the same companion
 * asked for two different outfits gets two different places, while asking for
 * the same outfit twice is at least consistent about where she is.
 *
 * The framing comes from `framingFor`, shared with the opening portrait, so
 * a companion who needed her proportions stated when she was created still
 * gets it said for every outfit she is asked for afterwards.
 */
export function outfitPhotoPrompt(input: {
  outfit: string;
  companionId: string;
  attributes: MyAiAttributes;
}): string {
  const look = OUTFIT_LOOKS[input.outfit];
  if (!look) throw new Error(`my-ai: no outfit mapping for "${input.outfit}"`);

  const scene = pickScene(look.scenes, `${input.companionId}|${input.outfit}`);
  return withMedium(
    input.attributes.artStyle,
    `${look.outfit}, ${scene}, ${framingFor(input.attributes)}`,
  );
}

/** The label-free summary of an outfit request, for the gallery to show. */
export function outfitDescription(outfit: string): string {
  const look = OUTFIT_LOOKS[outfit];
  return look ? look.outfit.replace(/^wearing /, '') : outfit;
}
