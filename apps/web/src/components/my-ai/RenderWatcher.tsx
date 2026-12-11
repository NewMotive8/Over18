import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import type { MyAiPhoto } from '@over18/shared';
import { myAiApi } from '../../lib/api';
import {
  stopWatchingRender,
  subscribeRenderWatch,
  watchedRender,
  type WatchedRender,
} from '../../lib/myAiRender';
import PhotoReadyToast from './PhotoReadyToast';

/**
 * ── THE PHOTOGRAPH FINDS YOU, WHEREVER YOU WENT ─────────────────────────────
 *
 * A wardrobe photograph takes the provider about a minute, and the customer is
 * told in as many words to carry on chatting while it runs. Her own page and
 * her chat both watch for it and both say so. Every other screen in the app --
 * Home, the lobby, Swipe, Favourites, the Credits store, a character's profile
 * -- said nothing at all, so a customer who wandered anywhere else lost the
 * news they had just been promised.
 *
 * This sits in the shell, so it survives every navigation inside the app. It
 * does nothing at all unless a render is in flight (`myAiRender`'s one slot,
 * kept in `sessionStorage` so a reload does not lose it either), which is why
 * mounting it everywhere costs nothing on the screens that will never use it.
 *
 * ── IT STANDS DOWN ON HER OWN SCREENS ───────────────────────────────────────
 *
 * Her page and her chat poll her gallery already -- her page has to, the grid
 * updates -- and each announces the arrival itself, her page with the viewer
 * one tap away. A second watcher there would mean two requests and, worse, two
 * notices for one photograph, rendered at the same fixed position on top of
 * each other. So this one is idle on any route that is ABOUT HER, and picks
 * the job up the moment the customer goes somewhere that is not.
 *
 * Standing down is only half of it: whichever screen announces a photograph
 * also releases the slot, so this cannot announce it again on the next screen.
 * See `stopWatchingRender` in both of theirs.
 *
 * ── THE QUESTION IT ASKS IS THE NARROW ONE ──────────────────────────────────
 *
 * Not "has her gallery changed", which needs a before-and-after this component
 * cannot have after a reload, but "what is the status of THAT photograph",
 * whose id was known the moment the render was accepted. So a tab reopened
 * mid-render answers correctly from a cold start.
 *
 * Polling stops on ready, on failure, when the photograph is gone, and after a
 * bounded number of attempts: an unbounded poll against a stuck provider job
 * is a tab that heats a phone until it is closed.
 */

const POLL_INTERVAL_MS = 4_000;
/** ~6 minutes. A render measured at 53 seconds has no business taking longer. */
const POLL_MAX_ATTEMPTS = 90;

export default function RenderWatcher() {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [watched, setWatched] = useState<WatchedRender | null>(() => watchedRender());
  /** The photograph that landed while the customer was somewhere else. */
  const [landed, setLanded] = useState<{ photo: MyAiPhoto; render: WatchedRender } | null>(null);

  useEffect(() => subscribeRenderWatch(() => setWatched(watchedRender())), []);

  /*
   * ANY ROUTE ABOUT HER: her page and her chat, which is every `/my-ai/<id>`
   * route there is. Both already poll her gallery and announce it themselves,
   * and her page does it better than this could -- it opens the viewer on the
   * new photograph rather than only navigating to her.
   *
   * Matched on her id rather than on a route list, so a screen added under her
   * later is covered without anybody remembering to come back here. Companion
   * ids are UUIDs, so no companion's id is a prefix of another's.
   */
  const onHerScreens = watched !== null && pathname.startsWith(`/my-ai/${watched.companionId}`);

  useEffect(() => {
    if (watched === null || onHerScreens) return;

    let attempts = 0;
    let timer = 0;
    let cancelled = false;

    const tick = async () => {
      if (cancelled) return;
      attempts += 1;
      try {
        const { photos } = await myAiApi.photos(watched.companionId);
        if (cancelled) return;
        const mine = photos.find((p) => p.id === watched.photoId);
        if (mine === undefined || mine.status === 'failed') {
          /*
           * Gone, or it failed. Nothing is announced: the entitlement has
           * already been handed back by the server and her page shows the
           * failure in place, with the offer counting down again. A toast
           * saying "that did not work" on an unrelated screen is an
           * interruption that cannot be acted on.
           */
          stopWatchingRender(watched.companionId);
          return;
        }
        if (mine.status === 'ready') {
          setLanded({ photo: mine, render: watched });
          stopWatchingRender(watched.companionId);
          return;
        }
      } catch {
        // A blip between polls is not a failure; the attempt cap ends it.
      }
      if (cancelled) return;
      if (attempts < POLL_MAX_ATTEMPTS) {
        timer = window.setTimeout(tick, POLL_INTERVAL_MS);
        return;
      }
      /*
       * GIVING UP HAS TO RELEASE THE SLOT, or the cap does not bind.
       *
       * `attempts` is local to this effect, and the effect restarts on every
       * navigation -- so a render stuck at the provider would be picked up
       * again, from zero, by the next screen the customer opened, and the
       * tab would poll for the rest of its life. Six minutes is already
       * seven times a measured render; past that the slot goes, and her own
       * page is where the photograph is found.
       */
      stopWatchingRender(watched.companionId);
    };

    timer = window.setTimeout(tick, POLL_INTERVAL_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [watched, onHerScreens]);

  if (landed === null) return null;

  return (
    <PhotoReadyToast
      photo={landed.photo}
      name={landed.render.name}
      onView={() => {
        /*
         * To her gallery, which is where it was saved. Not to the viewer: this
         * component has no index into an order her page owns, and guessing one
         * is how "View" opens somebody else's picture.
         */
        navigate(`/my-ai/${landed.render.companionId}`);
        setLanded(null);
      }}
      onDismiss={() => setLanded(null)}
    />
  );
}
