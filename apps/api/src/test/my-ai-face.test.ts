import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { createDb } from '../db/client.js';
import { userCompanionPhotos, userCompanions } from '../db/schema.js';
import { reseatFace, setProfilePhoto } from '../services/my-ai/my-ai-face.js';
import { toWire } from '../services/my-ai/my-ai-service.js';
import {
  TEST_DATABASE_URL,
  migrateTestDb,
  truncateAll,
  type TestContext,
} from './helpers.js';

/**
 * WHICH PHOTOGRAPH IS HER FACE.
 *
 * Small surface, but every branch here is one where getting it wrong leaves a
 * customer looking at a blank card next to a gallery full of pictures -- the
 * sort of bug that reads as "the app lost my photos".
 *
 * At the SERVICE layer against real Postgres, because the interesting part is
 * what the foreign key does on delete, and a mock would simply agree with
 * whatever this file claimed.
 */

let ctx: TestContext;
let seq = 0;

const q = <T = Record<string, unknown>>(text: string, params: unknown[] = []) =>
  ctx.pool.query<T & import('pg').QueryResultRow>(text, params);

beforeAll(async () => {
  migrateTestDb();
  const { db, pool } = createDb(TEST_DATABASE_URL);
  /*
   * NO FASTIFY APP. This file tests the service, so there is no server to
   * build -- and `destroyTestContext` would close one, so the pool is closed
   * directly rather than pretending an app exists.
   */
  ctx = { app: null as never, db, pool };
});
afterAll(async () => {
  await ctx.pool.end();
});
beforeEach(async () => truncateAll(ctx));

async function user(): Promise<string> {
  seq += 1;
  const { rows } = await q<{ id: string }>(
    `INSERT INTO users (email, password_hash, role) VALUES ($1, 'x', 'user') RETURNING id`,
    [`face-${seq}@test.local`],
  );
  return rows[0]!.id;
}

async function companion(userId: string, withOriginal = true): Promise<string> {
  seq += 1;
  const { rows } = await q<{ id: string }>(
    `INSERT INTO user_companions (user_id, name, age, voice, attributes, status, portrait_status, image_path, provider_character_id)
     VALUES ($1, $2, 24, 'Serena', '{}'::jsonb, 'ready', 'ready', $3, 27956) RETURNING id`,
    [userId, `Face ${seq}`, withOriginal ? `/tmp/original-${seq}.jpg` : null],
  );
  return rows[0]!.id;
}

async function photo(companionId: string, status = 'ready', madeAt?: Date): Promise<string> {
  seq += 1;
  const { rows } = await q<{ id: string }>(
    `INSERT INTO user_companion_photos (companion_id, prompt, style, outfit, status, image_path, created_at)
     VALUES ($1, 'p', 'glam', 'bikini', $2, $3, $4) RETURNING id`,
    [companionId, status, status === 'ready' ? `/tmp/photo-${seq}.jpg` : null, madeAt ?? new Date()],
  );
  return rows[0]!.id;
}

const read = (id: string) =>
  ctx.db.select().from(userCompanions).where(eq(userCompanions.id, id)).then((r) => r[0]!);

describe('choosing her face', () => {
  it('shows a chosen photograph instead of the one she arrived with', async () => {
    const u = await user();
    const c = await companion(u);
    const p = await photo(c);

    expect(toWire(await read(c)).imageUrl).toBe(`/api/my-ai/${c}/image`);
    expect(await setProfilePhoto(ctx.db, u, c, p)).toBe('set');

    const wire = toWire(await read(c));
    expect(wire.imageUrl).toBe(`/api/my-ai/${c}/photos/${p}/image`);
    expect(wire.profilePhotoId).toBe(p);
  });

  it('goes back to the one she arrived with', async () => {
    const u = await user();
    const c = await companion(u);
    const p = await photo(c);
    await setProfilePhoto(ctx.db, u, c, p);

    expect(await setProfilePhoto(ctx.db, u, c, null)).toBe('set');
    const wire = toWire(await read(c));
    expect(wire.profilePhotoId).toBeNull();
    expect(wire.imageUrl).toBe(`/api/my-ai/${c}/image`);
  });

  it('refuses a photograph that is still being drawn', async () => {
    /* It has no picture yet, so making it her face would blank her card. */
    const u = await user();
    const c = await companion(u);
    const p = await photo(c, 'generating');
    expect(await setProfilePhoto(ctx.db, u, c, p)).toBe('not_ready');
    expect((await read(c)).profilePhotoId).toBeNull();
  });

  it('refuses a stranger, and says nothing about whether the photo exists', async () => {
    const owner = await user();
    const stranger = await user();
    const c = await companion(owner);
    const p = await photo(c);

    expect(await setProfilePhoto(ctx.db, stranger, c, p)).toBe('not_found');
    expect((await read(c)).profilePhotoId).toBeNull();
  });

  it("refuses another companion's photograph", async () => {
    const u = await user();
    const hers = await companion(u);
    const his = await companion(u);
    const p = await photo(his);

    /* Same owner, wrong companion: her face cannot be a picture of somebody else. */
    expect(await setProfilePhoto(ctx.db, u, hers, p)).toBe('not_found');
  });

  it('will not go back to an original that is gone', async () => {
    const u = await user();
    const c = await companion(u, false);
    expect(await setProfilePhoto(ctx.db, u, c, null)).toBe('not_found');
  });
});

describe('when a photograph is deleted', () => {
  it('drops her back to the one she arrived with, by the foreign key alone', async () => {
    const u = await user();
    const c = await companion(u);
    const p = await photo(c);
    await setProfilePhoto(ctx.db, u, c, p);

    await ctx.db.delete(userCompanionPhotos).where(eq(userCompanionPhotos.id, p));

    /* No application code ran here: ON DELETE SET NULL did it. */
    const wire = toWire(await read(c));
    expect(wire.profilePhotoId).toBeNull();
    expect(wire.imageUrl).toBe(`/api/my-ai/${c}/image`);
  });

  it('moves her to the newest photograph when the original is gone too', async () => {
    const u = await user();
    const c = await companion(u, false);
    const old = await photo(c, 'ready', new Date(Date.now() - 60_000));
    const newest = await photo(c, 'ready', new Date());
    await setProfilePhoto(ctx.db, u, c, old);

    await ctx.db.delete(userCompanionPhotos).where(eq(userCompanionPhotos.id, old));
    await reseatFace(ctx.db, c);

    expect((await read(c)).profilePhotoId).toBe(newest);
  });

  it('never seats her on one that is still being drawn', async () => {
    const u = await user();
    const c = await companion(u, false);
    const ready = await photo(c, 'ready', new Date(Date.now() - 60_000));
    await photo(c, 'generating', new Date());

    await reseatFace(ctx.db, c);
    expect((await read(c)).profilePhotoId).toBe(ready);
  });

  it('leaves her faceless rather than inventing one, when she truly has none', async () => {
    /*
     * A real state, and already rendered everywhere: it is what she looks
     * like between being created and her first picture landing.
     */
    const u = await user();
    const c = await companion(u, false);
    await reseatFace(ctx.db, c);

    const wire = toWire(await read(c));
    expect(wire.imageUrl).toBeNull();
    expect(wire.profilePhotoId).toBeNull();
  });

  it('leaves a companion who still has a face alone', async () => {
    const u = await user();
    const c = await companion(u);
    const p = await photo(c);
    await setProfilePhoto(ctx.db, u, c, p);

    await reseatFace(ctx.db, c);
    expect((await read(c)).profilePhotoId).toBe(p);
  });
});
