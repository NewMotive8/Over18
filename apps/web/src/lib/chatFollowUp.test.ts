import { describe, expect, it } from 'vitest';
import type { ChatMessage } from '@over18/shared';
import { callJustFinished, mergeFetchedMessages } from './chatFollowUp';

const msg = (id: string, sender: 'user' | 'character' = 'character'): ChatMessage => ({
  id,
  sender,
  content: id,
  createdAt: '2026-12-14T10:00:00.000Z',
});

describe('callJustFinished', () => {
  it('fires once, on the edge into a finished call', () => {
    expect(callJustFinished('active', 'ended')).toBe(true);
    expect(callJustFinished('connecting', 'error')).toBe(true);
  });

  it('does not fire again while the finished call stays on screen', () => {
    // The summary card keeps the phase at `ended` across renders. Without the
    // edge check the poll would restart itself for as long as it was open.
    expect(callJustFinished('ended', 'ended')).toBe(false);
    expect(callJustFinished('error', 'error')).toBe(false);
  });

  it('ignores every phase that is not an ending', () => {
    for (const phase of ['idle', 'permission', 'connecting', 'active', 'ending']) {
      expect(callJustFinished('idle', phase)).toBe(false);
    }
  });
});

describe('mergeFetchedMessages', () => {
  it('adds what the screen has not seen', () => {
    const merged = mergeFetchedMessages([msg('a')], [msg('a'), msg('b')]);
    expect(merged.map((m) => m.id)).toEqual(['a', 'b']);
  });

  it('keeps a message sent while the poll was in flight, and keeps it last', () => {
    // His message was written after the history the poll read. Appending the
    // fetched rows wholesale would put her older message after his newer one.
    const onScreen = [msg('a'), msg('mine', 'user')];
    const fromServer = [msg('a'), msg('hers')];
    expect(mergeFetchedMessages(onScreen, fromServer).map((m) => m.id)).toEqual([
      'a',
      'mine',
      'hers',
    ]);
  });

  it('returns the same array when there is nothing new, so React does not re-render', () => {
    const current = [msg('a')];
    expect(mergeFetchedMessages(current, [msg('a')])).toBe(current);
  });

  it('does not swallow a repeat of something she already said', () => {
    // She is perfectly capable of sending the same short line twice; a merge
    // that matched on content would drop the second one.
    const merged = mergeFetchedMessages([msg('one')], [msg('one'), { ...msg('two'), content: 'one' }]);
    expect(merged).toHaveLength(2);
  });
});
