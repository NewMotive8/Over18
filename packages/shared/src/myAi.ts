/**
 * "My AI" — the vocabulary a user builds their own companion from.
 *
 * ── WHY THIS IS SHARED AND WHY IT CARRIES NO VENDOR VALUES ──────────────────
 *
 * Same reasoning as `voice.ts`: the browser renders the options and the server
 * validates the submission, so one list has to serve both or they drift and the
 * drift shows up as a choice the user can make and the server then rejects.
 *
 * What is DELIBERATELY not here is the generation provider's own vocabulary.
 * OhAPI wants `"Huge Boobs"`, `"Chin-length bob"` and a lower-case `"loving"`
 * among otherwise capitalised personalities; those strings are a vendor detail
 * and they live on the server alone (`apps/api/src/services/my-ai/oh-mapping.ts`).
 * The browser posts `{ breasts: 'huge' }` and never learns who renders her.
 *
 * Three things fall out of that, all of them the point:
 *   1. When OH renames a value we change one server file. No web deploy.
 *   2. A crafted request cannot smuggle an arbitrary string into a vendor
 *      payload — the server only ever maps ids it recognises.
 *   3. Swapping the provider (or adding the Anime path on SpicyAPI) is a
 *      server concern and does not touch a single option list here.
 *
 * ── THE ETHNICITY RULE ──────────────────────────────────────────────────────
 *
 * Ethnicity is chosen at step 2 and every tile after it is rendered in THAT
 * ethnicity — see `myAiTileUrl`. The option ids below are therefore also the
 * asset filenames, which is what keeps 160 image files addressable without a
 * manifest. Renaming an id renames a file.
 */

/** One selectable option. `id` is the wire value, the asset name, and the key. */
export interface MyAiOption {
  readonly id: string;
  readonly label: string;
}

/* ------------------------------------------------------------------ *
 * Step 2 — her background
 * ------------------------------------------------------------------ */

/**
 * The five ethnicities, each with a complete tile set of its own.
 *
 * ADDING ONE IS NOT A CODE CHANGE ALONE: a sixth entry needs all 31 of its
 * tiles under `/create/realistic/<id>/` or step 3 and 4 render holes. The
 * option set is identical across all five precisely so no choice here leads to
 * a narrower flow afterwards.
 */
/* ------------------------------------------------------------------ *
 * Step 1 - how she is drawn
 * ------------------------------------------------------------------ */

/**
 * ── HER ART STYLE, AND WHY IT IS THE FIRST THING ASKED ──────────────────────
 *
 * OhAPI's own `style` enum, exactly: any other value is a 400. Their words
 * for what each one is are kept in `blurb`, because a person choosing between
 * "webtoon" and "anime" cannot be expected to know the difference and the
 * provider is the only authority on what it will actually draw.
 *
 * IT IS FIXED FOR LIFE. The provider stores the style on the character and
 * every later image job follows it, so this is not a filter over one picture:
 * it is what she is. That is why it is asked before anything else and why it
 * cannot be changed afterwards -- there is no re-style endpoint, only a new
 * character.
 *
 * `realistic` leads because it is the provider's own default and the only one
 * with a complete tile set behind it. See `myAiTileUrl`.
 */
export const MY_AI_ART_STYLES = [
  {
    id: 'realistic',
    label: 'Realistic',
    blurb: 'Photo-real',
    drawn: false,
  },
  {
    id: 'anime',
    label: 'Anime',
    blurb: 'Hand-drawn Japanese anime',
    drawn: true,
  },
] as const;

export type MyAiArtStyle = (typeof MY_AI_ART_STYLES)[number]['id'];

/** The provider's default, and the one style with a full tile set. */
export const MY_AI_DEFAULT_ART_STYLE: MyAiArtStyle = 'realistic';

export function isMyAiArtStyle(value: unknown): value is MyAiArtStyle {
  return MY_AI_ART_STYLES.some((s) => s.id === value);
}

/**
 * Drawn styles this app used to offer, kept ONLY so stored companions survive.
 *
 * Webtoon, Watercolour and Hyper-real were withdrawn: at the 80x106 a card
 * renders they were indistinguishable from each other, and all three borrowed
 * the anime tile library for every screen after the style was picked, so the
 * app showed anime art to someone who had asked for watercolour. Giving each
 * its own library is 42 tiles apiece. One drawn style, properly supported,
 * beats four that are only nominally different.
 *
 * `artStyle` lives in the `attributes` JSON of a companion's row, so a value
 * written before the withdrawal can still be read back.
 */
const LEGACY_DRAWN_ART_STYLES = ['webtoon', 'watercolour', 'artificial'] as const;

/**
 * A stored or restored `artStyle`, as one of the styles that exist now.
 *
 * A withdrawn drawn style becomes `anime` -- NOT the default. Falling through
 * to `realistic` would quietly turn a companion who was drawn into a
 * photographic one, and every later photograph the provider rendered for her
 * would change medium. Anime is the nearest surviving truth about her.
 */
export function normaliseArtStyle(value: unknown): MyAiArtStyle {
  if (isMyAiArtStyle(value)) return value;
  if (typeof value === 'string' && (LEGACY_DRAWN_ART_STYLES as readonly string[]).includes(value)) {
    return 'anime';
  }
  return MY_AI_DEFAULT_ART_STYLE;
}

export const MY_AI_ETHNICITIES = [
  { id: 'white', label: 'White' },
  { id: 'latina', label: 'Latina' },
  { id: 'black', label: 'Black' },
  { id: 'mideast', label: 'Middle Eastern' },
  { id: 'asian', label: 'Asian' },
] as const satisfies readonly MyAiOption[];

export type MyAiEthnicity = (typeof MY_AI_ETHNICITIES)[number]['id'];

/* ------------------------------------------------------------------ *
 * Step 3 — her look
 * ------------------------------------------------------------------ */

export const MY_AI_HAIR_COLOURS = [
  { id: 'blonde', label: 'Blonde' },
  { id: 'brunette', label: 'Brunette' },
  { id: 'black', label: 'Black' },
  { id: 'red', label: 'Red' },
] as const satisfies readonly MyAiOption[];

/**
 * ── EIGHT STYLES THE PROVIDER CAN ACTUALLY RENDER ───────────────────────────
 *
 * Every id here maps to a real OhAPI `hairLength` value, which is the only
 * hair-shape field it has. The labels are deliberately descriptive -- "Long
 * straight", not "Straight" -- because each one now names a specific thing
 * the provider will draw, and the tile beside it shows that thing.
 *
 * `wavy`, `curly`, `ponytail` and `bun` were retired here: the first two were
 * approximations and the last two have no equivalent at the provider in any
 * form. They were asking for a length and then describing the style in prose,
 * which reached one render and was never stored -- so the style vanished from
 * every photograph taken afterwards. Companions created before the change
 * keep their stored id; see the retired entries in `oh-mapping.ts`.
 */
export const MY_AI_HAIR_STYLES = [
  { id: 'straight', label: 'Long straight' },
  { id: 'bob', label: 'Bob' },
  { id: 'pixie', label: 'Pixie' },
  { id: 'braids', label: 'Short braids' },
  { id: 'afro', label: 'Short afro' },
  { id: 'shoulder', label: 'Shoulder length' },
  { id: 'waist', label: 'Waist length' },
  { id: 'shaggy', label: 'Shaggy layers' },
] as const satisfies readonly MyAiOption[];

export const MY_AI_EYE_COLOURS = [
  { id: 'brown', label: 'Brown' },
  { id: 'blue', label: 'Blue' },
  { id: 'green', label: 'Green' },
  { id: 'hazel', label: 'Hazel' },
  { id: 'grey', label: 'Grey' },
] as const satisfies readonly MyAiOption[];

/**
 * ── THE COLOURS ONLY A DRAWING CAN HAVE ─────────────────────────────────────
 *
 * White, green and purple hair; red, yellow and violet eyes. They are offered
 * for the four drawn styles and withheld from the photographs, where they
 * would read as a wig and contact lenses rather than as a person.
 *
 * Every id maps to a value the provider stores VERBATIM -- confirmed on
 * staging on 2026-12-14 by creating a character for each pair, reading it
 * back, and then looking at the picture. Both halves were necessary. Readback
 * alone proves only that a string survived the round trip, and this provider
 * is known to accept a value and quietly render something else: a companion
 * stored as `Mahogany` once came back medium tan.
 *
 * Pink and blue are ABSENT on purpose. The provider has no `Pink Hair` and no
 * `Blue Hair` -- they exist only inside the single combined value
 * `Pink And Blue Hair` -- so offering them as separate cards would mean
 * sending a colour that does not exist. There is no multicolour either.
 */
export const MY_AI_DRAWN_HAIR_COLOURS = [
  { id: 'white', label: 'White' },
  { id: 'green', label: 'Green' },
  { id: 'purple', label: 'Purple' },
] as const satisfies readonly MyAiOption[];

export const MY_AI_DRAWN_EYE_COLOURS = [
  { id: 'red', label: 'Red' },
  { id: 'yellow', label: 'Yellow' },
  { id: 'purple', label: 'Purple' },
] as const satisfies readonly MyAiOption[];

/**
 * The colours a style may offer -- the base set, plus the drawn-only ones.
 *
 * Realistic gets exactly what it had before this existed. That is the whole
 * point of routing both flows through one function: the photographs cannot
 * gain an option by accident, because gaining one would mean changing this
 * line rather than adding an entry to a list they happen to share.
 */
export function hairColoursFor(artStyle: MyAiArtStyle): readonly MyAiOption[] {
  if (artStyle === 'realistic') return MY_AI_HAIR_COLOURS;
  return [...MY_AI_HAIR_COLOURS, ...MY_AI_DRAWN_HAIR_COLOURS];
}

export function eyeColoursFor(artStyle: MyAiArtStyle): readonly MyAiOption[] {
  if (artStyle === 'realistic') return MY_AI_EYE_COLOURS;
  return [...MY_AI_EYE_COLOURS, ...MY_AI_DRAWN_EYE_COLOURS];
}

/* ------------------------------------------------------------------ *
 * Step 4 — her shape
 * ------------------------------------------------------------------ */

export const MY_AI_FIGURES = [
  { id: 'petite', label: 'Petite' },
  { id: 'slim', label: 'Slim' },
  { id: 'athletic', label: 'Athletic' },
  { id: 'curvy', label: 'Curvy' },
  { id: 'voluptuous', label: 'Voluptuous' },
] as const satisfies readonly MyAiOption[];

export const MY_AI_BREASTS = [
  { id: 'small', label: 'Small' },
  { id: 'medium', label: 'Medium' },
  { id: 'large', label: 'Large' },
  { id: 'xl', label: 'XL' },
  { id: 'huge', label: 'Huge' },
] as const satisfies readonly MyAiOption[];

export const MY_AI_BUTTS = [
  { id: 'small', label: 'Small' },
  { id: 'medium', label: 'Medium' },
  { id: 'large', label: 'Large' },
  { id: 'huge', label: 'Huge' },
] as const satisfies readonly MyAiOption[];

/* ------------------------------------------------------------------ *
 * Step 5 — her vibe
 * ------------------------------------------------------------------ */

export const MY_AI_PERSONALITIES = [
  { id: 'bratty', label: 'Bratty' },
  { id: 'innocent', label: 'Innocent' },
  { id: 'seductive', label: 'Seductive' },
  { id: 'dominant', label: 'Dominant' },
  { id: 'submissive', label: 'Submissive' },
  { id: 'loving', label: 'Loving' },
  { id: 'flirty', label: 'Flirty' },
  { id: 'nurturing', label: 'Nurturing' },
  { id: 'silly', label: 'Silly' },
  { id: 'romantic', label: 'Romantic' },
  { id: 'bimbo', label: 'Bimbo' },
  { id: 'obsessed', label: 'Obsessed' },
  { id: 'sassy', label: 'Sassy' },
] as const satisfies readonly MyAiOption[];

/**
 * How she relates to the user.
 *
 * STEP-FAMILY FRAMING IS DELIBERATELY ABSENT. It is conventional in this
 * market and both reference flows carry it, but OH screens free text and
 * returns `400 Additional details blocked by moderation` — so the options most
 * likely to be rejected at creation time are also the ones hardest to defend.
 * Not an oversight; a decision.
 */
export const MY_AI_RELATIONSHIPS = [
  { id: 'girlfriend', label: 'Girlfriend' },
  { id: 'wife', label: 'Wife' },
  { id: 'fwb', label: 'Friends with benefits' },
  { id: 'roommate', label: 'Roommate' },
  { id: 'colleague', label: 'Colleague' },
  { id: 'bestfriend', label: 'Best friend' },
  { id: 'classmate', label: 'Classmate' },
  { id: 'stranger', label: 'Stranger' },
  { id: 'tutor', label: 'Private tutor' },
] as const satisfies readonly MyAiOption[];

/* ------------------------------------------------------------------ *
 * Confirm screen — pre-filled, each tappable to change
 * ------------------------------------------------------------------ */

export const MY_AI_JOBS = [
  { id: 'model', label: 'Model' },
  { id: 'nurse', label: 'Nurse' },
  { id: 'teacher', label: 'Teacher' },
  { id: 'flight', label: 'Flight attendant' },
  { id: 'secretary', label: 'Secretary' },
  { id: 'trainer', label: 'Fitness trainer' },
  { id: 'yoga', label: 'Yoga instructor' },
  { id: 'barista', label: 'Barista' },
  { id: 'student', label: 'College student' },
  { id: 'influencer', label: 'Influencer' },
  { id: 'dancer', label: 'Dancer' },
  { id: 'artist', label: 'Artist' },
  { id: 'photographer', label: 'Photographer' },
  { id: 'chef', label: 'Chef' },
  { id: 'bartender', label: 'Bartender' },
  { id: 'designer', label: 'Fashion designer' },
  { id: 'makeup', label: 'Makeup artist' },
  { id: 'writer', label: 'Writer' },
  { id: 'doctor', label: 'Doctor' },
  { id: 'lawyer', label: 'Lawyer' },
  { id: 'architect', label: 'Architect' },
  { id: 'entrepreneur', label: 'Entrepreneur' },
] as const satisfies readonly MyAiOption[];

/**
 * Interests.
 *
 * Every label here maps to a value in OhAPI's `interests` enum, which is a HARD
 * enum of 114 values on the create schema — not the 291-entry lookup endpoint,
 * which is broader and is not what gets enforced. Verified live on 2026-11-15.
 * Two values the prototype carried did NOT exist (`Anime & manga`, `Netflix
 * nights`) and are corrected here to `Anime` and `Netflix`.
 */
export const MY_AI_INTERESTS = [
  { id: 'dancing', label: 'Dancing' },
  { id: 'gardening', label: 'Gardening' },
  { id: 'photography', label: 'Photography' },
  { id: 'painting', label: 'Painting' },
  { id: 'cooking', label: 'Cooking' },
  { id: 'reading', label: 'Reading' },
  { id: 'writing', label: 'Writing' },
  { id: 'hiking', label: 'Hiking' },
  { id: 'swimming', label: 'Swimming' },
  { id: 'yoga', label: 'Yoga' },
  { id: 'cosplay', label: 'Cosplay' },
  { id: 'cars', label: 'Cars' },
  { id: 'gaming', label: 'Gaming' },
  { id: 'magic', label: 'Magic' },
  { id: 'gym', label: 'Gym' },
  { id: 'wine', label: 'Wine tasting' },
  { id: 'travel', label: 'Travel' },
  { id: 'anime', label: 'Anime' },
  { id: 'cycling', label: 'Cycling' },
  { id: 'netflix', label: 'Netflix' },
  { id: 'diy', label: 'DIY' },
  { id: 'comedy', label: 'Comedy' },
] as const satisfies readonly MyAiOption[];

/** At most this many interests. OH accepts more; a tile grid of 22 does not. */
export const MY_AI_MAX_INTERESTS = 3;

/**
 * The voices offered for a user-created companion.
 *
 * A SUBSET of the shared live-call catalogue, not a new list — these are real
 * values `isKnownVoice` accepts, so nothing here can be configured and then
 * rejected at call time. Only the female-presenting names are offered because
 * the flow builds a female companion; the catalogue's male voices are still
 * available to operators through Admin.
 *
 * NO INVENTED DESCRIPTIONS. The provider publishes names and samples, not
 * adjectives, and labelling one "sultry" on no evidence would be a promise the
 * audio may not keep.
 */
export const MY_AI_VOICES = [
  { id: 'Serena', label: 'Serena' },
  { id: 'Tina', label: 'Tina' },
  { id: 'Cindy', label: 'Cindy' },
  { id: 'Maia', label: 'Maia' },
  { id: 'Chloe', label: 'Chloe' },
  { id: 'Jennifer', label: 'Jennifer' },
] as const satisfies readonly MyAiOption[];

/* ------------------------------------------------------------------ *
 * Age
 * ------------------------------------------------------------------ */

/**
 * 21, not 18.
 *
 * The platform's own floor is 18 (`characters.age CHECK (age >= 18)`), but
 * OhAPI enforces 21+ server-side on create, save AND update, and returns a
 * plain `400` below it. Showing 18 here would mean either a visible age that
 * disagrees with the date of birth we send — two ages for one character, which
 * is exactly the rot the confirmed-age work exists to prevent — or a wizard
 * that fails at the last step for reasons the user cannot see.
 */
export const MY_AI_MIN_AGE = 21;
/**
 * 55 — the product's own ceiling, not the provider's.
 *
 * OhAPI accepts far higher, but the catalogue this sits beside does not go
 * there and a slider that runs to 70 spends most of its travel on ages nobody
 * picks. Narrowing it makes every position on the track a plausible choice.
 */
export const MY_AI_MAX_AGE = 55;
export const MY_AI_DEFAULT_AGE = 24;

export const MY_AI_NAME_MAX_LENGTH = 40;

/* ------------------------------------------------------------------ *
 * The draft
 * ------------------------------------------------------------------ */

/**
 * Everything the wizard collects. This is the request body of
 * `POST /api/my-ai`, and it carries ids only — never a vendor string, never a
 * URL, never a prompt. The server composes all three.
 */
export interface MyAiDraft {
  /** How she is drawn. Fixed at creation; see MY_AI_ART_STYLES. */
  artStyle: string;
  /** The voice she says things in, as against who she is. Required. */
  conversationStyle: string;
  /**
   * OPTIONAL override of the status her relationship already implies. Empty
   * string means "leave it implied", which is what every existing companion
   * has. See MY_AI_RELATIONSHIP_STATUSES.
   */
  relationshipStatus: string;
  ethnicity: string;
  hairColour: string;
  hairStyle: string;
  eyeColour: string;
  figure: string;
  breasts: string;
  butt: string;
  personality: string;
  relationship: string;
  /** Pre-filled on the confirm screen; all still required by the time we post. */
  age: number;
  name: string;
  voice: string;
  job: string;
  interests: string[];
}

/**
 * A companion the signed-in user has created, as the API reports her.
 *
 * `imageUrl` is an OPAQUE, OWNER-SCOPED locator — not a storage key, not a
 * provider URL, and deliberately not the public `/api/media/assets/:id/file`
 * route the lobby uses, which serves anyone who asks. Fetching it proves the
 * caller owns her. Null while she is still being drawn.
 */
/**
 * Her look and character as OUR option ids — what gets persisted.
 *
 * Name, age and voice are deliberately NOT in here: they are columns of their
 * own because they are read and displayed on their own, while these eleven are
 * only ever used together to compose a generation request.
 */
export type MyAiAttributes = Pick<
  MyAiDraft,
  /*
   * STORED, even though the provider also keeps it on the character and
   * follows it for every later image. It is here because WE need it without
   * asking them: the tiles a returning editor sees, and any badge that says
   * how she is drawn, both have to resolve from our own row.
   */
  | 'artStyle'
  | 'ethnicity'
  | 'hairColour'
  | 'hairStyle'
  | 'eyeColour'
  | 'figure'
  | 'breasts'
  | 'butt'
  | 'personality'
  | 'conversationStyle'
  | 'relationship'
  | 'relationshipStatus'
  | 'job'
  | 'interests'
>;

export type MyAiStatus = 'generating' | 'ready' | 'failed';

/**
 * Her photograph's progress, which finishes about a minute after she does.
 *
 * Her character is drawn in ~15-19s; her opening photograph is a SECOND
 * provider render and takes ~53s, measured four times with no parameter that
 * shortens it. So she is `ready` as soon as she is drawn, and this says
 * whether her picture is still on its way.
 *
 * 'failed' and 'pending' must stay distinct: "no picture yet" and "no picture
 * coming" look identical on screen, and a client that cannot tell them apart
 * either gives up before the photograph lands or waits for ever.
 */
export type MyAiPortraitStatus = 'pending' | 'ready' | 'failed';

export interface MyAiCompanion {
  id: string;
  name: string;
  age: number;
  status: MyAiStatus;
  /** Whether her opening photograph is still being made. */
  portraitStatus: MyAiPortraitStatus;
  imageUrl: string | null;
  /**
   * The wardrobe photograph her owner chose as her face, or null for the
   * picture she arrived with. The gallery badges this one "Profile".
   */
  profilePhotoId: string | null;

  /**
   * WHETHER SHE CAN BE PHOTOGRAPHED YET.
   *
   * Her picture arrives before she can be given another one. The provider
   * mints the numeric id its image endpoint needs only when the character is
   * SAVED, which finishes a dozen-odd seconds after her portrait has been
   * downloaded and shown — and handed a guid instead, that endpoint answers
   * `404 Character <guid> not found`.
   *
   * So this exists to stop the "dress her up" prompt offering a button that
   * is certain to fail for the first few seconds of its life. False also for
   * a companion whose provider save failed outright: she keeps her picture
   * and her conversation, but can never be given another photograph.
   */
  canAddPhotos: boolean;
  /**
   * THE WELCOME OFFER SHE WAS GRANTED, or null when she has none.
   *
   * Null once it has run out or expired, and null for a companion who never
   * had one — so "is there a countdown" is exactly `offer !== null`, and no
   * client has to re-derive the rule.
   *
   * `expiresAt` IS AN INSTANT, NOT THE REMAINING SECONDS, because a duration
   * is only true at the moment it is sent: it is wrong by the time it has been
   * cached, restored from a background tab, or read on a second device. Pair
   * it with `serverTime` from the same response to render a countdown that
   * agrees across devices however far their own clocks have drifted.
   */
  offer: {
    expiresAt: string;
    /**
     * HOW LONG THE WINDOW WAS, exactly as the operator configured it.
     *
     * Sent because it CANNOT be worked out from what is here. Subtracting her
     * creation time from the deadline looks like the duration and is not: the
     * grant is stamped when her render finishes, not when the row is made, so
     * the difference carries however long the provider took that day. Clients
     * used to round the result to the nearest hour, which turned a 90-minute
     * window into "2 hours" and a 30-minute one into "1 hour".
     *
     * So it is stored on her grant at the moment it is made, and reported
     * here. No client infers, snaps or tolerates anything.
     */
    durationMinutes: number;
    /** How many promotional photographs are left on it. Always 1 or more here. */
    photosRemaining: number;
    /** What each costs while it runs. Zero is the usual value, not the only one. */
    creditCost: number;
  } | null;
  /**
   * What an ORDINARY photograph of her costs, or null when none can be sold.
   *
   * Sent so the wardrobe can name the price before the customer commits,
   * rather than discovering it in a refusal. Null means this environment
   * prices no wardrobe photograph, which the UI must show as unavailable
   * rather than as free.
   */
  photoCredits: number | null;
  createdAt: string;
}

const idsOf = (options: readonly MyAiOption[]) => options.map((o) => o.id);

/** Every option list, keyed by the draft field it fills. Single-choice fields only. */
/**
 * ── HOW SHE TALKS ───────────────────────────────────────────────────────────
 *
 * OhAPI's `conversationStyle`, which we have never sent: the provider has
 * been inventing it for every companion ever made. It is their vocabulary
 * verbatim, because it is a closed list at their end, and the twenty are
 * clean enough to show as they are -- unlike their 181 personalities or 291
 * interests, which are user-contributed and full of near-duplicates.
 *
 * It is NOT the same as `personality`, which this flow already asks: that
 * sets who she is (`personality` plus `attitude`), while this sets the voice
 * she says it in. The provider keeps them as separate fields and so do we.
 *
 * Four are deliberately left out of their twenty: `Baby-talk / little space`,
 * because the register reads as age-play next to a product that must never
 * suggest it; and `Foul-mouthed & trashy`, `High-maintenance princess` and
 * `Valley girl`, which are insults dressed as options. Nothing is lost that
 * another entry does not already cover.
 */
export const MY_AI_CONVERSATION_STYLES = [
  { id: 'flirty', label: 'Flirty & teasing' },
  { id: 'shy', label: 'Shy & soft-spoken' },
  { id: 'sweet', label: 'Sweet & innocent' },
  { id: 'bubbly', label: 'Bubbly & giggly' },
  { id: 'sarcastic', label: 'Sarcastic & witty' },
  { id: 'bratty', label: 'Bratty & sassy' },
  { id: 'dominant', label: 'Dominant & commanding' },
  { id: 'submissive', label: 'Submissive & obedient' },
  { id: 'chill', label: 'Low-key & chill' },
  { id: 'proper', label: 'Proper & polite' },
  { id: 'nerdy', label: 'Nerdy & rambling' },
  { id: 'adoring', label: 'Constant compliments' },
  { id: 'tsundere', label: 'Tsundere' },
  { id: 'weeb', label: 'Anime speech' },
  { id: 'southern', label: 'Southern drawl' },
  { id: 'dirty', label: 'Dirty talk' },
] as const satisfies readonly MyAiOption[];

/**
 * ── WHERE SHE STANDS WITH EVERYONE ELSE ─────────────────────────────────────
 *
 * OhAPI's `relationshipStatus`. This one is an OVERRIDE, not a new question,
 * and that distinction is the whole reason it is optional.
 *
 * The flow already asks what she is TO THE USER -- girlfriend, roommate,
 * colleague -- and each of those already implies a status, which is why
 * `RELATIONSHIP` in oh-mapping sends one: a girlfriend is "In a relationship",
 * a wife is "Married". Sending a second value for the same provider field
 * from a second question would be two sources for one truth.
 *
 * So the derived status stands unless this is set. It exists because the
 * implication is sometimes wrong in an interesting way: a colleague who is
 * "Taken but bored", a roommate who is "Exclusively yours". Left blank -- the
 * default -- nothing changes and the flow is exactly as it was.
 */
export const MY_AI_RELATIONSHIP_STATUSES = [
  { id: 'single', label: 'Single' },
  { id: 'looking', label: 'Single and looking' },
  { id: 'notlooking', label: 'Single, not looking' },
  { id: 'taken', label: 'In a relationship' },
  { id: 'engaged', label: 'Engaged' },
  { id: 'married', label: 'Married' },
  { id: 'divorced', label: 'Divorced' },
  { id: 'complicated', label: "It's complicated" },
  { id: 'open', label: 'Open relationship' },
  { id: 'situationship', label: 'Situationship' },
  { id: 'bored', label: 'Taken but bored' },
  { id: 'fwb', label: 'Friends with benefits' },
  { id: 'dating', label: 'Dating around' },
  { id: 'exclusive', label: 'Exclusively yours' },
] as const satisfies readonly MyAiOption[];

export const MY_AI_CHOICES = {
  ethnicity: MY_AI_ETHNICITIES,
  hairColour: MY_AI_HAIR_COLOURS,
  hairStyle: MY_AI_HAIR_STYLES,
  eyeColour: MY_AI_EYE_COLOURS,
  figure: MY_AI_FIGURES,
  breasts: MY_AI_BREASTS,
  butt: MY_AI_BUTTS,
  personality: MY_AI_PERSONALITIES,
  conversationStyle: MY_AI_CONVERSATION_STYLES,
  relationship: MY_AI_RELATIONSHIPS,
  voice: MY_AI_VOICES,
  job: MY_AI_JOBS,
} as const satisfies Record<string, readonly MyAiOption[]>;

export type MyAiChoiceField = keyof typeof MY_AI_CHOICES;

/**
 * Validate a draft. Returns the field names that are wrong, newest-first order
 * irrelevant — the caller decides how to present them.
 *
 * SHARED ON PURPOSE. The wizard uses it to enable Create; the route uses it to
 * refuse a hand-rolled POST. One implementation means the button and the
 * server cannot disagree about what a complete companion is.
 */
export function myAiDraftProblems(draft: Partial<MyAiDraft>): string[] {
  const problems: string[] = [];

  /*
   * Checked by its own predicate rather than through MY_AI_CHOICES, because
   * the style is not an attribute of her appearance that the tiles can show:
   * it is the medium everything else is drawn in, and the provider rejects an
   * unknown value with a 400 rather than falling back.
   */
  if (!isMyAiArtStyle(draft.artStyle)) problems.push('artStyle');

  /*
   * Absent is CORRECT here, not merely tolerated: an unset status means the
   * one her relationship implies, which is what every companion made before
   * this field existed has. Only a value that is set and unknown is a fault.
   */
  const status = draft.relationshipStatus;
  if (status !== undefined && status !== '' && !idsOf(MY_AI_RELATIONSHIP_STATUSES).includes(status)) {
    problems.push('relationshipStatus');
  }

  /*
   * The two colour fields are judged against THIS draft's style, not against
   * the shared list. A green-haired drawn companion is valid; the same value
   * on a photographic one is not, and would have no tile to show for itself.
   */
  const style = isMyAiArtStyle(draft.artStyle) ? draft.artStyle : MY_AI_DEFAULT_ART_STYLE;
  for (const [field, options] of Object.entries(MY_AI_CHOICES)) {
    const allowed =
      field === 'hairColour'
        ? hairColoursFor(style)
        : field === 'eyeColour'
          ? eyeColoursFor(style)
          : options;
    const value = draft[field as MyAiChoiceField];
    if (typeof value !== 'string' || !idsOf(allowed).includes(value)) problems.push(field);
  }

  const name = typeof draft.name === 'string' ? draft.name.trim() : '';
  if (name.length === 0 || name.length > MY_AI_NAME_MAX_LENGTH) problems.push('name');

  // Integer, in range. A non-integer age cannot become a date of birth.
  const { age } = draft;
  if (
    typeof age !== 'number' ||
    !Number.isInteger(age) ||
    age < MY_AI_MIN_AGE ||
    age > MY_AI_MAX_AGE
  ) {
    problems.push('age');
  }

  const interests = draft.interests;
  const known = idsOf(MY_AI_INTERESTS);
  if (
    !Array.isArray(interests) ||
    interests.length > MY_AI_MAX_INTERESTS ||
    new Set(interests).size !== interests.length ||
    interests.some((i) => !known.includes(i))
  ) {
    problems.push('interests');
  }

  return problems;
}

/* ------------------------------------------------------------------ *
 * Tiles
 * ------------------------------------------------------------------ */

/** The attribute steps whose tiles are photographs rather than text. */
export const MY_AI_PHOTO_FIELDS = [
  'hairColour',
  'hairStyle',
  'eyeColour',
  'figure',
  'breasts',
  'butt',
] as const;

export type MyAiPhotoField = (typeof MY_AI_PHOTO_FIELDS)[number];

/** The file stem each photo field uses on disk. `figure` is stored as `figure-*`. */
const TILE_STEM: Record<MyAiPhotoField, string> = {
  hairColour: 'hairColour',
  hairStyle: 'hairStyle',
  eyeColour: 'eyes',
  figure: 'figure',
  breasts: 'breasts',
  butt: 'butt',
};

/**
 * The tile for one option, IN THE CHOSEN ETHNICITY.
 *
 * This single function is where "the flow corresponds to the ethnicity" lives.
 * Every attribute tile after step 2 is resolved through it, so changing
 * ethnicity re-renders the whole flow by construction — there is no cache to
 * invalidate and no second code path that could keep showing the old set.
 */
export function myAiTileUrl(
  field: MyAiPhotoField,
  optionId: string,
  ethnicity: MyAiEthnicity,
  artStyle: MyAiArtStyle = MY_AI_DEFAULT_ART_STYLE,
): string {
  const set = tileSetFor(artStyle);
  const stem = `${TILE_STEM[field]}-${optionId}.jpg`;

  /*
   * EYE TILES ARE THE ONLY THING SHARED ACROSS ETHNICITIES, and only in the
   * drawn set.
   *
   * The drawn library used to be flat, on the argument that a drawing of a
   * bob is the same drawing whoever wears it. That held while the tiles were
   * head-and-shoulders in a black top. It stopped holding once every tile
   * became a woman in a bikini: skin is then the largest thing on the card,
   * so choosing Black and being shown three screens of a white woman is the
   * most visible fact on the screen, not a subtle mismatch.
   *
   * An eye tile survives the change because it is a tight crop of one eye --
   * skin is a sliver at the edge -- so eight pictures serve everyone.
   */
  const sharedAcrossEthnicities = set !== 'realistic' && field === 'eyeColour';
  return sharedAcrossEthnicities
    ? `/create/${set}/${stem}`
    : `/create/${set}/${ethnicity}/${stem}`;
}

/**
 * WHICH TILE SET A STYLE SHOWS, which is not always its own.
 *
 * Two sets exist, one per style. Both are kept per ethnicity: the
 * photographs at 31 tiles each, and the anime library at 29 tiles each plus
 * eight eye tiles shared across all five (see `myAiTileUrl`).
 *
 * This used to be a mismatch -- four drawn styles shared the anime set, so
 * picking watercolour showed you anime hair. The three that borrowed it were
 * withdrawn rather than given libraries of their own; see
 * `LEGACY_DRAWN_ART_STYLES`. Every style now shows its own art.
 *
 * To add a style, drop 29 tiles under `/create/<id>/<ethnicity>/` for each
 * of the five ethnicities, eight `eyes-*.jpg` at `/create/<id>/`, and name it
 * here. Nothing else changes -- but do not add one WITHOUT its tiles.
 */
export function tileSetFor(artStyle: MyAiArtStyle): string {
  return artStyle === 'realistic' ? 'realistic' : 'anime';
}

/** The step-2 tile for an ethnicity itself — the only tile not inside a set. */
export function myAiEthnicityTileUrl(
  ethnicity: MyAiEthnicity,
  artStyle: MyAiArtStyle = MY_AI_DEFAULT_ART_STYLE,
): string {
  return `/create/${tileSetFor(artStyle)}/ethnicity-${ethnicity}.jpg`;
}

/* ------------------------------------------------------------------ *
 * Further photographs of a companion
 * ------------------------------------------------------------------ */

/**
 * The provider's two looks, in words a user recognises.
 *
 * `glam` is their default: an even-lit, high-end photograph. `amateur` is the
 * phone-in-the-bedroom look. It changes the result more than any wording in
 * the prompt does, which is why it is a control rather than something to be
 * typed.
 */
export const MY_AI_PHOTO_STYLES = [
  { id: 'glam', label: 'Studio' },
  { id: 'amateur', label: 'Candid' },
] as const satisfies readonly MyAiOption[];

export const MY_AI_PHOTO_PROMPT_MAX = 300;
export const MY_AI_PHOTO_PROMPT_MIN = 3;

/**
 * Starting points, not options.
 *
 * A blank box is the hardest thing in any interface to answer. These fill it
 * with something editable — one tap to get a sentence, then change any word
 * of it. They are not a menu: anything the user types is sent as typed.
 */
export const MY_AI_PHOTO_IDEAS = [
  'In a red bikini by the pool',
  'In black lingerie, on a bed',
  'Topless, in soft morning light',
  'Nude, on white sheets',
  'In a little black dress at a bar',
  'In gym clothes, at the gym',
  'In a summer dress in a park',
  'Wet, in the shower',
] as const;

/* ------------------------------------------------------------------ *
 * Dressing her
 * ------------------------------------------------------------------ */

/**
 * THE OUTFITS SHE CAN BE PUT IN, as ids.
 *
 * ── WHY IDS AND NOT SENTENCES ───────────────────────────────────────────────
 *
 * `MY_AI_PHOTO_IDEAS` above are sentences the user can edit, and they stay —
 * but an outfit CHOICE is different: picking one has to produce a sensible
 * BACKGROUND too, and the browser is the wrong place to decide that. So these
 * carry an id and a label only. The server owns what each one means to the
 * provider, exactly as the wizard's attributes do.
 *
 * Three things follow, and all three are the point:
 *   1. Re-wording a scene is a one-file server change with no web deploy.
 *   2. A crafted request cannot smuggle prose into a vendor payload — only
 *      ids that appear here are ever translated.
 *   3. The outfit and its setting cannot drift apart, because one function
 *      composes both.
 *
 * ── DELIBERATELY ALL CLOTHED ────────────────────────────────────────────────
 *
 * This list is what the "dress her up" prompt offers, and dressing her is
 * what it is for. Explicit requests are not removed from the product — they
 * are typed into the box, where the user has said them in their own words
 * rather than tapped a suggestion the app put in front of them.
 */
/*
 * EACH OUTFIT CARRIES A SETTING LABEL, and it is DISPLAY ONLY.
 *
 * The picker says "Bikini · Beach" so somebody choosing a garment knows where
 * she will be standing before they spend anything. It is a human summary of
 * the scenes the server actually renders (`OUTFIT_LOOKS` in
 * `apps/api/src/services/my-ai/oh-mapping.ts`) -- NOT the prompt. The server
 * stays the single source of truth for what is drawn; nothing here crosses
 * the wire, so re-wording a label can never change a photograph.
 *
 * Approved by the product owner on 2026-12-11.
 */
export const MY_AI_OUTFITS = [
  { id: 'bikini', label: 'Bikini', setting: 'Beach' },
  { id: 'lingerie', label: 'Lingerie', setting: 'Bedroom' },
  { id: 'nightdress', label: 'Night dress', setting: 'At home' },
  { id: 'summerdress', label: 'Summer dress', setting: 'Outdoors' },
  { id: 'blackdress', label: 'Little black dress', setting: 'Evening out' },
  { id: 'gym', label: 'Gym kit', setting: 'Gym & studio' },
  { id: 'office', label: 'Office wear', setting: 'At the office' },
  { id: 'jeans', label: 'Jeans and a top', setting: 'In the city' },
] as const satisfies readonly (MyAiOption & { setting: string })[];

/** The three the intro popup offers, in the order the design shows them. */
export const MY_AI_INTRO_OUTFITS = ['bikini', 'nightdress', 'summerdress'] as const;

/** Her setting label, for a caption or a picker tile. */
export const outfitSetting = (id: string): string | null =>
  MY_AI_OUTFITS.find((o) => o.id === id)?.setting ?? null;

/** Her garment label. */
export const outfitLabel = (id: string): string | null =>
  MY_AI_OUTFITS.find((o) => o.id === id)?.label ?? null;

export type MyAiOutfit = (typeof MY_AI_OUTFITS)[number]['id'];

export const isMyAiOutfit = (value: unknown): value is MyAiOutfit =>
  typeof value === 'string' && MY_AI_OUTFITS.some((o) => o.id === value);

/** One photograph of a companion, as the API reports her. */
export interface MyAiPhoto {
  id: string;
  /** Owner-scoped route, or null while she is still being drawn. */
  url: string | null;
  /** What the user asked for. Empty for her original portrait. */
  prompt: string;
  /**
   * The outfit id she was asked for, when one was tapped rather than typed.
   * Null for a photograph described in the user's own words, and for her
   * original portrait. The gallery captions this in preference to `prompt`,
   * which for an outfit holds the composed provider sentence.
   */
  outfit: string | null;
  style: string;
  status: MyAiStatus;
  createdAt: string;
  /**
   * TRUE FOR HER ORIGINAL PORTRAIT ONLY — the one the provider drew from her
   * attributes, which every other photograph is generated from. It carries
   * the reserved id `reference` rather than a row id, because it does not
   * live in the photographs table.
   */
  isReference: boolean;
}

/** The id the original portrait answers to. Never a real row id. */
export const MY_AI_REFERENCE_PHOTO_ID = 'reference';

/**
 * Validate a request for another photograph.
 *
 * Shared, like `myAiDraftProblems`, so the button that is enabled and the
 * request that is accepted cannot disagree.
 *
 * ── AN OUTFIT OR A DESCRIPTION, NEVER BOTH ──────────────────────────────────
 *
 * Two ways in, on purpose. An OUTFIT is a tap: the server turns the id into
 * both a garment and a setting that suits it, so "Lingerie" cannot come back
 * standing on a beach. A PROMPT is anything the user says in their own words,
 * sent as typed.
 *
 * Both at once is refused rather than merged. Merging would mean guessing
 * which of two settings wins, and a request whose outcome depends on that
 * guess is one the user cannot predict.
 */
export function myAiPhotoProblems(input: {
  outfit?: unknown;
  prompt?: unknown;
  style?: unknown;
}): string[] {
  const problems: string[] = [];

  const hasOutfit = input.outfit !== undefined && input.outfit !== null && input.outfit !== '';
  const prompt = typeof input.prompt === 'string' ? input.prompt.trim() : '';
  const hasPrompt = prompt.length > 0;

  if (hasOutfit && hasPrompt) {
    problems.push('outfit', 'prompt');
  } else if (hasOutfit) {
    if (!isMyAiOutfit(input.outfit)) problems.push('outfit');
  } else if (
    prompt.length < MY_AI_PHOTO_PROMPT_MIN ||
    prompt.length > MY_AI_PHOTO_PROMPT_MAX
  ) {
    // Neither given, or a description that is too short or too long.
    problems.push('prompt');
  }

  const styles = MY_AI_PHOTO_STYLES.map((s) => s.id as string);
  if (typeof input.style !== 'string' || !styles.includes(input.style)) problems.push('style');

  return problems;
}

/* ------------------------------------------------------------------ *
 * The key that makes a retry safe
 * ------------------------------------------------------------------ */

/** The paid-action framework's own ceiling, which this key is handed to. */
export const MY_AI_REQUEST_KEY_MAX = 200;

/**
 * ONE KEY PER TAP, MINTED BY THE CLIENT.
 *
 * A render costs real money at the provider, so a request that arrives twice
 * must be recognised as the same request -- including when the first one
 * already finished and the customer's phone is simply retrying a response it
 * never saw. The server cannot tell that apart from a second, genuine
 * photograph of her in the same dress: both are the same user, companion and
 * outfit, moments apart. Only the client knows it is the same tap.
 *
 * So the client mints a key when the customer commits and sends that same key
 * on every retry of that one request. A new tap mints a new key, which is why
 * this must never be derived from the request's contents.
 *
 * Format is deliberately loose -- any non-blank text within the framework's
 * limit -- because it is an opaque token, and prescribing UUIDs here would
 * only invite a client to fake one badly.
 */
export function myAiRequestKeyProblem(key: unknown): string | null {
  if (typeof key !== 'string') return 'requestKey';
  const trimmed = key.trim();
  if (trimmed.length === 0 || trimmed.length > MY_AI_REQUEST_KEY_MAX) return 'requestKey';
  return null;
}

/* ------------------------------------------------------------------ *
 * Talking to her
 * ------------------------------------------------------------------ */

/** Long enough for anything anyone types at a companion, short enough to bound. */
export const MY_AI_MESSAGE_MAX_LENGTH = 2_000;

/** One line of a conversation with a companion, as the API reports it. */
export interface MyAiMessage {
  id: string;
  /** `user` is her owner; `character` is her. */
  sender: 'user' | 'character';
  body: string;
  createdAt: string;
}

/** Validate something typed at her. Shared, so the button and the route agree. */
export function myAiMessageProblem(body: unknown): string | null {
  if (typeof body !== 'string') return 'message';
  const trimmed = body.trim();
  if (trimmed.length === 0 || trimmed.length > MY_AI_MESSAGE_MAX_LENGTH) return 'message';
  return null;
}

/* ------------------------------------------------------------------ *
 * The free wardrobe photo, and the countdown that offers it
 * ------------------------------------------------------------------ */

/**
 * A SERVER CLOCK, BORROWED.
 *
 * The offer's deadline is the server's instant, so the remaining time has to
 * be measured against the server's clock too. A device whose clock is a
 * minute fast would otherwise retire the countdown a minute early — and show
 * a different number from the same account's other phone, which is precisely
 * what "persists across devices" rules out.
 *
 * So the client keeps the OFFSET it observed when the list was fetched, and
 * adds it to its own clock from then on. Its clock may be wrong; its sense of
 * elapsed time is fine, which is all a countdown between two fetches needs.
 */
export interface ServerClock {
  /** `Date.now()` minus the server's own time, in milliseconds. */
  skewMs: number;
}

/** The offset to carry, from a response's `serverTime` and the moment it arrived. */
export function serverClockFrom(serverTime: string, receivedAtMs: number = Date.now()): ServerClock {
  const server = Date.parse(serverTime);
  // An unparseable or absent `serverTime` must not stop a countdown: falling
  // back to no correction is the behaviour of every client before this existed.
  return { skewMs: Number.isFinite(server) ? receivedAtMs - server : 0 };
}

/** Milliseconds left before `expiresAt`, never negative. 0 means expired. */
export function msUntil(expiresAt: string, clock: ServerClock, nowMs: number = Date.now()): number {
  const deadline = Date.parse(expiresAt);
  if (!Number.isFinite(deadline)) return 0;
  return Math.max(0, deadline - (nowMs - clock.skewMs));
}

/**
 * `HH:MM:SS`, which is what was asked for, and what a deadline deserves.
 *
 * Hours are NOT capped at 24: a window configured longer than a day must read
 * as `36:00:00` rather than silently wrapping to `12:00:00` and promising
 * half the time that remains. Seconds round UP, so a countdown shows `00:00:01`
 * for the whole of its final second and reaches `00:00:00` only when the offer
 * is genuinely over — a timer that sits on zero while still live invites the
 * tap it then refuses.
 */
export function formatCountdown(ms: number): string {
  const total = Math.ceil(Math.max(0, ms) / 1000);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
}

/**
 * The configured window, in words, losing nothing.
 *
 * Every part that is there is said: 90 minutes reads "1 hour 30 minutes", not
 * "2 hours". Parts that are zero are left out, so the ordinary 1440 reads
 * "1 day" rather than "1 day 0 hours 0 minutes". Nothing is rounded, floored
 * or clamped -- if an operator configures 37 minutes, the customer is promised
 * 37 minutes.
 */
export function myAiOfferDuration(minutes: number): string {
  if (!Number.isFinite(minutes) || minutes <= 0) return '';
  const whole = Math.trunc(minutes);
  const days = Math.floor(whole / 1440);
  const hours = Math.floor((whole % 1440) / 60);
  const mins = whole % 60;
  const parts: string[] = [];
  if (days > 0) parts.push(`${days} ${days === 1 ? 'day' : 'days'}`);
  if (hours > 0) parts.push(`${hours} ${hours === 1 ? 'hour' : 'hours'}`);
  if (mins > 0) parts.push(`${mins} ${mins === 1 ? 'minute' : 'minutes'}`);
  return parts.join(' ');
}

/**
 * Whether her welcome offer is still worth something.
 *
 * The server already withholds `offer` once it is spent or gone, so this is
 * mostly the clock check — but it is the clock check the countdown and the
 * button must share, or the button outlives the timer. The count is checked
 * too, so a response that arrives while the last one is being rendered cannot
 * show an offer of nothing.
 */
export function offerOpen(
  companion: Pick<MyAiCompanion, 'offer'>,
  clock: ServerClock,
  nowMs: number = Date.now(),
): boolean {
  if (companion.offer === null || companion.offer.photosRemaining <= 0) return false;
  return msUntil(companion.offer.expiresAt, clock, nowMs) > 0;
}
