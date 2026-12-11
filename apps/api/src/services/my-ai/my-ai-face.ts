import { and, desc, eq, isNotNull } from 'drizzle-orm';
import type { Db } from '../../db/client.js';
import { userCompanionPhotos, userCompanions } from '../../db/schema.js';

/**
 * ── WHICH PHOTOGRAPH IS HER FACE ────────────────────────────────────────────
 *
 * A companion shows one picture: on her card, in chat, at the top of her own
 * page. Until the wardrobe existed there was no choice to make -- it was the
 * one she arrived with. Now her owner has eight outfits and a gallery, and the
 * photograph they want on her card is often not the first one.
 *
 * `profile_photo_id` carries it, and NULL means "the one she arrived with" --
 * an absence rather than a special id, so every companion that already exists
 * reads correctly with no backfill.
 *
 * NONE OF THIS TOUCHES WHO SHE IS. Later photographs are rendered from the
 * provider's own character (`provider_character_id`); our copy of any file is
 * a copy. Choosing a different face, or deleting a picture, changes what is
 * shown and nothing about what the next render looks like.
 */

export type FaceOutcome = 'set' | 'not_found' | 'not_ready';

/**
 * Show this photograph on her card, or -- with `null` -- go back to the one
 * she arrived with.
 *
 * Ownership is proved by the companion lookup, never by the photo id: an id
 * alone says nothing about who may use it. 'not_found' covers "no such
 * photo", "not that companion's" and "not yours" alike, because telling them
 * apart would tell a stranger which ids exist.
 */
export async function setProfilePhoto(
  db: Db,
  userId: string,
  companionId: string,
  photoId: string | null,
): Promise<FaceOutcome> {
  const [companion] = await db
    .select({ id: userCompanions.id, imagePath: userCompanions.imagePath })
    .from(userCompanions)
    .where(and(eq(userCompanions.id, companionId), eq(userCompanions.userId, userId)));
  if (!companion) return 'not_found';

  if (photoId === null) {
    /*
     * Going back to the original is only possible if there is one to go back
     * to. Refused rather than silently leaving her blank: the client should
     * not be able to empty her card by asking for a picture that is gone.
     */
    if (!companion.imagePath) return 'not_found';
    await db
      .update(userCompanions)
      .set({ profilePhotoId: null, updatedAt: new Date() })
      .where(eq(userCompanions.id, companionId));
    return 'set';
  }

  const [photo] = await db
    .select({ id: userCompanionPhotos.id, status: userCompanionPhotos.status, imagePath: userCompanionPhotos.imagePath })
    .from(userCompanionPhotos)
    .where(and(eq(userCompanionPhotos.id, photoId), eq(userCompanionPhotos.companionId, companionId)));
  if (!photo) return 'not_found';

  /* One still being drawn, or one that failed, has no picture to be. */
  if (photo.status !== 'ready' || !photo.imagePath) return 'not_ready';

  await db
    .update(userCompanions)
    .set({ profilePhotoId: photoId, updatedAt: new Date() })
    .where(eq(userCompanions.id, companionId));
  return 'set';
}

/**
 * Put her face back on something real after a picture is deleted.
 *
 * The foreign key is ON DELETE SET NULL, so deleting the CHOSEN photograph
 * already drops her back to the one she arrived with -- the right answer
 * whenever that one is still there. This handles the case the constraint
 * cannot see: the original was deleted too, so NULL means no face at all
 * while she may still have a gallery full of photographs. Then she moves to
 * whichever is newest.
 *
 * Ending with no face is allowed and left alone when she genuinely has
 * nothing: that is the same state as a companion whose first picture has not
 * landed yet, and every screen already renders it.
 *
 * Called AFTER the delete, so the deleted row is gone and cannot be chosen.
 */
export async function reseatFace(db: Db, companionId: string): Promise<void> {
  const [companion] = await db
    .select({ profilePhotoId: userCompanions.profilePhotoId, imagePath: userCompanions.imagePath })
    .from(userCompanions)
    .where(eq(userCompanions.id, companionId));
  if (!companion) return;

  /* Still has a face: a chosen photograph, or the original. */
  if (companion.profilePhotoId !== null) return;
  if (companion.imagePath) return;

  const next = await newestReadyPhoto(db, companionId);
  if (next === null) return;

  await db
    .update(userCompanions)
    .set({ profilePhotoId: next, updatedAt: new Date() })
    .where(eq(userCompanions.id, companionId));
}

/** Her newest finished photograph. */
async function newestReadyPhoto(db: Db, companionId: string): Promise<string | null> {
  const [row] = await db
    .select({ id: userCompanionPhotos.id })
    .from(userCompanionPhotos)
    .where(
      and(
        eq(userCompanionPhotos.companionId, companionId),
        eq(userCompanionPhotos.status, 'ready'),
        isNotNull(userCompanionPhotos.imagePath),
      ),
    )
    .orderBy(desc(userCompanionPhotos.createdAt))
    .limit(1);
  return row?.id ?? null;
}
