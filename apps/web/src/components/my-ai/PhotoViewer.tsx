import { useCallback, useEffect, useState } from 'react';
import type { MyAiPhoto } from '@over18/shared';
import { outfitLabel, outfitSetting } from '@over18/shared';
import { absoluteMediaUrl } from '../../lib/media';

/**
 * ── HER GALLERY, FULL SCREEN ────────────────────────────────────────────────
 *
 * A VIEWER OF ITS OWN rather than the catalogue's `MediaViewer`, and that is a
 * decision worth stating. `MediaViewer` is built around `CharacterMediaItem`
 * and `HeroMedia`: it pages between images AND video, carries a sound control
 * and a mute preference across pages, and is wired into the published lobby
 * that a great many tests cover. None of that applies here -- these are still
 * photographs, owner-scoped, that need three actions the catalogue viewer has
 * no concept of. Bending it would have meant teaching the lobby's viewer about
 * profile photographs and downloads to serve one private screen.
 *
 * What it does keep is the conventions, because they are the part a person
 * actually learns: ← → to page, Esc to close, click the backdrop to close.
 */
export default function PhotoViewer({
  photos,
  startIndex,
  name,
  profilePhotoId,
  busy,
  onClose,
  onSetProfile,
  onDelete,
}: {
  photos: MyAiPhoto[];
  startIndex: number;
  name: string;
  /** Which one is her face. `null` means the one she arrived with. */
  profilePhotoId: string | null;
  busy: boolean;
  onClose: () => void;
  onSetProfile: (photo: MyAiPhoto) => void;
  onDelete: (photo: MyAiPhoto) => void;
}) {
  const [index, setIndex] = useState(startIndex);
  /*
   * Armed per photograph. Paging while the question is up would carry a
   * primed Delete onto the NEXT picture, which is the one way a confirmation
   * step can make things worse rather than better.
   */
  const [confirming, setConfirming] = useState(false);
  const clamped = Math.max(0, Math.min(index, photos.length - 1));
  const photo = photos[clamped];

  const page = useCallback(
    (by: number) => {
      /* Disarm first: see the note on `confirming`. */
      setConfirming(false);
      setIndex((i) => Math.max(0, Math.min(i + by, photos.length - 1)));
    },
    [photos.length],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowLeft') page(-1);
      if (e.key === 'ArrowRight') page(1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, page]);

  if (!photo) return null;

  /*
   * The reference photograph answers to a reserved id and is her ORIGINAL.
   * It is already her face whenever nothing else has been chosen, so the
   * "set as profile" action would be a no-op on it.
   */
  const isOriginal = photo.isReference === true;
  const isProfile = isOriginal ? profilePhotoId === null : photo.id === profilePhotoId;
  const garment = photo.outfit ? outfitLabel(photo.outfit) : null;
  const setting = photo.outfit ? outfitSetting(photo.outfit) : null;
  const created = new Date(photo.createdAt);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`${name}'s photo, ${clamped + 1} of ${photos.length}`}
      /*
       * `backdrop-blur` IS NOT DECORATION HERE. At 95% opacity alone the
       * page reads straight through -- the brand bar, the tab bar and the
       * grid behind were all legible under the photograph. The blur is what
       * makes this a viewer rather than a translucent sheet, and it matches
       * the lobby's own MediaViewer.
       */
      className="fixed inset-0 z-50 flex flex-col bg-black/95 backdrop-blur-md"
      onClick={onClose}
    >
      <div className="flex items-center justify-between gap-3 px-4 py-3 text-sm text-zinc-300">
        <span className="tabular-nums">
          {clamped + 1} / {photos.length}
        </span>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="rounded-full bg-white/10 px-3 py-1.5 text-zinc-200 transition-colors hover:bg-white/20"
        >
          Close
        </button>
      </div>

      {/* Stop the backdrop handler so a click on the picture does not close it. */}
      <div className="flex min-h-0 flex-1 items-center justify-center px-2" onClick={(e) => e.stopPropagation()}>
        {photos.length > 1 && (
          <button
            type="button"
            onClick={() => page(-1)}
            disabled={clamped === 0}
            aria-label="Previous photo"
            className="shrink-0 rounded-full bg-white/10 p-3 text-white transition-colors hover:bg-white/20 disabled:opacity-30"
          >
            ‹
          </button>
        )}
        {photo.url ? (
          <img
            src={absoluteMediaUrl(photo.url)}
            alt={garment ? `${name} ${garment.toLowerCase()}` : name}
            className="max-h-full min-h-0 flex-1 object-contain"
          />
        ) : (
          <p className="flex-1 text-center text-sm text-zinc-500">That photo could not be made.</p>
        )}
        {photos.length > 1 && (
          <button
            type="button"
            onClick={() => page(1)}
            disabled={clamped === photos.length - 1}
            aria-label="Next photo"
            className="shrink-0 rounded-full bg-white/10 p-3 text-white transition-colors hover:bg-white/20 disabled:opacity-30"
          >
            ›
          </button>
        )}
      </div>

      <div className="space-y-3 px-4 pb-6 pt-3" onClick={(e) => e.stopPropagation()}>
        <div className="text-center text-sm">
          <p className="text-zinc-200">
            {isOriginal ? 'Original' : garment ? `${garment}${setting ? ` · ${setting}` : ''}` : 'Your own description'}
            {isProfile && <span className="ml-2 rounded-full bg-rose-600/90 px-2 py-0.5 text-xs text-white">Profile</span>}
          </p>
          <p className="text-xs text-zinc-500">
            Created{' '}
            {created.toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })}
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-center gap-2">
          <button
            type="button"
            onClick={() => onSetProfile(photo)}
            disabled={busy || isProfile || !photo.url}
            className="rounded-full bg-white/10 px-4 py-2 text-sm text-zinc-100 transition-colors hover:bg-white/20 disabled:opacity-40"
          >
            {isProfile ? 'Current profile' : 'Set as profile'}
          </button>
          {photo.url && (
            /*
             * The existing owner-scoped image route, asked for as a download.
             * No new endpoint: the bytes are already served to her owner and
             * only to her owner.
             */
            <a
              href={absoluteMediaUrl(photo.url)}
              download={`${name}-${created.toISOString().slice(0, 10)}.jpg`}
              className="rounded-full bg-white/10 px-4 py-2 text-sm text-zinc-100 transition-colors hover:bg-white/20"
            >
              Download
            </a>
          )}
          <button
            type="button"
            onClick={() => setConfirming(true)}
            disabled={busy}
            aria-label={`Delete this photo of ${name}`}
            className="rounded-full bg-rose-950/70 px-4 py-2 text-sm text-rose-200 transition-colors hover:bg-rose-900/70 disabled:opacity-40"
          >
            Delete
          </button>
        </div>

        {/*
          * ASKED FIRST, BECAUSE IT CANNOT BE UNDONE. The file goes and the
          * provider is not asked for it again -- there is no undo to offer,
          * so the only protection is the question.
          */}
        {confirming && (
          <div className="rounded-xl border border-rose-900 bg-rose-950/60 p-3 text-center">
            <p className="text-sm font-semibold text-zinc-100">Delete this photo?</p>
            <p className="mt-0.5 text-xs text-rose-200/90">
              {photo.isReference === true
                ? `This is the picture ${name} arrived with. ${name} stays, and you can still make new photos of her — but this photo cannot be recovered.`
                : 'This cannot be undone.'}
            </p>
            <div className="mt-2 flex justify-center gap-2">
              <button
                type="button"
                onClick={() => setConfirming(false)}
                className="rounded-full bg-white/10 px-4 py-1.5 text-xs font-semibold text-zinc-100"
              >
                Keep it
              </button>
              <button
                type="button"
                onClick={() => onDelete(photo)}
                disabled={busy}
                className="rounded-full bg-rose-600 px-4 py-1.5 text-xs font-semibold text-white disabled:opacity-40"
              >
                Delete
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
