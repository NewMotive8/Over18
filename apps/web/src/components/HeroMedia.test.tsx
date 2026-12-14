import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import HeroMedia, { mediaKeyOf } from './HeroMedia';

describe('HeroMedia', () => {
  it('renders a video-first hero: inline, looping, autoplaying, with a poster', () => {
    const html = renderToStaticMarkup(
      <HeroMedia
        media={{ kind: 'video', src: 'https://cdn.example/luna.mp4', poster: 'https://img/p.png' }}
        alt="Luna"
      />,
    );
    expect(html).toContain('<video');
    expect(html).toContain('src="https://cdn.example/luna.mp4"');
    expect(html).toContain('poster="https://img/p.png"');
    expect(html).toContain('autoplay');
    expect(html).toContain('loop');
    expect(html).toContain('playsinline');
    expect(html).not.toContain('<img');
  });

  it('renders an image hero when the media is an image', () => {
    const html = renderToStaticMarkup(
      <HeroMedia media={{ kind: 'image', src: 'https://img/luna.png' }} alt="Luna" />,
    );
    expect(html).toContain('<img');
    expect(html).toContain('src="https://img/luna.png"');
    expect(html).toContain('alt="Luna"');
    expect(html).not.toContain('<video');
  });

  it('renders an initial-letter placeholder when there is no media', () => {
    const html = renderToStaticMarkup(
      <HeroMedia media={{ kind: 'placeholder', initial: 'L' }} alt="Luna" />,
    );
    expect(html).toContain('>L<');
    expect(html).not.toContain('<img');
    expect(html).not.toContain('<video');
  });
});

/**
 * THE SHIMMER MUST NOT OUTLIVE THE PICTURE.
 *
 * `animate-pulse` cycles opacity between 1 and .5, so a shimmer left on top of
 * a loaded photograph reads exactly as the photograph blinking. That is what
 * was reported from her own page: her face appearing and disappearing,
 * indefinitely, on desktop and phone alike -- but never in a freshly opened
 * browser, which was the clue. A cached picture fires `load` before effects
 * run, so the mount pass of the reset effect set `ready` back to false after
 * `onLoad` had already set it true, and nothing loads a second time to fix it.
 *
 * There is no DOM test stack here on purpose (see vitest.config.ts), so the
 * part that can be proven directly is the key derivation, and the two guards
 * that keep the component honest are pinned by reading the source.
 */
describe('the loading shimmer', () => {
  it('treats a rebuilt object for the same picture as the same picture', () => {
    // Every caller builds this literal fresh on each render. Comparing objects
    // would say "changed" for ever and reset the load state of a still image.
    const a = mediaKeyOf({ kind: 'image', src: '/api/my-ai/abc/image' });
    const b = mediaKeyOf({ kind: 'image', src: '/api/my-ai/abc/image' });
    expect(a).toBe(b);
  });

  it('tells two different pictures apart', () => {
    expect(mediaKeyOf({ kind: 'image', src: '/a.jpg' })).not.toBe(
      mediaKeyOf({ kind: 'image', src: '/b.jpg' }),
    );
    expect(mediaKeyOf({ kind: 'image', src: '/a.jpg' })).not.toBe(
      mediaKeyOf({ kind: 'video', src: '/a.jpg' }),
    );
  });

  it('never resets what it has not seen change', () => {
    const source = readFileSync(new URL('./HeroMedia.tsx', import.meta.url), 'utf8');
    /*
     * The mount pass is the bug. If this guard goes, the reset runs on mount
     * again and every cached hero starts pulsing over a visible photograph.
     */
    expect(source).toContain('if (settledKey.current === mediaKey) return;');
  });

  it('asks the picture whether it already loaded', () => {
    const source = readFileSync(new URL('./HeroMedia.tsx', import.meta.url), 'utf8');
    // A picture already in cache fires no load event for us to hear.
    expect(source).toContain('if (el?.complete) setReady(true);');
  });
});
