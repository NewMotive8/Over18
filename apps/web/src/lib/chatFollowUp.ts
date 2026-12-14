import type { ChatMessage } from '@over18/shared';

/**
 * PICKING UP WHAT SHE SAID WHILE THE CALL WAS CLOSING.
 *
 * Her message after a call that did not happen is written by the server, after
 * the socket is already gone -- it is a model round trip that nobody is
 * waiting on. So the chat screen the customer lands back on has history that
 * was correct when it loaded and is now one message short, and nothing on the
 * page would ever ask again: the list is fetched once on mount.
 *
 * Hence a short poll, and only after a call. Not a permanent one: a chat that
 * re-fetches for ever to catch a message that usually is not coming is a
 * battery cost paid by everybody for the few seconds it matters.
 */

/** Every phase that means the call is over, however it ended. */
const FINISHED_PHASES = new Set(['ended', 'error']);

/**
 * Is this the moment a call stopped?
 *
 * Takes both phases so the answer is an EDGE and not a state: `ended` stays
 * `ended` while the summary card sits on screen, and a poll started on every
 * render of that card would restart itself for as long as it was open.
 */
export function callJustFinished(previous: string | undefined, next: string): boolean {
  return FINISHED_PHASES.has(next) && previous !== next;
}

/**
 * Adds messages the screen has not seen, keeping what is already there.
 *
 * BY ID, and appended in server order. Matching on id rather than content
 * because she is perfectly capable of sending the same short line twice, and a
 * content check would silently swallow the second one.
 *
 * Anything already on screen wins: a message the customer sent while the poll
 * was in flight must not be reordered behind history that was read before it.
 */
export function mergeFetchedMessages(
  current: readonly ChatMessage[],
  fetched: readonly ChatMessage[],
): ChatMessage[] {
  const known = new Set(current.map((m) => m.id));
  const added = fetched.filter((m) => !known.has(m.id));
  return added.length === 0 ? (current as ChatMessage[]) : [...current, ...added];
}

/** How often to look, and for how long, after a call ends. */
export const FOLLOW_UP_POLL_MS = 3_000;
export const FOLLOW_UP_POLL_ATTEMPTS = 6;
