import { createReadStream } from 'node:fs';
import { existsSync } from 'node:fs';
import type { FastifyInstance } from 'fastify';
import {
  MY_AI_REFERENCE_PHOTO_ID,
  myAiDraftProblems,
  myAiMessageProblem,
  myAiPhotoProblems,
  type MyAiDraft,
} from '@over18/shared';
import type { Db } from '../db/client.js';
import type { CommerceEnv, MyAiEnv } from '../env.js';
import type { ReplyProvider } from '../services/character-reply.js';
import { isInsideStorageRoot } from '../services/message-media-service.js';
import {
  listMessages,
  sendMessage,
  toMessageWire,
} from '../services/my-ai/my-ai-chat.js';
import {
  deletePhoto,
  getPhoto,
  listPhotos,
  referencePhoto,
  runPhotoGeneration,
  startPhotoRender,
  toPhotoWire,
} from '../services/my-ai/my-ai-photos.js';
import { readMyAiEconomy } from '../services/my-ai/my-ai-charging.js';
import { reseatFace, setProfilePhoto } from '../services/my-ai/my-ai-face.js';
import { outfitPhotoPrompt } from '../services/my-ai/oh-mapping.js';
import {
  deleteCompanion,
  deletePortrait,
  getCompanion,
  listCompanions,
  runGeneration,
  startCompanion,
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
      if (problems.length > 0) {
        return reply.code(400).send({
          error: 'invalid_draft',
          message: 'Some of her details are missing or not recognised.',
          fields: problems,
        });
      }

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
       *
       * The guard, the charge and the row are one atomic step inside
       * `startCompanion`, under the same per-account lock the photograph path
       * takes. Read-then-insert let two tabs past the one-at-a-time brake.
       */
      const started = await startCompanion(db, opts.commerce, {
        userId: request.currentUser!.id,
        requestId: request.id,
        draft: request.body as MyAiDraft,
        chargeable: economy.creation.ok && economy.creation.credits > 0,
      });
      if (started.kind === 'refused') {
        return reply.code(started.status).send({ error: started.error, message: started.message });
      }
      const row = started.companion;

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
  app.post<{
    Params: { id: string };
    Body: { prompt?: unknown; style?: unknown; requestKey?: unknown };
  }>(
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
      if (problems.length > 0) {
        return reply.code(400).send({
          error: 'invalid_photo_request',
          message: 'Describe the photo you want.',
          fields: problems,
        });
      }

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
       * The one-at-a-time check happens inside `startPhotoRender`'s slot,
       * where it is race-free. Asking here as well would only widen the
       * window between the answer and the claim.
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
      const body = request.body as {
        prompt?: string;
        style: string;
        outfit?: string;
        requestKey?: string;
      };
      const chosen = body.outfit;

      /*
       * ── ONE AT A TIME, AND ONCE PER REQUEST ──────────────────────────────
       *
       * The guard, the pricing and the row are one atomic step now, taken
       * under a per-account lock inside `startPhotoRender`. It used to be
       * three statements here with nothing holding them together: two
       * requests arriving at the same moment both read zero renders in
       * flight, both passed, and both went to the provider -- the second one
       * charged the ordinary price for a photograph nobody asked for.
       *
       * `requestKey` names the INTENTION rather than the attempt, so a
       * resubmission or a retried POST finds the photograph the first one
       * made instead of buying another. A DIFFERENT key renders again, which
       * is the point: somebody who wants a second photograph must be able to
       * have one.
       */
      const started = await startPhotoRender(db, opts.commerce, {
        userId: request.currentUser!.id,
        companionId: companion.id,
        requestKey: typeof body.requestKey === 'string' ? body.requestKey : null,
        requestId: request.id,
        prompt: chosen
          ? outfitPhotoPrompt({
              outfit: chosen,
              companionId: companion.id,
              attributes: companion.attributes,
            })
          : body.prompt!,
        style: body.style,
        outfit: chosen ?? null,
      });

      if (started.kind === 'refused') {
        return reply.code(started.status).send({ error: started.error, message: started.message });
      }

      /*
       * ALREADY HONOURED. The render this belongs to is running or finished,
       * so nothing is started and nothing is charged -- the answer is simply
       * the photograph that request produced. Logged because a replay is
       * worth seeing in the record: it means a client retried, and a rate of
       * them means something upstream is dropping responses.
       */
      if (started.kind === 'replayed') {
        request.log.info(
          { photoId: started.photo.id, companionId: companion.id },
          'my-ai: replayed a photo request rather than starting a second render',
        );
        return reply.code(202).send({ photo: toPhotoWire(started.photo) });
      }

      // Not awaited: the response goes back now and the work continues behind
      // it. `runPhotoGeneration` never throws.
      void runPhotoGeneration(
        {
          db,
          env: opts.myAi,
          storageDir,
          log: request.log,
          commerce: opts.commerce,
          charge: started.charge,
        },
        started.photo.id,
      ).catch((cause) =>
        request.log.error({ cause: String(cause) }, 'my-ai photo generation escaped its handler'),
      );

      return reply.code(202).send({ photo: toPhotoWire(started.photo) });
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
      reply.type('image/jpeg');
      return reply.send(createReadStream(photo.imagePath));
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
      reply.type('image/jpeg');
      return reply.send(createReadStream(row.imagePath));
    },
  );
}
