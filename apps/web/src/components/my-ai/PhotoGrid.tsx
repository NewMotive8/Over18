import type { MyAiPhoto } from '@over18/shared';
import { outfitLabel, outfitSetting } from '@over18/shared';
import { tileSrc } from '../../lib/media';

/**
 * Her gallery, as a grid.
 *
 * ORDER IS DELIBERATE: newest first, with the picture she arrived with LAST
 * and labelled. The API hands the original back first because it is her
 * oldest; a gallery reads better the other way round, and that is a
 * presentation choice, so it is made here rather than by changing a response
 * other things read.
 *
 * Tiles are a fixed 3:4 so the grid is a grid. The full-screen viewer shows
 * each photograph whole, at whatever ratio the provider returned -- which is
 * where cropping would actually cost somebody something.
 */
export default function PhotoGrid({
  photos,
  name,
  profilePhotoId,
  onOpen,
}: {
  photos: MyAiPhoto[];
  name: string;
  profilePhotoId: string | null;
  onOpen: (index: number) => void;
}) {
  return (
    <ul className="grid grid-cols-3 gap-2 md:grid-cols-6">
      {photos.map((photo, i) => {
        const isOriginal = photo.isReference === true;
        const isProfile = isOriginal ? profilePhotoId === null : photo.id === profilePhotoId;
        const garment = photo.outfit ? outfitLabel(photo.outfit) : null;
        const setting = photo.outfit ? outfitSetting(photo.outfit) : null;
        const caption = isOriginal ? 'Original' : garment ? `${garment}${setting ? ` · ${setting}` : ''}` : null;

        return (
          <li key={photo.id}>
            <button
              type="button"
              onClick={() => onOpen(i)}
              disabled={!photo.url}
              aria-label={
                photo.status === 'generating'
                  ? `A new photo of ${name} is being created`
                  : caption
                    ? `${caption}. Open full screen`
                    : `Open this photo of ${name} full screen`
              }
              className="group relative block aspect-[3/4] w-full overflow-hidden rounded-xl border border-zinc-800 bg-zinc-900/60 disabled:cursor-default"
            >
              {photo.url ? (
                <img
                  src={tileSrc(photo.url)}
                  alt=""
                  loading="lazy"
                  /* See CompanionTile: a blank frame per re-decode, on a phone. */
                  /*
                   * `object-top`, AND IT IS NOT DECORATION.
                   *
                   * Reported from the live feed once already: "we cut the head
                   * of the characters." The provider returns 9:16 and a tile
                   * is 3:4, so something has to go; centred, it comes off the
                   * top and the bottom in equal measure, and the top of a
                   * portrait is somebody's face. Anchored to the top, the trim
                   * comes off her feet.
                   *
                   * The tile is the only place anything is trimmed. The viewer
                   * one tap away shows the photograph whole, at whatever ratio
                   * came back.
                   */
                  className="h-full w-full object-cover object-top transition-transform group-hover:scale-[1.03]"
                />
              ) : photo.status === 'failed' ? (
                <span className="flex h-full w-full items-center justify-center px-2 text-center text-[11px] leading-tight text-rose-300/80">
                  Couldn&apos;t create
                </span>
              ) : (
                /*
                 * NO PERCENTAGE. Nothing here knows how far along a provider
                 * render is, and a bar that invents one is a lie that gets
                 * found out at the forty-second second.
                 */
                <span className="flex h-full w-full flex-col items-center justify-center gap-2 border-2 border-dashed border-rose-800/60 text-center text-[11px] leading-tight text-zinc-400">
                  <span className="h-4 w-4 animate-spin rounded-full border-2 border-rose-500 border-t-transparent" />
                  Creating…
                  <span className="text-zinc-600">about a minute</span>
                </span>
              )}

              {isProfile && photo.url && (
                <span className="absolute left-1 top-1 rounded-full bg-rose-600/90 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                  Profile
                </span>
              )}
              {isOriginal && photo.url && (
                <span className="absolute bottom-1 left-1 rounded-full bg-black/70 px-1.5 py-0.5 text-[10px] text-zinc-200 backdrop-blur">
                  Original
                </span>
              )}
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * Newest first, with the one she arrived with last.
 *
 * Exported so the page and the viewer page through the SAME list -- an index
 * that means one photograph in the grid and another in the viewer is the kind
 * of bug that only shows up on the photograph somebody wanted to delete.
 */
export function galleryOrder(photos: MyAiPhoto[]): MyAiPhoto[] {
  const made = photos.filter((p) => p.isReference !== true);
  const original = photos.filter((p) => p.isReference === true);
  return [...made, ...original];
}
