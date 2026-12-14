import Fastify from 'fastify';
import cors from '@fastify/cors';
import cookie from '@fastify/cookie';
import type { HealthResponse } from '@over18/shared';
import type { Env } from './env.js';
import type { Db } from './db/client.js';
import authPlugin from './plugins/auth.js';
import adminAuditPlugin from './plugins/admin-audit.js';
import adminAccessRoutes from './routes/admin-access.js';
import adminEconomyRoutes from './routes/admin-economy.js';
import authRoutes from './routes/auth.js';
import characterRoutes from './routes/characters.js';
import conversationRoutes from './routes/conversations.js';
import { randomBytes } from 'node:crypto';
import customerEconomyRoutes from './routes/customer-economy.js';
import customerPaymentRoutes from './routes/customer-payments.js';
import customerSubscriptionRoutes from './routes/customer-subscription.js';
import analyticsRoutes from './routes/analytics.js';
import adminAnalyticsRoutes from './routes/admin-analytics.js';
import { createAnalytics, createDbAnalyticsSink, type AnalyticsSink } from './services/analytics-service.js';
import { selectPaymentProvider } from './commerce/select-providers.js';
import adminWalletRoutes from './routes/admin-wallets.js';
import adminContentAccessRoutes from './routes/admin-content-access.js';
import adminUserRoutes from './routes/admin-users.js';
import favouriteRoutes from './routes/favourites.js';
import messageRoutes from './routes/messages.js';
import callRoutes from './routes/calls.js';
import callSocketRoutes, { voiceSocketErrorHandler } from './routes/call-socket.js';
import conversationMediaRoutes from './routes/conversation-media.js';
import internalMediaRoutes from './routes/internal-media.js';
import myAiRoutes from './routes/my-ai.js';
import generationRoutes from './routes/generation.js';
import adminPromptGenerationRoutes from './routes/admin-prompt-generation.js';
import { selectPromptGenerationDeps } from './prompt-generation/select-providers.js';
import type { PromptRunnerDeps } from './prompt-generation/runner.js';
import adminContentRoutes from './routes/admin-content.js';
import adminCharacterRoutes from './routes/admin-characters.js';
import adminSettingsRoutes from './routes/admin-settings.js';
import adminAppCategoryRoutes from './routes/admin-app-categories.js';
import adminHomeBannerRoutes from './routes/admin-home-banners.js';
import adminHomeRoutes from './routes/admin-home.js';
import adminDiscoveryRoutes from './routes/admin-discovery.js';
import publicHomeRoutes from './routes/public-home.js';
import voiceSampleRoutes from './routes/voice-samples.js';
import { deterministicReplyProvider, type ReplyProvider } from './services/character-reply.js';
import { noopMemoryExtractor, type MemoryExtractor } from './services/memory-extractor.js';
import {
  createDeterministicMediaSelector,
  type MediaSelector,
} from './services/message-media-service.js';
import {
  unconfiguredProfileAuthor,
  type ProfileAuthor,
} from './services/character-profile-service.js';
import {
  unconfiguredPersonaGenerator,
  type PersonaGenerator,
} from './services/character-persona-generator.js';
import type { MediaProviders } from './media-pipeline/types.js';
import fastifyWebsocket from '@fastify/websocket';
import { createGrokVoiceProvider, isKnownGrokVoice } from './voice/grok.js';
import { createSpicyApiProvider } from './voice/spicyapi.js';
import { MAX_CLIENT_FRAME_BYTES } from './voice/relay-protocol.js';
import { unconfiguredVoiceProvider, type VoiceSessionProvider } from './voice/types.js';
import type { CallFollowUpReason } from './services/prompt-builder.js';

export interface BuildAppOptions {
  /** Reply provider for chat messages. Defaults to the deterministic fallback. */
  replyProvider?: ReplyProvider;
  /**
   * Provider for a character's opening message. Defaults to the same
   * deterministic fallback as `replyProvider`, whose first template already
   * reads as a greeting. server.ts injects the env-selected one.
   */
  openingProvider?: ReplyProvider;
  /**
   * Builds her message after a call that did not happen, per reason. Selected
   * from the env in server.ts, exactly as `openingProvider` is. Absent means
   * no follow-up at all, which is what every existing test gets.
   */
  callFollowUpProvider?: (reason: CallFollowUpReason) => ReplyProvider;
  /**
   * US-12 memory extractor. Defaults to noop so existing tests/behavior are
   * unchanged unless one is injected (server.ts selects from the env).
   */
  memoryExtractor?: MemoryExtractor;
  /**
   * US-36 media providers (image + video). When provided, the internal media
   * endpoints are registered. Tests inject the mock adapter; server.ts injects
   * the env-selected providers.
   */
  mediaProviders?: MediaProviders;
  /**
   * Character Media Messages selector override, for tests. Still gated by
   * env.chatMedia.enabled — injecting one cannot switch the feature on.
   */
  mediaSelector?: MediaSelector;
  /**
   * Live-voice session provider override, for tests. Still gated by
   * env.voiceCalls.enabled -- injecting one cannot switch the feature on.
   */
  voiceProvider?: VoiceSessionProvider;
  /**
   * Character profile Autofill. Defaults to the unconfigured author, which
   * reports Autofill as unavailable rather than inventing a profile — the same
   * "fail clearly, never fake" rule the reply provider follows.
   */
  profileAuthor?: ProfileAuthor;
  /**
   * Avatar-derived persona generation (Phase 2). Defaults to the
   * unconfigured generator, which reports itself unavailable rather than
   * inventing a persona — same "fail clearly, never fake" rule as above.
   */
  personaGenerator?: PersonaGenerator;
  /**
   * Admin -> Generation dependencies (xAI + Google Drive + the spool).
   *
   * Defaults to the env-selected pair, which is a MOCK unless both a confirm
   * flag and a key are present. Tests inject stubs to exercise 429s, Drive
   * failures and restart recovery without a network or a bill.
   */
  promptGeneration?: PromptRunnerDeps;
  /**
   * Where analytics events go. Defaults to `analytics_events`. Still gated by
   * ANALYTICS_ENABLED -- injecting a sink cannot switch analytics on.
   */
  analyticsSink?: AnalyticsSink;
}

/**
 * Builds and configures the Fastify instance.
 * Kept separate from server.ts so tests can build an app against an
 * isolated database (and an injected fake reply provider) without opening
 * a network port.
 */
export async function buildApp(env: Env, db: Db, options: BuildAppOptions = {}) {
  const app = Fastify({
    logger: {
      // Never log request bodies (passwords) or cookie headers (session tokens).
      serializers: {
        req(request) {
          return { method: request.method, url: request.url };
        },
      },
      redact: ['req.headers.cookie', 'req.headers.authorization'],
    },
  });

  await app.register(cors, {
    // Origin-specific (never "*") so credentialed requests are allowed.
    origin: env.corsOrigin,
    credentials: true,
  });
  await app.register(cookie);
  await app.register(authPlugin, { db, permissionsEnforced: env.admin.permissionsEnforced });
  // PRD §34.2: the generic admin-write audit hook. Registered BEFORE any route
  // so it covers every admin route; inert unless ADMIN_AUDIT_ENABLED.
  await app.register(adminAuditPlugin, { db, enabled: env.admin.auditEnabled });

  app.get('/health', async (): Promise<HealthResponse> => {
    return {
      status: 'ok',
      service: 'over18-api',
      timestamp: new Date().toISOString(),
    };
  });

  // US-106 admin content review — reads existing assets, so it does not
  // depend on media providers being configured.
  await app.register(adminContentRoutes, {
    optimisedMedia: env.media.optimisedEnabled,
    db,
    // Manual Library upload writes under the same MEDIA_STORAGE_DIR the media
    // pipeline uses; it needs no provider, so it is always available.
    uploadStorage: {
      storageDir: env.media.storageDir,
      servePathPrefix: '/admin/content/uploads',
    },
  });
  // US-101 character / visual identity / primary reference management.
  // Registered alongside the content routes but as its OWN plugin: identity
  // management and content review are deliberately separate surfaces.
  await app.register(adminCharacterRoutes, {
    db,
    uploadStorage: {
      storageDir: env.media.storageDir,
      servePathPrefix: '/admin/content/uploads',
    },
    profileAuthor: options.profileAuthor ?? unconfiguredProfileAuthor,
    personaGenerator: options.personaGenerator ?? unconfiguredPersonaGenerator,
    /**
     * Read from env, not assumed. Admin labels the ACTIVE tab from this, so a
     * rollback to SpicyAPI relabels the UI without a release -- and switching
     * tabs in Admin cannot change it, because it is not a client-side choice.
     */
    voiceSettings: {
      activeProvider: env.voice?.provider ?? 'spicyapi',
      mediaDir: env.media.storageDir,
    },
  });
  // Admin → Settings. Content requirements are configuration, so they get their
  // own plugin rather than living inside the content-review surface that reads
  // them — the definition and the work it drives stay separable.
  await app.register(adminSettingsRoutes, { db });
  // US-102.1 Admin → Categories & Publishing. The App CMS surface: how already
  // approved content is ORGANISED in the app, as opposed to what must be
  // produced. Its own plugin so merchandising and production configuration
  // cannot drift into one another.
  await app.register(adminAppCategoryRoutes, { db });
  // US-102.3 Admin → Categories & Publishing → Banners. Its own plugin: banner
  // creatives are dedicated CMS assets with their own storage subtree, and
  // nothing here touches Review, content requirements or generation.
  await app.register(adminHomeBannerRoutes, {
    db,
    creativeStorage: { storageDir: env.media.storageDir },
  });
  // US-102.4 Admin → Categories & Publishing → Home and Discovery. Two plugins
  // because they are two systems: Home publishes editorial App Categories,
  // Discovery is a keyword index over all content. Neither can write the
  // other's tables.
  await app.register(adminHomeRoutes, { db, mediaStorageDir: env.media.storageDir });
  await app.register(adminDiscoveryRoutes, { db });
  // PRD §34: operator access, role grants and the audit log.
  await app.register(adminAccessRoutes, {
    db,
    permissionsEnforced: env.admin.permissionsEnforced,
    auditEnabled: env.admin.auditEnabled,
  });
  // PRD §31 / P1.3: the read-only economy preview and margin guard. Admin-only
  // (`economy.manage`), writes nothing, activates nothing.
  await app.register(adminEconomyRoutes, { db });
  // PR 3 funnel analytics. OFF unless ANALYTICS_ENABLED; fail-open always -- a
  // failing write is logged and the purchase, unlock or page carries on.
  //
  // Created HERE, above the first route that reports an event, rather than
  // beside the analytics routes below: `publicHomeRoutes` serves her media and
  // reports `content_viewed`, so the instance has to exist before it registers.
  const analytics = createAnalytics({
    enabled: env.commerce.analyticsEnabled,
    sink: options.analyticsSink ?? createDbAnalyticsSink(db),
    onError: (error, name) => app.log.warn({ err: error, event: name }, 'analytics event not recorded'),
  });
  // US-102.4 the PUBLIC app surface: Home, Discovery and public media. No auth
  // by design, which is why every projection it serves is narrow and every read
  // is approval-gated.
  await app.register(publicHomeRoutes, {
    optimisedMedia: env.media.optimisedEnabled,
    db,
    mediaStorageDir: env.media.storageDir,
    cookie: { secure: env.cookieSecure, sameSite: env.cookieSameSite },
    analytics,
  });
  await app.register(authRoutes, { db, env });
  await app.register(characterRoutes, { db });
  await app.register(conversationRoutes, { db });
  /**
   * Favourites — the user's saved characters.
   *
   * Its OWN plugin, next to conversations rather than inside the public Home
   * surface, because it is the same kind of thing a conversation is: a
   * per-user, session-scoped relationship to a character. `publicHomeRoutes` is
   * deliberately account-free and must stay that way.
   */
  await app.register(favouriteRoutes, { db });
  // The customer economy READ API: session-only, GET-only, and 503
  // `economy_unavailable` while ECONOMY_ENABLED is off. Serves only what the
  // P1.2 resolver says is published and in effect; writes nothing.
  await app.register(analyticsRoutes, { db, analytics });
  // Funnels (`analytics.read`) and a bounded export (`analytics.export`). Read-only.
  await app.register(adminAnalyticsRoutes, { db, analyticsEnabled: env.commerce.analyticsEnabled });
  await app.register(customerEconomyRoutes, { db, commerce: env.commerce, analytics });
  // Customer subscription self-service: read your own subscription, and cancel
  // it at the end of the period already paid for. No provider is involved --
  // nothing renews, so cancelling is purely our own state.
  await app.register(customerSubscriptionRoutes, { db, commerce: env.commerce });
  // P9.1 customer payments. The provider is whatever `PAYMENT_PROVIDER`
  // selects -- `none` (every route 503) or the fake one, which
  // commerce/fake-provider-policy.ts refuses to build in production or on
  // Railway. The fake signing secret is generated per process rather than
  // configured: it is only ever used to sign an event this same process then
  // verifies, so there is nothing to leak and nothing to rotate.
  const fakeSecret = randomBytes(32).toString('hex');
  await app.register(customerPaymentRoutes, {
    db,
    commerce: env.commerce,
    provider: selectPaymentProvider(env.commerce.paymentProvider, { secret: fakeSecret, baseUrl: env.corsOrigin }),
    fakeSecret,
    analytics,
  });
  // P2.4 admin wallet support: read with `users.commercial.read`; Credit or
  // Debit with `users.credits.adjust`, refused while ECONOMY_ENABLED is off.
  await app.register(adminWalletRoutes, { db, commerce: env.commerce });
  // P2.5.1 admin users: a read-only list and consolidated detail, with
  // `users.commercial.read`; the audit panel additionally needs `audit.read`.
  await app.register(adminUserRoutes, {
    db,
    commerce: env.commerce,
    permissionsEnforced: env.admin.permissionsEnforced,
    auditEnabled: env.admin.auditEnabled,
  });
  // P4.D2 -- a character's Free/Premium clips. Reads always; changes only once
  // the economy is switched on.
  await app.register(adminContentAccessRoutes, { db, commerce: env.commerce });
  // Character Media Messages (commit 2). The flag is a STRUCTURAL kill switch:
  // when it is off no selector object exists, so the eligibility query cannot
  // run and media_asset_id can never be written — rather than selecting an
  // asset and then declining to show it.
  const mediaSelector = env.chatMedia.enabled
    ? (options.mediaSelector ?? createDeterministicMediaSelector(env.media.storageDir))
    : null;

  await app.register(messageRoutes, {
    db,
    replyProvider: options.replyProvider ?? deterministicReplyProvider,
    openingProvider:
      options.openingProvider ?? options.replyProvider ?? deterministicReplyProvider,
    memoryExtractor: options.memoryExtractor ?? noopMemoryExtractor,
    memoryMaxStored: env.memory.maxStored,
    mediaSelector,
    commerce: env.commerce,
  });

  /**
   * Live voice calls (Phase 1: session lifecycle only).
   *
   * TWO INDEPENDENT CONDITIONS, both required. A provider must be configured
   * AND calls must be switched on. They are separate because this phase ships
   * the lifecycle with no relay and no billing: the key can be present in an
   * environment and the feature must still be unreachable.
   *
   * Registered unconditionally so the routes exist and answer 503 rather than
   * 404 -- an operator switching this on should not also have to wonder
   * whether the code shipped.
   */
  /**
   * One adapter per provider, chosen by `VOICE_LLM_PROVIDER`.
   *
   * Everything above this line is provider-agnostic: the call UI, the persona,
   * memories, transcripts, session lifecycle, Credits and pricing all go through
   * `VoiceSessionProvider` and do not know which vendor answered. Switching is
   * one variable, and so is rolling back.
   */
  const voiceProvider =
    options.voiceProvider ??
    (env.voice === null
      ? unconfiguredVoiceProvider
      : env.voice.provider === 'grok'
        ? createGrokVoiceProvider({
            apiKey: env.voice.apiKey,
            timeoutMs: env.voice.timeoutMs,
            maxSeconds: env.voice.maxSeconds,
            model: env.voice.model,
            defaultVoice: isKnownGrokVoice(env.voice.defaultVoice)
              ? env.voice.defaultVoice
              : undefined,
          })
        : createSpicyApiProvider({
            apiKey: env.voice.apiKey,
            timeoutMs: env.voice.timeoutMs,
            maxSeconds: env.voice.maxSeconds,
          }));

  const voiceEnabled = env.voiceCalls.enabled && env.voice !== null;

  await app.register(callRoutes, {
    db,
    provider: voiceProvider,
    enabled: voiceEnabled,
    // Starting a call is also where pending extractions get retried.
    memoryExtractor: options.memoryExtractor ?? noopMemoryExtractor,
    memoryMaxStored: env.memory.maxStored,
    maxSeconds: env.voice?.maxSeconds ?? 780,
    commerce: env.commerce,
  });

  /**
   * The voice relay (Phase 2A).
   *
   * The WebSocket plugin is registered in the same scope as the route that
   * uses it, and nowhere else -- no other part of the API speaks WebSocket, and
   * registering it globally would expose an upgrade path from every route.
   *
   * `maxPayload` is the transport's hard backstop and sits deliberately ABOVE
   * the relay's own limit. The relay's check is the policy -- it refuses an
   * over-limit frame and closes cleanly, so the client learns why. The plugin's
   * is the thing that stops a genuinely abusive frame from ever being buffered,
   * at the cost of an abrupt close. Setting them equal would mean the polite
   * path could never run.
   *
   * `errorHandler` replaces the plugin's default, which logs the raw error. A
   * database fault during relay setup would otherwise write the failing SQL and
   * its bound parameters into the log. Scoped here, so no other route's error
   * handling is affected.
   */
  await app.register(async (voiceScope) => {
    await voiceScope.register(fastifyWebsocket, {
      options: { maxPayload: MAX_CLIENT_FRAME_BYTES * 2 },
      errorHandler: voiceSocketErrorHandler,
    });
    await voiceScope.register(callSocketRoutes, {
      db,
      provider: voiceProvider,
      enabled: voiceEnabled,
      allowedOrigin: env.corsOrigin,
      // The same extractor and the same cap as the text path: one memory,
      // filled from both channels.
      memoryExtractor: options.memoryExtractor ?? noopMemoryExtractor,
      memoryMaxStored: env.memory.maxStored,
      /**
       * Her message after a call that did not happen. Selected in server.ts
       * from the same chat model the rest of the conversation uses, and absent
       * in tests that do not ask for it -- in which case she stays silent.
       */
      callFollowUpProvider: options.callFollowUpProvider,
      commerce: env.commerce,
    });
  });

  // Character Media Messages (commit 1) — serves the media attached to a
  // message. Registered unconditionally: it reads existing rows and files, so
  // like the admin content routes it needs no media provider. Inert until a
  // later commit writes messages.media_asset_id.
  await app.register(conversationMediaRoutes, {
    optimisedMedia: env.media.optimisedEnabled,
    db,
    storageDir: env.media.storageDir,
    analytics,
  });

  /*
   * My AI — the companions a user builds for themselves.
   *
   * Registered UNCONDITIONALLY, including where `env.myAi` is null. Reading
   * your companions and fetching one's portrait are plain database and file
   * reads that need no provider; only creating one does, and that route says
   * so itself with a 503. Registering the whole plugin behind the key would
   * mean an environment that loses the key also loses access to companions
   * its users already own.
   */
  await app.register(myAiRoutes, {
    db,
    myAi: env.myAi,
    storageDir: env.media.storageDir,
    // My AI prices its own two actions (a wardrobe photograph and, when an
    // operator switches it on, building a companion) and reads the free-photo
    // window from the same published ruleset as everything else.
    commerce: env.commerce,
    // The SAME mind the catalogue's chat uses. A companion is a different
    // person, not a different model, and none of the behaviour tuning that
    // went into this provider is about who she is.
    replyProvider: options.replyProvider ?? deterministicReplyProvider,
  });

  /*
   * Voice previews, public and separate from My AI on purpose. The samples
   * are 28 fixed recordings of one sentence, identical for every visitor and
   * about nobody — and the wizard that plays them is deliberately usable
   * before anyone signs in.
   */
  await app.register(voiceSampleRoutes, { storageDir: env.media.storageDir });

  // US-36 internal media endpoints — registered only when providers are
  // injected (server.ts wires the env-selected adapter; tests inject the mock).
  if (options.mediaProviders) {
    await app.register(internalMediaRoutes, {
      db,
      providers: options.mediaProviders,
      storage: { storageDir: env.media.storageDir, publicBaseUrl: env.media.publicBaseUrl },
      ledgerPath: env.media.ledgerPath,
      internalToken: env.media.internalToken,
    });

    // US-103 admin generation API — same providers/ledger/storage, but gated by
    // session auth + admin role rather than the shared internal token.
    await app.register(generationRoutes, {
      db,
      providers: options.mediaProviders,
      storage: { storageDir: env.media.storageDir, publicBaseUrl: env.media.publicBaseUrl },
      ledgerPath: env.media.ledgerPath,
    });
  }

  /**
   * Admin -> Generation (prompt files -> xAI -> Google Drive).
   *
   * Registered unconditionally, because the workspace has to be usable — and
   * testable — before any credential exists: without them the selected
   * providers are mocks. Nothing it registers can reach character content.
   */
  await app.register(adminPromptGenerationRoutes, {
    db,
    runner: options.promptGeneration ?? selectPromptGenerationDeps(env.promptGeneration, db),
    readiness: {
      xaiLive: env.promptGeneration.xai.live,
      driveLive: env.promptGeneration.drive.live,
      googleClientId: env.promptGeneration.drive.clientId,
      googleClientSecret: env.promptGeneration.drive.clientSecret,
      redirectUri: env.promptGeneration.drive.redirectUri,
      tokenEncryptionKey: env.promptGeneration.drive.tokenEncryptionKey,
      envRefreshTokenPresent: Boolean(env.promptGeneration.drive.refreshToken),
      /**
       * The callback redirects the operator back to the PAGE they started
       * from, which lives in the web app. `corsOrigin` is already the web
       * app's origin, so there is one setting rather than two that can drift.
       */
      webBaseUrl: env.corsOrigin.split(',')[0]!.trim().replace(/\/$/, ''),
      tokenUrlOverride: env.promptGeneration.drive.tokenUrl,
      userinfoUrlOverride: env.promptGeneration.drive.userinfoUrl,
      authUrlOverride: env.promptGeneration.drive.authUrl,
    },
  });

  return app;
}
