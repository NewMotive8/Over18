import { and, desc, eq, sql } from 'drizzle-orm';
import type { MyAiCompanion, MyAiDraft } from '@over18/shared';
import type { Db, Queryable } from '../../db/client.js';
import { userCompanions, type UserCompanionRow } from '../../db/schema.js';
import type { CommerceEnv, MyAiEnv } from '../../env.js';
import { downloadImage, removeImage } from './media.js';
import { chargeCompanionCreation } from './my-ai-charging.js';
import { grantFrom, offerEligible, readMyAiEconomy } from './my-ai-economy.js';
import { generationLockKey, photoPathsFor } from './my-ai-photos.js';
import { toOhPayload, type OhCharacterPayload } from './oh-mapping.js';
import {
  generateCharacter,
  getCharacterStatus,
  saveCharacter,
  OhRequestError,
  type OhStatus,
} from './oh-client.js';

/**
 * My AI — creating, owning and reading back a user's companions.
 *
 * ── OWNERSHIP IS NOT OPTIONAL ───────────────────────────────────────────────
 *
 * Every read below takes a `userId` and puts it in the WHERE clause. There is
 * no "get by id" that omits it, because the first time one exists someone
 * calls it from a route and a companion becomes readable by its id alone.
 * Reading somebody else's and reading one that does not exist give the same
 * answer: null, which the routes turn into the same 404.
 */

/** Minutes a generation may take before we stop waiting and call it failed. */
const POLL_TIMEOUT_MS = 4 * 60 * 1000;
/*
 * Tightened from 4s, then from 2.5s. This interval is now ON the headline
 * number — a companion becomes usable the moment this loop notices she is
 * drawn, so on average half of it is added to the only wait the user sees.
 * A status GET is cheap next to the render it watches; a second of her life
 * is not.
 */
const POLL_INTERVAL_MS = 1_500;
/**
 * The provider states that mean she has been drawn.
 *
 * `saving` and `saved` count: those are OhAPI's own bookkeeping after the
 * drawing is finished, and a generation that raced past `ready` between two
 * polls must not be mistaken for one still in progress.
 */
export const RENDERED_STATUSES: readonly OhStatus[] = ['ready', 'saving', 'saved'];
export const isRendered = (status: OhStatus): boolean => RENDERED_STATUSES.includes(status);


/**
 * Her row as a client sees it.
 *
 * `now` is passed in rather than read here so that one response cannot judge
 * two companions against two different instants — and so a test can place
 * itself either side of an expiry without waiting for it.
 */
export function toWire(
  row: UserCompanionRow,
  now: Date = new Date(),
  photoCredits: number | null = null,
): MyAiCompanion {
  return {
    id: row.id,
    name: row.name,
    age: row.age,
    status: row.status,
    /*
     * Her picture's progress, separately from hers. The client polls on this,
     * because `status` now reaches 'ready' about a minute before the
     * photograph does.
     */
    portraitStatus: row.portraitStatus,
    /*
     * An OWNER-SCOPED route, not a storage key and not the provider's URL.
     * Deliberately not the public `/api/media/assets/:id/file` the lobby uses,
     * which serves anyone who asks — correct for published content, wrong for
     * something one person made for themselves.
     */
    /*
     * WHICH picture, in one place:
     *   - a wardrobe photograph her owner chose, if there is one;
     *   - otherwise the one she arrived with;
     *   - otherwise nothing, which is a real state every caller already
     *     renders: it is what she looks like before her first render lands.
     */
    imageUrl: row.profilePhotoId
      ? `/api/my-ai/${row.id}/photos/${row.profilePhotoId}/image`
      : row.imagePath
        ? `/api/my-ai/${row.id}/image`
        : null,
    /** Which photograph that is, so the gallery can badge it. Null = the original. */
    profilePhotoId: row.profilePhotoId ?? null,
    /*
     * HER PICTURE ARRIVES BEFORE SHE CAN BE GIVEN ANOTHER ONE.
     *
     * The provider's image endpoint takes the numeric id a SAVE mints, and
     * nothing else — handed her guid it answers `404 Character <guid> not
     * found`. The save finishes a dozen-odd seconds after her portrait is
     * downloaded and shown, so for that window she is complete on screen and
     * cannot yet be photographed. The client needs to know which, or the
     * "dress her up" prompt offers a button certain to fail.
     */
    canAddPhotos: row.providerCharacterId !== null,
    /*
     * ── HER WELCOME OFFER, IF IT IS STILL WORTH SOMETHING ───────────────────
     *
     * Withheld the moment it runs out or expires, so the client's only rule is
     * "an offer means a countdown". The checks are done against `now` rather
     * than left to the browser because this value decides whether a button
     * appears that charges a promotional price: a device with a slow clock
     * must not be able to show it for an extra hour.
     *
     * A claim that is later handed back (a render that failed) puts one back
     * on the count without moving the expiry, so the offer simply reappears
     * here with less time on it — which is the promise that a failure costs
     * nothing and earns nothing.
     *
     * The PRICE comes from her own row too. An operator who raises the
     * promotional price tomorrow has not raised it for her.
     */
    offer:
      row.offerExpiresAt !== null &&
      row.offerPhotosRemaining !== null &&
      row.offerCreditCost !== null &&
      row.offerPhotosRemaining > 0 &&
      row.offerExpiresAt.getTime() > now.getTime()
        ? {
            expiresAt: row.offerExpiresAt.toISOString(),
            /*
             * Null for a grant made before the column existed. Those rows are
             * real offers whose length was never recorded, and inventing one
             * from the expiry is the inference this column replaced -- so the
             * UI is told nothing rather than told a guess. Its countdown comes
             * from `expiresAt`, which every grant has.
             */
            durationMinutes: row.offerDurationMinutes,
            photosRemaining: row.offerPhotosRemaining,
            creditCost: row.offerCreditCost,
          }
        : null,
    /*
     * Filled in by the caller, which is the only place that has read the live
     * ruleset. Null here so a companion built outside a request -- in a test,
     * or by the generator -- never claims a price it did not look up.
     */
    photoCredits: photoCredits,
    createdAt: row.createdAt.toISOString(),
  };
}

export function listCompanions(db: Queryable, userId: string): Promise<UserCompanionRow[]> {
  return db
    .select()
    .from(userCompanions)
    .where(eq(userCompanions.userId, userId))
    .orderBy(desc(userCompanions.createdAt));
}

/** Null for "not yours" and for "does not exist" alike. */
export async function getCompanion(
  db: Db,
  userId: string,
  id: string,
): Promise<UserCompanionRow | null> {
  const [row] = await db
    .select()
    .from(userCompanions)
    .where(and(eq(userCompanions.id, id), eq(userCompanions.userId, userId)))
    .limit(1);
  return row ?? null;
}

/**
 * Record her, then start rendering in the background.
 *
 * The row exists BEFORE the provider is called. If the call fails, the user
 * has a companion marked `failed` with a reason, instead of a button that did
 * nothing — and if the process dies mid-generation we know she was in flight
 * rather than losing her entirely.
 */
export async function createCompanion(
  db: Queryable,
  userId: string,
  draft: MyAiDraft,
): Promise<UserCompanionRow> {
  const {
    name, age, voice,
    ethnicity, hairColour, hairStyle, eyeColour,
    figure, breasts, butt, personality, relationship, job, interests,
  } = draft;

  const [row] = await db
    .insert(userCompanions)
    .values({
      userId,
      name: name.trim(),
      age,
      voice,
      attributes: {
        ethnicity, hairColour, hairStyle, eyeColour,
        figure, breasts, butt, personality, relationship, job, interests,
      },
      status: 'generating',
    })
    .returning();

  return row;
}

/**
 * Delete one of her owner's companions, and her picture with her.
 *
 * Owner-scoped like every other operation here, and it answers false for
 * "not yours" and "does not exist" alike, which the route turns into the same
 * 404. Her row goes and her bytes go: a deleted companion that leaves a
 * portrait on the volume is a picture the user believes they removed.
 */
export async function deleteCompanion(
  db: Db,
  userId: string,
  id: string,
  storageDir: string,
): Promise<boolean> {
  const row = await getCompanion(db, userId, id);
  if (!row) return false;

  /*
   * HER PHOTOGRAPHS' FILES ARE COLLECTED BEFORE THE ROW GOES.
   *
   * The foreign key cascades, so deleting her removes those rows for us — and
   * with them any record of where their files are. Read the paths first or
   * the pictures stay on the volume for ever, referenced by nothing, which is
   * the one outcome a delete must not produce.
   */
  const photoFiles = await photoPathsFor(db, id);

  const deleted = await db
    .delete(userCompanions)
    .where(and(eq(userCompanions.id, id), eq(userCompanions.userId, userId)))
    .returning({ id: userCompanions.id });
  if (deleted.length === 0) return false;

  if (row.imagePath) await removeImage(row.imagePath, storageDir);
  for (const path of photoFiles) await removeImage(path, storageDir);
  return true;
}

interface GenerationDeps {
  db: Db;
  env: MyAiEnv;
  /**
   * Needed only to read the free-photo window when she becomes usable. The
   * generation itself charges nothing: creation is settled in the route,
   * before any provider work, so a render that fails cannot have taken money
   * for a companion who never arrived.
   */
  commerce: Pick<CommerceEnv, 'enabled'>;
  /** MEDIA_STORAGE_DIR. Her portrait lands under `<dir>/my-ai/`. */
  storageDir: string;
  log: { info: (o: object, m: string) => void; warn: (o: object, m: string) => void; error: (o: object, m: string) => void };
  /** Injectable so tests do not sit through four minutes of polling. */
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

/**
 * She could not be drawn at all.
 *
 * `portraitStatus` goes with her: a companion who never existed has no
 * photograph on the way, and leaving it 'pending' would have the client poll
 * for one until the tab is closed.
 */
const fail = async (db: Db, id: string, message: string) => {
  await db
    .update(userCompanions)
    .set({
      status: 'failed',
      portraitStatus: 'failed',
      errorMessage: message,
      updatedAt: new Date(),
    })
    .where(eq(userCompanions.id, id));
};

/**
 * Drive one generation to completion. Never throws — a background job that
 * rejects takes the reason with it; this one always lands the row in a
 * terminal state the owner can see.
 */
export async function runGeneration(deps: GenerationDeps, companionId: string): Promise<void> {
  const { db, env, log } = deps;
  const sleep = deps.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const now = deps.now ?? (() => Date.now());

  const startedAt = now();
  const since = () => Math.round((now() - startedAt) / 1000);

  /*
   * Whether she has already been handed to her owner.
   *
   * Everything after the flip to `ready` — the provider save, the opening
   * photograph — concerns her PICTURE, not her. Once this is true a thrown
   * error must never mark her failed: she is on her owner's list and may be
   * mid-conversation, and "she could not be created" about a companion you
   * are talking to is simply a lie.
   */
  let isUsable = false;

  try {
    const [row] = await db
      .select()
      .from(userCompanions)
      .where(eq(userCompanions.id, companionId))
      .limit(1);
    if (!row) return;

    const payload = toOhPayload({ name: row.name, age: row.age, attributes: row.attributes });
    const started = await startGeneration(env, payload, log, companionId);

    await db
      .update(userCompanions)
      .set({ providerCharacterGuid: started.characterGuid, updatedAt: new Date() })
      .where(eq(userCompanions.id, companionId));

    /*
     * WAIT UNTIL SHE IS DRAWN, which is a question only the status endpoint
     * answers. The 202 that accepts the job reports a status too, and it is
     * the status of a job that has not started — treating it as "done" is how
     * the first companion ever created failed 1.3 seconds in.
     *
     * Her reference image is NOT collected here. It exists, and it is naked
     * every time whatever we send; the picture this product shows is asked
     * for in words further down.
     */
    let status = started.status;

    const deadline = now() + POLL_TIMEOUT_MS;
    while (!isRendered(status) && now() < deadline) {
      await sleep(POLL_INTERVAL_MS);
      const polled = await getCharacterStatus(env, started.characterGuid);
      status = polled.status;
      if (status === 'failed') {
        log.warn({ companionId, providerStatus: status, providerDetail: polled.errorMessage }, 'my-ai generation failed at the provider');
        await fail(db, companionId, 'She could not be created. Nothing was charged.');
        return;
      }
    }

    if (!isRendered(status)) {
      log.warn({ companionId, providerStatus: status }, 'my-ai generation timed out');
      await fail(db, companionId, 'She took too long to create. Please try again.');
      return;
    }

    /*
     * ── HER REFERENCE IMAGE IS HER PICTURE, AND IT IS NUDE ──────────────────
     *
     * A deliberate product decision, taken knowingly after the alternative
     * was built and measured.
     *
     * This image is the ONLY one the character request produces, and it is
     * naked every time whatever we send: `additionalDescription` is traits (a
     * piercing, freckles, a tattoo) and `contentLevel` is a ceiling on what
     * she will engage with, not an instruction about what to draw. Both were
     * tried; three companions arrived nude.
     *
     * Dressing her therefore costs a SECOND render, and that render takes 53
     * seconds that no provider parameter can shorten. For a while creation
     * paid it automatically so that no card was ever nude. It is not paid
     * automatically any more: using this image means a companion is complete,
     * picture and all, in 15-20 seconds instead of 85, for one render instead
     * of two.
     *
     * What replaces the automatic photograph is a CHOICE — her owner is asked
     * what to dress her in, and that is the paid render. See
     * `outfitPhotoPrompt`.
     */

    /*
     * ── SHE IS FINISHED HERE, AND THIS IS THE WHOLE POINT ───────────────────
     *
     * `ready` the moment she is DRAWN — not when her photograph arrives.
     *
     * Creation used to mean three serial provider jobs, and it was measured on
     * staging four times over: drawn in 15-19s, saved in a further 17s, and
     * then a 53-second second render for her opening photograph. Eighty-odd
     * seconds, of which she spent sixty-five already existing.
     *
     * None of what makes her usable is waiting on those two. Her conversation
     * is built from her own attributes and runs through our own model, so she
     * can be talked to the instant she is drawn; the save exists ONLY to mint
     * the provider id her photograph needs, and the photograph is a picture of
     * somebody who is already there.
     *
     * The 53 seconds cannot be shortened — there is no quality, step or model
     * parameter on the provider's image endpoint, `imageModel` is accepted
     * unvalidated, and resolution makes no difference (52s at 1080x1920, 53s
     * at 720x1280). So the wait is not removed, it is moved OFF the thing the
     * user is waiting for. She arrives in under half a minute and her
     * photograph develops behind her.
     */
    log.info({ companionId, afterSeconds: since() }, 'my-ai: character drawn');

    /*
     * THE URL CAME FROM THE 202, NOT FROM THE POLL — and this is the trap
     * that broke the first live creation. The accepting response already
     * names the image, but the file behind it 404s for the first ~11 seconds
     * because it has not been drawn yet; the status endpoint says when it HAS
     * been drawn but carries no `images` key at all. So readiness comes from
     * the loop above and the address comes from the 202, and neither alone is
     * enough. `downloadImage` still retries 404/403, because the bytes land a
     * moment behind the status.
     */
    const referenceUrl = started.images?.nsfw_image ?? null;
    let imagePath: string | null = null;
    if (referenceUrl) {
      try {
        imagePath = await downloadImage(referenceUrl, deps.storageDir, 'my-ai', companionId, sleep);
      } catch (cause) {
        log.warn({ companionId, providerDetail: String(cause) }, 'my-ai: reference download failed');
      }
    } else {
      log.warn({ companionId }, 'my-ai: the provider named no reference image');
    }

    /*
     * ── HER FREE WARDROBE PHOTO STARTS COUNTING FROM HERE ───────────────────
     *
     * From THIS instant, not from the moment the row was inserted: the offer
     * was specified as running from successful creation, and a window that
     * opened when the request arrived would quietly spend its first twenty
     * seconds on a companion who did not exist yet. On a slow provider day
     * that is a measurable slice of the offer.
     *
     * Written in the same statement that makes her usable, so there is no
     * instant where she is on the list without the offer she is owed. All five
     * columns together or none at all, which the row's own check constraint
     * enforces: no offer is read as no offer rather than guessed at -- see
     * `my-ai-economy.ts`.
     *
     * CAPTURED, NOT REFERENCED. The terms are copied onto her here, so an
     * operator editing the offer afterwards changes what the next companion
     * gets and nothing about her.
     */
    const economy = await readMyAiEconomy(db, deps.commerce);
    const eligible =
      economy.welcome.ok && (await offerEligible(db, row.userId, economy.welcome.terms.eligibility));
    const grant = eligible ? grantFrom(economy, new Date()) : null;
    const [usable] = await db
      .update(userCompanions)
      .set({
        status: 'ready',
        imagePath,
        portraitStatus: imagePath ? ('ready' as const) : ('failed' as const),
        offerKey: grant?.offerKey ?? null,
        offerRulesetVersion: grant?.rulesetVersion ?? null,
        offerExpiresAt: grant?.expiresAt ?? null,
        offerDurationMinutes: grant?.durationMinutes ?? null,
        offerPhotosRemaining: grant?.photosRemaining ?? null,
        offerCreditCost: grant?.creditCost ?? null,
        errorMessage: null,
        updatedAt: new Date(),
      })
      .where(eq(userCompanions.id, companionId))
      .returning();
    if (!usable) {
      // She was deleted mid-generation; the bytes just written belong to
      // nobody, and nothing will ever reference them again.
      if (imagePath) await removeImage(imagePath, deps.storageDir);
      log.info({ companionId }, 'my-ai companion was deleted while being created');
      return;
    }
    isUsable = true;
    log.info(
      { companionId, withPhoto: imagePath !== null, afterSeconds: since() },
      'my-ai companion ready',
    );

    /*
     * SAVE HER AT THE PROVIDER, which is what mints the numeric id. A
     * generated-but-unsaved character has `characterId: null`, and that id is
     * how the image endpoint addresses a character — so until she is saved
     * there can be no photograph of her at all, which now includes the first
     * one. Verified both ways on staging: unsaved reports null, and the image
     * endpoint answers `404 Character <guid> not found` when handed the guid,
     * so this step cannot be skipped or run alongside the photograph.
     *
     * It happens automatically rather than behind a "Confirm" button, because
     * saving costs nothing and cannot be done twice ("already saved" is a
     * 400), and a companion who is finished but unsaved could never be
     * photographed again.
     *
     * A FAILURE HERE COSTS HER NOTHING SHE ALREADY HAS. She is `ready`, her
     * picture is downloaded and her owner can talk to her — what is lost is
     * the ABILITY TO BE PHOTOGRAPHED, now and for good, because the id the
     * image endpoint needs is minted here or nowhere.
     *
     * So `portrait_status` is deliberately left alone: she has a portrait.
     * `providerCharacterId` stays null, which is what `canAddPhotos` reports
     * to the client, and the outfit prompt simply never offers itself.
     */
    await saveCharacter(env, started.characterGuid);
    const characterId = await awaitSavedId(deps, started.characterGuid);
    if (characterId === null) {
      log.warn({ companionId }, 'my-ai: provider save did not report an id in time; she cannot be photographed');
      return;
    }

    const [withId] = await db
      .update(userCompanions)
      .set({ providerCharacterId: characterId, updatedAt: new Date() })
      .where(eq(userCompanions.id, companionId))
      .returning();
    if (!withId) {
      log.info({ companionId }, 'my-ai companion was deleted while being created');
      return;
    }

    /*
     * ── HER OPENING PHOTOGRAPH ──────────────────────────────────────────────
     *
     * Automatic, and never a choice in the flow: a bikini and somewhere
     * bright. This is the request that takes a description of a picture, and
     * therefore the only one that can promise she is dressed.
     *
     * It is a second generation, and it costs. That is the price of a card
     * that is not pornographic by default, and there is no cheaper mechanism
     * at this provider.
     */
    /*
     * ── AND THAT IS THE END OF CREATION ─────────────────────────────────────
     *
     * No photograph is commissioned here any more. One used to be — a bikini
     * and somewhere bright, automatic, so that no card was ever nude — and it
     * cost 53 seconds and a second render on every companion ever made.
     *
     * Her owner is asked instead. What they pick is the render, it is theirs,
     * and the time it takes is spent on something they chose rather than on a
     * default they were waiting out. The save above is what makes it
     * possible: it mints the only id the provider's image endpoint accepts.
     *
     * `withId` is read for nothing else now, so the log line is where the
     * work ends.
     */
    log.info(
      { companionId, providerCharacterId: withId.providerCharacterId, afterSeconds: since() },
      'my-ai: character saved; she can be photographed',
    );
  } catch (cause) {
    // Provider text goes to the log; the owner gets something plain.
    log.error(
      { companionId, isUsable, providerDetail: cause instanceof OhRequestError ? cause.providerDetail : String(cause) },
      'my-ai generation errored',
    );

    /*
     * SHE IS ALREADY HERS, so nothing is undone. The provider save throws
     * from after the handover — she is `ready`, her picture is downloaded and
     * she may be mid-conversation — and marking that companion "could not be
     * created" would be both wrong and destructive.
     *
     * What the failure actually costs is `providerCharacterId`, so she cannot
     * be given further photographs. That is reported by `canAddPhotos` rather
     * than written anywhere: the absence of the id IS the fact.
     */
    if (isUsable) return;

    await fail(
      db,
      companionId,
      cause instanceof OhRequestError ? cause.message : 'She could not be created. Please try again.',
    ).catch(() => {});
  }
}

/** How long to wait for a save to land before giving up on the id for now. */
const SAVE_TIMEOUT_MS = 60_000;
const SAVE_INTERVAL_MS = 2_000;

/**
 * Wait for the save to finish and report the id it minted.
 *
 * `save` answers 202 and finishes behind the request, exactly like generate,
 * so the id is not in its response — it appears on the status endpoint when
 * the status reaches `saved`.
 *
 * Returns null rather than throwing on a timeout. By this point she is
 * already complete and visible to her owner; not having the provider id is a
 * missing future capability, not a failed creation.
 */
async function awaitSavedId(deps: GenerationDeps, guid: string): Promise<number | null> {
  const sleep = deps.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const now = deps.now ?? (() => Date.now());
  const deadline = now() + SAVE_TIMEOUT_MS;

  while (now() < deadline) {
    await sleep(SAVE_INTERVAL_MS);
    const polled = await getCharacterStatus(deps.env, guid);
    if (polled.characterId !== null) return polled.characterId;
    if (polled.status === 'failed') return null;
  }
  return null;
}

/**
 * Start the generation, and survive the one 400 that is worth a second try.
 *
 * `additionalDescription` is the only free text in the payload — everything
 * else is a value from a fixed vocabulary — and OhAPI moderates it, answering
 * `400 {"message":"Additional details blocked by moderation"}`. Rather than
 * lose a companion the user has just spent five steps building, it goes again
 * without that field: she arrives without the outfit phrase, and for five of
 * eight hairstyles without the prose describing her hair. A smaller loss than
 * nothing at all, and the second attempt costs nothing because a refused
 * request was never a generation.
 *
 * ONLY on moderation. A 400 for a missing field or an under-21 date of birth
 * means precisely the same thing the second time.
 */
async function startGeneration(
  env: MyAiEnv,
  payload: OhCharacterPayload,
  log: GenerationDeps['log'],
  companionId: string,
) {
  try {
    return await generateCharacter(env, payload);
  } catch (cause) {
    const moderated =
      cause instanceof OhRequestError &&
      cause.status === 400 &&
      /moderat/i.test(cause.providerDetail);
    if (!moderated || payload.additionalDescription === undefined) throw cause;

    log.warn({ companionId }, 'my-ai: provider moderation refused the free text; retrying without it');
    const { additionalDescription: _dropped, ...withoutFreeText } = payload;
    return generateCharacter(env, withoutFreeText);
  }
}

/**
 * Delete her ORIGINAL portrait, leaving her in place.
 *
 * She survives it. The provider keeps its own copy of her reference image —
 * this is a copy on our volume — so further photographs of her still work.
 * The gallery simply falls back to whatever else she has, and a companion
 * with nothing left shows the empty state rather than disappearing.
 */
export async function deletePortrait(
  db: Db,
  userId: string,
  id: string,
  storageDir: string,
): Promise<boolean> {
  const row = await getCompanion(db, userId, id);
  if (!row?.imagePath) return false;

  const cleared = await db
    .update(userCompanions)
    .set({ imagePath: null, updatedAt: new Date() })
    .where(and(eq(userCompanions.id, id), eq(userCompanions.userId, userId)))
    .returning({ id: userCompanions.id });
  if (cleared.length === 0) return false;

  await removeImage(row.imagePath, storageDir);
  return true;
}

/**
 * ── STARTING A COMPANION: ONE AT A TIME, ATOMICALLY ─────────────────────────
 *
 * The same defect the photograph path had, and the same fix. Reading the
 * outstanding count and then inserting is two statements, and two requests
 * arriving together both read zero and both insert -- so the brake that exists
 * because each render costs real money at the provider could be walked past by
 * anybody with two tabs.
 *
 * The lock is the SAME key the photograph path takes, so "this customer is
 * starting a generation" means one thing across both. A companion and a
 * photograph still count separately -- they are separate counters, and a
 * customer waiting on her portrait is not thereby barred from nothing -- but
 * the two requests cannot interleave while deciding.
 *
 * Creation is not deduplicated by a request key. A photograph is one
 * intention repeated; a companion is a form submission the wizard holds until
 * it is answered, and the one-at-a-time guard already stops a second one.
 */
export async function startCompanion(
  db: Db,
  commerce: Pick<CommerceEnv, 'enabled'>,
  input: { userId: string; requestId?: string | null; draft: MyAiDraft; chargeable: boolean },
): Promise<
  | { kind: 'started'; companion: UserCompanionRow }
  | { kind: 'refused'; status: number; error: string; message: string }
> {
  return db.transaction(async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${generationLockKey(input.userId)}, 0))`,
    );

    const mine = await listCompanions(tx, input.userId);
    if (mine.some((row) => row.status === 'generating')) {
      return {
        kind: 'refused',
        status: 409,
        error: 'already_generating',
        message: 'One of your companions is still being created. Give her a moment.',
      };
    }

    if (input.chargeable) {
      const paid = await chargeCompanionCreation(tx, commerce, input.userId, input.requestId ?? null);
      if (!paid.ok) {
        return { kind: 'refused', status: paid.status, error: paid.error, message: paid.message };
      }
    }

    return { kind: 'started', companion: await createCompanion(tx, input.userId, input.draft) };
  });
}
