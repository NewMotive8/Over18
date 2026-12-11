import { CrownIcon, LockIcon } from '../icons';

/**
 * The pill beside her name, on the hero overlay and on the desktop heading.
 *
 * ── WHY A COMPANION DOES NOT WEAR THE CROWN ─────────────────────────────────
 *
 * VIP is decoration on a catalogue character and has been since the profile
 * was designed. On a companion from My AI it would be worse than decoration:
 * it would be a claim about a character the person built themselves five
 * minutes ago, and the one thing they genuinely need to know about her is the
 * opposite kind of fact -- that nobody else can see her.
 *
 * Her page used to say "only you can see her" in a subtitle under her name.
 * The profile layout has no subtitle, so rather than lose that sentence it
 * moved into the slot the crown occupies, which is exactly where somebody
 * looks for "what kind of character is this".
 */

export type IdentityBadgeKind = 'vip' | 'private';

export default function IdentityBadge({
  kind = 'vip',
  size = 'sm',
}: {
  kind?: IdentityBadgeKind;
  /** `sm` on the phone overlay, `lg` beside the desktop heading. */
  size?: 'sm' | 'lg';
}) {
  const shape =
    size === 'sm'
      ? 'gap-1 px-2 py-0.5 text-[10px]'
      : 'gap-1 px-2.5 py-1 text-xs';
  const icon = size === 'sm' ? 'h-3 w-3' : 'h-3.5 w-3.5';

  if (kind === 'private') {
    return (
      <span
        data-testid="identity-badge-private"
        className={`inline-flex shrink-0 items-center rounded-full bg-white/15 font-bold text-zinc-100 backdrop-blur ${shape}`}
      >
        <LockIcon className={icon} /> Private
      </span>
    );
  }

  return (
    <span
      data-testid="identity-badge-vip"
      className={`inline-flex shrink-0 items-center rounded-full bg-amber-400/90 font-bold text-amber-950 ${shape}`}
    >
      <CrownIcon className={icon} /> VIP
    </span>
  );
}
