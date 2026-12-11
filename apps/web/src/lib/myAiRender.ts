import type { MyAiPhoto } from '@over18/shared';

/**
 * ── A RENDER THAT OUTLIVES THE SCREEN THAT STARTED IT ───────────────────────
 *
 * A wardrobe photograph takes the provider the better part of a minute, and
 * the customer is told in as many words that they can go and talk to her
 * while it runs. Until now the only thing watching it was her own page: walk
 * to the chat and the poll died with the component, so the photograph landed
 * in silence and was found later, by accident, by somebody who had stopped
 * expecting it.
 *
 * So the fact that a render is in flight is kept HERE, outside the React tree
 * — in `sessionStorage`, so a reload mid-render does not lose it either — and
 * a watcher mounted in the shell picks it up on whatever screen the customer
 * has wandered to.
 *
 * ── ONE SLOT, BECAUSE THE SERVER ALLOWS ONE RENDER ──────────────────────────
 *
 * `POST /api/my-ai/:id/photos` refuses a second render while one is running
 * (409 `already_generating`, counted across the whole account), so one slot is
 * not a simplification — it is the shape of the thing. A second render cannot
 * exist to be forgotten.
 *
 * ── THE PHOTOGRAPH'S OWN ID IS WHAT IS WATCHED ──────────────────────────────
 *
 * Not "did anything change in her gallery", which needs a before-and-after
 * and therefore cannot survive a reload. The accepted render answers with its
 * row, so the id is known at the moment it starts: afterwards the question is
 * the simple one, "what is the status of THAT photograph", and it can be asked
 * from a cold start by a tab that has just been reopened.
 *
 * Every read and write is wrapped. In a private window, with site data
 * blocked, or during a thumbnail capture, storage throws — and a notification
 * that cannot be persisted must still work for the life of the page.
 */

const KEY = 'over18.myAi.render';

/** The render in flight: whose, which photograph, and what to call her. */
export interface WatchedRender {
  companionId: string;
  /** Her name, kept here so the notice does not need a second request. */
  name: string;
  photoId: string;
}

/**
 * `undefined` until `sessionStorage` has been consulted once.
 *
 * Read lazily rather than at import time: this module is imported by a test
 * suite that runs in node with no `window` at all, and a module whose mere
 * import throws is a module that cannot be tested.
 */
let current: WatchedRender | null | undefined;
const listeners = new Set<() => void>();

function parse(raw: string | null): WatchedRender | null {
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== 'object' || value === null) return null;
    const { companionId, name, photoId } = value as Partial<WatchedRender>;
    if (typeof companionId !== 'string' || typeof photoId !== 'string') return null;
    return { companionId, photoId, name: typeof name === 'string' ? name : '' };
  } catch {
    return null;
  }
}

/** The render being watched, or null when nothing is in flight. Never throws. */
export function watchedRender(): WatchedRender | null {
  if (current === undefined) {
    try {
      current = parse(window.sessionStorage.getItem(KEY));
    } catch {
      current = null;
    }
  }
  return current;
}

function announce(): void {
  for (const listener of [...listeners]) listener();
}

/** Start watching an accepted render. Replaces whatever was being watched. */
export function watchRender(render: WatchedRender): void {
  current = render;
  try {
    window.sessionStorage.setItem(KEY, JSON.stringify(render));
  } catch {
    // Storage unavailable: the in-memory slot still carries this page's life.
  }
  announce();
}

/**
 * Stop watching.
 *
 * With a `companionId`, only if that is the one being watched — so a page
 * tidying up after its own companion cannot cancel a render started for
 * somebody else a moment ago.
 */
export function stopWatchingRender(companionId?: string): void {
  const watched = watchedRender();
  if (watched === null) return;
  if (companionId !== undefined && watched.companionId !== companionId) return;
  current = null;
  try {
    window.sessionStorage.removeItem(KEY);
  } catch {
    // Nothing to remove, or nowhere to remove it from.
  }
  announce();
}

/** Subscribe to starts and stops. Returns the unsubscribe. */
export function subscribeRenderWatch(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * The photograph that has just finished, from one poll to the next.
 *
 * The transition `generating` → `ready` is the only thing that can announce a
 * photograph exactly once: a timestamp cannot (every poll would re-announce
 * it) and neither can the arrival of a new row (it arrives `generating`).
 * Shared by her page and by the shell's watcher so the two cannot disagree
 * about what "it landed" means.
 */
export function landedPhoto(
  before: readonly MyAiPhoto[] | null,
  after: readonly MyAiPhoto[],
): MyAiPhoto | null {
  if (before === null) return null;
  const was = new Map(before.map((p) => [p.id, p.status]));
  return after.find((p) => p.status === 'ready' && was.get(p.id) === 'generating') ?? null;
}

/**
 * WHAT HAPPENED WHEN SOMEBODY ASKED FOR A PHOTOGRAPH.
 *
 * A plain result rather than a thrown error, because the two screens that ask
 * for a photograph have to behave differently about it: the invitation sheet
 * stays open and says so, the wardrobe hands it to the page's notice. Both
 * need the two facts — what to say, and whether the useful next step is the
 * Credits store.
 *
 * `message: null` is the third case and it is not a failure: a second tap on a
 * render that is already in flight. Nothing was sent, nothing was charged, and
 * there is nothing to tell anybody — a sheet that answered a double-tap with
 * an error would be reporting its own guard as the customer's mistake.
 */
export type MyAiPhotoAttempt =
  | { ok: true }
  | { ok: false; message: string | null; needsCredits: boolean };

/** The result for a tap that landed on a render already running. */
export const PHOTO_ALREADY_IN_FLIGHT: MyAiPhotoAttempt = {
  ok: false,
  message: null,
  needsCredits: false,
};

/**
 * Is anything on her record still due to change, so the page should keep
 * polling?
 *
 * Three separate things, and the third was missing once, which stalled the
 * offer sheet. Her portrait is downloaded first and `portraitStatus` goes
 * `ready` at that moment. The provider id that lets her be PHOTOGRAPHED is
 * minted afterwards, by the save that follows. In the window between the two
 * she is ready, nothing is generating, and she still cannot be given a
 * photograph -- so a poll that watched only the first two stopped exactly
 * where the one remaining change was still coming.
 *
 * The offer sheet reads `canAddPhotos` to decide whether its button works, so
 * that window was a live offer behind a dead button until the page reloaded.
 *
 * When the provider save fails for good, `canAddPhotos` stays false and this
 * keeps returning true. That is intended: the caller caps its attempts, and a
 * bounded wait is the right answer to a thing that may still arrive.
 */
export function stillSettling(input: {
  portraitStatus?: string | null;
  canAddPhotos?: boolean | null;
  photoStatuses?: readonly string[];
}): boolean {
  if (input.portraitStatus === 'pending') return true;
  if (input.canAddPhotos === false) return true;
  return (input.photoStatuses ?? []).some((s) => s === 'generating');
}
