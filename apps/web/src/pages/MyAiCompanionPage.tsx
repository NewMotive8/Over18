import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { MY_AI_OUTFITS, type MyAiCompanion, type MyAiPhoto } from '@over18/shared';
import { ApiRequestError, myAiApi } from '../lib/api';
import { absoluteMediaUrl } from '../lib/media';
import CreatingPortrait from '../components/my-ai/CreatingPortrait';
import DressHerPrompt, {
  rememberDressPromptDismissed,
  wasDressPromptDismissed,
} from '../components/my-ai/DressHerPrompt';
import PhotoComposer from '../components/my-ai/PhotoComposer';
import { ChevronLeftIcon, MessageIcon, TrashIcon } from '../components/icons';

/**
 * One companion, full screen, with everything that exists of her.
 *
 * ── WHY SHE HAS A PAGE AT ALL ───────────────────────────────────────────────
 *
 * My AI lists companions, one card each. Her photographs live here, because a
 * single feed mixing every picture of everybody buries a companion with one
 * portrait behind a companion with nine — and the actions that matter
 * (another photo, delete) are about HER, not about the list.
 *
 * ── POLLING STOPS ───────────────────────────────────────────────────────────
 *
 * A photograph takes the provider a minute or so. The page polls while any
 * one of them is unfinished, and stops: on completion, on failure, on
 * unmount, and after a bounded number of attempts. An unbounded poll against
 * a stuck job is a tab that heats a phone until it is closed.
 */

const POLL_INTERVAL_MS = 3_000;
const POLL_MAX_ATTEMPTS = 100;

/**
 * The label of a tapped outfit, or empty for one described in words.
 *
 * Looked up rather than stored, so re-naming an outfit renames it everywhere
 * at once — including under photographs taken before the change.
 */
const outfitLabel = (photo: MyAiPhoto): string =>
  MY_AI_OUTFITS.find((o) => o.id === photo.outfit)?.label ?? '';

export default function MyAiCompanionPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();

  const [companion, setCompanion] = useState<MyAiCompanion | null>(null);
  const [photos, setPhotos] = useState<MyAiPhoto[] | null>(null);
  const [missing, setMissing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  /*
   * Short of Credits is not the same kind of refusal as the others. Nothing is
   * broken and retrying will not help -- the one useful thing is a way to the
   * Credits store, so the notice carries a link instead of a dead end.
   */
  const [noticeNeedsCredits, setNoticeNeedsCredits] = useState(false);
  /*
   * ── ARRIVED FROM THE "CREATE FREE PHOTO" COUNTDOWN ────────────────────────
   *
   * The My AI card links here with `?dress=free` rather than firing a render
   * from the list. The free photo is the one that turns somebody into a
   * returning customer and there is exactly one of it, so it is spent on an
   * outfit they picked — this just opens the picker for them.
   *
   * Read once, on mount. Leaving it reactive would reopen the composer every
   * time the component re-rendered with the parameter still in the URL,
   * including straight after someone closed it.
   */
  const [search] = useSearchParams();
  const [composing, setComposing] = useState(() => search.get('dress') === 'free');
  const [starting, setStarting] = useState(false);
  /**
   * Whether to invite the user to dress her.
   *
   * Seeded from `localStorage` so a companion already dealt with does not ask
   * again on every visit, and read once on mount rather than on every render.
   */
  const [dressPrompt, setDressPrompt] = useState(() => !wasDressPromptDismissed(id));
  /** Preselected in the composer when the invitation was taken. */
  const [pickedOutfit, setPickedOutfit] = useState<string | null>(null);
  const [deletingPhoto, setDeletingPhoto] = useState<string | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  /** Set on unmount so a poll in flight cannot update a dead component. */
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  const load = useCallback(async () => {
    const [her, gallery] = await Promise.all([myAiApi.get(id), myAiApi.photos(id)]);
    if (!live.current) return;
    setCompanion(her.companion);
    setPhotos(gallery.photos);
  }, [id]);

  useEffect(() => {
    load().catch((err) => {
      if (!live.current) return;
      if (err instanceof ApiRequestError && (err.status === 404 || err.status === 401)) {
        setMissing(true);
      } else {
        setNoticeNeedsCredits(false);
        setNotice('We could not load her just now.');
      }
    });
  }, [load]);

  /**
   * Poll while anything is still being made, and stop when nothing is.
   *
   * HER OWN PORTRAIT IS ONE OF THOSE THINGS. She is reachable about a minute
   * before her opening photograph arrives, so this page is often open while
   * that render is still running — and her portrait is not a row in `photos`,
   * it lands on her own record. So the poll reloads BOTH her and her gallery,
   * and watches `portraitStatus` as well as the photographs.
   */
  useEffect(() => {
    const stillGoing =
      companion?.portraitStatus === 'pending' ||
      (photos?.some((p) => p.status === 'generating') ?? false);
    if (!stillGoing) return;

    let attempts = 0;
    let timer = 0;
    const tick = async () => {
      if (!live.current) return;
      attempts += 1;
      try {
        // `load` refreshes her and her photographs together; reloading only
        // the gallery would leave her portrait stuck on screen for ever.
        await load();
      } catch {
        // A blip between polls is not a failure; the attempt cap ends it.
      }
      if (attempts < POLL_MAX_ATTEMPTS && live.current) {
        timer = window.setTimeout(tick, POLL_INTERVAL_MS);
      }
    };
    timer = window.setTimeout(tick, POLL_INTERVAL_MS);
    return () => window.clearTimeout(timer);
  }, [load, companion?.portraitStatus, photos]);

  const createPhoto = async (input: { prompt?: string; style: string; outfit?: string }) => {
    setStarting(true);
    setNotice(null);
    setNoticeNeedsCredits(false);
    try {
      await myAiApi.createPhoto(id, input);
      // Re-read rather than splicing the new one in: the gallery's order is
      // the server's, and guessing it here is how the two drift apart.
      await load();
      setComposing(false);
      /*
       * The invitation has been taken, so it stops inviting — and it stays
       * gone on the next visit, not just this one. Someone who has dressed
       * her once knows the wardrobe is there.
       */
      setDressPrompt(false);
      rememberDressPromptDismissed(id);
    } catch (err) {
      setNoticeNeedsCredits(err instanceof ApiRequestError && err.code === 'insufficient_credits');
      setNotice(
        err instanceof ApiRequestError
          ? err.message
          : 'We could not start that photo. Please try again.',
      );
    } finally {
      setStarting(false);
    }
  };

  const removePhoto = async (photo: MyAiPhoto) => {
    setDeletingPhoto(photo.id);
    setNotice(null);
    setNoticeNeedsCredits(false);
    try {
      await myAiApi.removePhoto(id, photo.id);
      setPhotos((prev) => (prev ?? []).filter((p) => p.id !== photo.id));
    } catch (err) {
      if (err instanceof ApiRequestError && err.status === 404) {
        setPhotos((prev) => (prev ?? []).filter((p) => p.id !== photo.id));
      } else {
        setNotice('We could not delete that photo. Please try again.');
      }
    } finally {
      setDeletingPhoto(null);
    }
  };

  const removeCompanion = async () => {
    try {
      await myAiApi.remove(id);
      navigate('/my-ai', { replace: true });
    } catch {
      setNotice('We could not delete her. Please try again.');
      setConfirmingDelete(false);
    }
  };

  if (missing) {
    return (
      <section className="flex flex-col items-center gap-4 py-16 text-center">
        <p className="text-sm text-zinc-400">She is not here.</p>
        <Link
          to="/my-ai"
          className="rounded-xl bg-rose-600 px-5 py-2.5 text-sm font-semibold text-white"
        >
          Back to My AI
        </Link>
      </section>
    );
  }

  if (!companion || !photos) {
    return <div className="py-16 text-center text-sm text-zinc-500">Loading…</div>;
  }

  /*
   * HER OPENING PHOTOGRAPH COUNTS AS BUSY, and it is why this is not just a
   * look at `photos`.
   *
   * She becomes reachable the moment she is drawn — about a minute before her
   * first picture lands — so this page is now routinely open while that render
   * is still running. Her opening portrait is not a row in `photos` (it lands
   * on her own record), so without `portraitStatus` the button would look
   * available, and pressing it would either be refused with "she is not ready
   * for new photos yet" or start a second provider render alongside the first.
   */
  const portraitPending = companion.portraitStatus === 'pending';
  const busy = portraitPending || photos.some((p) => p.status === 'generating');

  return (
    <section className="flex flex-col gap-4 pb-8">
      <div className="flex items-center gap-2">
        <Link
          to="/my-ai"
          className="flex items-center gap-1 text-sm font-medium text-zinc-400 transition-colors hover:text-zinc-200"
        >
          <ChevronLeftIcon className="h-4 w-4" />
          My AI
        </Link>
      </div>

      <div>
        <h2 className="text-2xl font-semibold text-white">{companion.name}</h2>
        <p className="text-sm text-zinc-400">{companion.age} years · only you can see her</p>
      </div>

      {notice && (
        <p
          role="alert"
          className="rounded-lg border border-rose-900 bg-rose-950/40 px-3 py-2 text-sm text-rose-200"
        >
          {notice}
          {noticeNeedsCredits && (
            <>
              {' '}
              <Link to="/credits" className="font-semibold text-rose-100 underline underline-offset-2">
                Get Credits
              </Link>
            </>
          )}
        </p>
      )}

      <Link
        to={`/my-ai/${id}/chat`}
        className="flex items-center justify-center gap-2 rounded-xl bg-rose-600 px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-rose-500"
      >
        <MessageIcon className="h-4 w-4" />
        Chat with {companion.name}
      </Link>

      {/*
        * THE INVITATION TO DRESS HER, which is what replaced the automatic
        * bikini photograph creation used to pay for. Shown only while she has
        * no photographs of her own: once she has one, the wardrobe has been
        * found and "New photo" below is the way back to it.
        */}
      {dressPrompt && !composing && photos.filter((p) => !p.isReference).length === 0 && (
        <DressHerPrompt
          name={companion.name}
          canAddPhotos={companion.canAddPhotos}
          onPick={(outfit) => {
            // Straight into the composer with it chosen, rather than firing a
            // paid render from one tap with no confirmation.
            setPickedOutfit(outfit);
            setComposing(true);
          }}
          onDismiss={() => {
            setDressPrompt(false);
            rememberDressPromptDismissed(id);
          }}
        />
      )}

      {composing ? (
        <PhotoComposer
          name={companion.name}
          busy={starting}
          initialOutfit={pickedOutfit}
          onCancel={() => {
            setComposing(false);
            setPickedOutfit(null);
          }}
          onCreate={createPhoto}
        />
      ) : (
        <button
          type="button"
          onClick={() => setComposing(true)}
          disabled={busy}
          className="w-full rounded-xl border border-zinc-700 px-5 py-3 text-sm font-semibold text-zinc-200 transition-colors hover:border-zinc-600 disabled:cursor-not-allowed disabled:text-zinc-600"
        >
          {portraitPending
            ? 'Her first photo is being made…'
            : busy
              ? 'A photo is being made…'
              : `New photo of ${companion.name}`}
        </button>
      )}

      {photos.length === 0 && (
        <p className="rounded-xl border border-zinc-800 bg-zinc-900/40 px-4 py-8 text-center text-sm text-zinc-500">
          She has no photos. Make her one.
        </p>
      )}

      <div className="flex flex-col gap-4">
        {photos.map((photo) => (
          <GalleryPhoto
            key={photo.id}
            photo={photo}
            name={companion.name}
            deleting={deletingPhoto === photo.id}
            onDelete={removePhoto}
          />
        ))}
      </div>

      <div className="mt-4 border-t border-zinc-800 pt-4">
        {confirmingDelete ? (
          <div className="flex flex-col gap-2 rounded-xl border border-rose-900 bg-rose-950/30 p-4 text-center">
            <p className="text-sm font-semibold text-zinc-100">Delete {companion.name}?</p>
            <p className="text-xs text-zinc-400">
              She and all {photos.length} of her photos go. This cannot be undone.
            </p>
            <div className="mt-1 flex gap-2">
              <button
                type="button"
                onClick={() => setConfirmingDelete(false)}
                className="flex-1 rounded-lg border border-zinc-700 px-3 py-2 text-xs font-semibold text-zinc-200"
              >
                Keep her
              </button>
              <button
                type="button"
                onClick={removeCompanion}
                className="flex-1 rounded-lg bg-rose-600 px-3 py-2 text-xs font-semibold text-white"
              >
                Delete
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setConfirmingDelete(true)}
            className="w-full rounded-xl border border-zinc-800 px-5 py-3 text-sm font-medium text-zinc-500 transition-colors hover:border-zinc-700 hover:text-zinc-300"
          >
            Delete {companion.name}
          </button>
        )}
      </div>
    </section>
  );
}

/**
 * One photograph, full width, with the request that produced it.
 *
 * The prompt is shown because a gallery of a dozen pictures with no record of
 * what was asked for is a gallery nobody can navigate — and because it is the
 * fastest way to ask for another one like it.
 */
function GalleryPhoto({
  photo,
  name,
  deleting,
  onDelete,
}: {
  photo: MyAiPhoto;
  name: string;
  deleting: boolean;
  onDelete: (photo: MyAiPhoto) => void;
}) {
  const [confirming, setConfirming] = useState(false);

  return (
    <figure className="overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-900/40">
      {/*
       * The PICTURE sets the height. A fixed `aspect-[3/4]` frame with
       * `object-cover` is what cut the heads off: the provider returns 9:16,
       * and a taller image poured into a shorter box loses its top and
       * bottom. Nothing here is cropped, whatever ratio comes back.
       */}
      <div className="relative w-full bg-zinc-900">
        {photo.url ? (
          <img
            src={absoluteMediaUrl(photo.url)}
            alt={photo.prompt || name}
            loading="lazy"
            decoding="async"
            className="block w-full"
          />
        ) : photo.status === 'failed' ? (
          <div className="flex aspect-[3/4] w-full items-center justify-center px-6 text-center text-sm text-zinc-500">
            That photo could not be made.
          </div>
        ) : (
          /* No picture yet, so no height of its own to take. */
          <div className="relative aspect-[3/4] w-full">
            <CreatingPortrait />
          </div>
        )}

        {!confirming && (
          <button
            type="button"
            onClick={() => setConfirming(true)}
            aria-label={`Delete this photo of ${name}`}
            className="absolute right-2 top-2 z-10 rounded-full bg-black/60 p-2 text-zinc-300 backdrop-blur transition-colors hover:bg-black/80 hover:text-white"
          >
            <TrashIcon className="h-4 w-4" />
          </button>
        )}

        {confirming && (
          <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 bg-black/85 px-6 text-center">
            <p className="text-sm font-semibold text-zinc-100">Delete this photo?</p>
            <p className="text-xs text-zinc-400">
              {photo.isReference
                ? `Her original picture. ${name} stays, and you can still make new photos of her.`
                : 'This cannot be undone.'}
            </p>
            <div className="flex w-full max-w-[12rem] flex-col gap-2">
              <button
                type="button"
                disabled={deleting}
                onClick={() => onDelete(photo)}
                className="rounded-lg bg-rose-600 px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-rose-500 disabled:bg-zinc-700"
              >
                {deleting ? 'Deleting…' : 'Delete'}
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => setConfirming(false)}
                className="rounded-lg border border-zinc-700 px-3 py-2 text-xs font-semibold text-zinc-200"
              >
                Keep it
              </button>
            </div>
          </div>
        )}
      </div>

      {/*
        * A TAPPED OUTFIT IS CAPTIONED BY ITS LABEL, not by the sentence the
        * server composed from it — "wearing lingerie, in a softly lit
        * bedroom, full body, her face clearly visible" is a prompt, not a
        * caption. A typed description is already the user's own words, so it
        * stands as written.
        */}
      <figcaption className="px-4 py-3 text-xs leading-relaxed text-zinc-500">
        {photo.isReference ? 'Her original picture' : outfitLabel(photo) || photo.prompt}
      </figcaption>
    </figure>
  );
}
