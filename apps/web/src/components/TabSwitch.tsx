import type { ReactNode } from 'react';

/**
 * The pill tab bar used on a character's page and on a My AI companion's.
 *
 * ── WHY IT IS ONE COMPONENT ─────────────────────────────────────────────────
 *
 * Both pages show the same control with different words in it: About / Posts
 * for a character somebody else made, + Add / Gallery for one they made
 * themselves. Copying the markup to get the second pair is how the two drift
 * into looking almost the same, which is worse than looking different -- so
 * the bar, the pill, the selected colours and the roles live here, and each
 * page supplies only its own labels.
 *
 * It stays a real `tablist`. Both bars switch what is shown below them, so the
 * semantics are honest in both: + Add is not a link to somewhere else, it
 * swaps the panel for the wardrobe.
 */

export interface TabSpec<K extends string> {
  key: K;
  label: ReactNode;
}

export default function TabSwitch<K extends string>({
  label,
  tabs,
  active,
  onChange,
}: {
  /** What this set of tabs is for, for a screen reader. */
  label: string;
  tabs: ReadonlyArray<TabSpec<K>>;
  active: K;
  onChange: (tab: K) => void;
}) {
  return (
    <div
      role="tablist"
      aria-label={label}
      className="flex gap-1 rounded-full border border-white/10 bg-white/5 p-1"
    >
      {tabs.map((t) => (
        <button
          key={t.key}
          type="button"
          role="tab"
          aria-selected={active === t.key}
          onClick={() => onChange(t.key)}
          className={`flex-1 rounded-full py-2 text-sm font-semibold transition-colors ${
            active === t.key ? 'bg-white text-zinc-950' : 'text-zinc-400 hover:text-white'
          }`}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}
