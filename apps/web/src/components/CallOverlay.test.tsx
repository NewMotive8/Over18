import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import CallOverlay, { CallButton, formatRemaining, statusLine } from './CallOverlay';
import { IDLE_CALL_STATE, type CallState } from '../lib/voiceCall';
import type { HeroMedia } from '../lib/media';

/**
 * What a person sees during a call.
 *
 * Static rendering, as every other component test in this repo does: the web
 * test environment is `node` with no DOM, so these assert the markup each state
 * produces rather than clicking through it. That is enough because the overlay
 * is a pure function of one state object -- all the behaviour lives in
 * `createCallController`, which has its own tests.
 */

const state = (over: Partial<CallState> = {}): CallState => ({ ...IDLE_CALL_STATE, ...over });
const render = (over: Partial<CallState> = {}) =>
  renderToStaticMarkup(
    <CallOverlay
      state={state(over)}
      characterName="Luna"
      onStart={() => {}}
      onHangUp={() => {}}
      onClose={() => {}}
    />,
  );

describe('the overlay appears only once a call starts', () => {
  it('renders nothing at all while idle', () => {
    expect(render()).toBe('');
  });

  it.each(['permission', 'connecting', 'active', 'ending', 'ended', 'error'] as const)(
    'renders a dialog in %s',
    (phase) => {
      const html = render({ phase });
      expect(html).toContain('role="dialog"');
      expect(html).toContain('Luna');
    },
  );
});

describe('each phase says what is happening', () => {
  it.each([
    ['permission', 'Allow microphone access'],
    ['connecting', 'Calling Luna'],
    ['ending', 'Ending the call'],
    ['ended', 'Call ended'],
    ['error', 'Call failed'],
  ] as const)('%s reads as "%s"', (phase, text) => {
    expect(render({ phase })).toContain(text);
  });

  it('distinguishes who is speaking while active', () => {
    expect(statusLine(state({ phase: 'active', answered: true, characterSpeaking: true }), 'Luna')).toBe(
      'Luna is speaking…',
    );
    expect(statusLine(state({ phase: 'active', answered: true, userSpeaking: true }), 'Luna')).toBe('Listening…');
    expect(statusLine(state({ phase: 'active', answered: true }), 'Luna')).toBe('Connected');
  });

  it('announces status changes to a screen reader', () => {
    expect(render({ phase: 'connecting' })).toContain('aria-live="polite"');
  });
});

describe('the time left', () => {
  it('is shown as minutes and seconds, not raw seconds', () => {
    expect(formatRemaining(780)).toBe('13:00');
    expect(formatRemaining(61)).toBe('1:01');
    expect(formatRemaining(9)).toBe('0:09');
    // Never a negative clock, whatever the arithmetic produces.
    expect(formatRemaining(-5)).toBe('0:00');
  });

  it('appears while active and not before', () => {
    expect(render({ phase: 'active', answered: true, secondsRemaining: 780 })).toContain('13:00 left');
    expect(render({ phase: 'connecting', secondsRemaining: 780 })).not.toContain('left');
  });
});

describe('errors are shown in our own words', () => {
  it('renders the message as an alert', () => {
    const html = render({
      phase: 'error',
      message: 'Your browser blocked microphone access. Allow it in the address bar, then try again.',
    });
    expect(html).toContain('role="alert"');
    expect(html).toContain('blocked microphone access');
  });

  it('shows no alert when there is nothing wrong', () => {
    expect(render({ phase: 'active' })).not.toContain('role="alert"');
  });
});

describe('the controls match the phase', () => {
  it.each(['permission', 'connecting', 'active'] as const)('offers End call in %s', (phase) => {
    const html = render({ phase });
    expect(html).toContain('End call');
    expect(html).not.toContain('Call again');
  });

  it.each(['ended', 'error'] as const)('offers Call again and Close in %s', (phase) => {
    const html = render({ phase });
    expect(html).toContain('Call again');
    expect(html).toContain('Close');
    expect(html).not.toContain('End call');
  });
});

describe('the call screen: her portrait, full screen, and one red button', () => {
  const withImage = (over: Partial<CallState> = {}) =>
    renderToStaticMarkup(
      <CallOverlay
        state={state(over)}
        characterName="Luna"
        media={{ kind: 'image', src: 'https://api.example/media/luna.png' }}
        onStart={() => {}}
        onHangUp={() => {}}
        onClose={() => {}}
      />,
    );
  const withMedia = (media: HeroMedia) =>
    renderToStaticMarkup(
      <CallOverlay state={state({ phase: 'active' })} characterName="Luna" media={media} onStart={() => {}} onHangUp={() => {}} onClose={() => {}} />,
    );

  it('fills the screen with her portrait, anchored at the top so her face stays in frame', () => {
    const html = withImage({ phase: 'active' });
    expect(html).toMatch(/<img[^>]*src="https:\/\/api\.example\/media\/luna\.png"[^>]*class="[^"]*inset-0[^"]*h-full[^"]*w-full[^"]*object-cover[^"]*object-top/);
  });

  it('her own clip fills the screen, MUTED and looping: her voice comes from the call, never the clip', () => {
    const html = withMedia({ kind: 'video', src: 'https://api.example/api/media/assets/a/file' });
    expect(html).toMatch(/<video[^>]*src="https:\/\/api\.example\/api\/media\/assets\/a\/file"/);
    expect(html).toMatch(/<video[^>]*muted=""/);
    expect(html).toMatch(/<video[^>]*loop=""/);
    expect(html).toMatch(/<video[^>]*playsInline=""|<video[^>]*playsinline=""/);
    expect(html).toMatch(/<video[^>]*class="[^"]*object-cover[^"]*object-top/);
  });

  it('with no clip and no portrait: her initial, never an empty black screen', () => {
    const html = withMedia({ kind: 'placeholder', initial: 'L' });
    expect(html).toMatch(/data-testid="call-portrait"[^>]*>L</);
  });

  it('name, status and time stay over the visual, with the legibility gradient', () => {
    const html = renderToStaticMarkup(
      <CallOverlay
        state={state({ phase: 'active', answered: true, secondsRemaining: 754 })}
        characterName="Kim"
        media={{ kind: 'video', src: 'https://api.example/v.mp4' }}
        onStart={() => {}}
        onHangUp={() => {}}
        onClose={() => {}}
      />,
    );
    expect(html).toContain('>Kim</h2>');
    expect(html).toContain('Connected');
    expect(html).toContain('12:34 left');
    expect(html).toContain('from-black/60');
  });

  it('without a portrait: a dark screen, never a broken image', () => {
    expect(render({ phase: 'active' })).not.toContain('<img');
  });

  it.each(['permission', 'connecting', 'active'] as const)('%s: the red round End call button is the ONLY control', (phase) => {
    const html = withImage({ phase });
    expect(html.match(/<button/g)).toHaveLength(1);
    expect(html).toMatch(/<button[^>]*aria-label="End call"[^>]*class="[^"]*rounded-full[^"]*bg-red-600/);
  });

  it('the conversation is heard, not printed: no transcript on the screen', () => {
    const html = withImage({
      phase: 'active',
      transcript: [
        { speaker: 'user', text: 'hello there' },
        { speaker: 'character', text: 'hello yourself' },
      ],
    });
    expect(html).not.toContain('hello there');
    expect(html).not.toContain('hello yourself');
    expect(html).not.toContain('<ul');
  });

  it('who is speaking is still said, in the status line', () => {
    expect(withImage({ phase: 'active', answered: true, characterSpeaking: true })).toContain('Luna is speaking…');
  });
});

describe('the call button', () => {
  const button = (over: Partial<CallState> = {}) =>
    renderToStaticMarkup(
      <CallButton state={state(over)} characterName="Luna" onStart={() => {}} />,
    );

  /**
   * Asserted on the ATTRIBUTE, not the substring. The class list contains
   * `disabled:cursor-not-allowed`, so a bare `toContain('disabled')` passes
   * whether or not the button is actually disabled -- which is how the first
   * version of these three tests managed to be green and meaningless.
   */
  it('invites a call when idle', () => {
    const html = button();
    expect(html).toContain('aria-label="Call Luna"');
    expect(html).not.toContain('disabled=""');
    expect(html).toContain('<span>Call</span>');
  });

  /**
   * Disabled during a call as well as guarded in the controller. The controller
   * is what makes a double-click safe; this is what stops the button looking
   * pressable when it would do nothing.
   */
  it.each(['permission', 'connecting', 'active', 'ending'] as const)('is disabled in %s', (phase) => {
    const html = button({ phase });
    expect(html).toContain('disabled=""');
    expect(html).toContain('On a call');
  });

  it.each(['ended', 'error'] as const)('is available again after %s', (phase) => {
    expect(button({ phase })).not.toContain('disabled=""');
  });
});

/**
 * THE CTA IS AN INVITATION, NOT A FOOTNOTE.
 *
 * Reported from staging: the Call option on the chat screen was too small and
 * not prominent enough. It was a 45x29 hairline outline with no icon, sitting
 * beside a filled gold Credits pill twice its width -- the shape this app uses
 * for a secondary setting.
 *
 * There is no layout in the node test environment, so these pin the markup that
 * makes the difference: filled rather than outlined, a phone on it, and a
 * thumb-sized target. A future restyle may change the colours; what must not
 * come back is a small quiet button.
 */
describe('the Call CTA is the invitation on this screen', () => {
  const cta = (over: Partial<CallState> = {}) =>
    renderToStaticMarkup(
      <CallButton state={state(over)} characterName="Luna" onStart={() => {}} />,
    );
  const idle = cta();

  it('is filled in the same green the overlay uses for Call again', () => {
    expect(idle).toContain('bg-gradient-to-br from-emerald-500 to-emerald-600');
    expect(idle).not.toContain('border border-zinc-700');
    // ONE VERB, ONE COLOUR. The overlay's `Call again` is emerald, so the
    // header CTA that starts the same call must not be a different hue.
    expect(render({ phase: 'ended' })).toContain('bg-emerald-500');
    expect(idle).not.toContain('rose');
  });

  it('carries the phone, so it reads as a call before it is read at all', () => {
    expect(idle).toContain('<svg');
    expect(idle).toContain('aria-hidden="true"');
  });

  it('is a thumb-sized target, not the old 29px pill', () => {
    expect(idle).toContain('h-11');
    expect(idle).not.toContain('py-1.5');
    expect(idle).not.toContain('text-xs');
  });

  /** Still one control, still named for her, whatever it now looks like. */
  it('says who is being called, for anyone who cannot see it', () => {
    expect(idle).toContain('aria-label="Call Luna"');
    expect(idle.match(/<button/g) ?? []).toHaveLength(1);
  });

  /**
   * The busy label is the same button, so a call in progress never changes the
   * width of the header or moves anything next to it.
   */
  it('keeps its shape while a call is running', () => {
    const running = cta({ phase: 'active' });
    expect(running).toContain('h-11');
    expect(running).toContain('<span>On a call</span>');
  });
});

describe('like a phone: "Calling…" until she picks up', () => {
  it('active but not yet answered still reads "Calling Luna…", with no timer yet', () => {
    expect(statusLine(state({ phase: 'active', answered: false }), 'Luna')).toBe('Calling Luna…');
    const html = render({ phase: 'active', answered: false, secondsRemaining: 780 });
    expect(html).toContain('Calling Luna…');
    expect(html).not.toContain('Connected');
    expect(html).not.toContain('13:00 left');
  });

  it('End call is there the whole time, answered or not', () => {
    expect(render({ phase: 'active', answered: false })).toContain('aria-label="End call"');
  });

  it('once she picks up: "Connected" and the time left', () => {
    const html = render({ phase: 'active', answered: true, secondsRemaining: 780 });
    expect(html).toContain('Connected');
    expect(html).toContain('13:00 left');
  });
});

/* ------------------------------------------------------------------ *
 * Not enough Credits — a state of its own
 * ------------------------------------------------------------------ */

describe('being short of Credits is not a failed call', () => {
  const credits = (over: Partial<CallState> = {}) =>
    renderToStaticMarkup(
      <MemoryRouter>
        <CallOverlay
          state={state({ phase: 'insufficient_credits', creditsRequired: 1, ...over })}
          characterName="Luna"
          onStart={() => {}}
          onHangUp={() => {}}
          onClose={() => {}}
        />
      </MemoryRouter>,
    );

  /**
   * THE WHOLE POINT OF THE PHASE. "Call failed" and "try again in a moment"
   * are both untrue here: nothing failed, and trying again changes nothing
   * until they have Credits.
   */
  it('never says the call failed, and never says to try again', () => {
    const html = credits();
    expect(html).not.toContain('Call failed');
    expect(html).not.toMatch(/try again/i);
    expect(html).not.toContain('ended unexpectedly');
  });

  it('says what is needed, with the number the server gave', () => {
    expect(credits()).toContain('You need 1 Credit to start a call.');
  });

  it('pluralises a price above one', () => {
    expect(credits({ creditsRequired: 3 })).toContain('You need 3 Credits to start a call.');
  });

  /** A price the server did not state is not invented here. */
  it('says Credits without a number when the price is unknown', () => {
    const html = credits({ creditsRequired: null });
    expect(html).toContain('You need Credits to start a call.');
    expect(html).not.toMatch(/You need \d/);
  });

  it('offers Get Credits, pointing at the Credits Store', () => {
    const html = credits();
    expect(html).toContain('Get Credits');
    expect(html).toContain('href="/credits"');
  });

  it('does not offer Call again, which would do nothing', () => {
    expect(credits()).not.toContain('Call again');
  });

  it('shows the state rather than the live call screen', () => {
    const html = credits();
    expect(html).toContain('call-insufficient-credits');
    expect(html).toContain('Not enough Credits');
    // Never the live controls: there is no call to end.
    expect(html).not.toContain('End call');
  });

  /** Nothing is in flight, so the button is pressable again straight away. */
  it('leaves the call button available', () => {
    const html = renderToStaticMarkup(
      <CallButton
        state={state({ phase: 'insufficient_credits' })}
        characterName="Luna"
        onStart={() => {}}
      />,
    );
    // The ATTRIBUTE, not the substring: the class list carries Tailwind's
    // `disabled:` variants whatever the state.
    expect(html).not.toContain('disabled=""');
    expect(html).toContain('<span>Call</span>');
    expect(html).not.toContain('On a call');
  });

  it('is headed as a Credits problem, not a fault', () => {
    expect(statusLine(state({ phase: 'insufficient_credits' }), 'Luna')).toBe('Not enough Credits');
  });
});
