import { useState } from 'react';
import {
  MY_AI_OUTFITS,
  MY_AI_PHOTO_IDEAS,
  MY_AI_PHOTO_PROMPT_MAX,
  MY_AI_PHOTO_STYLES,
  myAiPhotoProblems,
} from '@over18/shared';

/**
 * Asking for another photograph of a companion.
 *
 * ── AN OUTFIT OR A BOX, AND THE BOX DOES NOT GO AWAY ────────────────────────
 *
 * Two ways in, and keeping both is the design.
 *
 * An OUTFIT is one tap, and it is the fast path most people want: it sends an
 * id, and the SERVER turns it into a garment plus a setting that suits it, so
 * "Lingerie" cannot come back standing on a beach. Choosing a background is
 * not work worth handing to someone who just wants to see her in a dress.
 *
 * The BOX is the feature as originally asked for — any clothes, any place, in
 * the user's own words — and a menu that replaced it would be a smaller
 * feature wearing this one's name. So the chips sit above it, not instead of
 * it, and the sentences under "or start from one of these" remain editable
 * starting points rather than options.
 *
 * Picking an outfit CLEARS the box and vice versa, because the API refuses
 * both at once: merging them would mean guessing which of two settings wins,
 * and a request whose outcome depends on that guess is one nobody can
 * predict.
 *
 * ── IT SAYS WHAT IT COSTS, BECAUSE IT COSTS SOMETHING ───────────────────────
 *
 * Each photograph is a real charge at the provider and takes the better part
 * of a minute. Credits are not wired up yet, and this does not pretend they
 * are — but the button says "Create photo" rather than something
 * frictionless, and one is made at a time.
 */
export interface PhotoComposerProps {
  name: string;
  busy: boolean;
  onCancel: () => void;
  onCreate: (input: { prompt?: string; style: string; outfit?: string }) => void;
  /** Preselected when the user arrived here from the "dress her up" prompt. */
  initialOutfit?: string | null;
}

export default function PhotoComposer({
  name,
  busy,
  onCancel,
  onCreate,
  initialOutfit = null,
}: PhotoComposerProps) {
  const [prompt, setPrompt] = useState('');
  const [outfit, setOutfit] = useState<string | null>(initialOutfit);
  const [style, setStyle] = useState<string>(MY_AI_PHOTO_STYLES[0].id);

  /* Exactly one of the two is ever set, so this mirrors what will be sent. */
  const ready =
    myAiPhotoProblems(outfit ? { outfit, style } : { prompt, style }).length === 0;

  const chooseOutfit = (id: string) => {
    // Tapping the chosen one again unpicks it, which is the only way back to
    // the box without deleting a sentence.
    setOutfit((current) => (current === id ? null : id));
    setPrompt('');
  };

  return (
    <div className="flex flex-col gap-4 rounded-2xl border border-zinc-800 bg-zinc-900/60 p-4">
      <div>
        <h3 className="text-base font-semibold text-white">A new photo of {name}</h3>
        <p className="mt-1 text-xs leading-relaxed text-zinc-400">
          Pick something for her to wear, or describe exactly what you want to see.
        </p>
      </div>

      <div className="flex flex-col gap-2">
        <span className="text-xs font-medium text-zinc-400">Dress her in</span>
        <div className="flex flex-wrap gap-2">
          {MY_AI_OUTFITS.map((option) => (
            <button
              key={option.id}
              type="button"
              onClick={() => chooseOutfit(option.id)}
              aria-pressed={outfit === option.id}
              className={`rounded-full border px-3.5 py-2 text-xs font-medium transition-colors ${
                outfit === option.id
                  ? 'border-rose-500 bg-rose-500/15 text-rose-200'
                  : 'border-zinc-700 text-zinc-300 hover:border-zinc-500 hover:text-white'
              }`}
            >
              {option.label}
            </button>
          ))}
        </div>
        <p className="text-xs text-zinc-600">
          {outfit
            ? 'A setting that suits it is chosen for you.'
            : 'Each one comes with somewhere that suits it.'}
        </p>
      </div>

      <div className="flex items-center gap-3">
        <span className="h-px flex-1 bg-zinc-800" />
        <span className="text-xs text-zinc-600">or describe it yourself</span>
        <span className="h-px flex-1 bg-zinc-800" />
      </div>

      <div className="flex flex-col gap-2">
        <textarea
          value={prompt}
          onChange={(e) => {
            setPrompt(e.target.value.slice(0, MY_AI_PHOTO_PROMPT_MAX));
            // Typing is a choice too, and it wins over whatever chip was lit.
            setOutfit(null);
          }}
          rows={3}
          placeholder="In black lingerie, on a bed, warm lamplight"
          aria-label={`What ${name} should be doing in the photo`}
          /* text-base: anything under 16px makes iOS zoom the page in on
             focus and never zoom back out. */
          className="w-full resize-none rounded-xl border border-zinc-700 bg-zinc-900 px-4 py-3 text-base text-white placeholder-zinc-600 outline-none focus:border-rose-500"
        />
        <div className="flex justify-end text-xs tabular-nums text-zinc-600">
          {prompt.length}/{MY_AI_PHOTO_PROMPT_MAX}
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <span className="text-xs font-medium text-zinc-400">Or start from one of these</span>
        <div className="flex flex-wrap gap-2">
          {MY_AI_PHOTO_IDEAS.map((idea) => (
            <button
              key={idea}
              type="button"
              onClick={() => {
                setPrompt(idea);
                setOutfit(null);
              }}
              className="rounded-full border border-zinc-700 px-3 py-1.5 text-xs text-zinc-300 transition-colors hover:border-zinc-500 hover:text-white"
            >
              {idea}
            </button>
          ))}
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <span className="text-xs font-medium text-zinc-400">Look</span>
        <div className="flex gap-2">
          {MY_AI_PHOTO_STYLES.map((option) => (
            <button
              key={option.id}
              type="button"
              onClick={() => setStyle(option.id)}
              aria-pressed={style === option.id}
              className={`flex-1 rounded-xl border px-3 py-2 text-sm font-medium transition-colors ${
                style === option.id
                  ? 'border-rose-500 bg-rose-500/15 text-rose-200'
                  : 'border-zinc-700 text-zinc-300 hover:border-zinc-600'
              }`}
            >
              {option.label}
            </button>
          ))}
        </div>
        <p className="text-xs text-zinc-600">
          {style === 'glam'
            ? 'A clean, well-lit photograph.'
            : 'Looks like it was taken on a phone.'}
        </p>
      </div>

      <div className="flex gap-2">
        <button
          type="button"
          onClick={onCancel}
          disabled={busy}
          className="rounded-xl border border-zinc-700 px-4 py-3 text-sm font-semibold text-zinc-200 transition-colors hover:border-zinc-600"
        >
          Cancel
        </button>
        <button
          type="button"
          /* One or the other, never both — see `myAiPhotoProblems`. */
          onClick={() => onCreate(outfit ? { outfit, style } : { prompt: prompt.trim(), style })}
          disabled={!ready || busy}
          className="flex-1 rounded-xl bg-rose-600 px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-rose-500 disabled:cursor-not-allowed disabled:bg-zinc-800 disabled:text-zinc-500"
        >
          {busy ? 'Starting…' : ready ? 'Create photo' : 'Describe the photo'}
        </button>
      </div>
    </div>
  );
}
