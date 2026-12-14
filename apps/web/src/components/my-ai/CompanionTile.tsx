import { useState } from 'react';
import { Link } from 'react-router-dom';
import { offerOpen, type MyAiCompanion, type ServerClock } from '@over18/shared';
import { tileSrc } from '../../lib/media';
import CardNameAge, { cardAriaLabel } from '../lobby/CardNameAge';
import CreatingPortrait from './CreatingPortrait';
import OfferCountdown from './OfferCountdown';

/**
 * One companion, as a tile in the My AI grid.
 *
 * ── THE SAME TILE FAVOURITES USES ───────────────────────────────────────────
 *
 * Deliberately so. These are both "characters of mine", and before this they
 * were laid out as if they were different kinds of thing: Favourites a 3:4
 * grid you can take in at a glance, My AI a stack of full-bleed cards you
 * scrolled one companion at a time. The same ratio, the same radius, the same
 * gradient and the same name-and-age block mean a person who has learned one
 * screen has learned the other.
 *
 * ── WHAT IS DIFFERENT, AND WHY IT HAS TO BE ─────────────────────────────────
 *
 * A favourite either has publishable content or is not shown at all. A
 * companion is always shown, because she is THEIRS -- including in the
 * minute she is being drawn, and including when her photograph failed and
 * she has no picture at all. Dropping her from the grid in either state would
 * look like she had been lost. So the three states below render as tiles, not
 * as absences.
 *
 * ── THE CROP ────────────────────────────────────────────────────────────────
 *
 * Uniform tiles of a 9:16 render cannot show the whole picture, so this is
 * one of the places a trim is allowed -- ANCHORED TO THE TOP, as in her
 * gallery. "We cut the head of the characters" was a real report about this
 * app, and a centred crop of a portrait takes the head first. What goes here
 * is her feet, and the whole picture is two taps away in the viewer.
 */
export default function CompanionTile({
  companion,
  clock,
}: {
  companion: MyAiCompanion;
  clock: ServerClock;
}) {
  /*
   * The offer, re-judged as the seconds run out. The server withholds the
   * deadline once the offer is spent or gone, so on load this is simply "did
   * the server send one" -- but a tile can sit on screen for the whole
   * window, so the countdown says when it lapses and takes itself away.
   */
  const [lapsed, setLapsed] = useState(false);
  const onOffer = !lapsed && offerOpen(companion, clock);

  return (
    <Link
      to={`/my-ai/${companion.id}`}
      aria-label={cardAriaLabel(companion.name, companion.age)}
      data-testid="companion-tile"
      className="group relative block aspect-[3/4] overflow-hidden rounded-2xl border border-white/5 bg-zinc-900"
    >
      {companion.imageUrl ? (
        /*
         * `absoluteMediaUrl`, NOT the bare path -- where the first finished
         * companion came out as a broken-image icon. The API answers on its
         * own host; `/api/my-ai/:id/image` asked of the WEB host reaches a
         * static server that returns index.html, so the browser got HTML
         * where it wanted a JPEG.
         */
        <img
          src={tileSrc(companion.imageUrl)}
          alt={companion.name}
          loading="lazy"
          /*
           * NO `decoding="async"` ON A TILE, and it is not a micro-tweak.
           *
           * Async decoding lets the browser paint the element before the
           * picture is ready -- which means paint NOTHING. Desktop decodes a
           * portrait so fast that the gap is invisible. Android Chrome throws
           * decoded bitmaps away when it wants the memory and decodes them
           * again on demand, and every one of those re-decodes showed as a
           * blank frame: reported from a real phone as her face appearing and
           * disappearing, over and over, on a grid that was still on a laptop.
           *
           * Synchronous decoding holds the PREVIOUS frame instead of blanking,
           * so a re-decode is invisible. `tileSrc` is the other half: a tenth
           * of the pixels, so there is far less to re-decode in the first
           * place and far less pressure to evict anything.
           */
          className="h-full w-full object-cover object-top transition-transform group-hover:scale-[1.03]"
        />
      ) : companion.status === 'failed' ? (
        <div className="flex h-full w-full items-center justify-center bg-zinc-900 px-3 text-center text-xs text-zinc-500">
          Couldn&apos;t be drawn
        </div>
      ) : companion.portraitStatus === 'pending' ? (
        /*
         * TWO DIFFERENT WAITS WEARING ONE PLACEHOLDER. She is drawn in about
         * twenty seconds; her opening photograph is a second provider render
         * that takes a further minute. So for most of this frame's life she is
         * DONE -- named, on the list, ready to talk to -- and only her picture
         * is outstanding. The label says which wait this is, because
         * "Creating…" over a companion you could already be chatting to is
         * simply wrong.
         */
        <CreatingPortrait
          label={companion.status === 'ready' ? 'Her photo is developing' : 'Creating…'}
        />
      ) : (
        /*
         * SHE EXISTS, WITH NO PICTURE AND NONE ON THE WAY. Her opening
         * photograph failed while the character herself -- the expensive,
         * irreversible part -- was already saved. Keeping her is right;
         * filling the gap with the provider's nude reference would not be.
         */
        <div className="flex h-full w-full flex-col items-center justify-center gap-1 bg-zinc-900 px-3 text-center">
          <span className="text-xs text-zinc-400">No photo yet</span>
          <span className="text-[10px] text-zinc-600">Tap to make her one</span>
        </div>
      )}

      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-2/3 bg-gradient-to-t from-zinc-950 via-zinc-950/50 to-transparent" />

      <div className="absolute inset-x-0 bottom-0 flex flex-col gap-1 p-2.5">
        <CardNameAge name={companion.name} age={companion.age} />
      </div>

      {/* Top-left, clear of the name at the bottom -- where Favourites puts
          its heart, on the opposite corner. */}
      {onOffer && companion.offer && (
        <OfferCountdown
          compact
          expiresAt={companion.offer.expiresAt}
          /* The other end of the window, so the clock cannot exceed it. */
          clock={clock}
          credits={companion.offer.creditCost}
          photosRemaining={companion.offer.photosRemaining}
          onExpired={() => setLapsed(true)}
        />
      )}
    </Link>
  );
}
