import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * WHAT A MIGRATION FILE MAY CONTAIN, AS TEXT.
 *
 * A migration is sent to whatever server it finds, with whatever client
 * encoding that server was initialised with. A Postgres cluster created on a
 * Windows machine -- which is what the local test database is -- runs
 * WIN1252, and a statement containing a character WIN1252 cannot represent is
 * refused outright:
 *
 *   character with byte sequence 0xe2 0x94 0x80 in encoding "UTF8"
 *   has no equivalent in encoding "WIN1252"
 *
 * 0xe2 0x94 0x80 is U+2500, the box-drawing line this codebase's comment
 * banners are made of. They are welcome in TypeScript, which is only ever
 * read; in SQL they are a migration that cannot run, and the failure arrives
 * as an exit code with no message attached. This is cheaper to find here.
 *
 * Em-dashes and curly quotes are allowed because WIN1252 has them and because
 * migrations already in the database use them -- and an applied migration must
 * not be edited: `__drizzle_migrations` records a hash of it.
 */
const DIR = fileURLToPath(new URL('../../drizzle', import.meta.url));

/** Characters above ASCII that WIN1252 can represent, and we actually use. */
const ALLOWED = new Set(['\u2014', '\u2013', '\u2018', '\u2019', '\u201c', '\u201d', '\u2026']);

describe('every migration is text any server can accept', () => {
  const files = readdirSync(DIR).filter((name) => name.endsWith('.sql'));

  it('finds the migrations at all, so an empty pass is not a pass', () => {
    expect(files.length).toBeGreaterThan(60);
  });

  for (const name of files) {
    it(`has no character a WIN1252 client would refuse, in ${name}`, () => {
      const sql = readFileSync(join(DIR, name), 'utf8');
      const offending = [...new Set([...sql].filter((c) => c.charCodeAt(0) > 127))].filter(
        (c) => !ALLOWED.has(c),
      );
      expect(
        offending.map((c) => `U+${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}`),
      ).toEqual([]);
    });
  }
});

/**
 * The journal is what `drizzle-kit migrate` reads; a file nobody lists is a
 * file nobody runs, and a listed file that does not exist stops the deploy.
 */
describe('the journal and the directory agree', () => {
  const journal = JSON.parse(readFileSync(join(DIR, 'meta/_journal.json'), 'utf8')) as {
    entries: { idx: number; tag: string }[];
  };
  const files = new Set(readdirSync(DIR).filter((n) => n.endsWith('.sql')));

  it('lists every migration exactly once, in order, with no gaps', () => {
    const idx = journal.entries.map((e) => e.idx);
    expect(idx).toEqual([...idx].sort((a, b) => a - b));
    expect(new Set(idx).size).toBe(idx.length);
    expect(idx[idx.length - 1]! - idx[0]!).toBe(idx.length - 1);
  });

  it('names a file that exists, for every entry', () => {
    for (const entry of journal.entries) expect(files.has(`${entry.tag}.sql`)).toBe(true);
  });

  it('leaves no migration unlisted, which would silently never run', () => {
    const listed = new Set(journal.entries.map((e) => `${e.tag}.sql`));
    expect([...files].filter((f) => !listed.has(f))).toEqual([]);
  });
});
