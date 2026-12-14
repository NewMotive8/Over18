import { describe, expect, it } from 'vitest';
import { TILE_WIDTH, tileSrc } from './media';

/**
 * A GRID MUST NOT ASK FOR THE FULL-RESOLUTION ORIGINAL.
 *
 * 720x1280 decodes to 3.5 MB of bitmap however small the tile is. Android
 * Chrome evicts decoded bitmaps under memory pressure and re-decodes them,
 * which showed as her face blinking on a phone and nothing at all on a laptop.
 */

describe('tileSrc', () => {
  it('asks for a tile-sized copy of a companion portrait', () => {
    expect(tileSrc('/api/my-ai/abc/image')).toContain(`?w=${TILE_WIDTH}`);
  });

  it('asks for a tile-sized copy of a gallery photograph', () => {
    expect(tileSrc('/api/my-ai/abc/photos/def/image')).toContain(`?w=${TILE_WIDTH}`);
  });

  it('leaves alone anything the API will not resize', () => {
    /*
     * `?w=` is understood by the two owner-scoped My AI image routes and
     * nowhere else. Adding it elsewhere is ignored at best, and at worst
     * splits a cache entry for no benefit.
     */
    // Returned untouched: nothing here is an API path to be absolutised.
    for (const url of [
      'https://cdn.example.com/her.jpg',
      'data:image/png;base64,iVBORw0KGgo=',
      'blob:https://example.com/9e3f',
      '/assets/placeholder.svg',
    ]) {
      expect(tileSrc(url)).toBe(url);
    }

    /*
     * An API path IS absolutised -- that is `absoluteMediaUrl`'s job and the
     * reason the tile uses it at all. What matters here is that a route which
     * does not understand `?w=` is never given one.
     */
    expect(tileSrc('/api/media/assets/123/file')).not.toContain('w=');
    expect(tileSrc('/api/media/assets/123/file')).toContain('/api/media/assets/123/file');
  });

  it('does not double up a parameter on a path that already has a query', () => {
    // Would produce `...image?v=2?w=360`, which is not a URL.
    expect(tileSrc('/api/my-ai/abc/image?v=2')).not.toContain('w=360');
  });

  it('has nothing to show for nothing', () => {
    expect(tileSrc(null)).toBeUndefined();
    expect(tileSrc(undefined)).toBeUndefined();
    expect(tileSrc('   ')).toBeUndefined();
  });
});
