/**
 * Tile-sized copies of pictures that are far too big to be tiles.
 *
 * ── WHY THIS EXISTS ─────────────────────────────────────────────────────────
 *
 * The provider returns a companion's portrait as a 720x1280 PNG of about a
 * megabyte. The My AI grid draws that in a tile roughly 180px wide. A browser
 * does not care how small the box is: it decodes the whole picture, and
 * 720 x 1280 x 4 bytes is 3.5 MB of bitmap per companion, held for as long as
 * the tile is on screen.
 *
 * Desktop absorbs that. Android Chrome does not -- it discards decoded bitmaps
 * when it wants the memory back and decodes them again on demand, and PNG is
 * slow to decode. Reported from a real phone: the portraits blink, her face
 * appearing and disappearing indefinitely, on a grid that is perfectly still
 * on a laptop.
 *
 * A 360px WebP is a twentieth of the pixels and a fraction of the bytes, which
 * takes the grid below the pressure that starts the cycle.
 *
 * ── THE ORIGINAL IS NEVER TOUCHED ───────────────────────────────────────────
 *
 * Same model as the optimised-video derivatives: a derivative is a NEW file
 * beside the original with a NEW name, and this module only ever adds. Nothing
 * is moved, rewritten or deleted, so there is no state to restore if a
 * derivative is bad -- deleting it is a complete undo.
 *
 * Written to a temp name and renamed, because rename is atomic within a
 * directory: a crash mid-encode leaves a file nothing looks at, never a
 * half-written picture sitting at the name the server serves.
 *
 * ── IT NEVER FAILS A REQUEST ────────────────────────────────────────────────
 *
 * Every failure path returns null and the caller serves the original. A
 * thumbnail is an optimisation; a missing one is slower, not broken, and a
 * picture that 500s because its thumbnail could not be encoded would be a far
 * worse bug than the one this fixes.
 */

import { randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { rename, stat, unlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import sharp from 'sharp';
import { isInsideStorageRoot } from './message-media-service.js';

/**
 * The widths a caller may ask for.
 *
 * AN ALLOWLIST, NOT A NUMBER FROM THE QUERY STRING. An arbitrary width is an
 * arbitrary number of files on the volume and an arbitrary amount of encoding,
 * both of which a stranger could ask for by counting upwards.
 */
export const THUMBNAIL_WIDTHS = [360, 720] as const;
export type ThumbnailWidth = (typeof THUMBNAIL_WIDTHS)[number];

export function isThumbnailWidth(n: number): n is ThumbnailWidth {
  return (THUMBNAIL_WIDTHS as readonly number[]).includes(n);
}

/** Parses `?w=` into a width this module will serve, or null for the original. */
export function requestedWidth(raw: unknown): ThumbnailWidth | null {
  if (typeof raw !== 'string' || raw.trim() === '') return null;
  const n = Number(raw);
  return Number.isInteger(n) && isThumbnailWidth(n) ? n : null;
}

/** Where a derivative lives: beside its original, named for its width. */
export function thumbnailPathFor(original: string, width: ThumbnailWidth): string {
  return `${original}.w${width}.webp`;
}

export interface ThumbnailDeps {
  /** Seam for the encoder, so tests need no image library and no real bytes. */
  encode: (source: string, width: number) => Promise<Buffer>;
}

export const DEFAULT_THUMBNAIL_DEPS: ThumbnailDeps = {
  encode: (source, width) =>
    sharp(source)
      /*
       * `withoutEnlargement`, so a picture already smaller than the tile is
       * copied rather than blown up -- upscaling spends bytes to lose detail.
       */
      .resize({ width, withoutEnlargement: true })
      /*
       * WebP at 78: visually indistinguishable at tile size, and a third of
       * the bytes of a JPEG that looks the same. Every browser that can run
       * this app has supported it for years.
       */
      .webp({ quality: 78 })
      .toBuffer(),
};

/**
 * The tile-sized copy of `original`, making it first if it is not there yet.
 *
 * Returns null when the caller should serve the original instead -- which is
 * every failure, by design.
 */
export async function thumbnailFor(
  original: string,
  width: ThumbnailWidth,
  storageRoot: string,
  deps: ThumbnailDeps = DEFAULT_THUMBNAIL_DEPS,
  log?: { warn: (o: object, m: string) => void },
): Promise<string | null> {
  const target = thumbnailPathFor(original, width);

  /*
   * Checked on the DERIVATIVE's own path, not inferred from the original's.
   * They share a directory today; a future caller that passes something odd
   * should be refused here rather than trusted because its neighbour was fine.
   */
  if (!isInsideStorageRoot(storageRoot, target)) return null;

  try {
    const existing = await stat(target);
    // A zero-length file is a previous run that died between create and write.
    // Treat it as absent and encode over it rather than serving nothing.
    if (existing.size > 0) return target;
  } catch {
    // Not there yet, which is the ordinary case exactly once per picture.
  }

  let temp: string | null = null;
  try {
    const bytes = await deps.encode(original, width);
    if (bytes.length === 0) return null;

    /*
     * A UNIQUE temp name per attempt. Two requests for the same new picture
     * arrive together all the time -- the grid asks for every tile at once --
     * and a shared temp name would have them writing over each other's bytes
     * before either renamed. With one name each, both encode the same input to
     * the same output and the second rename simply replaces an identical file.
     */
    temp = join(dirname(target), `.tmp-${randomBytes(8).toString('hex')}.webp`);
    const { writeFile } = await import('node:fs/promises');
    await writeFile(temp, bytes);
    await rename(temp, target);
    temp = null;
    return target;
  } catch (error) {
    log?.warn(
      { width, err: String(error) },
      'thumbnail: could not make one; serving the original',
    );
    if (temp !== null) {
      // Leaving a temp file behind would accumulate on a failing volume.
      await unlink(temp).catch(() => {});
    }
    return null;
  }
}

/** Opens a file for streaming. Separate so a route need not import `node:fs`. */
export function openForStreaming(path: string): ReturnType<typeof createReadStream> {
  return createReadStream(path);
}
