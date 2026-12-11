import { useRef, useState, type ReactNode } from 'react';
import type { CharacterMediaItem } from '../../lib/media';
import HeroMedia from '../HeroMedia';
import { ChevronLeftIcon } from '../icons';
import CharacterAvatar from '../CharacterAvatar';
import IdentityBadge, { type IdentityBadgeKind } from './IdentityBadge';

/**
 * Persona profile hero media player (US-29 / brief §2).
 *
 * A dominant, near-square media player that loops the character's REAL video
 * clips. A floating Back control, pagination dots that track the clip in view,
 * and an overlaid identity block (circular avatar, name, adult age, and a
 * premium identity badge). Native scroll-snap paging; tapping opens the
 * full-screen viewer. Falls back cleanly to a single image item if a character
 * has no video.
 *
 * THERE IS NO "MORE" BUTTON. One was drawn here with the rest of the US-29
 * design and never given anything to do: no handler, no menu, nothing in the
 * codebase referring to it. It sat in the tab order announcing "More options"
 * to a screen reader and then doing nothing, which reads as broken rather than
 * unfinished. If a menu is built later -- Report, Block, Share are the obvious
 * candidates -- the control comes back WITH it.
 */
export default function ProfileHero({
  items,
  name,
  age,
  avatarPoster,
  onBack,
  onOpen,
  topRight,
  badge = 'vip',
  imageFocal = 'center',
  placeholder,
}: {
  items: CharacterMediaItem[];
  name: string;
  /** Her confirmed age, or null when nobody has set one -- then none is shown. */
  age: number | null;
  avatarPoster?: string;
  onBack: () => void;
  onOpen: (index: number) => void;
  /** Opposite Back -- the page puts the customer's Credits here. */
  topRight?: ReactNode;
  /** What the pill beside her name says. See `IdentityBadge`. */
  badge?: IdentityBadgeKind;
  /**
   * Where a STILL image's crop is anchored. `center` (the default, and what
   * every catalogue profile uses) or `upper`, for a full-length portrait whose
   * subject's head is near the top. Clips always anchor upper.
   */
  imageFocal?: 'center' | 'upper';
  /**
   * Shown in the media frame when there are no items at all.
   *
   * A catalogue character always has something; a companion being drawn right
   * now has nothing for about a minute, and an empty scroller would collapse
   * the hero to a strip of gradient with a Back button floating in it. The
   * frame, the gradients, the controls and the identity overlay all still
   * belong on screen while she is being made -- only the picture is missing.
   */
  placeholder?: ReactNode;
}) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(0);

  const onScroll = () => {
    const el = scrollerRef.current;
    if (!el) return;
    const i = Math.round(el.scrollLeft / el.clientWidth);
    if (i !== active) setActive(i);
  };

  /** Desktop paging: a mouse cannot swipe. One slide per view, so a page is the scroller's width. */
  const goTo = (i: number) => {
    const el = scrollerRef.current;
    if (!el) return;
    el.scrollTo({ left: i * el.clientWidth, behavior: 'smooth' });
  };
  const arrow =
    'absolute top-1/2 z-10 hidden h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full border border-white/10 bg-zinc-950/70 text-2xl text-white shadow-lg shadow-black/40 backdrop-blur transition-opacity hover:bg-zinc-900 disabled:pointer-events-none disabled:opacity-0 lg:flex';

  return (
    <div className="relative overflow-hidden rounded-b-3xl lg:rounded-3xl lg:border lg:border-white/10">
      <div
        ref={scrollerRef}
        onScroll={onScroll}
        className="flex snap-x snap-mandatory overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {items.length === 0 && placeholder && (
          <div className="relative aspect-[4/5] w-full shrink-0 bg-zinc-900">{placeholder}</div>
        )}
        {items.map((item, i) => (
          <button
            key={item.id}
            type="button"
            onClick={() => onOpen(i)}
            aria-label={`View ${name} media ${i + 1}`}
            // `bg-zinc-900` shows only while her media is still loading.
            className="relative aspect-[4/5] w-full shrink-0 snap-center bg-zinc-900"
          >
            {/*
              HER CLIP FILLS THE FRAME, EDGE TO EDGE -- the way Home's hero does.

              This frame is 4/5 and her clips are taller (9:16 and close to it),
              so one of two things has to give. It used to be the frame:
              `contain` showed the whole clip with a dark bar down each side,
              which read as a clip that did not fit. Now it is the clip: `cover`
              fills the frame and the surplus height is cropped.

              WHERE the crop falls is what keeps her head. The default anchor
              is the centre, which takes half the surplus off the top -- that is
              where heads were being cut, and why `contain` was used before.
              `focal="upper"` anchors near the top instead (the same anchor
              Home uses), so almost all of the crop comes off the bottom.

              A STILL KEPT THE CENTRE ANCHOR, and that was right while every
              still here was a catalogue poster framed for it. It is not right
              for a My AI companion: her portrait is a 9:16 provider render of
              a whole person, so the centre anchor takes her head off exactly
              as it did from the clips. `imageFocal` lets the page say which it
              has. The default is unchanged, so no catalogue profile moves.
            */}
            <HeroMedia
              media={item.media}
              alt={name}
              fit="cover"
              focal={item.media.kind === 'video' ? 'upper' : imageFocal}
            />
          </button>
        ))}
      </div>

      {/* Readability gradients top + bottom */}
      <div className="pointer-events-none absolute inset-x-0 top-0 h-24 bg-gradient-to-b from-black/60 to-transparent" />
      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-2/5 bg-gradient-to-t from-zinc-950 via-zinc-950/40 to-transparent lg:hidden" />

      {/* Floating top controls */}
      <div className="absolute inset-x-0 top-0 flex items-center justify-between p-3 pt-[max(0.75rem,env(safe-area-inset-top))]">
        <button
          type="button"
          onClick={onBack}
          aria-label="Back"
          className="flex h-9 w-9 items-center justify-center rounded-full bg-black/40 text-white backdrop-blur transition-colors hover:bg-black/60"
        >
          <ChevronLeftIcon className="h-5 w-5" />
        </button>
        {topRight && <span className="rounded-xl bg-black/40 backdrop-blur lg:hidden">{topRight}</span>}
      </div>

      {/* Desktop arrows -- shown only when there is more than one item. */}
      {items.length > 1 && (
        <>
          <button
            type="button"
            aria-label="Previous media"
            data-testid="profile-hero-prev"
            disabled={active <= 0}
            onClick={() => goTo(Math.max(0, active - 1))}
            className={`${arrow} left-3`}
          >
            <span aria-hidden>‹</span>
          </button>
          <button
            type="button"
            aria-label="Next media"
            data-testid="profile-hero-next"
            disabled={active >= items.length - 1}
            onClick={() => goTo(Math.min(items.length - 1, active + 1))}
            className={`${arrow} right-3`}
          >
            <span aria-hidden>›</span>
          </button>
        </>
      )}

      {/* Pagination dots */}
      {items.length > 1 && (
        <div className="absolute left-1/2 top-14 flex -translate-x-1/2 gap-1.5">
          {items.map((item, i) => (
            <span
              key={item.id}
              aria-current={i === active}
              className={`h-1.5 rounded-full transition-all ${i === active ? 'w-5 bg-white' : 'w-1.5 bg-white/40'}`}
            />
          ))}
        </div>
      )}

      {/* Identity block -- phone and tablet. On a desktop it is beside the media: see ProfileIdentity. */}
      <div className="absolute inset-x-0 bottom-0 flex items-end gap-3 p-4 lg:hidden">
        <CharacterAvatar name={name} src={avatarPoster} size="md" />
        <div className="min-w-0 pb-1">
          <div className="flex items-center gap-2">
            <h1 className="truncate text-2xl font-black tracking-tight text-white drop-shadow">{name}</h1>
            {age !== null && <span className="text-lg font-semibold text-zinc-200">{age}</span>}
            <IdentityBadge kind={badge} size="sm" />
          </div>
          <p className="mt-0.5 flex items-center gap-1.5 text-xs text-zinc-300">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" /> Online now
          </p>
        </div>
      </div>
    </div>
  );
}
