/*
 * WHICH PHOTOGRAPH IS THE ONE PEOPLE SEE.
 *
 * Until the wardrobe existed a companion had exactly one picture -- the one
 * she arrived with, at `image_path` -- so there was no choice to make. Now her
 * owner has eight outfits and a gallery, and the photograph they want on her
 * card is often not the first one.
 *
 * NULL means "the one she arrived with", an absence rather than a special id,
 * so every companion that already exists reads correctly with no backfill.
 *
 * ON DELETE SET NULL is the whole safety story: deleting the chosen
 * photograph drops her straight back to the original instead of leaving her
 * pointing at a row that is gone. The one case the constraint cannot cover --
 * the original was deleted too, so NULL would mean no face at all -- is
 * handled in `my-ai-face.ts`, which moves her onto whatever is newest.
 *
 * Her identity is NOT at stake here. Later photographs are rendered from the
 * provider's own character (`provider_character_id`), not from our copy of
 * the file, so deleting a picture of her changes what is shown and nothing
 * about who she is.
 */
ALTER TABLE "user_companions"
  ADD COLUMN "profile_photo_id" uuid REFERENCES "user_companion_photos"("id") ON DELETE SET NULL;

/* Her face is looked up for every card in the list. */
CREATE INDEX "user_companions_profile_photo_idx"
  ON "user_companions" ("profile_photo_id")
  WHERE "profile_photo_id" IS NOT NULL;
