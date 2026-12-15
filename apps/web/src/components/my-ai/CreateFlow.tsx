import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  MY_AI_BREASTS,
  MY_AI_BUTTS,
  MY_AI_DEFAULT_AGE,
  MY_AI_ART_STYLES,
  MY_AI_CONVERSATION_STYLES,
  MY_AI_RELATIONSHIP_STATUSES,
  isMyAiArtStyle,
  MY_AI_DEFAULT_ART_STYLE,
  MY_AI_ETHNICITIES,
  MY_AI_FIGURES,
  MY_AI_HAIR_STYLES,
  MY_AI_INTERESTS,
  MY_AI_JOBS,
  MY_AI_MAX_AGE,
  MY_AI_MAX_INTERESTS,
  MY_AI_MIN_AGE,
  MY_AI_NAME_MAX_LENGTH,
  MY_AI_PERSONALITIES,
  MY_AI_RELATIONSHIPS,
  MY_AI_VOICES,
  myAiDraftProblems,
  myAiEthnicityTileUrl,
  myAiTileUrl,
  hairColoursFor,
  eyeColoursFor,
  type MyAiDraft,
  type MyAiArtStyle,
  type MyAiEthnicity,
  type MyAiPhotoField,
} from '@over18/shared';
import TileRow from './TileRow';
import OptionChips from './OptionChips';
import VoicePicker from './VoicePicker';
import { MyAiSignInRequired, myAiDraftStash } from '../../lib/myAiDraft';

/**
 * "My AI" — the five-step flow a user builds their own companion in.
 *
 * ── THE ETHNICITY RULE, WHICH IS THE WHOLE DESIGN ───────────────────────────
 *
 * Her background is chosen at step 2 and EVERY tile after it is rendered in
 * that ethnicity: a user building a Latina companion picks from Latina hair,
 * Latina eyes and a Latina body, never a generic stand-in and never a different
 * woman's body than the one they are assembling.
 *
 * It holds by construction rather than by discipline. Steps 3 and 4 do not
 * store image URLs; they call `myAiTileUrl(field, option, draft.ethnicity)` at
 * render time, so going back and switching ethnicity re-renders the entire
 * flow with no cache to invalidate and no second code path that could keep
 * serving the old set. The choices themselves survive the switch, because a
 * choice is a value and the photograph is only a view of it.
 *
 * ── WHY FIVE STEPS AND NOT FIFTEEN ──────────────────────────────────────────
 *
 * One attribute per screen (what the reference flows do) came to fifteen
 * screens. Grouping them by what the user is actually deciding — her
 * background, her look, her shape, her vibe — comes to five, and the grouping
 * is only possible in this order because every tile after step 2 depends on it.
 *
 * ── WHY THE LAST FIVE FIELDS ARE ON THE CONFIRM SCREEN ──────────────────────
 *
 * Name, age, voice, job and interests are 70-odd further options. Arriving as a
 * sixth step they are a wall of text at exactly the moment the user has
 * finished the enjoyable part, and walls are where people leave. Pre-filled on
 * the confirm screen instead, a user who does not care taps Create and a user
 * who does taps the one line they care about. Nothing is removed; the default
 * is just already filled in.
 */

/**
 * The photograph on the Realistic card. Served from the web app's own public
 * assets like every other tile, so it needs no API and no provider.
 *
 * If the file is missing the card still renders and is still selectable: the
 * label sits on the card's own dark tint, and the next load tries again.
 */
/**
 * The sample on each style card, under the web app's own public assets like
 * every other tile, so the first screen of the flow needs no API and no
 * provider.
 *
 * THE SAME WOMAN IN ALL FIVE. That is the whole point of the screen: the only
 * thing differing between these pictures is the medium, so a person can see
 * what "webtoon" means rather than read the word. Rendering five different
 * women would compare faces instead of styles.
 *
 * A missing file still renders a selectable card: an `<img>` with `alt=""`
 * that fails draws nothing, the label sits on the card's own dark tint, and
 * the next load tries again. See the note on the removed onError latch.
 */
const STYLE_ART: Record<string, string> = {
  realistic: '/create/style-realistic.jpg',
  anime: '/create/style-anime.jpg',
  webtoon: '/create/style-webtoon.jpg',
  watercolour: '/create/style-watercolour.jpg',
  artificial: '/create/style-artificial.jpg',
};

/** Pre-filled so the confirm screen is never an empty form. */
const SUGGESTED_NAMES = [
  'Lisa', 'Maya', 'Elena', 'Sofia', 'Nora', 'Ivy', 'Chloe', 'Aria',
  'Luna', 'Zara', 'Mia', 'Leila', 'Naomi', 'Jade', 'Yuna', 'Camila',
];

/**
 * The chip that means "no override": an id that cannot collide with a real
 * status, mapped back to the empty string the moment it is chosen, so nothing
 * downstream ever sees it. The draft stores absence as '' exactly as before.
 */
/** Every style that is drawn rather than photographed. */
const DRAWN_STYLES = MY_AI_ART_STYLES.filter((s) => s.drawn);

/** What the Anime card opens on, and what it means by default. */
const DEFAULT_DRAWN = 'anime' as const;

const DRAWN_LABEL: Record<string, string> = Object.fromEntries(
  MY_AI_ART_STYLES.map((s) => [s.id, s.label + ' - ' + s.blurb]),
);

/**
 * One pickable style, at either level of the question.
 *
 * Shared so the four small cards cannot drift from the two large ones: the
 * check mark, the gradient the label sits on and the chosen border are the
 * same thing in both places because they are the same component.
 *
 * NO onError LATCH ON THE IMAGE, deliberately. It used to flip a `broken`
 * flag and unmount the <img> for the rest of the session, which was strictly
 * worse than leaving it: a failed `<img>` with `alt=""` draws nothing anyway,
 * so the flag bought no visual change and cost a one-way door -- one slow
 * request, or a 404 cached from before the file was deployed, blanked the
 * first screen of the flow with no way back but a hard refresh. Left alone,
 * the browser retries on the next load and the card heals itself.
 */
function StyleCard({
  id, label, blurb, art, chosen, onPick, small,
}: {
  id: string;
  label: string;
  blurb: string;
  art: string | undefined;
  chosen: boolean;
  onPick: () => void;
  small?: boolean;
}) {
  return (
    <button
      type="button"
      role="radio"
      data-style={id}
      aria-checked={chosen}
      onClick={onPick}
      className={`relative block overflow-hidden rounded-xl border text-left transition ${
        chosen ? 'border-rose-500 ring-1 ring-rose-500' : 'border-zinc-800 hover:border-zinc-700'
      }`}
    >
      <div className="relative aspect-[3/4] w-full bg-zinc-900">
        <img src={art} alt="" className="h-full w-full object-cover" />
        <span
          className={`pointer-events-none absolute inset-x-0 bottom-0 flex flex-col bg-gradient-to-t from-black/90 via-black/50 to-transparent ${
            small ? 'px-1.5 pb-1.5 pt-6' : 'px-3 pb-2.5 pt-8'
          }`}
        >
          <span className={`font-semibold text-white ${small ? 'text-xs leading-tight' : 'text-base'}`}>
            {label}
          </span>
          {!small && <span className="text-xs text-zinc-300">{blurb}</span>}
        </span>
        {chosen && (
          <span
            aria-hidden
            className={`absolute right-1.5 top-1.5 flex items-center justify-center rounded-full bg-rose-500 text-white shadow ${
              small ? 'h-4 w-4' : 'h-6 w-6'
            }`}
          >
            <svg width={small ? '9' : '13'} height={small ? '9' : '13'} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round">
              <path d="M20 6 9 17l-5-5" />
            </svg>
          </span>
        )}
      </div>
    </button>
  );
}

const IMPLIED = '__implied__';

const RELATIONSHIP_STATUS_CHOICES = [
  { id: IMPLIED, label: 'Leave it implied' },
  ...MY_AI_RELATIONSHIP_STATUSES,
];

const pickName = () => SUGGESTED_NAMES[Math.floor(Math.random() * SUGGESTED_NAMES.length)];

type Draft = Omit<MyAiDraft, 'ethnicity' | 'artStyle'> & {
  ethnicity: MyAiEthnicity | '';
  artStyle: MyAiArtStyle;
};

const STEP_TITLES = [
  { title: 'Realistic or anime', sub: 'How she should look.' },
  { title: 'Her background', sub: 'Everything after this is shown her way.' },
  { title: 'Her look', sub: 'Hair and eyes.' },
  { title: 'Her shape', sub: "She's yours to design." },
  { title: 'Name her', sub: 'Her age, and how she behaves when you talk.' },
  { title: 'Meet her', sub: 'Change anything, or just create her.' },
];

/** Which draft fields each step requires before Next is allowed. */
const STEP_FIELDS: readonly (readonly (keyof Draft)[])[] = [
  [],
  ['ethnicity'],
  ['hairColour', 'hairStyle', 'eyeColour'],
  ['figure', 'breasts', 'butt'],
  /*
   * Name and age are REQUIRED HERE, not on the confirm screen.
   *
   * They were tap-to-expand rows on the review, pre-filled and therefore easy
   * to walk straight past — which is exactly what happened: the flow read as
   * having no way to name her at all. A thing the user is meant to decide
   * belongs on a step with a heading, not folded into a summary.
   */
  ['name', 'age', 'personality', 'conversationStyle', 'relationship'],
  [],
];

const CONFIRM_STEP = STEP_TITLES.length - 1;

export interface CreateFlowProps {
  onSubmit: (draft: MyAiDraft) => Promise<void>;
}

export default function CreateFlow({ onSubmit }: CreateFlowProps) {
  /*
   * Anything kept from before the trip to Sign in. Read once, at mount: a
   * signed-out visitor who pressed Create was sent to /login with their work
   * stashed, and this is them coming back to it. Null on an ordinary first
   * visit, which is every other case.
   */
  const [restored] = useState(() => myAiDraftStash.read());

  const [step, setStep] = useState(() => Math.min(restored?.step ?? 0, CONFIRM_STEP));
  /*
   * Pre-selected, because it is currently the only path that exists — asking
   * for a tap to confirm the one available answer is friction with no decision
   * in it. It is still a real selection with a real tick, so when the Anime
   * path lands this step becomes a genuine choice without being rebuilt.
   */
  const [editing, setEditing] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The create was refused for want of a session: offer the way to one. */
  const [needsSignIn, setNeedsSignIn] = useState(false);

  const [draft, setDraft] = useState<Draft>(() => ({
    ethnicity: '',
    conversationStyle: MY_AI_CONVERSATION_STYLES[0].id,
    relationshipStatus: '',
    hairColour: '',
    hairStyle: '',
    eyeColour: '',
    figure: '',
    breasts: '',
    butt: '',
    personality: '',
    relationship: '',
    age: MY_AI_DEFAULT_AGE,
    name: pickName(),
    voice: MY_AI_VOICES[0].id,
    job: 'model',
    interests: [],
    // Whatever survived validation wins over the defaults above.
    ...restored?.draft,
    /*
     * AFTER the spread, and narrowed rather than trusted.
     *
     * A restored draft comes back from storage, where it may have been
     * written by an older build that had no style at all, or edited by hand.
     * The cards map over `MY_AI_ART_STYLES`, so nothing a person can click
     * is invalid -- but the restored value never passed through them, and an
     * unknown style is a 400 from the provider at the very end of the flow.
     */
    artStyle: isMyAiArtStyle(restored?.draft?.artStyle)
      ? restored.draft.artStyle
      : MY_AI_DEFAULT_ART_STYLE,
  }));

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) =>
    setDraft((d) => ({ ...d, [key]: value }));

  const toggleInterest = (id: string) =>
    setDraft((d) => ({
      ...d,
      interests: d.interests.includes(id)
        ? d.interests.filter((i) => i !== id)
        : d.interests.length < MY_AI_MAX_INTERESTS
          ? [...d.interests, id]
          : d.interests,
    }));

  const ethnicity = draft.ethnicity;

  /**
   * Resolve a tile in the CHOSEN ethnicity. Steps 3 and 4 are unreachable
   * before step 2 is answered, so the empty case cannot be hit in the flow —
   * it returns null rather than guessing at a default set, because a tile from
   * the wrong ethnicity is worse than no tile.
   */
  const { artStyle } = draft;
  const isDrawn = DRAWN_STYLES.some((s) => s.id === artStyle);

  const tile = (field: MyAiPhotoField) => (optionId: string) =>
    ethnicity ? myAiTileUrl(field, optionId, ethnicity, artStyle) : null;

  /**
   * Warm the next two steps' photographs the moment an ethnicity is picked.
   *
   * 31 tiles at roughly 30 KB each. Fetching them while the user is still
   * reading step 2 turns steps 3 and 4 from "tiles fade in as you scroll" into
   * "already there", for well under a megabyte and no blocking work. The
   * browser's own cache makes this idempotent, and dropping the references
   * lets it evict them normally.
   */
  useEffect(() => {
    if (!ethnicity) return;
    const fields: [MyAiPhotoField, readonly { id: string }[]][] = [
      ['hairColour', hairColoursFor(artStyle)],
      ['hairStyle', MY_AI_HAIR_STYLES],
      ['eyeColour', eyeColoursFor(artStyle)],
      ['figure', MY_AI_FIGURES],
      ['breasts', MY_AI_BREASTS],
      ['butt', MY_AI_BUTTS],
    ];
    for (const [field, options] of fields) {
      for (const option of options) {
        const img = new Image();
        /*
         * The style belongs here as much as the ethnicity does. Without it
         * this warmed the photographs for every companion, drawn ones
         * included -- fetching 31 pictures the flow would never show and
         * none of the ones it would.
         */
        img.src = myAiTileUrl(field, option.id, ethnicity, artStyle);
      }
    }
  }, [ethnicity, artStyle]);

  /**
   * Every step starts at the top.
   *
   * Without this, tapping Continue from the bottom of a long step leaves the
   * page exactly where it was and the next step opens half-way down — its
   * heading already scrolled off, so the user arrives at a row of photographs
   * with no idea what they are being asked. Caught in the browser, not in a
   * test: the step state changes but the route does not, so the shell's own
   * scroll restoration never fires.
   *
   * THE DOCUMENT SCROLLS, NOT `<main>` — see AppShell, which measured it.
   */
  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [step]);

  const problems = useMemo(() => myAiDraftProblems(draft as Partial<MyAiDraft>), [draft]);
  const stepComplete = STEP_FIELDS[step].every((f) => !problems.includes(f as string));

  const create = async () => {
    if (problems.length > 0 || submitting) return;
    setSubmitting(true);
    setError(null);
    setNeedsSignIn(false);
    try {
      await onSubmit(draft as MyAiDraft);
      // She exists now; the kept draft is spent and must not reappear.
      myAiDraftStash.clear();
    } catch (e) {
      setNeedsSignIn(e instanceof MyAiSignInRequired);
      setError(e instanceof Error ? e.message : 'Something went wrong. Please try again.');
      setSubmitting(false);
    }
  };

  const labelOf = (options: readonly { id: string; label: string }[], id: string) =>
    options.find((o) => o.id === id)?.label ?? '—';

  return (
    /* pb-24 reserves the height of the fixed action bar, so the last row of
       tiles can be scrolled clear of it instead of hiding underneath. */
    <div className="flex flex-col gap-5 pb-24">
      {/* ---------------------------------------------------------------- *
       * Progress. Five segments, because the confirm screen is a review of
       * work already done rather than a sixth thing to fill in.
       * ---------------------------------------------------------------- */}
      <div className="flex flex-col gap-2">
        {/*
         * No Back up here any more — it lived at the top of a page that is
         * several screens long, so the moment you scrolled down to the second
         * row of tiles the only way out of the step was off-screen. It is in
         * the sticky bar at the bottom instead, beside Continue, where it is
         * reachable from anywhere in the step.
         */}
        <span className="text-xs font-medium uppercase tracking-wide text-zinc-500">
          {step === CONFIRM_STEP ? 'Review' : `Step ${step + 1} of 5`}
        </span>
        <div className="flex gap-1" aria-hidden>
          {STEP_TITLES.slice(0, CONFIRM_STEP).map((_, i) => (
            <span
              key={i}
              className={`h-1 flex-1 rounded-full ${i <= step ? 'bg-rose-500' : 'bg-zinc-800'}`}
            />
          ))}
        </div>
      </div>

      <header className="flex flex-col gap-1">
        <h1 className="text-2xl font-bold tracking-tight text-white">{STEP_TITLES[step].title}</h1>
        <p className="text-sm text-zinc-400">{STEP_TITLES[step].sub}</p>
      </header>

      {/* ---------------------------------------------------------------- *
       * Step 1 — realistic or anime
       * ---------------------------------------------------------------- */}
      {step === 0 && (
        <>
          {/*
           * TWO CARDS, AND NOTHING ELSE ON THIS STEP. The top-level question
           * is "photograph or drawing", because that is the one a person
           * already has an answer to before they arrive. Which KIND of
           * drawing is a second question, and it now lives on the next step
           * with the rest of what describes her -- putting all five side by
           * side asked everyone to rank watercolour against a photograph,
           * which is not a comparison anybody is making.
           *
           * THE TWO CARDS MUST BEHAVE IDENTICALLY. Tap either and the tick
           * and the rose frame move to it, the heading and the step do not
           * change, and only Continue advances. The drawn sub-styles used to
           * open in place directly below, so tapping Anime grew the page
           * under the user's thumb while tapping Realistic did nothing -- the
           * only asymmetry on the screen, and it read as the Anime card
           * having navigated somewhere it had not.
           */}
          <div role="radiogroup" aria-label="Style" data-group="style" className="grid grid-cols-2 gap-3">
            <StyleCard
              id="realistic"
              label="Realistic"
              blurb="Photo-real"
              art={STYLE_ART.realistic}
              chosen={!isDrawn}
              onPick={() => set('artStyle', 'realistic')}
            />
            <StyleCard
              id="anime"
              label="Anime"
              blurb={isDrawn ? DRAWN_LABEL[draft.artStyle] : 'Drawn, not photographed'}
              art={STYLE_ART[isDrawn ? draft.artStyle : 'anime']}
              chosen={isDrawn}
              onPick={() => set('artStyle', DEFAULT_DRAWN)}
            />
          </div>
        </>
      )}

      {/* ---------------------------------------------------------------- *
       * Step 2 — her background. The choice every later tile depends on.
       * ---------------------------------------------------------------- */}
      {step === 1 && (
        <div className="flex flex-col gap-6">
          {/*
           * WHICH KIND OF DRAWING, and only for the people it applies to.
           *
           * It sits here rather than on the step that opened it so that step
           * one can be two cards that behave the same way -- see the note
           * there. This is the right home for it on its own merits too: this
           * step promises that "everything after this is shown her way", and
           * the medium is the first half of that promise. Above her ethnicity
           * because it is the broader of the two choices.
           *
           * It costs no extra step. Realistic simply never renders it.
           */}
          {isDrawn && (
            <div role="radiogroup" aria-label="Anime style" data-group="drawn">
              <p className="mb-2 text-sm text-zinc-400">Which kind?</p>
              <div className="grid grid-cols-4 gap-2">
                {DRAWN_STYLES.map((option) => (
                  <StyleCard
                    key={option.id}
                    id={option.id}
                    label={option.label}
                    blurb={option.blurb}
                    art={STYLE_ART[option.id]}
                    chosen={draft.artStyle === option.id}
                    onPick={() => set('artStyle', option.id)}
                    small
                  />
                ))}
              </div>
            </div>
          )}
          <TileRow
            label="Ethnicity"
            name="ethnicity"
            layout="grid"
            options={MY_AI_ETHNICITIES}
            value={draft.ethnicity || null}
            onChange={(id) => set('ethnicity', id as MyAiEthnicity)}
            tileUrl={(id) => myAiEthnicityTileUrl(id as MyAiEthnicity, artStyle)}
          />
        </div>
      )}

      {/* ---------------------------------------------------------------- *
       * Step 3 — her look
       * ---------------------------------------------------------------- */}
      {step === 2 && (
        <div className="flex flex-col gap-6">
          <TileRow label="Hair colour" name="hairColour" options={hairColoursFor(artStyle)} value={draft.hairColour || null} onChange={(v) => set('hairColour', v)} tileUrl={tile('hairColour')} />
          <TileRow label="Hair style" name="hairStyle" options={MY_AI_HAIR_STYLES} value={draft.hairStyle || null} onChange={(v) => set('hairStyle', v)} tileUrl={tile('hairStyle')} />
          <TileRow label="Eyes" name="eyeColour" options={eyeColoursFor(artStyle)} value={draft.eyeColour || null} onChange={(v) => set('eyeColour', v)} tileUrl={tile('eyeColour')} />
        </div>
      )}

      {/* ---------------------------------------------------------------- *
       * Step 4 — her shape
       * ---------------------------------------------------------------- */}
      {step === 3 && (
        <div className="flex flex-col gap-6">
          <TileRow label="Body type" name="figure" options={MY_AI_FIGURES} value={draft.figure || null} onChange={(v) => set('figure', v)} tileUrl={tile('figure')} />
          <TileRow label="Breasts" name="breasts" options={MY_AI_BREASTS} value={draft.breasts || null} onChange={(v) => set('breasts', v)} tileUrl={tile('breasts')} />
          <TileRow label="Ass" name="butt" options={MY_AI_BUTTS} value={draft.butt || null} onChange={(v) => set('butt', v)} tileUrl={tile('butt')} />
        </div>
      )}

      {/* ---------------------------------------------------------------- *
       * Step 5 — her name, her age, her vibe
       * ---------------------------------------------------------------- */}
      {step === 4 && (
        <div className="flex flex-col gap-6">
          <div className="flex flex-col gap-2">
            <label htmlFor="my-ai-name" className="text-sm font-medium text-zinc-300">
              Her name
            </label>
            <input
              id="my-ai-name"
              type="text"
              value={draft.name}
              maxLength={MY_AI_NAME_MAX_LENGTH}
              onChange={(e) => set('name', e.target.value)}
              placeholder="Give her a name"
              autoComplete="off"
              /* text-base, not text-sm: iOS zooms the whole page in on a
                 focused input under 16px and does not zoom back out. */
              className="w-full rounded-xl border border-zinc-700 bg-zinc-900 px-4 py-3 text-base text-white placeholder-zinc-600 outline-none focus:border-rose-500"
            />
            {/* Pre-filled with a suggestion, so nobody is made to invent one —
                but clearing it genuinely blocks Continue, because an unnamed
                companion is not something to let through by accident. */}
            {!draft.name.trim() && (
              <p className="text-xs text-rose-300">She needs a name before you can go on.</p>
            )}
          </div>

          <div className="flex flex-col gap-2">
            <div className="flex items-baseline justify-between">
              <label htmlFor="my-ai-age" className="text-sm font-medium text-zinc-300">
                Her age
              </label>
              <span className="text-lg font-semibold tabular-nums text-white">{draft.age}</span>
            </div>
            <input
              id="my-ai-age"
              type="range"
              min={MY_AI_MIN_AGE}
              max={MY_AI_MAX_AGE}
              value={draft.age}
              onChange={(e) => set('age', Number(e.target.value))}
              className="h-1 w-full accent-rose-500"
            />
            <div className="flex justify-between text-xs tabular-nums text-zinc-500">
              <span>{MY_AI_MIN_AGE}</span>
              <span>{MY_AI_MAX_AGE}</span>
            </div>
            {/*
             * Stated, not hidden. The platform's own floor is 18, but the
             * provider that renders her enforces 21 and refuses anything
             * below it — so the slider stops at 21 and says why, rather than
             * failing at the last step for a reason the user cannot see.
             */}
            <p className="text-xs text-zinc-500">
              All companions are adults, {MY_AI_MIN_AGE} and over.
            </p>
          </div>

          <OptionChips label="Personality" name="personality" options={MY_AI_PERSONALITIES} value={draft.personality || null} onChange={(v) => set('personality', v)} />
          {/*
           * WHO she is, then HOW she says it. Two chip rows rather than one
           * because the provider keeps them as two fields and they genuinely
           * come apart: a dominant woman who is shy and soft-spoken is a
           * different companion from a dominant woman who is foul-mouthed,
           * and before this the provider picked which one you got.
           */}
          <OptionChips label="How she talks" name="conversationStyle" options={MY_AI_CONVERSATION_STYLES} value={draft.conversationStyle || null} onChange={(v) => set('conversationStyle', v)} />
          <OptionChips label="She is your…" name="relationship" options={MY_AI_RELATIONSHIPS} value={draft.relationship || null} onChange={(v) => set('relationship', v)} />

          {/*
           * THE ONLY OPTIONAL CHOICE IN THE FLOW, and it needs its own way
           * out because of it. Every other row here is answered or the step
           * does not advance; this one is already answered by the row above
           * it -- a girlfriend is in a relationship -- and exists only for
           * when that implication is wrong.
           *
           * So it has an explicit "Leave it implied" chip rather than a
           * clear-by-tapping-again gesture nobody would find, and the label
           * says what the implication is rather than leaving the user to
           * guess what blank means.
           */}
          <OptionChips
            label="Her status (optional)"
            name="relationshipStatus"
            options={RELATIONSHIP_STATUS_CHOICES}
            value={draft.relationshipStatus || IMPLIED}
            onChange={(v) => set('relationshipStatus', v === IMPLIED ? '' : v)}
          />
        </div>
      )}

      {/* ---------------------------------------------------------------- *
       * Confirm — everything pre-filled, each line tappable to change
       * ---------------------------------------------------------------- */}
      {step === CONFIRM_STEP && (
        <div className="flex flex-col gap-4">
          <dl className="divide-y divide-zinc-800 overflow-hidden rounded-xl border border-zinc-800">
            <SummaryRow
              term="Name"
              value={draft.name.trim() || 'Give her a name'}
              open={editing === 'name'}
              onToggle={() => setEditing(editing === 'name' ? null : 'name')}
            >
              <input
                type="text"
                value={draft.name}
                maxLength={MY_AI_NAME_MAX_LENGTH}
                onChange={(e) => set('name', e.target.value)}
                aria-label="Her name"
                className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm text-white outline-none focus:border-rose-500"
              />
            </SummaryRow>

            <SummaryRow
              term="Age"
              value={`${draft.age}`}
              open={editing === 'age'}
              onToggle={() => setEditing(editing === 'age' ? null : 'age')}
            >
              <div className="flex items-center gap-3">
                <input
                  type="range"
                  min={MY_AI_MIN_AGE}
                  max={MY_AI_MAX_AGE}
                  value={draft.age}
                  onChange={(e) => set('age', Number(e.target.value))}
                  aria-label="Her age"
                  className="h-1 w-full accent-rose-500"
                />
                <span className="w-8 text-right text-sm font-semibold text-white">{draft.age}</span>
              </div>
              {/*
               * Stated, not hidden. The platform's own floor is 18, but the
               * provider that renders her enforces 21 and refuses anything
               * below it — so the slider stops at 21 and says why, rather than
               * failing at the last step for a reason the user cannot see.
               */}
              <p className="mt-2 text-xs text-zinc-500">All companions are adults, 21 and over.</p>
            </SummaryRow>

          </dl>

          {/* ------------------------------------------------------------ *
           * OPEN, NOT FOLDED.
           *
           * These three were collapsed rows showing a pre-filled value and a
           * chevron, and the flow read as having no voice, job or interests
           * at all — the same way it read as having no way to name her. A
           * chevron is a promise that something is hidden; it is not an
           * invitation to look. Laid out, the choices are the invitation.
           * ------------------------------------------------------------ */}
          <div className="flex flex-col gap-6">
            <VoicePicker value={draft.voice} onChange={(v) => set('voice', v)} />
            <OptionChips label="Job" name="job" options={MY_AI_JOBS} value={draft.job} onChange={(v) => set('job', v)} />
            <OptionChips
              label="Interests"
              name="interests"
              options={MY_AI_INTERESTS}
              value={draft.interests}
              onChange={toggleInterest}
              max={MY_AI_MAX_INTERESTS}
              hint="Optional — up to three."
            />
          </div>

          <p className="text-xs leading-relaxed text-zinc-500">
            {labelOf(MY_AI_ETHNICITIES, draft.ethnicity)} · {labelOf(hairColoursFor(artStyle), draft.hairColour)}{' '}
            {labelOf(MY_AI_HAIR_STYLES, draft.hairStyle).toLowerCase()} hair ·{' '}
            {labelOf(eyeColoursFor(artStyle), draft.eyeColour).toLowerCase()} eyes ·{' '}
            {labelOf(MY_AI_FIGURES, draft.figure).toLowerCase()} ·{' '}
            {labelOf(MY_AI_PERSONALITIES, draft.personality).toLowerCase()} ·{' '}
            your {labelOf(MY_AI_RELATIONSHIPS, draft.relationship).toLowerCase()}
          </p>

          {error && (
            <div
              role="alert"
              className="flex flex-col gap-3 rounded-lg border border-rose-900 bg-rose-950/40 px-3 py-3 text-sm text-rose-200"
            >
              <p>{error}</p>
              {/*
                * THE WAY OUT, not just the diagnosis.
                *
                * "Sign in to create her" with no way to sign in leaves the
                * visitor to find the route themselves, at the end of the one
                * flow where they are least willing to start again.
                *
                * `state.from` brings them back to /my-ai after they log in
                * (AuthForm honours it), and the click stashes the draft so
                * "everything you picked is kept" is literally true -- React
                * state does not survive the route change, sessionStorage does.
                */}
              {needsSignIn && (
                <Link
                  to="/login"
                  state={{ from: '/my-ai' }}
                  onClick={() => myAiDraftStash.write(draft, step)}
                  className="self-start rounded-xl bg-rose-600 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-rose-500"
                >
                  Sign in
                </Link>
              )}
            </div>
          )}
        </div>
      )}

      {/* ---------------------------------------------------------------- *
       * Actions. Sticky inside the scroll region so it stacks ABOVE the
       * shell's own bottom navigation rather than fighting it for the edge.
       * ---------------------------------------------------------------- */}
      {/* The bar is on EVERY step, step 1 included — a flow where the way
          forward appears only after the first screen makes the first screen
          look like it is waiting for something else. Back is the part that
          is conditional, because on step 1 there is nowhere behind. */}
      {
        /*
         * FIXED, NOT STICKY — and that distinction is the whole bug.
         *
         * `sticky bottom-0` looked right and pinned nothing: the shell's
         * `<main>` carries `overflow-y-auto`, which makes it the containing
         * block for sticky even though it never actually scrolls (the document
         * does — AppShell measured this). So the bar stuck to the bottom of
         * main's box, which sits far below the fold, and simply rode along in
         * the page flow. Measured at 411x915: bar top 891 with scrollY 0 —
         * a 24px sliver, which is why there appeared to be no way back.
         *
         * Fixed to the viewport instead, matching the Credits Store's bar.
         * It clears the primary navigation on a phone; from `lg` that
         * navigation is hidden and the bar takes the bottom edge itself.
         */
        <div className="fixed inset-x-0 bottom-[calc(3.5rem+env(safe-area-inset-bottom))] z-20 mx-auto w-full max-w-lg lg:bottom-0">
         <div className="flex gap-2 border-t border-zinc-800 bg-zinc-950/95 px-4 py-3 backdrop-blur">
          {step > 0 && (
            <button
              type="button"
              id="back"
              onClick={() => setStep((s) => s - 1)}
              aria-label="Back to the previous step"
              className="shrink-0 rounded-xl border border-zinc-700 px-4 py-3 text-sm font-semibold text-zinc-300 transition-colors hover:border-zinc-600 hover:text-white"
            >
              Back
            </button>
          )}
          {step < CONFIRM_STEP ? (
            <button
              type="button"
              id="next"
              disabled={!stepComplete}
              onClick={() => setStep((s) => s + 1)}
              className="flex-1 rounded-xl bg-rose-600 px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-rose-500 disabled:cursor-not-allowed disabled:bg-zinc-800 disabled:text-zinc-500"
            >
              {/* "Choose to continue" is wrong when the only thing missing is
                  a name — nothing is waiting to be chosen, something is
                  waiting to be typed. The button says which. */}
              {stepComplete
                ? 'Continue'
                : problems.includes('name') && STEP_FIELDS[step].includes('name')
                  ? 'Name her to continue'
                  : 'Choose to continue'}
            </button>
          ) : (
            <button
              type="button"
              id="create"
              disabled={problems.length > 0 || submitting}
              onClick={create}
              className="flex-1 rounded-xl bg-rose-600 px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-rose-500 disabled:cursor-not-allowed disabled:bg-zinc-800 disabled:text-zinc-500"
            >
              {submitting ? 'Creating her…' : `Create ${draft.name.trim() || 'her'}`}
            </button>
          )}
         </div>
        </div>
      }
    </div>
  );
}

/** One line of the confirm list: a value, and the editor it opens. */
function SummaryRow({
  term,
  value,
  open,
  onToggle,
  children,
}: {
  term: string;
  value: string;
  open: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className="bg-zinc-900/40">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-4 px-4 py-3 text-left"
      >
        <dt className="shrink-0 text-sm text-zinc-400">{term}</dt>
        <dd className="flex min-w-0 items-center gap-2 text-sm font-medium text-white">
          <span className="truncate">{value}</span>
          <span aria-hidden className={`text-zinc-500 transition-transform ${open ? 'rotate-180' : ''}`}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
              <path d="m6 9 6 6 6-6" />
            </svg>
          </span>
        </dd>
      </button>
      {open && <div className="px-4 pb-4">{children}</div>}
    </div>
  );
}
