import { useEffect } from 'react';
import type { MyAiPhoto } from '@over18/shared';
import { absoluteMediaUrl } from '../../lib/media';

/**
 * "Your photo is ready."
 *
 * IN-APP ONLY, which is the scope that was asked for: no push, no permission
 * prompt, nothing that follows somebody out of the app. It exists because a
 * render takes about a minute and people were told they could carry on
 * chatting -- so the one who took that advice needs telling when it lands.
 *
 * It dismisses itself after a while AND can be dismissed by hand. A toast that
 * only goes away on its own is a toast that covers the thing underneath it at
 * the moment somebody wants to tap it.
 */
export default function PhotoReadyToast({
  photo,
  name,
  onView,
  onDismiss,
}: {
  photo: MyAiPhoto;
  name: string;
  onView: () => void;
  onDismiss: () => void;
}) {
  useEffect(() => {
    const t = setTimeout(onDismiss, 12_000);
    return () => clearTimeout(t);
  }, [onDismiss]);

  return (
    <div
      role="status"
      className="fixed inset-x-3 bottom-20 z-40 flex items-center gap-3 rounded-2xl border border-zinc-700 bg-zinc-900/95 p-3 shadow-lg backdrop-blur md:left-auto md:right-6 md:w-80"
    >
      {photo.url && (
        <img
          src={absoluteMediaUrl(photo.url)}
          alt=""
          className="h-14 w-11 shrink-0 rounded-lg object-cover"
        />
      )}
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold text-zinc-100">New photo is ready</p>
        {/* Her name, where it is known. The shell's watcher reads it from the
            render it was handed, which a storage miss can leave empty. */}
        <p className="truncate text-xs text-zinc-400">
          {name ? `Saved to ${name}'s gallery` : 'Saved to her gallery'}
        </p>
      </div>
      <button
        type="button"
        onClick={onView}
        className="shrink-0 rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white"
      >
        View
      </button>
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Dismiss"
        className="shrink-0 rounded-lg px-2 py-1.5 text-xs text-zinc-500 hover:text-zinc-300"
      >
        ×
      </button>
    </div>
  );
}
