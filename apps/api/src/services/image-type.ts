/**
 * What a picture actually is, read from its first bytes.
 *
 * ── WHY GUESSING FROM THE NAME WAS NOT GOOD ENOUGH ──────────────────────────
 *
 * Every My AI portrait on staging is a PNG stored with a `.jpg` extension and
 * served with `Content-Type: image/jpeg`, because the route hard-coded that
 * type and the provider's download named the file. Measured, all four sampled:
 * the bytes begin `89 50 4E 47`.
 *
 * Browsers sniff images and render them anyway, so nothing looked broken --
 * which is precisely why it survived. But a declared type that contradicts the
 * bytes is a lie every cache, proxy and future reader inherits, and anything
 * that trusts the header over the content (a thumbnailer, a converter, an
 * upload validator) gets it wrong in a way that is tedious to trace back here.
 *
 * ── ONLY THE FORMATS THIS APP SERVES ────────────────────────────────────────
 *
 * Deliberately not a general file-type library. These four are what the
 * providers return and what we encode, and an unknown picture falls back to
 * the caller's own default rather than to `application/octet-stream`, which
 * some browsers will offer to download instead of drawing.
 */

import { open } from 'node:fs/promises';

export type ImageContentType = 'image/jpeg' | 'image/png' | 'image/webp' | 'image/gif';

/** Enough bytes for every signature below, read once. */
const SNIFF_BYTES = 16;

/**
 * The content type for these bytes, or null when they match nothing known.
 *
 * Takes a buffer rather than a path so the decision is testable without a
 * filesystem, and so a caller that already has the head of a file need not
 * read it twice.
 */
export function sniffImageType(head: Buffer): ImageContentType | null {
  if (head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    head.length >= 8 &&
    head[0] === 0x89 &&
    head[1] === 0x50 &&
    head[2] === 0x4e &&
    head[3] === 0x47 &&
    head[4] === 0x0d &&
    head[5] === 0x0a &&
    head[6] === 0x1a &&
    head[7] === 0x0a
  ) {
    return 'image/png';
  }
  // RIFF....WEBP — the size field sits between the two tags and is ignored.
  if (
    head.length >= 12 &&
    head.subarray(0, 4).toString('latin1') === 'RIFF' &&
    head.subarray(8, 12).toString('latin1') === 'WEBP'
  ) {
    return 'image/webp';
  }
  if (head.length >= 6 && head.subarray(0, 6).toString('latin1').match(/^GIF8[79]a$/)) {
    return 'image/gif';
  }
  return null;
}

/**
 * The content type of a file on disk, or `fallback` if it cannot be read or
 * is not a picture this app knows.
 *
 * Never throws: a picture whose type cannot be established should still be
 * served under the caller's best guess, exactly as it was before this existed.
 */
export async function imageContentType(
  path: string,
  fallback: ImageContentType = 'image/jpeg',
): Promise<ImageContentType> {
  let handle;
  try {
    handle = await open(path, 'r');
    const buf = Buffer.alloc(SNIFF_BYTES);
    const { bytesRead } = await handle.read(buf, 0, SNIFF_BYTES, 0);
    return sniffImageType(buf.subarray(0, bytesRead)) ?? fallback;
  } catch {
    return fallback;
  } finally {
    await handle?.close().catch(() => {});
  }
}
