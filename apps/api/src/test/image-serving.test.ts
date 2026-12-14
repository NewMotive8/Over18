import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { imageContentType, sniffImageType } from '../services/image-type.js';
import {
  THUMBNAIL_WIDTHS,
  requestedWidth,
  thumbnailFor,
  thumbnailPathFor,
} from '../services/image-thumbnail-service.js';

/**
 * SERVING A PICTURE AS WHAT IT IS, AT THE SIZE IT IS WANTED.
 *
 * Both halves of the mobile-only blinking: every My AI portrait is a PNG that
 * was announced as JPEG, and a 720x1280 original was being handed to a tile
 * about 180px wide.
 */

const PNG_HEAD = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG_HEAD = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);
const GIF_HEAD = Buffer.from('GIF89a', 'latin1');

function webpHead(): Buffer {
  const b = Buffer.alloc(12);
  b.write('RIFF', 0, 'latin1');
  b.writeUInt32LE(1234, 4);
  b.write('WEBP', 8, 'latin1');
  return b;
}

describe('what a picture actually is', () => {
  it('reads the format from the bytes, not the extension', () => {
    expect(sniffImageType(PNG_HEAD)).toBe('image/png');
    expect(sniffImageType(JPEG_HEAD)).toBe('image/jpeg');
    expect(sniffImageType(webpHead())).toBe('image/webp');
    expect(sniffImageType(GIF_HEAD)).toBe('image/gif');
  });

  it('admits when it does not know, rather than guessing', () => {
    expect(sniffImageType(Buffer.from('not a picture at all'))).toBeNull();
    expect(sniffImageType(Buffer.alloc(0))).toBeNull();
    // Truncated PNG signature: close is not a match.
    expect(sniffImageType(PNG_HEAD.subarray(0, 4))).toBeNull();
  });

  it('calls a PNG a PNG even when it is named .jpg', async () => {
    /*
     * The exact production state. Every portrait sampled on staging was a PNG
     * on a `.jpg` path, served as `image/jpeg` because the route said so.
     */
    const dir = await mkdtemp(join(tmpdir(), 'o18-img-'));
    try {
      const liar = join(dir, 'portrait.jpg');
      await writeFile(liar, Buffer.concat([PNG_HEAD, Buffer.alloc(64)]));
      expect(await imageContentType(liar)).toBe('image/png');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('falls back rather than throwing on a file it cannot read', async () => {
    // A picture whose type cannot be established must still be served.
    expect(await imageContentType(join(tmpdir(), 'o18-does-not-exist-9e3f.jpg'))).toBe(
      'image/jpeg',
    );
  });
});

describe('tile-sized copies', () => {
  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'o18-thumb-'));
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  /** A stub encoder: no image library, no real pixels, counted calls. */
  const encoder = (bytes = Buffer.from('fake-webp-bytes')) => {
    const calls: number[] = [];
    return {
      calls,
      deps: {
        encode: async (_source: string, width: number) => {
          calls.push(width);
          return bytes;
        },
      },
    };
  };

  async function original(): Promise<string> {
    const p = join(root, 'portrait.jpg');
    await writeFile(p, Buffer.concat([PNG_HEAD, Buffer.alloc(2048)]));
    return p;
  }

  it('only serves widths it was built for', () => {
    for (const w of THUMBNAIL_WIDTHS) expect(requestedWidth(String(w))).toBe(w);
  });

  it('refuses a width nobody allowlisted', () => {
    /*
     * An arbitrary number here is an arbitrary number of files on the volume
     * and an arbitrary amount of encoding, both reachable by counting upwards.
     */
    for (const bad of ['361', '4000', '0', '-360', '36.5', 'big', '', '360px']) {
      expect(requestedWidth(bad)).toBeNull();
    }
    expect(requestedWidth(undefined)).toBeNull();
    expect(requestedWidth(360)).toBeNull(); // a number, not the string a query gives
  });

  it('makes the copy once and reuses it', async () => {
    const src = await original();
    const { calls, deps } = encoder();

    const first = await thumbnailFor(src, 360, root, deps);
    const second = await thumbnailFor(src, 360, root, deps);

    expect(first).toBe(thumbnailPathFor(src, 360));
    expect(second).toBe(first);
    expect(calls).toEqual([360]); // not twice
  });

  it('leaves the original exactly as it was', async () => {
    const src = await original();
    const before = await readFile(src);
    await thumbnailFor(src, 360, root, encoder().deps);

    expect(await readFile(src)).toEqual(before);
    expect(existsSync(src)).toBe(true);
  });

  it('keeps each width apart', async () => {
    const src = await original();
    const { calls, deps } = encoder();
    await thumbnailFor(src, 360, root, deps);
    await thumbnailFor(src, 720, root, deps);

    expect(calls).toEqual([360, 720]);
    expect(thumbnailPathFor(src, 360)).not.toBe(thumbnailPathFor(src, 720));
  });

  it('survives two requests for the same new picture at once', async () => {
    // The grid asks for every tile together, so this is the ordinary case.
    const src = await original();
    const { deps } = encoder();

    const all = await Promise.all([
      thumbnailFor(src, 360, root, deps),
      thumbnailFor(src, 360, root, deps),
      thumbnailFor(src, 360, root, deps),
    ]);

    expect(new Set(all).size).toBe(1);
    expect((await stat(all[0]!)).size).toBeGreaterThan(0);
  });

  it('serves the original instead of failing when encoding breaks', async () => {
    const src = await original();
    const result = await thumbnailFor(src, 360, root, {
      encode: async () => {
        throw new Error('no encoder today');
      },
    });

    expect(result).toBeNull(); // null means "caller, send the original"
    expect(existsSync(thumbnailPathFor(src, 360))).toBe(false);
  });

  it('leaves no temp file behind when encoding breaks', async () => {
    const { readdir } = await import('node:fs/promises');
    const src = await original();
    await thumbnailFor(src, 360, root, {
      encode: async () => {
        throw new Error('no encoder today');
      },
    });

    expect((await readdir(root)).filter((f) => f.startsWith('.tmp-'))).toEqual([]);
  });

  it('treats an empty encode as a failure, not as a picture', async () => {
    const src = await original();
    const result = await thumbnailFor(src, 360, root, { encode: async () => Buffer.alloc(0) });
    expect(result).toBeNull();
  });

  it('re-encodes over a zero-length leftover rather than serving it', async () => {
    // What a process killed between create and write leaves behind.
    const src = await original();
    await writeFile(thumbnailPathFor(src, 360), Buffer.alloc(0));
    const { calls, deps } = encoder();

    const result = await thumbnailFor(src, 360, root, deps);

    expect(result).toBe(thumbnailPathFor(src, 360));
    expect(calls).toEqual([360]);
    expect((await stat(result!)).size).toBeGreaterThan(0);
  });

  it('refuses to write a derivative outside the storage root', async () => {
    /*
     * Checked on the derivative's own path. A caller handing in a path from
     * somewhere else must be refused here, not trusted because the original it
     * names happened to be fine.
     */
    const outside = await mkdtemp(join(tmpdir(), 'o18-elsewhere-'));
    try {
      const src = join(outside, 'portrait.jpg');
      await writeFile(src, Buffer.concat([PNG_HEAD, Buffer.alloc(32)]));
      const { calls, deps } = encoder();

      expect(await thumbnailFor(src, 360, root, deps)).toBeNull();
      expect(calls).toEqual([]); // refused before spending any encoding
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });

  it('works for a picture in a subdirectory of the root', async () => {
    const sub = join(root, 'my-ai');
    await mkdir(sub, { recursive: true });
    const src = join(sub, 'her.jpg');
    await writeFile(src, Buffer.concat([PNG_HEAD, Buffer.alloc(32)]));

    expect(await thumbnailFor(src, 360, root, encoder().deps)).toBe(thumbnailPathFor(src, 360));
  });
});
