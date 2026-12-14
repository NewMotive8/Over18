import { createReadStream } from 'node:fs';
import { existsSync } from 'node:fs';
import type { FastifyBaseLogger, FastifyInstance, FastifyReply } from 'fastify';
import {
  MY_AI_REFERENCE_PHOTO_ID,
  myAiDraftProblems,
  myAiMessageProblem,
  myAiPhotoProblems,
  myAiRequestKeyProblem,
  type MyAiDraft,
} from '@over18/shared';
import type { Db } from '../db/client.js';
import type { UserCompanionPhotoRow, UserCompanionRow } from '../db/schema.js';
import type { PhotoCharge, PhotoChargeRefusal } from '../services/my-ai/my-ai-charging.js';
import type { CommerceEnv, MyAiEnv } from '../env.js';
import type { ReplyProvider } from '../services/character-reply.js';
import { isInsideStorageRoot } from '../services/message-media-service.js';
import { imageContentType } from '../services/image-type.js';
import { requestedWidth, thumbnailFor } from '../services/image-thumbnail-service.js';
import {
  listMessages,
  sendMessage,
  toMessageWire,
} from '../services/my-ai/my-ai-chat.js';
import {
  inGenerationSlot,
  createPhoto,
  photoByRequestKey,
  deletePhoto,
  getPhoto,
  listPhotos,
  referencePhoto,
  runPhotoGeneration,
  toPhotoWire,
} from '../services/my-ai/my-ai-photos.js';
import {
  chargeCompanionCreation,
  chargePhoto,
  readMyAiEconomy,
} from '../services/my-ai/my-ai-charging.js';
import { reseatFace, setProfilePhoto } from '../services/my-ai/my-ai-face.js';
import { inAccountSlot } from '../services/my-ai/my-ai-slot.js';
import { outfitPhotoPrompt } from '../services/my-ai/oh-mapping.js';
import {
  companionByRequestKey,
  createCompanion,
  deleteCompanion,
  deletePortrait,
  getCompanion,
  listCompanions,
  runGeneration,
  toWire,
} from '../services/my-ai/my-ai-service.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * My AI — the companions a user builds for themselves.
 *
 * ── EVERY ROUTE IS AUTHENTICATED AND EVERY ROUTE IS OWNER-SCOPED ────────────
 *
 * There is no public read here and no `userId` parameter anywhere. The owner
 * is `request.currentUser`, resolved by the auth plugin, which is the only
 * place it ever comes from — so no path, body or query can address another
 * account's companion. Asking for one that is not yours and asking for one
 * that does not exist both answer 404, because distinguishing them would
 * confirm the existence of someone else's.
 *
 * This is a separate plugin from `public-home.ts` for the same reason
 * Favourites is: that file is the deliberately account-free public surface,
 * and keeping these apart means no later edit can make a companion readable
 * by leaving a condition out.
 */
export default async function myAiRoutes(
  app: FastifyInstance,
  opts: {
    db: Db;
    myAi: MyAiEnv | null;
    storageDir: string;
    replyProvider: ReplyProvider;
    commerce: CommerceEnv;
  },
) {
  const { db, storageDir } = opts;

  /**
   * Sends one owner-checked picture: a tile-sized copy if the caller asked for
   * one, otherwise the original under its REAL content type.
   *
   * Both of those were bugs worth naming. The type was hard-coded
   * `image/jpeg` for files that are actually PNG -- every portrait on staging
   * begins `89 50 4E 47`. And the grid was handed the full 720x1280 original
   * for a tile about 180px wide, which Android Chrome could not hold: it
   * discards decoded bitmaps under memory pressure and re-decodes them, so the
   * portraits blinked on a phone while sitting perfectly still on a laptop.
   *
   * Caller has already checked ownership, the storage root and existence. A
   * thumbnail that cannot be made falls back to the original rather than
   * failing: a slower picture beats a broken one.
   */
  const sendPicture = async (
    query: unknown,
    log: FastifyBaseLogger,
    reply: FastifyReply,
    original: string,
  ) => {
    const width = requestedWidth((query as { w?: unknown } | null | undefined)?.w);
    if (width !== null) {
      const thumb = await thumbnailFor(original, width, storageDir, undefined, log);
      if (thumb !== null) {
        reply.type('image/webp');
        return reply.send(createReadStream(thumb));
      }
    }
    reply.type(await imageContentType(original));
    return reply.send(createReadStream(original));
  };

  /** Everything this user has made, newest first. */
  app.get('/api/my-ai', { preHandler: app.requireAuth }, async (request) => {
    const rows = await listCompanions(db, request.currentUser!.id);
    /*
     * ONE INSTANT FOR THE WHOLE RESPONSE, and it is sent back.
     *
     * Every offer countdown is measured against the server's clock, so the
     * client is given the clock it must measure against. Without it a phone
     * running two minutes fast retires an offer two minutes early and
     * disagrees with the same account's other device — which is exactly what
     * "persists across sessions and devices" forbids.
     *
     * The ordinary photo price is read ONCE here and sent with every
     * companion, so the wardrobe can name what a photograph costs before the
     * customer commits instead of discovering it in a refusal. Null when
     * nothing prices one, which the UI must show as unavailable rather than
     * as free.
     */
    const now = new Date();
    const economy = await readMyAiEconomy(db, opts.commerce);
    const photoCredits = economy.photo.ok ? economy.photo.credits : null;
    return {
      companions: rows.map((row) => toWire(row, now, photoCredits)),
      serverTime: now.toISOString(),
    };
  });

  /**
   * Create one.
   *
   * Returns as soon as the row exists, with `status: 'generating'` — rendering
   * takes the provider the better part of a minute and holding an HTTP request
   * open that long is how you collect gateway timeouts. The client polls.
   */
  app.post<{ Body: Partial<MyAiDraft> }>(
    '/api/my-ai',
    { preHandler: app.requireAuth },
    async (request, reply) => {
      /*
       * THE SAME VALIDATOR THE WIZARD'S BUTTON USES. One implementation in
       * @over18/shared means the enabled Create button and the accepted
       * request cannot disagree about what a complete companion is — and a
       * hand-rolled POST gets exactly the same treatment as the UI.
       *
       * BEFORE the availability check on purpose: a malformed request is
       * malformed whether or not this environment has a provider, so the
       * route's contract does not change with deployment state — and the
       * validation stays testable where no provider is configured, which is
       * every test environment.
       */
      const problems = myAiDraftProblems(request.body ?? {});
      /*
       * THE KEY IS PART OF THE REQUEST, so a malformed one is a 400 beside the
       * rest -- not a silent fall back to charging. A client that cannot be
       * asked to mint a key cannot be promised that its retries are free.
       */
      const keyProblem = myAiRequestKeyProblem(
        (request.body as { requestKey?: unknown } | null)?.requestKey,
      );
      if (keyProblem) problems.push(keyProblem);
      if (problems.length > 0) {
        return reply.code(400).send({
          error: 'invalid_draft',
          message: 'Some of her details are missing or not recognised.',
          fields: problems,
        });
      }
      const requestKey = (request.body as { requestKey: string }).requestKey.trim();

      /*
       * ── HOW MANY COMPANIONS THIS ACCOUNT MAY HOLD ─────────────────────────
       *
       * Admin-configured, and the brake on the free wardrobe photo rather than
       * the price: creation is free, so without a cap the offer is unbounded —
       * ten companions is ten free renders, each on top of the render that
       * drew her. An unconfigured cap means no cap, which is how this has
       * always behaved; a ceiling is never invented here.
       *
       * Failed and still-generating companions COUNT. Each consumed a provider
       * render, which is the cost the cap exists to bound, and excluding them
       * would make "just let them fail" a way around it.
       *
       * BESIDE THE VALIDATION, BEFORE THE PROVIDER CHECK, for the reason stated
       * there: being at your limit is true whether or not this environment can
       * render anything, so the route's contract does not shift with
       * deployment state. The CHARGE is the opposite case and stays below —
       * nobody is charged where no photograph can be made.
       */
      const economy = await readMyAiEconomy(db, opts.commerce);
      const held = await listCompanions(db, request.currentUser!.id);
      if (economy.cap.ok && held.length >= economy.cap.max) {
        return reply.code(409).send({
          error: 'companion_limit_reached',
          message:
            economy.cap.max === 1
              ? 'You can have one companion. Delete her to make another.'
              : `You can have ${economy.cap.max} companions. Delete one to make another.`,
        });
      }

      if (!opts.myAi) {
        /*
         * No provider key in this environment. A plain, honest answer rather
         * than a 500: the feature is not available here, which is the literal
         * truth and is actionable by whoever deploys it.
         */
        return reply.code(503).send({
          error: 'my_ai_unavailable',
          message: 'Creating a companion is not available here yet.',
        });
      }

      /*
       * ONE AT A TIME. Each generation costs real money at the provider, and
       * without this a user can hold the button and run up a bill as fast as
       * the network allows. It is not a pricing decision — that is still open
       * — it is the floor under one.
       *
       * Asked under the account's lock, below, rather than here: as a bare
       * read it could not stop the request racing it, and two taps arriving
       * together would both find nothing being made, both pay, and both
       * build a companion.
       */

      /*
       * CREATION IS FREE UNTIL SOMEONE PRICES IT. `readMyAiEconomy` answers
       * `{ok:false, reason:'free'}` for an absent or disabled cost.
       *
       * AND `{ok:true, credits:0}` for the deliberate free creation we ship
       * with: `my_ai_companion` is the one action an operator may enable at
       * zero, so that "free" is a price they can see and change rather than
       * an action that looks switched off. There is still nothing to charge —
       * the framework refuses an amount below 1, rightly, since a zero-Credit
       * hold is a no-op with a paper trail — so the number is checked here
       * and not just `ok`.
       */
      const draft = request.body as MyAiDraft;

      /*
       * THE SLOT, THE MONEY AND HER ROW, UNDER ONE LOCK -- exactly as a
       * photograph is made. A second tap finds the slot held and is refused
       * before it pays for anything, and a failure anywhere inside rolls the
       * charge back with it.
       */
      type CompanionSlot =
        | { ok: false; refused: { status: 402 | 503; error: string; message: string } }
        | { ok: true; made: UserCompanionRow };

      const slot = await inAccountSlot<CompanionSlot>(db, {
        key: 'my-ai-companion',
        userId: request.currentUser!.id,
        /*
         * THE SAME TAP, ARRIVING TWICE. Answered with the companion it already
         * made -- including long after it finished, which the lock cannot
         * cover. Checked before the cap and the charge, so a retry can never
         * be refused for a limit its own first attempt filled.
         */
        replay: async (tx) => {
          const already = await companionByRequestKey(tx, request.currentUser!.id, requestKey);
          return already ? { ok: true as const, made: already } : null;
        },
        busy: async (tx) =>
          (await listCompanions(tx, request.currentUser!.id)).some(
            (row) => row.status === 'generating',
          ),
        run: async (tx) => {
          if (economy.creation.ok && economy.creation.credits > 0) {
            const paid = await chargeCompanionCreation(
              tx,
              opts.commerce,
              request.currentUser!.id,
              request.id,
              requestKey,
            );
            if (!paid.ok) return { ok: false as const, refused: paid };
          }
          return {
            ok: true as const,
            made: await createCompanion(tx, request.currentUser!.id, draft, requestKey),
          };
        },
      });

      if (slot.busy) {
        return reply.code(409).send({
          error: 'already_generating',
          message: 'One of your companions is still being created. Give her a moment.',
        });
      }
      if (!slot.value.ok) {
        const { status, error, message } = slot.value.refused;
        return reply.code(status).send({ error, message });
      }
      const row = slot.value.made;

      /*
       * A REPLAY STARTS NOTHING. Her render is already running, or already
       * finished -- either way the answer is her as she stands now, which is
       * exactly what the original request would have returned. Starting a
       * second one here would be the duplicate render this key exists to
       * prevent, and would overwrite a portrait her owner may already have.
       */
      if (slot.replayed) {
        request.log.info({ companionId: row.id }, 'my-ai: replayed a companion request');
        return reply.code(202).send({ companion: toWire(row) });
      }

      /*
       * DELIBERATELY NOT AWAITED. The response goes back now; the rendering
       * continues behind it. `runGeneration` never throws — it always lands
       * the row in a terminal state — so there is no rejection to lose here,
       * and the `catch` is belt and braces against a bug in that promise.
       */
      void runGeneration(
        { db, env: opts.myAi, storageDir, log: request.log, commerce: opts.commerce },
        row.id,
      ).catch((cause) => request.log.error({ cause: String(cause) }, 'my-ai generation escaped its handler'));

      return reply.code(202).send({ companion: toWire(row) });
    },
  );

  /** One of hers, for polling while she is being made. */
  app.get<{ Params: { id: string } }>(
    '/api/my-ai/:id',
    { preHandler: app.requireAuth },
    async (request, reply) => {
      const { id } = request.params;
      if (!UUID_RE.test(id)) {
        return reply.code(404).send({ error: 'not_found', message: 'Companion not found.' });
      }
      const row = await getCompanion(db, request.currentUser!.id, id);
      if (!row) {
        return reply.code(404).send({ error: 'not_found', message: 'Companion not found.' });
      }
      /*
       * HER PRICE AND THE SERVER'S CLOCK, the same two the list hands back.
       * Her page runs the same countdown as her card, and a countdown that
       * reads one clock here and another there is one somebody can catch
       * disagreeing with itself by opening two tabs.
       */
      const now = new Date();
      const economy = await readMyAiEconomy(db, opts.commerce);
      return {
        companion: toWire(row, now, economy.photo.ok ? economy.photo.credits : null),
        serverTime: now.toISOString(),
      };
    },
  );

  /* ---------------------------------------------------------------- *
   * Further photographs of a companion she already has
   * ---------------------------------------------------------------- */

  /**
   * Her gallery: the original portrait first, then everything asked for
   * since, newest first.
   *
   * The portrait is not a row in the photographs table — the provider drew it
   * from her attributes and every other picture is generated from it — so it
   * arrives carrying the reserved id `reference`. One list for the client,
   * two things in the schema, and the distinction kept where it matters.
   */
  app.get<{ Params: { id: string } }>(
    '/api/my-ai/:id/photos',
    { preHandler: app.requireAuth },
    async (request, reply) => {
      const { id } = request.params;
      if (!UUID_RE.test(id)) {
        return reply.code(404).send({ error: 'not_found', message: 'Companion not found.' });
      }
      const companion = await getCompanion(db, request.currentUser!.id, id);
      if (!companion) {
        return reply.code(404).send({ error: 'not_found', message: 'Companion not found.' });
      }

      const rows = await listPhotos(db, id);
      const original = referencePhoto(companion);
      return { photos: [...(original ? [original] : []), ...rows.map(toPhotoWire)] };
    },
  );

  /**
   * Ask for another photograph of her.
   *
   * THIS COSTS REAL MONEY, once per request. Pricing and deduction are not
   * built yet and are deliberately not pretended at here; the only brake is
   * the same one-at-a-time guard that creating a companion has, which is the
   * floor under a pricing decision rather than the decision itself.
   */
  app.post<{ Params: { id: string }; Body: { prompt?: unknown; style?: unknown } }>(
    '/api/my-ai/:id/photos',
    { preHandler: app.requireAuth },
    async (request, reply) => {
      const { id } = request.params;
      if (!UUID_RE.test(id)) {
        return reply.code(404).send({ error: 'not_found', message: 'Companion not found.' });
      }

      // Validation BEFORE the availability check, exactly as on create: a
      // malformed request is malformed whether or not this environment can
      // render anything, so the contract does not change with deployment.
      const problems = myAiPhotoProblems(request.body ?? {});
      // Part of the request, like the prompt. See the create route's note.
      const photoKeyProblem = myAiRequestKeyProblem(
        (request.body as { requestKey?: unknown } | null)?.requestKey,
      );
      if (photoKeyProblem) problems.push(photoKeyProblem);
      if (problems.length > 0) {
        return reply.code(400).send({
          error: 'invalid_photo_request',
          message: 'Describe the photo you want.',
          fields: problems,
        });
      }
      const photoRequestKey = (request.body as { requestKey: string }).requestKey.trim();

      if (!opts.myAi) {
        return reply.code(503).send({
          error: 'my_ai_unavailable',
          message: 'New photos are not available here yet.',
        });
      }

      const companion = await getCompanion(db, request.currentUser!.id, id);
      if (!companion) {
        return reply.code(404).send({ error: 'not_found', message: 'Companion not found.' });
      }

      /*
       * No provider id means she was never saved at the provider, so there is
       * nobody there to photograph. Said plainly rather than as a failed
       * generation the user waits a minute for.
       */
      if (companion.providerCharacterId === null) {
        return reply.code(409).send({
          error: 'companion_not_ready',
          message: 'She is not ready for new photos yet.',
        });
      }

      /*
       * The one-at-a-time check now happens INSIDE the slot below, where it
       * is race-free. Checking here as well would only widen the window
       * between the answer and the claim.
       */

      /*
       * ── AN OUTFIT BECOMES A SENTENCE HERE, AND ONLY HERE ─────────────────
       *
       * The browser sends an outfit ID. The garment it means, and the setting
       * that suits it, are decided server-side for the same reasons the
       * wizard's attributes are: re-wording a scene needs no web deploy, a
       * crafted request cannot smuggle prose into a vendor payload, and the
       * outfit and its background cannot drift apart because one function
       * composes both.
       *
       * A typed description is sent as typed. `myAiPhotoProblems` has already
       * refused both at once, so exactly one of these holds.
       */
      const body = request.body as { prompt?: string; style: string; outfit?: string };
      const chosen = body.outfit;

      /*
       * ── PAID FOR BEFORE THE PROVIDER IS CALLED ───────────────────────────
       *
       * Her free window is tried first, so somebody inside it is never charged
       * even with Credits to spare, and never refused for having none. Outside
       * it, Credits are RESERVED here and consumed only when the photograph
       * actually arrives -- a render that fails costs nothing, which is the
       * one thing a customer would notice immediately if it were wrong.
       *
       * Taken after the ownership, readiness and one-at-a-time checks, so none
       * of those can refuse a request that has already moved money.
       */
      /*
       * ── THE SLOT, THE MONEY AND THE ROW, ALL UNDER ONE LOCK ──────────────
       *
       * A second tap arriving while this one is still deciding finds the slot
       * held, and is answered `already_generating` without paying for
       * anything. That is what makes a double tap cost one photograph instead
       * of two: the refusal happens BEFORE the money, not after it.
       *
       * If anything in here throws, the transaction rolls the charge back
       * with it, so no Credits stay on hold against a photograph that was
       * never recorded.
       */
      type PhotoSlot =
        | { ok: false; refused: PhotoChargeRefusal }
        | { ok: true; made: UserCompanionPhotoRow; charge: PhotoCharge | null };

      const slot = await inGenerationSlot<PhotoSlot>(
        db,
        request.currentUser!.id,
        async (tx) => {
        const charged = await chargePhoto(tx, opts.commerce, {
          userId: request.currentUser!.id,
          companionId: companion.id,
          requestId: request.id,
          requestKey: photoRequestKey,
        });
        if (!charged.ok) return { ok: false, refused: charged.refusal } as const;

        /*
         * ONE CALL, NOT ONE PER BRANCH.
         *
         * This was a ternary over two near-identical `createPhoto` calls, and
         * a field added to one of them was quietly missing from the other --
         * which is exactly how the request key came to be stored for a typed
         * description and not for a tapped outfit. The outfit is the path the
         * app actually uses, so the guarantee was absent where it mattered and
         * present where it was tested.
         *
         * Only the PROMPT differs between the two, so only the prompt is a
         * choice now. Anything added here is added once, for both.
         */
        const made = await createPhoto(tx, id, {
          prompt: chosen
            ? outfitPhotoPrompt({
                outfit: chosen,
                companionId: companion.id,
                attributes: companion.attributes,
              })
            : body.prompt!,
          style: body.style,
          outfit: chosen ?? null,
          offerClaim: charged.charge.kind === 'offer',
          requestKey: photoRequestKey,
        });

        return { ok: true, made, charge: charged.charge } as const;
        },
        /*
         * THE SAME TAP, ARRIVING TWICE. Answered with the photograph it already
         * commissioned -- whether that render is still running or finished
         * minutes ago. Checked before the one-at-a-time rule, so a retry is
         * never refused as a collision with its own original.
         */
        async (tx) => {
          const already = await photoByRequestKey(tx, companion.id, photoRequestKey);
          return already ? { ok: true as const, made: already, charge: null } : null;
        },
      );

      if (slot.busy) {
        return reply.code(409).send({
          error: 'already_generating',
          message: 'One photo is still being made. Give it a moment.',
        });
      }
      if (!slot.value.ok) {
        const { status, error, message } = slot.value.refused;
        return reply.code(status).send({ error, message });
      }
      const photo = slot.value.made;

      /*
       * A REPLAY COMMISSIONS NOTHING. The render this key paid for is already
       * running or already done; starting another would be the duplicate the
       * key exists to prevent, and would bill the provider a second time for
       * a photograph the customer asked for once.
       */
      if (slot.replayed || slot.value.charge === null) {
        request.log.info({ photoId: photo.id }, 'my-ai: replayed a photo request');
        return reply.code(202).send({ photo: toPhotoWire(photo) });
      }
      const charged = { charge: slot.value.charge };

      // Not awaited: the response goes back now and the work continues behind
      // it. `runPhotoGeneration` never throws.
      void runPhotoGeneration(
        { db, env: opts.myAi, storageDir, log: request.log, commerce: opts.commerce, charge: charged.charge },
        photo.id,
      ).catch((cause) =>
        request.log.error({ cause: String(cause) }, 'my-ai photo generation escaped its handler'),
      );

      return reply.code(202).send({ photo: toPhotoWire(photo) });
    },
  );

  /** One photograph's bytes — owner-checked exactly like her portrait. */
  app.get<{ Params: { id: string; photoId: string } }>(
    '/api/my-ai/:id/photos/:photoId/image',
    { preHandler: app.requireAuth },
    async (request, reply) => {
      const notFound = () =>
        reply.code(404).send({ error: 'not_found', message: 'Image not found.' });

      const { id, photoId } = request.params;
      if (!UUID_RE.test(id) || !UUID_RE.test(photoId)) return notFound();

      const photo = await getPhoto(db, request.currentUser!.id, id, photoId);
      if (!photo?.imagePath) return notFound();

      if (!isInsideStorageRoot(storageDir, photo.imagePath)) {
        request.log.warn({ photoId }, 'refused a photo resolving outside MEDIA_STORAGE_DIR');
        return notFound();
      }
      if (!existsSync(photo.imagePath)) return notFound();

      reply.header('Cache-Control', 'private, max-age=3600');
      return sendPicture(request.query, request.log, reply, photo.imagePath);
    },
  );

  /**
   * Delete one photograph.
   *
   * `reference` deletes her ORIGINAL portrait, which is a different row and a
   * different file — her own. She survives it: the provider keeps its copy of
   * her reference, so further photographs still work, and the gallery falls
   * back to whatever else she has.
   */
  app.delete<{ Params: { id: string; photoId: string } }>(
    '/api/my-ai/:id/photos/:photoId',
    { preHandler: app.requireAuth },
    async (request, reply) => {
      const notFound = () =>
        reply.code(404).send({ error: 'not_found', message: 'Photo not found.' });

      const { id, photoId } = request.params;
      if (!UUID_RE.test(id)) return notFound();

      if (photoId === MY_AI_REFERENCE_PHOTO_ID) {
        const removed = await deletePortrait(db, request.currentUser!.id, id, storageDir);
        /*
         * She may have been showing the original. Move her onto a wardrobe
         * photograph rather than leave her card blank beside a full gallery.
         */
        if (removed) await reseatFace(db, id);
        return removed ? reply.code(204).send() : notFound();
      }

      if (!UUID_RE.test(photoId)) return notFound();
      const removed = await deletePhoto(db, request.currentUser!.id, id, photoId, storageDir);
      /*
       * The foreign key has already dropped her back to the original if that
       * photograph was her face. This covers the case it cannot: the original
       * is gone too.
       */
      if (removed) await reseatFace(db, id);
      return removed ? reply.code(204).send() : notFound();
    },
  );

  /**
   * Choose which photograph is her face.
   *
   * `{ photoId: null }` goes back to the one she arrived with. A PUT rather
   * than a POST because it SETS a value rather than adding anything: sending
   * the same body twice leaves her exactly as she was.
   */
  app.put<{ Params: { id: string }; Body: { photoId: string | null } }>(
    '/api/my-ai/:id/profile-photo',
    {
      preHandler: app.requireAuth,
      schema: {
        body: {
          type: 'object',
          required: ['photoId'],
          additionalProperties: false,
          properties: { photoId: { type: ['string', 'null'] } },
        },
      },
    },
    async (request, reply) => {
      const { id } = request.params;
      const notFound = () =>
        reply.code(404).send({ error: 'not_found', message: 'Photo not found.' });

      if (!UUID_RE.test(id)) return notFound();
      const photoId = request.body.photoId;
      if (photoId !== null && !UUID_RE.test(photoId)) return notFound();

      const outcome = await setProfilePhoto(db, request.currentUser!.id, id, photoId);
      if (outcome === 'not_found') return notFound();
      if (outcome === 'not_ready') {
        return reply.code(409).send({
          error: 'photo_not_ready',
          message: 'That photo is still being created.',
        });
      }

      /* Her card reads from the companion, so hand back the whole companion. */
      const row = await getCompanion(db, request.currentUser!.id, id);
      if (!row) return notFound();
      const economy = await readMyAiEconomy(db, opts.commerce);
      return reply.send({
        companion: toWire(row, new Date(), economy.photo.ok ? economy.photo.credits : null),
      });
    },
  );

  /* ---------------------------------------------------------------- *
   * Talking to her
   * ---------------------------------------------------------------- */

  /**
   * Her conversation, oldest first.
   *
   * There is no conversation id anywhere in these routes: a companion belongs
   * to exactly one account, so SHE is the thread. Ownership is the same check
   * as every other route here, and there is no second place to get it wrong.
   */
  app.get<{ Params: { id: string } }>(
    '/api/my-ai/:id/messages',
    { preHandler: app.requireAuth },
    async (request, reply) => {
      const { id } = request.params;
      if (!UUID_RE.test(id)) {
        return reply.code(404).send({ error: 'not_found', message: 'Companion not found.' });
      }
      const companion = await getCompanion(db, request.currentUser!.id, id);
      if (!companion) {
        return reply.code(404).send({ error: 'not_found', message: 'Companion not found.' });
      }
      const rows = await listMessages(db, id);
      return { messages: rows.map(toMessageWire) };
    },
  );

  /**
   * Say something to her.
   *
   * SYNCHRONOUS, unlike making a picture: a reply arrives in a second or two,
   * and a chat that returned 202 and asked the client to poll for an answer
   * would be a worse version of waiting. Both messages are stored only after
   * the provider answers — a user message with no reply would replay as
   * history next turn and she would appear to have ignored it.
   *
   * NOT CHARGED. Catalogue chat deducts credits per message; companion chat
   * does not, because pricing for My AI is a decision that has not been made.
   * This is a deliberate gap, not an oversight, and it is the same gap the
   * photographs have.
   */
  app.post<{ Params: { id: string }; Body: { body?: unknown } }>(
    '/api/my-ai/:id/messages',
    { preHandler: app.requireAuth },
    async (request, reply) => {
      const { id } = request.params;
      if (!UUID_RE.test(id)) {
        return reply.code(404).send({ error: 'not_found', message: 'Companion not found.' });
      }

      const problem = myAiMessageProblem(request.body?.body);
      if (problem) {
        return reply
          .code(400)
          .send({ error: 'invalid_message', message: 'Say something to her first.' });
      }

      const companion = await getCompanion(db, request.currentUser!.id, id);
      if (!companion) {
        return reply.code(404).send({ error: 'not_found', message: 'Companion not found.' });
      }

      /*
       * A companion still being drawn has nothing to talk with yet — her
       * attributes exist, but answering as somebody half-made is worse than
       * saying so. A FAILED one is a different matter: she may still have
       * enough of herself to hold a conversation, and refusing would strand
       * the user with nothing at all.
       */
      if (companion.status === 'generating') {
        return reply
          .code(409)
          .send({ error: 'companion_not_ready', message: 'She is still being made.' });
      }

      try {
        const { user, reply: answer } = await sendMessage(
          db,
          opts.replyProvider,
          companion,
          request.body!.body as string,
        );
        return { messages: [toMessageWire(user), toMessageWire(answer)] };
      } catch (cause) {
        request.log.error({ companionId: id, cause: String(cause) }, 'my-ai reply failed');
        return reply
          .code(502)
          .send({ error: 'reply_failed', message: 'She could not answer just now.' });
      }
    },
  );

  /**
   * Delete one of hers, and her picture with her.
   *
   * Permanent and immediate — there is no archive and no trash, because a
   * companion nobody can see is not something to keep a copy of. The client
   * asks for confirmation; this route does not second-guess it.
   *
   * A companion still being drawn can be deleted too. The generation running
   * behind her finds nothing to update, discards the portrait it downloaded
   * and stops, so a deletion mid-flight leaves no orphan on the volume.
   */
  app.delete<{ Params: { id: string } }>(
    '/api/my-ai/:id',
    { preHandler: app.requireAuth },
    async (request, reply) => {
      const { id } = request.params;
      if (!UUID_RE.test(id)) {
        return reply.code(404).send({ error: 'not_found', message: 'Companion not found.' });
      }

      const removed = await deleteCompanion(db, request.currentUser!.id, id, storageDir);
      if (!removed) {
        // Same answer for "not yours" as for "never existed".
        return reply.code(404).send({ error: 'not_found', message: 'Companion not found.' });
      }
      return reply.code(204).send();
    },
  );

  /**
   * Her portrait — THE ROUTE THAT MAKES "only the creator can see her" true.
   *
   * The app already has a media route, `/api/media/assets/:id/file`, and it is
   * public with no authentication at all. That is right for the lobby, where
   * every byte is published content, and completely wrong here: it would mean
   * a companion's picture is readable by anyone holding the link. So this is
   * its own route, behind the same session check and the same ownership query
   * as everything else above.
   */
  app.get<{ Params: { id: string } }>(
    '/api/my-ai/:id/image',
    { preHandler: app.requireAuth },
    async (request, reply) => {
      const notFound = () =>
        reply.code(404).send({ error: 'not_found', message: 'Image not found.' });

      const { id } = request.params;
      if (!UUID_RE.test(id)) return notFound();

      const row = await getCompanion(db, request.currentUser!.id, id);
      if (!row?.imagePath) return notFound();

      /*
       * A stored path that resolves outside MEDIA_STORAGE_DIR is a data
       * problem, not a client one. Log the KIND only — never the path — and
       * answer with the same opaque 404 as everything else, which is how the
       * message-media route handles it too.
       */
      if (!isInsideStorageRoot(storageDir, row.imagePath)) {
        request.log.warn({ companionId: id }, 'refused a companion image resolving outside MEDIA_STORAGE_DIR');
        return notFound();
      }
      if (!existsSync(row.imagePath)) return notFound();

      // Private by definition: never let a shared cache hold one of these.
      reply.header('Cache-Control', 'private, max-age=3600');
      return sendPicture(request.query, request.log, reply, row.imagePath);
    },
  );
}
