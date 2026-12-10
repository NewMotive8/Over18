import { MY_AI_OUTFITS } from '@over18/shared';

/**
 * The invitation to dress a companion who has just been made.
 *
 * ── WHY THIS EXISTS AT ALL ──────────────────────────────────────────────────
 *
 * The picture a new companion arrives with is the provider's reference render,
 * which is nude — the only image the character request produces, and nothing
 * on that request dresses it. Clothing her costs a second render and the
 * better part of a minute, so creation stopped paying it automatically: she is
 * complete in 15-20 seconds instead of 85.
 *
 * This is what replaces that automatic photograph. It tells the user the
 * wardrobe exists, which is the one thing they could not discover from a card,
 * and turns a wait they used to sit through into something they chose.
 *
 * ── ONCE PER COMPANION, NOT ONCE PER VISIT ──────────────────────────────────
 *
 * Dismissal is remembered per companion id in `localStorage`, so making a
 * second companion invites you again but opening the first one for the tenth
 * time does not. Every read and write is wrapped: in a private window, with
 * site data blocked, or during a thumbnail capture, storage throws or comes
 * back empty, and a prompt that cannot remember a dismissal must still be
 * dismissible for the session.
 *
 * ── IT WAITS UNTIL SHE CAN ACTUALLY BE PHOTOGRAPHED ─────────────────────────
 *
 * Her picture lands a dozen-odd seconds before the provider finishes saving
 * her, and the image endpoint takes only the numeric id that save mints. So
 * the buttons stay disabled until `canAddPhotos`, rather than offering a tap
 * that is certain to fail for the first few seconds of its life.
 */

const DISMISSED_KEY = 'over18.myAi.dressed';

/** Companion ids whose prompt has been dismissed. Never throws. */
function dismissedIds(): string[] {
  try {
    const raw = window.localStorage.getItem(DISMISSED_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : [];
  } catch {
    return [];
  }
}

export function wasDressPromptDismissed(companionId: string): boolean {
  return dismissedIds().includes(companionId);
}

export function rememberDressPromptDismissed(companionId: string): void {
  try {
    const next = [...new Set([...dismissedIds(), companionId])];
    /*
     * Bounded. One entry per companion ever created would grow without limit
     * in a store that is only a convenience — the newest hundred is far more
     * than anyone has companions, and losing the oldest costs one extra
     * prompt.
     */
    window.localStorage.setItem(DISMISSED_KEY, JSON.stringify(next.slice(-100)));
  } catch {
    // Storage unavailable. The caller has already hidden it for this session.
  }
}

export interface DressHerPromptProps {
  name: string;
  /** False until the provider has saved her and photographs are possible. */
  canAddPhotos: boolean;
  onPick: (outfit: string) => void;
  onDismiss: () => void;
}

/** The outfits offered here, kept to a tappable few. The rest are in the composer. */
const OFFERED = ['bikini', 'lingerie', 'nightdress', 'summerdress'] as const;

export default function DressHerPrompt({
  name,
  canAddPhotos,
  onPick,
  onDismiss,
}: DressHerPromptProps) {
  const offered = MY_AI_OUTFITS.filter((o) => (OFFERED as readonly string[]).includes(o.id));

  return (
    <div
      role="group"
      aria-label={`Dress ${name}`}
      className="flex flex-col gap-3 rounded-2xl border border-rose-900/60 bg-rose-950/20 p-4"
    >
      <div>
        <h3 className="text-base font-semibold text-white">{name} is ready</h3>
        <p className="mt-1 text-xs leading-relaxed text-zinc-300">
          You can dress her however you like. Pick something and she will be photographed
          wearing it, somewhere that suits it.
        </p>
      </div>

      <div className="flex flex-wrap gap-2">
        {offered.map((option) => (
          <button
            key={option.id}
            type="button"
            onClick={() => onPick(option.id)}
            disabled={!canAddPhotos}
            className="rounded-full border border-rose-700 bg-rose-600/20 px-3.5 py-2 text-xs font-semibold text-rose-100 transition-colors hover:bg-rose-600/40 disabled:cursor-not-allowed disabled:border-zinc-700 disabled:bg-transparent disabled:text-zinc-600"
          >
            {option.label}
          </button>
        ))}
      </div>

      <div className="flex items-center justify-between gap-3">
        <p className="text-xs text-zinc-500">
          {canAddPhotos
            ? 'Takes about a minute. More options when you tap “New photo”.'
            : `Finishing her off — one moment.`}
        </p>
        <button
          type="button"
          onClick={onDismiss}
          className="shrink-0 text-xs font-medium text-zinc-400 underline-offset-2 transition-colors hover:text-zinc-200 hover:underline"
        >
          Not now
        </button>
      </div>
    </div>
  );
}
