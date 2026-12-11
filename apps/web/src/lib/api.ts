import type {
  AdminAccessView,
  AnalyticsFunnelsView,
  AdminAccountStatusChangeRequest,
  AdminCharacterContentAccess,
  AdminAccountStatusChangeResult,
  AdminSubscriptionChangeRequest,
  AdminUserDetail,
  AdminUserList,
  AdminUserSubscription,
  AdminUserWallets,
  AdminWalletAdjustmentRequest,
  AdminWalletAdjustmentResult,
  AdminWalletHistory,
  ApiError,
  AuditEntryView,
  AuthCredentials,
  AuthUser,
  BannerAudience,
  BannerDestinationKind,
  BannerProblem,
  BannerState,
  BannerStatus,
  HomeBannerSlot,
  ChatMessage,
  CharacterVisualIdentityResponse,
  ConversationOpeningResult,
  ConversationSummary,
  CustomerCommercialState,
  CustomerContentAccessResponse,
  CustomerContentUnlock,
  CustomerCheckout,
  PurchaseContext,
  CustomerPaymentView,
  SimulatedPaymentResult,
  CustomerEconomyCatalog,
  CustomerSubscriptionResponse,
  AdminPackVersion,
  AdminPlanVersion,
  AdminRulesetVersion,
  EconomyConfigurationView,
  EconomyPublishResult,
  EconomyPublishReview,
  PackDraftInput,
  PlanDraftInput,
  RulesetDraftInput,
  HealthResponse,
  MyAiCompanion,
  MyAiDraft,
  MyAiMessage,
  MyAiPhoto,
  PublicCharacter,
  SendMessageResult,
} from '@over18/shared';

/**
 * Single entry point for talking to the Over18 REST API.
 * The frontend never accesses the database directly — everything goes through
 * this client. All requests are credentialed so the HttpOnly session cookie
 * flows automatically; no tokens are ever stored in localStorage.
 */
export const API_URL: string = import.meta.env.VITE_API_URL ?? 'http://localhost:3001';

/** Error carrying the API's error envelope plus HTTP status. */
export class ApiRequestError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    /** The parsed error body, for endpoints whose envelope carries more (e.g. a list of validation messages). */
    public readonly details: unknown = null,
  ) {
    super(message);
    this.name = 'ApiRequestError';
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, {
    credentials: 'include',
    headers: init?.body ? { 'Content-Type': 'application/json' } : undefined,
    ...init,
  });
  if (!res.ok) {
    let code = 'request_failed';
    let message = `Request failed (${res.status}).`;
    let details: unknown = null;
    try {
      const body = (await res.json()) as Partial<ApiError>;
      details = body;
      if (body.error) code = body.error;
      if (body.message) message = body.message;
    } catch {
      // Non-JSON error body — keep the generic message.
    }
    throw new ApiRequestError(res.status, code, message, details);
  }
  // 204 No Content (a discard, a cancellation) has no body to parse.
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export function fetchHealth(): Promise<HealthResponse> {
  return request<HealthResponse>('/health');
}

export const charactersApi = {
  list(): Promise<PublicCharacter[]> {
    return request<PublicCharacter[]>('/api/characters');
  },
  get(characterId: string): Promise<PublicCharacter> {
    return request<PublicCharacter>(`/api/characters/${encodeURIComponent(characterId)}`);
  },
  /** US-16B: public visual identity + approved canonical gallery for a character. */
  visualIdentity(characterId: string): Promise<CharacterVisualIdentityResponse> {
    return request<CharacterVisualIdentityResponse>(
      `/api/characters/${encodeURIComponent(characterId)}/visual-identity`,
    );
  },
  /**
   * Her CONTENT collection — every publicly reachable clip she has, in full.
   *
   * Distinct from `visualIdentity`, which returns her canonical REFERENCE
   * images. Identity is who she is; this is what she has posted, and the Posts
   * tab must never substitute one for the other.
   */
  clips(characterId: string): Promise<{ clips: PublicClip[] }> {
    return request<{ clips: PublicClip[] }>(
      `/api/characters/${encodeURIComponent(characterId)}/clips`,
    );
  },
};

/**
 * "My AI" — the companions this user built.
 *
 * Every route here is scoped to the session on the server: there is no
 * `userId` parameter to pass and none to tamper with. The list returns what
 * the caller owns and nothing else.
 */
export const myAiApi = {
  /**
   * Everything the signed-in user has created, newest first.
   *
   * `serverTime` comes back so a free-photo countdown can be measured against
   * the clock that set its deadline rather than the device's own, which on a
   * phone that has been asleep is routinely minutes out.
   */
  list(): Promise<{ companions: MyAiCompanion[]; serverTime?: string }> {
    return request<{ companions: MyAiCompanion[]; serverTime?: string }>('/api/my-ai');
  },
  /**
   * Create one. Returns immediately with `status: 'generating'` — drawing her
   * takes the provider the better part of a minute, so the wizard hands over
   * to a waiting screen rather than holding a request open that long.
   */
  create(draft: MyAiDraft, requestKey: string): Promise<{ companion: MyAiCompanion }> {
    return request<{ companion: MyAiCompanion }>('/api/my-ai', {
      method: 'POST',
      // The key for this one tap. Repeated on a retry, the server answers
      // with the companion it already made rather than building a second.
      body: JSON.stringify({ ...draft, requestKey }),
    });
  },
  /** Poll one while she is generating. */
  get(id: string): Promise<{ companion: MyAiCompanion; serverTime?: string }> {
    return request<{ companion: MyAiCompanion; serverTime?: string }>(`/api/my-ai/${encodeURIComponent(id)}`);
  },

  /** Permanent: her row and her picture both go. 204, or 404 if she is not yours. */
  remove(id: string): Promise<void> {
    return request<void>(`/api/my-ai/${encodeURIComponent(id)}`, { method: 'DELETE' });
  },

  /** Her gallery: the original portrait first, then everything since. */
  photos(id: string): Promise<{ photos: MyAiPhoto[] }> {
    return request<{ photos: MyAiPhoto[] }>(`/api/my-ai/${encodeURIComponent(id)}/photos`);
  },

  /** Asks for another photograph of her. Costs money at the provider. */
  /**
   * Ask for another photograph: either an `outfit` id, which the SERVER turns
   * into a garment and a setting that suits it, or a `prompt` in the user's
   * own words. Never both — the API refuses that rather than guessing which
   * setting wins.
   */
  createPhoto(
    id: string,
    body: { prompt?: string; style: string; outfit?: string },
    requestKey: string,
  ): Promise<{ photo: MyAiPhoto }> {
    return request<{ photo: MyAiPhoto }>(`/api/my-ai/${encodeURIComponent(id)}/photos`, {
      method: 'POST',
      // See `create`. A repeat of this key is answered with the photograph
      // the first attempt commissioned, and costs nothing.
      body: JSON.stringify({ ...body, requestKey }),
    });
  },

  /**
   * Choose which photograph is her face. `null` goes back to the one she
   * arrived with. Answers with the whole companion, so the caller replaces
   * her rather than guessing what changed.
   */
  setProfilePhoto(id: string, photoId: string | null): Promise<{ companion: MyAiCompanion }> {
    return request<{ companion: MyAiCompanion }>(
      `/api/my-ai/${encodeURIComponent(id)}/profile-photo`,
      { method: 'PUT', body: JSON.stringify({ photoId }) },
    );
  },

  /** Her conversation, oldest first. She is the thread: no conversation id. */
  messages(id: string): Promise<{ messages: MyAiMessage[] }> {
    return request<{ messages: MyAiMessage[] }>(`/api/my-ai/${encodeURIComponent(id)}/messages`);
  },

  /** Say something to her. Returns the pair: what was said, and her answer. */
  say(id: string, body: string): Promise<{ messages: MyAiMessage[] }> {
    return request<{ messages: MyAiMessage[] }>(`/api/my-ai/${encodeURIComponent(id)}/messages`, {
      method: 'POST',
      body: JSON.stringify({ body }),
    });
  },

  /** `reference` removes her original portrait; she survives it. */
  removePhoto(id: string, photoId: string): Promise<void> {
    return request<void>(
      `/api/my-ai/${encodeURIComponent(id)}/photos/${encodeURIComponent(photoId)}`,
      { method: 'DELETE' },
    );
  },
};

export const conversationsApi = {
  /** Creates the conversation with a character, or reopens the existing one. */
  start(characterId: string): Promise<ConversationSummary> {
    return request<ConversationSummary>('/api/conversations', {
      method: 'POST',
      body: JSON.stringify({ characterId }),
    });
  },
  get(conversationId: string): Promise<ConversationSummary> {
    return request<ConversationSummary>(
      `/api/conversations/${encodeURIComponent(conversationId)}`,
    );
  },
  /**
   * Asks the character to speak first, in a conversation nobody has spoken in.
   *
   * Safe to call whenever a conversation opens: the server greets ONLY an empty
   * conversation, decided under a lock, so a second call, a second tab or a
   * retry all answer `created: false` rather than adding another greeting. It
   * does not reject when generation fails -- the answer is simply that there is
   * no greeting to show.
   */
  opening(conversationId: string): Promise<ConversationOpeningResult> {
    return request<ConversationOpeningResult>(
      `/api/conversations/${encodeURIComponent(conversationId)}/opening`,
      { method: 'POST' },
    );
  },
};

/**
 * One live voice call, as the API reports it.
 *
 * Mirrors the server's `PublicCallSession` (apps/api/src/services/
 * call-session-service.ts). Declared here rather than in `@over18/shared`
 * because the server does not share it either -- it is a response shape, and
 * the credentials the server holds for the call are deliberately NOT part of
 * it. Nothing in this object can reach the provider.
 */
export interface VoiceCallSession {
  id: string;
  status: 'pending' | 'active' | 'ended' | 'failed' | 'expired';
  voice: string;
  maxSeconds: number;
  startedAt: string | null;
  endedAt: string | null;
  durationSeconds: number | null;
  terminationReason: string | null;
}

/**
 * Live voice calls.
 *
 * THE BROWSER NEVER LEARNS WHERE THE PROVIDER IS. Starting a call returns a
 * session id and nothing else; the provider's URL and its short-lived client
 * secret are created by the server when our own relay socket connects, and are
 * never serialised into any response. The only socket this app opens is to our
 * API, carrying the session cookie.
 */
export const callsApi = {
  /** Claim a call for a conversation. 201 with a `pending` session. */
  start(conversationId: string): Promise<{ callSession: VoiceCallSession }> {
    return request<{ callSession: VoiceCallSession }>(
      `/api/conversations/${encodeURIComponent(conversationId)}/call`,
      { method: 'POST' },
    );
  },
  /** Current state of a call the caller owns. */
  get(callSessionId: string): Promise<{ callSession: VoiceCallSession }> {
    return request<{ callSession: VoiceCallSession }>(
      `/api/calls/${encodeURIComponent(callSessionId)}`,
    );
  },
  /**
   * Hang up. Idempotent: ending an ended call is not an error.
   *
   * `reason` says WHICH ending this was -- the person pressing End, the
   * countdown running out, or the socket dying under us. The server keeps an
   * allow-list and ignores anything it does not know, so this is a hint and
   * never a value the browser gets to write.
   */
  end(
    callSessionId: string,
    reason?: string,
  ): Promise<{ callSession: VoiceCallSession; alreadyEnded?: boolean }> {
    return request<{ callSession: VoiceCallSession; alreadyEnded?: boolean }>(
      `/api/calls/${encodeURIComponent(callSessionId)}/end`,
      { method: 'POST', body: JSON.stringify({ reason: reason ?? null }) },
    );
  },
};

export const messagesApi = {
  list(conversationId: string): Promise<ChatMessage[]> {
    return request<ChatMessage[]>(
      `/api/conversations/${encodeURIComponent(conversationId)}/messages`,
    );
  },
  /**
   * `requestMedia` is the explicit, deliberate trigger for a character to send
   * media. It is OMITTED for ordinary sends — including every send the chat UI
   * makes today — so normal conversation is never altered. The server ignores
   * it unless CHAT_MEDIA_ENABLED is on, and the server, never the model,
   * decides which asset is sent.
   */
  send(
    conversationId: string,
    content: string,
    requestMedia?: 'image' | 'video',
  ): Promise<SendMessageResult> {
    return request<SendMessageResult>(
      `/api/conversations/${encodeURIComponent(conversationId)}/messages`,
      {
        method: 'POST',
        body: JSON.stringify(requestMedia ? { content, requestMedia } : { content }),
      },
    );
  },
};

export const authApi = {
  register(credentials: AuthCredentials): Promise<AuthUser> {
    return request<AuthUser>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(credentials),
    });
  },
  login(credentials: AuthCredentials): Promise<AuthUser> {
    return request<AuthUser>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(credentials),
    });
  },
  logout(): Promise<{ ok: boolean }> {
    return request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' });
  },
  me(): Promise<AuthUser> {
    return request<AuthUser>('/api/auth/me');
  },
};

/**
 * P0.3 -- an asset's three independent facts, as the SERVER reads them.
 *
 *   role      what it is for          (the stored `kind` 'generated' is CONTENT)
 *   origin    where it came from      (never inferred from role or workflow)
 *   workflow  where it is in review   (`generated` and `under_review` are both pending)
 *
 * Distribution (Posts, Home, categories, Discovery) is reported separately and
 * is never implied by any of these.
 */
export interface AssetLifecycle {
  role: 'reference' | 'content' | 'chat';
  origin: 'generated' | 'manual' | 'imported' | 'legacy';
  workflow: 'pending_review' | 'approved' | 'rejected' | 'archived';
  /**
   * P0.4 -- what an operator may do next, decided by the SERVER from the same
   * rules it enforces. The admin screens draw a button per action here and
   * hold no lifecycle rule of their own.
   */
  actions: AssetAction[];
}

/** `publish` / `unpublish` are the Posts release; the UI says Release. */
export type AssetAction =
  | 'approve'
  | 'reject'
  | 'publish'
  | 'unpublish'
  | 'archive'
  | 'unarchive';

/** US-106 — admin content review. Uses the same session-cookie request helper. */
export interface ReviewAssetView extends AssetLifecycle {
  assetId: string;
  characterId: string;
  characterName: string;
  mediaType: 'image' | 'video';
  status: 'generated' | 'under_review' | 'approved' | 'rejected' | 'archived';
  contentRating: 'sfw' | 'explicit';
  /** The configured content requirement this item is filed under, if any. */
  requirementKey: string | null;
  isPrimary: boolean;
  /**
   * Opaque media locator (`/admin/content/assets/<id>/file`), or null when the
   * asset has no bytes. Replaced `storageKey`, which leaked the server's
   * filesystem path for generated assets and was a broken URL for them too.
   */
  previewUrl: string | null;
  createdAt: string;
  approvedAt: string | null;
  /** Released to her Posts tab, or null. */
  publishedAt: string | null;
  /** Archived (P0.4), or null. */
  archivedAt: string | null;
  provenance: {
    jobId: string | null;
    provider: string | null;
    model: string | null;
    generatedAt: string | null;
  };
}

export interface CharacterReviewSummary {
  characterId: string;
  characterName: string;
  pendingCount: number;
}

export interface LibraryAssetView extends ReviewAssetView {
  recencyBasis: 'approved' | 'added';
  recentAt: string;
}

export const contentLibraryApi = {
  list: (
    params: {
      characterId?: string;
      mediaType?: 'image' | 'video';
      search?: string;
      /**
       * An explicit status. The Library shows APPROVED content by default, so
       * a just-uploaded clip — which is `under_review` — is legitimately absent
       * from it. Passing the status is how a caller asks for the items that are
       * still waiting, using the filter the route has always accepted.
       */
      status?: 'generated' | 'under_review' | 'approved' | 'rejected' | 'archived';
    } = {},
  ) => {
    const q = new URLSearchParams();
    if (params.characterId) q.set('characterId', params.characterId);
    if (params.mediaType) q.set('mediaType', params.mediaType);
    if (params.search) q.set('search', params.search);
    if (params.status) q.set('status', params.status);
    const suffix = q.toString() ? `?${q}` : '';
    return request<{ recent: LibraryAssetView[]; assets: LibraryAssetView[]; filtered: boolean }>(
      `/admin/content/library${suffix}`,
    );
  },
  /**
   * Manual upload of one existing image/video file. Sent as multipart/form-data,
   * so the Content-Type header is left to the browser (it must supply the
   * boundary) — that is why this cannot use the JSON `request` helper.
   */
  upload: async (
    file: File,
    characterId: string,
    options: {
      /** 'sfw' is Regular, 'explicit' is Explicit. Omitted, the server defaults. */
      contentRating?: 'sfw' | 'explicit';
      /**
       * Which Character-page shelf this upload came from.
       *
       * The client names a SHELF and nothing else. The server derives the
       * asset's kind, its approval and which media types it will accept — a
       * browser can never say `kind`, because `kind` is what decides whether an
       * asset can reach a public surface or a private conversation.
       *
       * Omitted is the Content Library, which still queues for Review exactly
       * as it always has.
       */
      section?: 'regular' | 'explicit' | 'chat';
    } = {},
  ): Promise<LibraryAssetView> => {
    const form = new FormData();
    form.append('characterId', characterId);
    if (options.contentRating) form.append('contentRating', options.contentRating);
    if (options.section) form.append('section', options.section);
    form.append('file', file);
    const res = await fetch(`${API_URL}/admin/content/uploads`, {
      method: 'POST',
      credentials: 'include',
      body: form,
    });
    if (!res.ok) {
      let code = 'request_failed';
      let message = `Upload failed (${res.status}).`;
      try {
        const body = (await res.json()) as Partial<ApiError>;
        if (body.error) code = body.error;
        if (body.message) message = body.message;
      } catch {
        // Non-JSON error body — keep the generic message.
      }
      throw new ApiRequestError(res.status, code, message);
    }
    return (await res.json()) as LibraryAssetView;
  },
  /** Permanently deletes a Library asset and its stored file. */
  remove: (assetId: string) =>
    request<{ assetId: string; fileRemoved: boolean; fileWasMissing: boolean }>(
      `/admin/content/assets/${encodeURIComponent(assetId)}`,
      { method: 'DELETE' },
    ),
};

/* ------------------------------------------------------------------ *
 * Configurable content requirements
 *
 * Every category and quantity below arrives from the server. Nothing in this
 * application declares what a character needs — that lives in configuration.
 * ------------------------------------------------------------------ */

export type MediaTypeName = 'image' | 'video';

export interface ContentRequirementView {
  id: string;
  key: string;
  label: string;
  mediaType: MediaTypeName;
  requiredQuantity: number;
  /** Advisory policy, never a filter on what counts. */
  contentRating: 'sfw' | 'explicit' | null;
  enabled: boolean;
  assignPrimaryReference: boolean;
  position: number;
}

export interface ContentRequirementRowView extends ContentRequirementView {
  /** How many items are filed under this key — why deleting may be refused. */
  assignedAssetCount: number;
}

export interface RequirementTotals {
  items: number;
  images: number;
  videos: number;
}

export interface CharacterProgressView {
  characterId: string;
  characterName: string;
  displayName: string;
  required: number;
  approved: number;
  pending: number;
  missing: number;
  complete: boolean;
}

export interface RequirementEntryView {
  key: string;
  label: string;
  mediaType: MediaTypeName;
  contentRating: 'sfw' | 'explicit' | null;
  /** The configured quantity — the board renders this many capacity slots. */
  required: number;
  approved: number;
  pending: number;
  remaining: number;
  surplus: number;
  satisfied: boolean;
  assets: ReviewAssetView[];
}

export type TriageReason = 'uncategorised' | 'unknown_requirement' | 'media_mismatch';

export interface TriageAssetView extends ReviewAssetView {
  reason: TriageReason;
}

export interface ReviewWorkspaceView {
  characters: CharacterProgressView[];
  requirements: ContentRequirementView[];
  inbox: { unassignedCount: number };
  selected: {
    character: { id: string; name: string; displayName: string; status: string };
    totals: { required: number; approved: number; pending: number; missing: number; complete: boolean };
    requirements: RequirementEntryView[];
    triage: TriageAssetView[];
  } | null;
}

export interface InboxItemView {
  inboxId: string;
  status: 'unassigned' | 'assigned' | 'discarded';
  mediaType: MediaTypeName;
  originalName: string | null;
  byteSize: number;
  fileUrl: string | null;
  assignedAssetId: string | null;
  createdAt: string;
}

export interface RequirementDraft {
  label: string;
  mediaType: MediaTypeName;
  requiredQuantity?: number;
  contentRating?: 'sfw' | 'explicit' | null;
  enabled?: boolean;
  assignPrimaryReference?: boolean;
  position?: number;
}

export const contentRequirementsApi = {
  list: () =>
    request<{ requirements: ContentRequirementRowView[]; totals: RequirementTotals }>(
      '/admin/settings/content-requirements',
    ),
  /** What the configuration means for real characters, right now. */
  impact: () =>
    request<{ characters: CharacterProgressView[] }>(
      '/admin/settings/content-requirements/impact',
    ),
  create: (draft: RequirementDraft) =>
    request<ContentRequirementView>('/admin/settings/content-requirements', {
      method: 'POST',
      body: JSON.stringify(draft),
    }),
  update: (id: string, patch: Partial<RequirementDraft>) =>
    request<ContentRequirementView>(
      `/admin/settings/content-requirements/${encodeURIComponent(id)}`,
      { method: 'PATCH', body: JSON.stringify(patch) },
    ),
  remove: (id: string) =>
    request<void>(`/admin/settings/content-requirements/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
};

/* ------------------------------------------------------------------ *
 * App Categories (US-102.1)
 * ------------------------------------------------------------------ */

/**
 * A user-facing merchandising category.
 *
 * NOT a content requirement. Requirements describe what must be PRODUCED for a
 * character; these describe how already-approved content is ORGANISED in the
 * app. Separate endpoints, separate tables, no shared field.
 */
export interface AppCategoryView {
  id: string;
  /** Stable internal identity, fixed at creation. Renaming never changes it. */
  slug: string;
  name: string;
  tagline: string | null;
  enabled: boolean;
  position: number;
  /** Library items merchandised here, publishable or not (US-102.2). */
  assignedAssetCount: number;
  /** How many of those are approved right now, i.e. would actually appear. */
  publishableAssetCount?: number;
  createdAt: string;
  updatedAt: string;
}

export interface AppCategoryTotals {
  categories: number;
  enabled: number;
  assignedAssets: number;
}

export interface AppCategoryDraft {
  name: string;
  /** Omitted on create so the server derives it from the name. */
  slug?: string;
  tagline?: string | null;
  enabled?: boolean;
}

export const appCategoriesApi = {
  list: () =>
    request<{ categories: AppCategoryView[]; totals: AppCategoryTotals }>('/admin/app-categories'),
  create: (draft: AppCategoryDraft) =>
    request<AppCategoryView>('/admin/app-categories', {
      method: 'POST',
      body: JSON.stringify(draft),
    }),
  /** `slug` is deliberately absent: the server refuses it, and so does this. */
  update: (id: string, patch: Partial<Omit<AppCategoryDraft, 'slug'>>) =>
    request<AppCategoryView>(`/admin/app-categories/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  /** Returns how many items became unassigned. Never deletes an asset. */
  remove: (id: string) =>
    request<{ deleted: true; releasedAssetCount: number }>(
      `/admin/app-categories/${encodeURIComponent(id)}`,
      { method: 'DELETE' },
    ),
  /** Whole-list reorder. The server refuses anything but an exact permutation. */
  reorder: (orderedIds: string[]) =>
    request<{ categories: AppCategoryView[] }>('/admin/app-categories/order', {
      method: 'PUT',
      body: JSON.stringify({ orderedIds }),
    }),
};

/* ------------------------------------------------------------------ *
 * Category merchandising (US-102.2)
 * ------------------------------------------------------------------ */

/** One approved asset as it sits inside a category. */
export interface CategoryAssetView {
  assetId: string;
  characterId: string;
  characterName: string;
  mediaType: 'image' | 'video';
  contentRating: string;
  /** Advisory. Never a reason an item is or is not publishable. */
  isPrimary: boolean;
  status: string;
  position: number;
  featured: boolean;
  /**
   * False when the app would not render this item — it lost approval, its
   * character was retired, it is not content, or it has no file.
   */
  publishable: boolean;
  /** Which rule it fails, or null when it fails none. */
  ineligibleReason: HomeIneligibility | null;
  previewUrl: string | null;
  addedAt: string;
}

/**
 * Why an assigned item cannot appear on Home.
 *
 * Mirrors the API's `HomeIneligibility`. The server decides — this list exists
 * so the operator can be told which rule was hit, not so the client can decide
 * for itself.
 */
export type HomeIneligibility =
  | 'not_approved'
  | 'not_content'
  | 'character_inactive'
  | 'no_media';

/** An approved Library asset offered by the picker. */
export interface CandidateAssetView {
  assetId: string;
  characterId: string;
  characterName: string;
  mediaType: 'image' | 'video';
  contentRating: string;
  isPrimary: boolean;
  previewUrl: string | null;
  approvedAt: string | null;
  categoryCount: number;
  inThisCategory: boolean;
  /** Assignable, but not renderable yet — usually an unpublished character. */
  ineligibleReason: HomeIneligibility | null;
}

export interface AddOutcome {
  assetId: string;
  added: boolean;
  reason?: 'not_found' | 'already_present' | HomeIneligibility;
  status?: string;
}

export interface CategoryAssetTotals {
  assigned: number;
  publishable: number;
  featured: number;
}

export interface CandidateQuery {
  characterId?: string;
  mediaType?: 'image' | 'video';
  contentRating?: string;
  search?: string;
  categoryId?: string;
  excludeAssigned?: boolean;
}

function queryString(params: Record<string, string | boolean | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === '' || value === false) continue;
    search.set(key, String(value));
  }
  const encoded = search.toString();
  return encoded ? `?${encoded}` : '';
}

export const merchandisingApi = {
  /** Resolves the workspace URL's stable slug. */
  categoryBySlug: (slug: string) =>
    request<{
      id: string;
      slug: string;
      name: string;
      tagline: string | null;
      enabled: boolean;
      position: number;
    }>(`/admin/app-categories/by-slug/${encodeURIComponent(slug)}`),

  /** Everything assigned, including items that lost approval (flagged). */
  contents: (categoryId: string) =>
    request<{ assets: CategoryAssetView[]; totals: CategoryAssetTotals }>(
      `/admin/app-categories/${encodeURIComponent(categoryId)}/assets`,
    ),

  /** The picker. Approved content only — enforced server-side. */
  candidates: (query: CandidateQuery = {}) =>
    request<{ assets: CandidateAssetView[] }>(
      `/admin/app-categories/candidates${queryString({ ...query })}`,
    ),

  add: (categoryId: string, assetIds: string[]) =>
    request<{ outcomes: AddOutcome[]; added: number; refused: number }>(
      `/admin/app-categories/${encodeURIComponent(categoryId)}/assets`,
      { method: 'POST', body: JSON.stringify({ assetIds }) },
    ),

  /** Removes links only. The Library asset is never touched. */
  remove: (categoryId: string, assetIds: string[]) =>
    request<{ removed: number }>(
      `/admin/app-categories/${encodeURIComponent(categoryId)}/assets/remove`,
      { method: 'POST', body: JSON.stringify({ assetIds }) },
    ),

  reorder: (categoryId: string, orderedAssetIds: string[]) =>
    request<{ assets: CategoryAssetView[] }>(
      `/admin/app-categories/${encodeURIComponent(categoryId)}/assets/order`,
      { method: 'PUT', body: JSON.stringify({ orderedAssetIds }) },
    ),

  setFeatured: (categoryId: string, assetId: string, featured: boolean) =>
    request<{ assets: CategoryAssetView[] }>(
      `/admin/app-categories/${encodeURIComponent(categoryId)}/assets/${encodeURIComponent(assetId)}`,
      { method: 'PATCH', body: JSON.stringify({ featured }) },
    ),
};

/* ------------------------------------------------------------------ *
 * Play with me — a derived rail, presented as a category
 *
 * The board sends the CLIPS it rendered, exactly as it does for a real
 * category. The server maps them to the characters behind them, because that
 * is what the order is keyed on — the clip a character shows is derived and
 * changes when her content does.
 *
 * There is deliberately no add, no remove and no feature: membership is the
 * video rule, not a list an operator edits.
 * ------------------------------------------------------------------ */

/** The reserved slug the categories list pins and the board routes on. */
export const PLAY_WITH_ME_SLUG = 'play-with-me';
export const PLAY_WITH_ME_NAME = 'Play with me';

export interface PlayWithMeContentsState {
  /** True when an operator order is saved; false while the rail is alphabetical. */
  ordered: boolean;
  assets: CategoryAssetView[];
}

export const playWithMeApi = {
  contents: () => request<PlayWithMeContentsState>('/admin/home/play-with-me/contents'),
  reorder: (orderedAssetIds: string[]) =>
    request<PlayWithMeContentsState>('/admin/home/play-with-me/order', {
      method: 'PUT',
      body: JSON.stringify({ orderedAssetIds }),
    }),
  /** Back to alphabetical. Deletes the saved order; touches nothing else. */
  clearOrder: () =>
    request<PlayWithMeContentsState>('/admin/home/play-with-me/order', { method: 'DELETE' }),
};

/* ------------------------------------------------------------------ *
 * Home banners (US-102.3)
 * ------------------------------------------------------------------ */

export interface BannerCreativeView {
  id: string;
  mimeType: string;
  mediaType: 'image' | 'video';
  byteSize: number;
  originalName: string | null;
  /** Advisory. Null when the format did not expose them. */
  width: number | null;
  height: number | null;
  /** Opaque, id-keyed media route. Never a storage path. */
  fileUrl: string;
  createdAt: string;
}

export interface BannerDestinationView {
  kind: BannerDestinationKind;
  categoryId: string | null;
  characterId: string | null;
  assetId: string | null;
  url: string | null;
  /** Resolved server-side. Null when the destination is broken. */
  label: string | null;
}

export interface HomeBannerView {
  id: string;
  title: string;
  subtitle: string | null;
  ctaLabel: string | null;
  creative: BannerCreativeView | null;
  destination: BannerDestinationView;
  status: BannerStatus;
  audience: BannerAudience;
  startsAt: string | null;
  endsAt: string | null;
  scheduleTimezone: string | null;
  /** Which Home slot this banner renders in (US-102.4). */
  slot: HomeBannerSlot;
  position: number;
  publishedAt: string | null;
  /** Derived per read — never stored. See @over18/shared. */
  state: BannerState;
  problems: BannerProblem[];
  createdAt: string;
  updatedAt: string;
}

export interface BannerCreativeRequirements {
  acceptedMimeTypes: string[];
  maxBytes: number;
  maxLabel: string;
  recommendedAspect: string;
  recommendedMinWidth: number;
  dimensionsEnforced: false;
}

export interface BannerDestinationOptions {
  categories: Array<{ id: string; name: string; slug: string }>;
  characters: Array<{ id: string; name: string; displayName: string }>;
  content: Array<{ id: string; characterId: string; characterName: string }>;
}

export interface HomeBannerDraft {
  title: string;
  subtitle?: string | null;
  ctaLabel?: string | null;
  creativeId?: string | null;
  destinationKind: BannerDestinationKind;
  destinationCategoryId?: string | null;
  destinationCharacterId?: string | null;
  destinationAssetId?: string | null;
  destinationUrl?: string | null;
  audience?: BannerAudience;
  slot?: HomeBannerSlot;
  startsAt?: string | null;
  endsAt?: string | null;
  scheduleTimezone?: string | null;
}

export const homeBannersApi = {
  list: () =>
    request<{
      banners: HomeBannerView[];
      totals: { total: number; live: number; scheduled: number; needsAttention: number };
      requirements: BannerCreativeRequirements;
    }>('/admin/home-banners'),
  get: (id: string) => request<HomeBannerView>(`/admin/home-banners/${encodeURIComponent(id)}`),
  /** Always creates a DRAFT — the server ignores any status sent. */
  create: (draft: HomeBannerDraft) =>
    request<HomeBannerView>('/admin/home-banners', {
      method: 'POST',
      body: JSON.stringify(draft),
    }),
  /** Never changes lifecycle state; publish/unpublish are separate actions. */
  update: (id: string, patch: Partial<HomeBannerDraft>) =>
    request<HomeBannerView>(`/admin/home-banners/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  publish: (id: string) =>
    request<HomeBannerView>(`/admin/home-banners/${encodeURIComponent(id)}/publish`, {
      method: 'POST',
    }),
  unpublish: (id: string) =>
    request<HomeBannerView>(`/admin/home-banners/${encodeURIComponent(id)}/unpublish`, {
      method: 'POST',
    }),
  /** Deletes the banner only — the creative row and file survive. */
  remove: (id: string) =>
    request<{ deleted: true; creativeKept: true }>(
      `/admin/home-banners/${encodeURIComponent(id)}`,
      { method: 'DELETE' },
    ),
  /** US-102.4: ordering is per SLOT — position is an order within a slot. */
  reorder: (slot: HomeBannerSlot, orderedIds: string[]) =>
    request<{ banners: HomeBannerView[] }>('/admin/home-banners/order', {
      method: 'PUT',
      body: JSON.stringify({ slot, orderedIds }),
    }),
  destinations: () => request<BannerDestinationOptions>('/admin/home-banners/destinations'),
  requirements: () =>
    request<BannerCreativeRequirements>('/admin/home-banners/creative-requirements'),
  /**
   * Uploads a dedicated banner creative. Multipart, so it bypasses `request`'s
   * JSON handling — the same shape the Library upload client uses.
   */
  async uploadCreative(file: File): Promise<BannerCreativeView> {
    const body = new FormData();
    body.append('file', file);
    const res = await fetch(`${API_URL}/admin/home-banners/creatives`, {
      method: 'POST',
      credentials: 'include',
      body,
    });
    if (!res.ok) {
      let code = 'upload_failed';
      let message = `Upload failed (${res.status}).`;
      try {
        const parsed = (await res.json()) as Partial<ApiError>;
        if (parsed.error) code = parsed.error;
        if (parsed.message) message = parsed.message;
      } catch {
        // Non-JSON error body — keep the generic message.
      }
      throw new ApiRequestError(res.status, code, message);
    }
    return (await res.json()) as BannerCreativeView;
  },
};

/* ------------------------------------------------------------------ *
 * Public Home & Discovery (US-102.4)
 * ------------------------------------------------------------------ */

export interface PublicClip {
  id: string;
  mediaType: 'image' | 'video';
  /**
   * Present on her own collection (`/api/characters/:id/clips`), which is the
   * only endpoint that needs it: Home's lists are filtered server-side, so
   * nothing explicit ever reaches them. Undefined means "not reported", never
   * "sfw" -- see PublicClipView on the server.
   */
  contentRating?: 'sfw' | 'explicit';
  /** Opaque, id-keyed route. Never a storage key or path. */
  url: string;
  characterId: string;
  characterName: string;
  /**
   * Her CONFIRMED age, or null when nobody has set one.
   *
   * Confirmed only, like every other customer-facing surface -- never the
   * apparent-age band, never the persona's guess. Null renders no age, exactly
   * as Play with me does.
   */
  characterAge: number | null;
}

export interface PublicCharacterCard {
  id: string;
  /** Stable slug — the local clip manifest keys on it. */
  name: string;
  displayName: string;
  shortBio: string;
  /**
   * The character's portrait, resolved server-side from her active identity's
   * first canonical reference (P0.2). An opaque locator — never a storage key,
   * a path, or the `characters.profile_image` column read raw.
   */
  profileImage: string | null;
  /** Real App Category membership; the card chips render these. */
  categories: Array<{ slug: string; name: string }>;
  clip: PublicClip | null;
}

/**
 * A Play with Me card — Home's own shape, narrower than `PublicCharacterCard`.
 *
 * `name`, `shortBio` and `profileImage` are absent: the rail renders a video
 * tile, a display name, an age and up to two category chips, and never read
 * them. `/api/browse/characters` still serves the wider shape unchanged.
 *
 * `apparentAgeBand` is the ONE Visual Identity value a card needs. It used to
 * arrive from a per-card `/api/characters/:id/visual-identity` request — six
 * requests for a six-card rail, of which everything but this one string was
 * discarded. The band now travels with the card and `adultAgeFromBand` turns it
 * into exactly the label it always did. `null` means no active identity or no
 * band recorded, which is precisely the state a failed or empty fetch produced,
 * and it lands on the same default age.
 */
export interface PublicPlayWithMeCard {
  id: string;
  displayName: string;
  /**
   * Her stated age, or null when she has no persona age. Preferred over the
   * band -- see `displayAge`. The band says how old she LOOKS; this is how old
   * she IS, and it is the number an operator edits on her profile.
   */
  age: number | null;
  /** Raw apparent-age band, or null. Used only when there is no stated age. */
  apparentAgeBand: string | null;
  /** Real App Category membership; the card chips render these. */
  categories: Array<{ slug: string; name: string }>;
  clip: PublicClip | null;
}

/** One lobby category pill — an enabled App Category, in the operator's order. */
export interface PublicCategoryPill {
  id: string;
  slug: string;
  name: string;
}

export interface PublicHomeBanner {
  id: string;
  title: string;
  subtitle: string | null;
  ctaLabel: string | null;
  creativeUrl: string | null;
  creativeMediaType: 'image' | 'video' | null;
  destination: {
    kind: string;
    categoryId: string | null;
    characterId: string | null;
    assetId: string | null;
    url: string | null;
  };
}

export interface PublicCategoryRail {
  id: string;
  slug: string;
  name: string;
  tagline: string | null;
  clips: PublicClip[];
}

export interface PublicHome {
  banners: Record<HomeBannerSlot, PublicHomeBanner[]>;
  hero: PublicClip[];
  playWithMe: PublicPlayWithMeCard[];
  categories: PublicCategoryRail[];
  /**
   * The category pills, in the operator's CMS order — the same list
   * `/api/categories` serves, built from the rows Home composition already
   * reads. Home used to fetch it in a second request; that round trip is gone.
   */
  categoryPills: PublicCategoryPill[];
  /**
   * The first page of the results grid under the search box — the same clips,
   * in the same order, that an unfiltered `/api/browse/clips` returned, bounded
   * instead of unbounded. The grid renders its familiar content on arrival
   * without the browser downloading the whole public corpus to do it; searching
   * or picking a pill goes back to `/api/browse/clips` for the real answer.
   */
  browseClips: PublicClip[];
}

export interface PublicDiscoveryCategory {
  id: string;
  slug: string;
  name: string;
}

export const homeApi = {
  get: () => request<PublicHome>('/api/home'),
  /**
   * The Play with me population, on its own.
   *
   * SAME SHAPE, SAME RULE, SAME SERVER FUNCTION as `home.playWithMe`. Swipe
   * reads this; Home reads the copy embedded in `/api/home`. Neither is a
   * fallback for the other and there is no third source — `charactersApi.list()`
   * is NOT a population for these surfaces, because it returns every active
   * character whether or not she has published anything, which is exactly how
   * the deck used to fill up with characters the rail had already dropped.
   *
   * Every card here is eligible by construction: the server drops a character
   * with no publicly reachable video rather than returning her with a null clip.
   */
  playWithMe: () => request<{ characters: PublicPlayWithMeCard[] }>('/api/play-with-me'),
  /** The lobby's category pills — App Categories, the one editorial system. */
  categories: () => request<{ categories: PublicCategoryPill[] }>('/api/categories'),
  /**
   * The character grid. Omitting `category` is the unfiltered "All" state, and
   * is why search works before any category has been configured.
   */
  browse: (params: { category?: string | null; q?: string | null } = {}) => {
    const search = new URLSearchParams();
    if (params.category) search.set('category', params.category);
    if (params.q) search.set('q', params.q);
    const qs = search.toString();
    return request<{ characters: PublicCharacterCard[] }>(
      `/api/browse/characters${qs ? `?${qs}` : ''}`,
    );
  },
  /**
   * The SEARCH GRID: real CMS content assets, never characters.
   *
   * Each item carries its own asset id and an opaque `/api/media/assets/:id/file`
   * url. There is no fallback shape — a character with nothing published simply
   * contributes no results, and an empty array renders the empty state.
   */
  browseClips: (params: { category?: string | null; q?: string | null } = {}) => {
    const search = new URLSearchParams();
    if (params.category) search.set('category', params.category);
    if (params.q) search.set('q', params.q);
    const qs = search.toString();
    return request<{ clips: PublicClip[] }>(`/api/browse/clips${qs ? `?${qs}` : ''}`);
  },
};

/**
 * Favourites — the user's saved characters. AUTHENTICATED, always.
 *
 * `credentials: 'include'` is already the default for every call through
 * `request`, so the HttpOnly session cookie carries the identity and no user id
 * is ever sent from the browser. A signed-out caller gets 401 from all three.
 *
 * THE SERVER IS THE SOURCE OF TRUTH. Nothing in this feature is written to
 * localStorage; the browser holds only what it read back from here, which is
 * why a favourite survives a refresh, a new session and another device.
 */
export interface FavouritesResponse {
  /**
   * The gallery cards, composed exactly as Play with me composes them. `clip`
   * is null for a saved character with no currently publishable video — the
   * page renders no tile for her rather than substituting an image.
   */
  favourites: PublicPlayWithMeCard[];
  /**
   * The raw persisted relationship, unfiltered by eligibility. This is what the
   * heart reflects: a character can be saved while temporarily unrenderable,
   * and her heart must stay filled through that.
   */
  characterIds: string[];
}

export const favouritesApi = {
  list: () => request<FavouritesResponse>('/api/favourites'),
  /** Save. Idempotent — repeating it leaves her favourited, never toggles. */
  add: (characterId: string) =>
    request<{ favourited: boolean }>(`/api/favourites/${encodeURIComponent(characterId)}`, {
      method: 'PUT',
    }),
  /** Remove. The filled heart is the only caller. */
  remove: (characterId: string) =>
    request<{ favourited: boolean }>(`/api/favourites/${encodeURIComponent(characterId)}`, {
      method: 'DELETE',
    }),
};

/**
 * The customer economy READ endpoints -- the only two the backend has. Both
 * need a session (401 otherwise) and answer 503 `economy_unavailable` while
 * the economy is switched off. Nothing here buys, spends, quotes or grants.
 */
export const CUSTOMER_ECONOMY_ENDPOINTS = {
  catalog: '/api/economy/catalog',
  commercialState: '/api/me/commercial-state',
} as const;

export const economyApi = {
  catalog: () => request<CustomerEconomyCatalog>(CUSTOMER_ECONOMY_ENDPOINTS.catalog),
  commercialState: () => request<CustomerCommercialState>(CUSTOMER_ECONOMY_ENDPOINTS.commercialState),
};

/**
 * A subscriber's own subscription. `detail` carries what the commercial state
 * cannot -- the exact plan version held (so a withdrawn plan still describes
 * itself), when it started, and what was last paid.
 *
 * `cancel` ends Premium at the end of the period already paid for. There is no
 * change-plan and no resume call because the backend has neither: see
 * routes/customer-subscription.ts for why.
 */
export const subscriptionApi = {
  detail: () => request<CustomerSubscriptionResponse>('/api/me/subscription'),
  cancel: () => request<CustomerSubscriptionResponse>('/api/me/subscription/cancel', { method: 'POST' }),
};

export const discoveryApi = {
  categories: () => request<{ categories: PublicDiscoveryCategory[] }>('/api/discovery/categories'),
  clips: (params: { category?: string | null; q?: string | null; limit?: number; offset?: number }) => {
    const search = new URLSearchParams();
    if (params.category) search.set('category', params.category);
    if (params.q) search.set('q', params.q);
    if (params.limit != null) search.set('limit', String(params.limit));
    if (params.offset != null) search.set('offset', String(params.offset));
    const qs = search.toString();
    return request<{ clips: PublicClip[]; total: number; maxLimit: number }>(
      `/api/discovery/clips${qs ? `?${qs}` : ''}`,
    );
  },
};

/* ------------------------------------------------------------------ *
 * Admin Home composition & Discovery management (US-102.4)
 * ------------------------------------------------------------------ */

export interface HomeCategoryView {
  id: string;
  slug: string;
  name: string;
  tagline: string | null;
  enabled: boolean;
  homePublished: boolean;
  homePosition: number;
  publishableAssetCount: number;
  assetCount: number;
  wouldRenderEmpty: boolean;
}

export interface HeroClipAdminView {
  assetId: string;
  characterId: string;
  characterName: string;
  mediaType: 'image' | 'video';
  status: string;
  publishable: boolean;
  position: number;
  previewUrl: string | null;
}

export interface HeroCandidateView {
  assetId: string;
  characterId: string;
  characterName: string;
  mediaType: 'image' | 'video';
  previewUrl: string | null;
  approvedAt: string | null;
  inHero: boolean;
}

export const adminHomeApi = {
  overview: () =>
    request<{
      categories: HomeCategoryView[];
      hero: HeroClipAdminView[];
      /**
       * What the public Hero is borrowing because nothing is assigned. Always
       * empty once `hero` has anything in it — a configured Hero is never
       * topped up. Never stored, never an assignment.
       */
      heroFallback: PublicClip[];
    }>('/admin/home'),
  preview: () =>
    request<{ generatedAt: string; newVisitor: PublicHome; returning: PublicHome }>(
      '/admin/home/preview',
    ),
  setPublished: (categoryId: string, homePublished: boolean) =>
    request<HomeCategoryView>(`/admin/home/categories/${encodeURIComponent(categoryId)}`, {
      method: 'PATCH',
      body: JSON.stringify({ homePublished }),
    }),
  orderCategories: (orderedIds: string[]) =>
    request<{ categories: HomeCategoryView[] }>('/admin/home/categories/order', {
      method: 'PUT',
      body: JSON.stringify({ orderedIds }),
    }),
  heroCandidates: () =>
    request<{ candidates: HeroCandidateView[] }>('/admin/home/hero/candidates'),
  addHero: (assetIds: string[]) =>
    request<{ outcomes: Array<{ assetId: string; added: boolean; reason?: string }>; clips: HeroClipAdminView[] }>(
      '/admin/home/hero',
      { method: 'POST', body: JSON.stringify({ assetIds }) },
    ),
  removeHero: (assetId: string) =>
    request<{ removed: true; assetKept: true; clips: HeroClipAdminView[] }>(
      `/admin/home/hero/${encodeURIComponent(assetId)}`,
      { method: 'DELETE' },
    ),
  orderHero: (orderedIds: string[]) =>
    request<{ clips: HeroClipAdminView[] }>('/admin/home/hero/order', {
      method: 'PUT',
      body: JSON.stringify({ orderedIds }),
    }),
};

export interface KeywordView {
  id: string;
  key: string;
  label: string;
  assetCount: number;
}

export interface DiscoveryCategoryView {
  id: string;
  slug: string;
  name: string;
  enabled: boolean;
  position: number;
  keywords: KeywordView[];
  matchCount: number;
}

export interface TaggableAssetView {
  assetId: string;
  characterId: string;
  characterName: string;
  mediaType: 'image' | 'video';
  previewUrl: string | null;
  keywords: KeywordView[];
}

/** PRD v1.2 §34 -- operator access and the audit log. */
export interface AuditPage {
  entries: AuditEntryView[];
  nextCursor: number | null;
}

export interface AuditFilters {
  objectType?: string;
  actorUserId?: string;
}

function auditQuery(filters: AuditFilters & { before?: number; limit?: number }): string {
  const params = new URLSearchParams();
  if (filters.limit !== undefined) params.set('limit', String(filters.limit));
  if (filters.before !== undefined) params.set('before', String(filters.before));
  if (filters.objectType) params.set('objectType', filters.objectType);
  if (filters.actorUserId) params.set('actorUserId', filters.actorUserId);
  const qs = params.toString();
  return qs ? `?${qs}` : '';
}

export const adminAccessApi = {
  me: () => request<AdminAccessView>('/admin/me/access'),
  audit: (filters: AuditFilters & { before?: number; limit?: number } = {}) =>
    request<AuditPage>(`/admin/audit${auditQuery(filters)}`),
  /** A plain URL: the browser downloads it with the session cookie. */
  exportUrl: (filters: AuditFilters = {}) => `${API_URL}/admin/audit/export.csv${auditQuery(filters)}`,
};

/** Credits Store PR 3 -- the funnels (`analytics.read`) and the export (`analytics.export`). */
export interface AnalyticsWindow {
  from?: string;
  to?: string;
}

function windowQuery(window: AnalyticsWindow): string {
  const params = new URLSearchParams();
  if (window.from) params.set('from', window.from);
  if (window.to) params.set('to', window.to);
  const qs = params.toString();
  return qs ? `?${qs}` : '';
}

export const adminAnalyticsApi = {
  funnels: (window: AnalyticsWindow = {}) => request<AnalyticsFunnelsView>(`/admin/analytics/funnels${windowQuery(window)}`),
  /** A plain URL: the browser downloads it with the session cookie. */
  exportUrl: (window: AnalyticsWindow = {}) => `${API_URL}/admin/analytics/events/export.csv${windowQuery(window)}`,
};

/* ------------------------------------------------------------------ *
 * Admin -> Economy preview: the P1.3 wire contract
 *
 * A MIRROR of `EconomyPreview` in apps/api/src/services/economy-preview.ts,
 * which is not in @over18/shared. Keep the two in step; moving the type into
 * the shared package would remove the duplication.
 * ------------------------------------------------------------------ */

export interface PreviewMoney {
  amount: string;
  currency: string;
}
export type PreviewSource = 'live' | 'draft';
export type PreviewGuardState = 'ok' | 'below_threshold' | 'not_evaluated';
export interface PreviewGap {
  reason:
    | 'usage_not_supplied'
    | 'unit_mismatch'
    | 'rate_not_supplied'
    | 'endpoint_not_declared'
    | 'mixed_currencies'
    | 'ai_provider_cost_incomplete'
    | 'sales_channel_not_supplied'
    | 'infrastructure_not_supplied'
    | 'grant_cost_incomplete'
    | 'no_purchasable_pack'
    | 'currency_mismatch';
  ref: string;
}
export type PreviewAiProviderCost =
  | {
      status: 'complete';
      total: PreviewMoney;
      base: PreviewMoney;
      regionalPremium: PreviewMoney | null;
      lines: Array<{ provider: string; meter: string; kind: string; quantity: string; cost: PreviewMoney; source: string | null }>;
      observedAt: string | null;
      ageDays: number | null;
    }
  | { status: 'incomplete'; gaps: PreviewGap[] };
export interface PreviewOtherCosts {
  lines: Array<{ kind: 'infrastructure' | 'telephony' | 'other'; label: string | null; cost: PreviewMoney }>;
  infrastructure: 'supplied' | 'not_supplied';
}
type PreviewNet<Row> = { status: 'complete'; channels: Array<{ channel: string } & Row> } | { status: 'incomplete'; gaps: PreviewGap[] };

export interface EconomyPreviewResponse {
  asOf: string;
  mode: 'drafted' | 'live';
  configuration: {
    plans: Array<{ code: string; version: number; source: PreviewSource; isPurchasable: boolean }>;
    packs: Array<{ code: string; version: number; source: PreviewSource; isPurchasable: boolean }>;
    ruleset: { version: number; source: PreviewSource } | null;
  };
  ladders: Array<{
    currency: string;
    rungs: Array<{ code: string; credits: number; price: PreviewMoney; perCredit: PreviewMoney; isBestValue: boolean }>;
    spreadPercent: string | null;
    issues: Array<{ kind: 'inverted' | 'flat'; rung: string; previous: string }>;
  }>;
  grants: Array<{
    plan: string;
    version: number;
    source: PreviewSource;
    monthlyCredits: number;
    buys: Array<{ action: string; unit: 'per_action' | 'per_minute'; creditCost: number; quantity: number }>;
    worstCaseAiProviderCost:
      | { status: 'complete'; action: string; cost: PreviewMoney }
      | { status: 'incomplete'; knownWorst: { action: string; cost: PreviewMoney } | null; missingCosts: string[] }
      | { status: 'no_actions' };
  }>;
  actions: Array<{
    action: string;
    actionType: string;
    qualityTier: string;
    maxDurationSeconds: number | null;
    unit: 'per_action' | 'per_minute';
    creditCost: number;
    runtime: string;
    cashPrice: Array<{ pack: string; price: PreviewMoney }>;
    aiProviderCost: PreviewAiProviderCost;
    aiProviderCostPerCredit: PreviewMoney | null;
    grossMargins: Array<{ pack: string; grossMarginPercent: string; costMultiple: string }>;
    otherCosts: PreviewOtherCosts;
    net: PreviewNet<{ rungs: Array<{ pack: string; deductions: PreviewMoney; contribution: PreviewMoney; netMarginPercent: string }> }>;
    guard: PreviewGuardState;
    netGuard: PreviewGuardState;
  }>;
  subscriptions: Array<{
    plan: string;
    version: number;
    source: PreviewSource;
    pricePerMonth: PreviewMoney;
    includedUsage: PreviewAiProviderCost;
    grantWorstCase: { status: 'complete'; action: string | null; cost: PreviewMoney } | { status: 'incomplete'; gaps: PreviewGap[] };
    otherCosts: PreviewOtherCosts;
    net: PreviewNet<{ deductions: PreviewMoney; contribution: PreviewMoney; netMarginPercent: string }>;
  }>;
  disabledActions: string[];
  configurationIssues: Array<{ action: string; reason: string }>;
  inputs: {
    missingAiProviderCosts: string[];
    unmatched: string[];
    unusedRates: string[];
    unitMismatches: string[];
    currencyMismatches: string[];
    undated: string[];
    stale: Array<{ input: string; ageDays: number }>;
    futureDated: string[];
  };
  marginGuard: {
    status: 'not_configured' | 'evaluated';
    minGrossMarginPercent: number | null;
    maxCostAgeDays: number | null;
    warnings: Array<{ action: string; pack: string; grossMarginPercent: string }>;
    notEvaluated: Array<{ action: string; reason: string }>;
    net: {
      status: 'not_configured' | 'evaluated';
      minNetMarginPercent: number | null;
      warnings: Array<{ action: string; channel: string; pack: string; netMarginPercent: string }>;
      notEvaluated: Array<{ action: string; reason: string }>;
    };
  };
  parity: { thinnestAction: string; highestCostPerCredit: PreviewMoney; lowestCostPerCredit: PreviewMoney } | null;
  caveats: string[];
  precision: Record<string, number>;
}

/**
 * The preview request. The cost inputs (providers, rates, usage, sales
 * channels, other costs) travel as the admin wrote them; the server validates
 * every field and answers 400 `invalid_preview_input` with all its messages.
 */
export interface EconomyPreviewRequest {
  mode: 'drafted' | 'live';
  marginGuard: {
    minGrossMarginPercent: number | null;
    minNetMarginPercent: number | null;
    maxCostAgeDays: number | null;
  };
  providers?: unknown;
  rates?: unknown;
  usage?: unknown;
  salesChannels?: unknown;
  otherCosts?: unknown;
}

/**
 * Admin -> Economy (P1.3 backend, P1.4 screens). The ONLY admin economy
 * endpoint the server has: a read-only preview behind `economy.manage`. It
 * publishes, schedules and stores nothing.
 */
export const adminEconomyApi = {
  preview: (body: EconomyPreviewRequest) =>
    request<EconomyPreviewResponse>('/admin/economy/preview', { method: 'POST', body: JSON.stringify(body) }),
  /** Every plan, pack and ruleset version with its state, and the key catalogue. */
  configuration: () => request<EconomyConfigurationView>('/admin/economy/configuration'),
  savePlanDraft: (code: string, body: PlanDraftInput & { reason?: string | null }) =>
    request<AdminPlanVersion>(`/admin/economy/plans/${encodeURIComponent(code)}/draft`, { method: 'PUT', body: JSON.stringify(body) }),
  discardPlanDraft: (code: string) =>
    request<void>(`/admin/economy/plans/${encodeURIComponent(code)}/draft`, { method: 'DELETE' }),
  savePackDraft: (code: string, body: PackDraftInput & { reason?: string | null }) =>
    request<AdminPackVersion>(`/admin/economy/packs/${encodeURIComponent(code)}/draft`, { method: 'PUT', body: JSON.stringify(body) }),
  discardPackDraft: (code: string) =>
    request<void>(`/admin/economy/packs/${encodeURIComponent(code)}/draft`, { method: 'DELETE' }),
  /** Action costs, allowances and rewards are one draft, always saved whole. */
  saveRulesetDraft: (body: RulesetDraftInput & { reason?: string | null }) =>
    request<AdminRulesetVersion>('/admin/economy/ruleset/draft', { method: 'PUT', body: JSON.stringify(body) }),
  discardRulesetDraft: () => request<void>('/admin/economy/ruleset/draft', { method: 'DELETE' }),
  /** The old -> new comparison of every open draft, with blocking errors and warnings. */
  review: () => request<EconomyPublishReview>('/admin/economy/publish/review'),
  /** Publishes every open draft together -- exactly the drafts the review token names. */
  publish: (body: { reason: string; effectiveFrom: string | null; draftSetToken: string }) =>
    request<EconomyPublishResult>('/admin/economy/publish', { method: 'POST', body: JSON.stringify(body) }),
  cancelVersion: (kind: 'plan' | 'pack' | 'ruleset', versionId: string, reason: string) =>
    request<void>(`/admin/economy/versions/${kind}/${encodeURIComponent(versionId)}/cancel`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    }),
};

/** P2.5.1 -- the admin users read model. Read-only; the server enforces every permission. */
/**
 * P4.D2 -- a character's Free/Premium clips. Every state shown comes from the
 * server, which owns the allocation and writes the access itself.
 */
export const adminContentAccessApi = {
  get: (characterId: string) => request<AdminCharacterContentAccess>(`/admin/characters/${encodeURIComponent(characterId)}/content-access`),
  allocate: (characterId: string, body: { freeClipCount: number; reason: string }) =>
    request<AdminCharacterContentAccess>(`/admin/characters/${encodeURIComponent(characterId)}/content-access/allocation`, {
      method: 'PUT',
      body: JSON.stringify(body),
    }),
  /**
   * `creditPrice` belongs to `credit` alone; the server refuses it anywhere
   * else. `reason` is optional: classifying one clip is audited by who, when,
   * which clip and both states, without anyone typing a sentence.
   */
  markClip: (
    characterId: string,
    assetId: string,
    body: { state: 'free' | 'premium' | 'credit'; creditPrice?: number; reason?: string },
  ) =>
    request<AdminCharacterContentAccess>(
      `/admin/characters/${encodeURIComponent(characterId)}/content-access/clips/${encodeURIComponent(assetId)}`,
      { method: 'PUT', body: JSON.stringify(body) },
    ),
  clear: (characterId: string, body: { reason: string }) =>
    request<AdminCharacterContentAccess>(`/admin/characters/${encodeURIComponent(characterId)}/content-access/clear`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
};

/**
 * P4.2 -- what this customer may do with the content on screen. The server
 * decides; the browser renders the answer and never derives one.
 */
export const contentAccessApi = {
  access: (assetIds: readonly string[]) =>
    request<CustomerContentAccessResponse>(`/api/content/access?assetIds=${assetIds.map(encodeURIComponent).join(',')}`),
  /**
   * P8.2 -- unlock one Credit-priced asset. The body carries the idempotency
   * key and nothing else: the price is the server's, read from the content's
   * own offer, and no client value can influence what is charged.
   */
  unlock: (assetId: string, body: { idempotencyKey: string }) =>
    request<CustomerContentUnlock>(`/api/content/${encodeURIComponent(assetId)}/unlock`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
};

/**
 * P9.1 customer payments. A checkout names a PLAN, never a price: what it
 * costs is the server's to resolve. Nothing here grants anything -- only a
 * signed provider event does, on the server.
 */
export const paymentsApi = {
  /** A subscription plan (`planCode`) or a Credit pack (`packCode`, with where the purchase started). */
  startCheckout: (body: { method: string; idempotencyKey: string; returnUrl: string } & ({ planCode: string } | { packCode: string; context?: PurchaseContext | null })) =>
    request<CustomerCheckout>('/api/payments/checkout', { method: 'POST', body: JSON.stringify(body) }),
  read: (paymentId: string) => request<CustomerPaymentView>(`/api/payments/${encodeURIComponent(paymentId)}`),
  readCheckout: (checkoutRef: string) => request<CustomerPaymentView>(`/api/payments/checkout/${encodeURIComponent(checkoutRef)}`),
  /** TEST ONLY -- the server refuses this unless the fake provider is selected. */
  simulate: (body: { checkoutRef: string; outcome: string }) =>
    request<SimulatedPaymentResult>('/api/payments/simulate', { method: 'POST', body: JSON.stringify(body) }),
};

export const adminUsersApi = {
  /** `query` is the list's query string without the leading "?" (see admin/userManagement). */
  list: (query: string) => request<AdminUserList>(`/admin/users${query ? `?${query}` : ''}`),
  detail: (userId: string) => request<AdminUserDetail>(`/admin/users/${encodeURIComponent(userId)}`),
  /** P2.5.2 -- suspend or reactivate. The server enforces the permission, the rules and the conflict check. */
  changeStatus: (userId: string, body: AdminAccountStatusChangeRequest) =>
    request<AdminAccountStatusChangeResult>(`/admin/users/${encodeURIComponent(userId)}/status`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  /** P3.5 -- the subscription, its history and the assignable plans. */
  subscription: (userId: string) => request<AdminUserSubscription>(`/admin/users/${encodeURIComponent(userId)}/subscription`),
  /** P3.5 -- assign, change, cancel or end. The server enforces the permission, the lifecycle and the version check. */
  changeSubscription: (userId: string, body: AdminSubscriptionChangeRequest) =>
    request<AdminUserSubscription>(`/admin/users/${encodeURIComponent(userId)}/subscription`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
};

/** P2.4 -- admin wallet support. The server enforces every permission, rule and cap. */
export const adminWalletApi = {
  wallets: (userId: string) => request<AdminUserWallets>(`/admin/users/${encodeURIComponent(userId)}/wallets`),
  history: (userId: string, currency: string, before?: number | null) =>
    request<AdminWalletHistory>(
      `/admin/users/${encodeURIComponent(userId)}/wallets/${encodeURIComponent(currency)}/transactions${before ? `?before=${before}` : ''}`,
    ),
  adjust: (userId: string, currency: string, body: AdminWalletAdjustmentRequest) =>
    request<AdminWalletAdjustmentResult>(`/admin/users/${encodeURIComponent(userId)}/wallets/${encodeURIComponent(currency)}/adjustments`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
};

export const adminDiscoveryApi = {
  categories: () => request<{ categories: DiscoveryCategoryView[] }>('/admin/discovery/categories'),
  keywords: () => request<{ keywords: KeywordView[] }>('/admin/discovery/keywords'),
  create: (payload: { name: string; keywords?: string[] }) =>
    request<DiscoveryCategoryView>('/admin/discovery/categories', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  update: (id: string, changes: { name?: string; enabled?: boolean }) =>
    request<DiscoveryCategoryView>(`/admin/discovery/categories/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(changes),
    }),
  setKeywords: (id: string, keywords: string[]) =>
    request<DiscoveryCategoryView>(
      `/admin/discovery/categories/${encodeURIComponent(id)}/keywords`,
      { method: 'PUT', body: JSON.stringify({ keywords }) },
    ),
  remove: (id: string) =>
    request<{ deleted: boolean; contentRemoved: number; keywordsKept: number }>(
      `/admin/discovery/categories/${encodeURIComponent(id)}`,
      { method: 'DELETE' },
    ),
  order: (orderedIds: string[]) =>
    request<{ categories: DiscoveryCategoryView[] }>('/admin/discovery/categories/order', {
      method: 'PUT',
      body: JSON.stringify({ orderedIds }),
    }),
  content: () => request<{ assets: TaggableAssetView[] }>('/admin/discovery/content'),
  /**
   * One asset's keywords. The endpoint already existed and is the same one the
   * Discovery screen writes through — this is the missing READ half, so a
   * keyword editor can show what an item currently carries without inventing a
   * second source of truth.
   */
  assetKeywords: (assetId: string) =>
    request<{ keywords: KeywordView[] }>(
      `/admin/discovery/content/${encodeURIComponent(assetId)}/keywords`,
    ),
  setAssetKeywords: (assetId: string, keywords: string[]) =>
    request<{ keywords: KeywordView[] }>(
      `/admin/discovery/content/${encodeURIComponent(assetId)}/keywords`,
      { method: 'PUT', body: JSON.stringify({ keywords }) },
    ),
};

export const contentReviewApi = {
  summary: () =>
    request<{ characters: CharacterReviewSummary[] }>('/admin/content/review/summary'),
  /** The whole board in one request: rail, configuration, inbox count, slots. */
  workspace: (characterId?: string) =>
    request<ReviewWorkspaceView>(
      `/admin/content/review/workspace${characterId ? `?characterId=${encodeURIComponent(characterId)}` : ''}`,
    ),
  /** Files an item under a category, or clears it back to triage with null. */
  setRequirement: (assetId: string, requirementKey: string | null) =>
    request<ReviewAssetView>(`/admin/content/assets/${encodeURIComponent(assetId)}`, {
      method: 'PATCH',
      body: JSON.stringify({ requirementKey }),
    }),
  inbox: () => request<{ items: InboxItemView[] }>('/admin/content/inbox'),
  /** Upload with NO character chosen. */
  uploadToInbox: (file: File) => {
    const form = new FormData();
    form.append('file', file);
    return postMultipart<InboxItemView>('/admin/content/inbox', form, 'Upload failed');
  },
  /** Upload straight to a character (and optionally a category). Enters Review. */
  uploadForCharacter: (file: File, characterId: string, requirementKey?: string) => {
    const form = new FormData();
    form.append('characterId', characterId);
    if (requirementKey) form.append('requirementKey', requirementKey);
    form.append('file', file);
    return postMultipart<ReviewAssetView>('/admin/content/uploads', form, 'Upload failed');
  },
  assignInboxItem: (inboxId: string, body: { characterId: string; requirementKey?: string | null }) =>
    request<{ item: InboxItemView; asset: ReviewAssetView }>(
      `/admin/content/inbox/${encodeURIComponent(inboxId)}/assign`,
      { method: 'POST', body: JSON.stringify(body) },
    ),
  discardInboxItem: (inboxId: string) =>
    request<InboxItemView>(`/admin/content/inbox/${encodeURIComponent(inboxId)}/discard`, {
      method: 'POST',
    }),
  queue: (params: { characterId?: string; mediaType?: 'image' | 'video' } = {}) => {
    const q = new URLSearchParams();
    if (params.characterId) q.set('characterId', params.characterId);
    if (params.mediaType) q.set('mediaType', params.mediaType);
    const suffix = q.toString() ? `?${q}` : '';
    return request<{ assets: ReviewAssetView[] }>(`/admin/content/review${suffix}`);
  },
  approve: (assetId: string) =>
    request<ReviewAssetView>(`/admin/content/assets/${assetId}/approve`, { method: 'POST' }),
  reject: (assetId: string) =>
    request<ReviewAssetView>(`/admin/content/assets/${assetId}/reject`, { method: 'POST' }),
  /**
   * Release to / withdraw from the character's Posts tab.
   *
   * Deliberately NOT part of approve: approving is a moderation verdict that
   * exposes nothing, and this is the editorial decision to make a clip public.
   */
  publish: (assetId: string) =>
    request<ReviewAssetView>(`/admin/content/assets/${assetId}/publish`, { method: 'POST' }),
  unpublish: (assetId: string) =>
    request<ReviewAssetView>(`/admin/content/assets/${assetId}/unpublish`, { method: 'POST' }),
  /**
   * P0.4. Archive hides an approved item everywhere without removing anything.
   * Unarchive returns it to Approved ONLY -- its release and placements are
   * cleared, so nothing goes back in front of customers by itself. Approve
   * never releases either.
   */
  archive: (assetId: string) =>
    request<ReviewAssetView>(`/admin/content/assets/${assetId}/archive`, { method: 'POST' }),
  unarchive: (assetId: string) =>
    request<ReviewAssetView>(`/admin/content/assets/${assetId}/unarchive`, { method: 'POST' }),
};

/* ------------------------------------------------------------------ *
 * US-101 — character, visual identity and primary reference management
 * ------------------------------------------------------------------ */

export interface AdminCharacterView {
  id: string;
  name: string;
  displayName: string;
  /**
   * The same resolved portrait the public payload carries (P0.2) — her active
   * identity's first canonical reference. Read-only: it is not an editable
   * character field, and a portrait is changed by managing her primary
   * references, never by writing this.
   */
  profileImage: string | null;
  shortBio: string;
  personality: string;
  interests: string[];
  conversationStyle: string;
  systemPrompt: string;
  status: 'active' | 'inactive';
  createdAt: string;
  updatedAt: string;
  /** False while any descriptive field is still blank (quick-created draft). */
  profileComplete: boolean;
  /** The still-blank fields, named, so the UI can be specific rather than vague. */
  missingProfileFields: string[];
  /**
   * Her assigned live-call voice, or null when she has none. Null is a real
   * value here, not a missing one: the server resolves it to the default, so
   * the selector shows "Default (Serena)" rather than an empty box.
   */
  liveCallVoice: string | null;
  /**
   * Her Grok settings, stored separately from the SpicyAPI pair above so a
   * rollback to SpicyAPI restores exactly what was configured before. Null
   * means "not configured for Grok": the call falls back, never fails.
   */
  grokVoice: string | null;
  grokSpeakingStyle: string | null;
  grokCallInstructions: string | null;
  /**
   * Her CONFIRMED age, or null when nobody has set one.
   *
   * Null renders as unset -- never as the persona's guess or a number derived
   * from the apparent-age band. Those are display fallbacks for the customer
   * surfaces; showing one here would present a model's answer as an
   * operator's.
   */
  age: number | null;
  /**
   * Where she lives. Every part is independently optional: an operator may know
   * the country and not the city. `timezone` is an IANA zone, validated by the
   * server; nothing is inferred from anything else.
   */
  countryCode: string | null;
  region: string | null;
  city: string | null;
  timezone: string | null;
}

import type { ProfileDivergenceStatus } from '@over18/shared';

export interface AdminCharacterListItem extends AdminCharacterView {
  /**
   * The vision model's age guess, for review. ADMIN ONLY.
   *
   * Carried on the LIST so an operator can see at a glance which characters
   * have something to confirm, instead of opening every profile to find out.
   * Null means nothing has ever estimated her age -- a different and more
   * expensive problem than an unconfirmed guess, since she needs a persona
   * generated or a number typed from scratch.
   */
  suggestedAge: number | null;
  activeIdentityVersion: number | null;
  identityVersionCount: number;
  primaryReferenceCount: number;
  /**
   * Whether her public profile and her chat persona still describe the same
   * work. DERIVED by the server on every read from the two records themselves,
   * so it can never be stale -- there is no stored verdict to clear.
   */
  profileDivergence: ProfileDivergenceStatus;
}

export interface VisualIdentityView {
  id: string;
  characterId: string;
  version: number;
  status: 'draft' | 'active' | 'retired';
  label: string | null;
  visualDna: Record<string, unknown>;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface PrimaryReferenceView extends AssetLifecycle {
  assetId: string;
  characterId: string;
  visualIdentityId: string;
  kind: 'reference' | 'generated';
  status: string;
  isPrimary: boolean;
  position: number | null;
  contentRating: 'sfw' | 'explicit';
  mediaType: 'image' | 'video';
  fileUrl: string | null;
  createdAt: string;
}

/**
 * The server's verdicts (API character-readiness-service). Rendered as given:
 * the browser never re-derives either. Blockers carry the server's own message;
 * the extra fields are for context, not for re-evaluating anything.
 */
export interface EligibilityBlocker {
  code: string;
  message: string;
  [detail: string]: unknown;
}

export interface CharacterReadiness {
  ready: boolean;
  blockers: EligibilityBlocker[];
  requirements: { required: number; approved: number; pending: number; missing: number; complete: boolean };
}

export interface CharacterPublishability {
  publishable: boolean;
  blockers: EligibilityBlocker[];
}

export interface AdminCharacterDetail {
  character: AdminCharacterView;
  identities: VisualIdentityView[];
  activeIdentity: VisualIdentityView | null;
  primaryReferences: PrimaryReferenceView[];
  readiness: CharacterReadiness;
  publishability: CharacterPublishability;
}

/**
 * Phase 2 — avatar-derived persona. Structured identity data, internal like
 * `systemPrompt`: rendered into WHO SHE IS / HER VOICE server-side, never
 * shown to end users. Every field is optional.
 */
export interface CharacterPersonaFields {
  age?: number;
  ageRange?: string;
  lifeStage?: string;
  occupation?: string;
  education?: string;
  visualStyle?: string;
  demeanor?: string[];
  interests?: string[];
  hobbies?: string[];
  dailyContext?: string[];
  recurringConcerns?: string[];
  socialStyle?: string;
  humorStyle?: string;
  flirtingStyle?: string;
  speechRegister?: string;
  backgroundNotes?: string[];
  relationshipToWorkOrSchool?: string;
  sourceSummary?: string;
}

export interface CharacterPersonaView {
  persona: CharacterPersonaFields;
  /** Which fields an admin has explicitly set by hand — regeneration never overwrites these. */
  editedFields: string[];
  /** The canonical reference image the current generated content came from, if any. */
  sourceAssetId: string | null;
  /** When persona generation last ran successfully, or null if it never has. */
  generatedAt: string | null;
  /**
   * The bio/personality/interests the PHOTO implies — returned by a
   * regeneration and NOT saved. The operator accepts it (which applies it
   * through the ordinary character PATCH) or ignores it. Null when the model
   * offered nothing, or when what it offered read as an instruction rather
   * than a description and was therefore discarded server-side.
   */
  proposedProfile?: {
    shortBio?: string;
    personality?: string;
    interests?: string[];
  } | null;
  /**
   * Profile fields the server filled in automatically because they were
   * empty — writing into a blank field cannot destroy anything, so it needs
   * no permission. Only fields that would OVERWRITE text appear in
   * `proposedProfile` and wait for a decision.
   */
  appliedProfileFields?: string[];
}

/** Fields an operator may set. Exactly the columns the schema already has. */
export interface CharacterDraft {
  name: string;
  displayName: string;
  shortBio: string;
  personality: string;
  conversationStyle: string;
  systemPrompt: string;
  interests: string[];
  status?: 'active' | 'inactive';
  /** 18 or over, or null to clear it. Absent leaves it unchanged. */
  age?: number | null;
  /**
   * Grok's settings. Absent means "leave alone", so a save from one
   * provider's tab never carries -- and therefore never overwrites -- the
   * other's.
   */
  grokVoice?: string | null;
  grokSpeakingStyle?: string | null;
  grokCallInstructions?: string | null;
}

/** What Admin needs to render the Voice & Speaking Style section. */
export interface AdminVoiceSettings {
  /**
   * Which provider places calls right now, read from `VOICE_LLM_PROVIDER` on
   * the server. The "(Active)" label follows this, so it is never a constant
   * in the browser and a rollback relabels the tabs with no release.
   */
  activeProvider: string;
  /** The one sentence every cached sample says. */
  sampleText: string;
  grokVoices: Array<{ id: string; description: string; hasSample: boolean }>;
}

/** What Autofill proposes. A DRAFT — nothing is saved until the operator says so. */
export interface CharacterProfileDraft {
  displayName: string;
  shortBio: string;
  personality: string;
  conversationStyle: string;
  systemPrompt: string;
  interests: string[];
}

export interface QuickCreatedCharacter {
  character: AdminCharacterView;
  /** Null when no photo was supplied — the first upload provisions v1. */
  identity: VisualIdentityView | null;
  primaryReference: PrimaryReferenceView | null;
}

/**
 * Multipart POST. Separate from `request` because the browser must set
 * Content-Type itself (it alone knows the boundary), but the error handling is
 * identical, so it is shared rather than copied a third time.
 */
async function postMultipart<T>(path: string, form: FormData, failure: string): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, {
    method: 'POST',
    credentials: 'include',
    body: form,
  });
  if (!res.ok) {
    let code = 'request_failed';
    let message = `${failure} (${res.status}).`;
    try {
      const body = (await res.json()) as Partial<ApiError>;
      if (body.error) code = body.error;
      if (body.message) message = body.message;
    } catch {
      // Non-JSON error body — keep the generic message.
    }
    throw new ApiRequestError(res.status, code, message);
  }
  return (await res.json()) as T;
}

/**
 * WHERE AN ASSET IS EXPOSED TO CUSTOMERS (P0.5), exactly as the server reports
 * it. Each channel says whether a record EXISTS (placed) and whether it is
 * actually showing (live); `blocker` is the asset-level reason nothing of it
 * can be live -- the browser works none of this out for itself.
 */
export type DistributionBlocker =
  | 'pending_review'
  | 'rejected'
  | 'archived'
  | 'not_content'
  | 'no_media'
  | 'character_inactive';

export interface AssetDistribution {
  blocker: DistributionBlocker | null;
  liveAnywhere: boolean;
  placedAnywhere: boolean;
  posts: { released: boolean; releasedAt: string | null; live: boolean };
  hero: { placed: boolean; position: number | null; live: boolean };
  categories: Array<{
    id: string;
    slug: string;
    name: string;
    position: number;
    live: boolean;
    reason: 'category_disabled' | 'category_unpublished' | null;
  }>;
  discovery: Array<{ keyword: string; categories: string[]; live: boolean }>;
}

/**
 * WHICH IDENTITY VERSION AN ASSET BELONGS TO (P0.6), and what each version
 * carries. Read straight from the canonical identity rows -- the browser
 * neither derives nor stores a second answer.
 */
export interface IdentityVersionRef {
  id: string;
  version: number;
  status: 'draft' | 'active' | 'retired';
  label: string | null;
  active: boolean;
}

export interface IdentityUsageCounts {
  total: number;
  pendingReview: number;
  approved: number;
  rejected: number;
  archived: number;
  live: number;
  references: number;
}

export interface IdentityVersionUsage extends IdentityVersionRef {
  counts: IdentityUsageCounts;
}

export interface IdentityLineage {
  activeVersion: number | null;
  versions: IdentityVersionUsage[];
  /** Approved content made against a version that is no longer the active one. */
  staleApproved: number;
  /** How much of that is reaching customers right now. */
  staleLive: number;
  staleVersions: number[];
}

/** One item on a character's content shelf. */
export interface CharacterContentAsset extends AssetLifecycle {
  assetId: string;
  characterId: string;
  kind: string;
  status: 'generated' | 'under_review' | 'approved' | 'rejected' | 'archived';
  mediaType: 'image' | 'video';
  contentRating: 'sfw' | 'explicit';
  requirementKey: string | null;
  isPrimary: boolean;
  position: number | null;
  /** Opaque id-keyed admin locator. Never a storage key or path. */
  previewUrl: string | null;
  /** P0.5 -- Posts, Hero, Categories and Discovery in one model. */
  distribution: AssetDistribution;
  /** P0.6 -- the identity version this asset was made against. */
  visualIdentity: IdentityVersionRef;
  createdAt: string;
  approvedAt: string | null;
  /**
   * When this clip was RELEASED to the character's public Posts tab, or null.
   * Separate from `approvedAt`: approving is moderation and shows nothing,
   * releasing is what puts it on her page.
   */
  publishedAt: string | null;
  /** When it was archived (P0.4), or null. Its release time is kept. */
  archivedAt: string | null;
}

/** The Voice & Speaking Style section's one read. */
export const adminVoiceApi = {
  settings: () => request<AdminVoiceSettings>('/admin/voice/settings'),
};

export const adminCharactersApi = {
  list: () => request<AdminCharacterListItem[]>('/admin/characters'),
  /**
   * Confirm ages for several characters in one request.
   *
   * Each age is stated explicitly rather than the server being told to "accept
   * the suggestions": a confirmed age must always be a number a person chose,
   * and an endpoint that could resolve suggestions itself would erode exactly
   * the distinction `characters.age` exists for.
   *
   * Partial success is normal and is reported per character, so the screen can
   * say which rows still need attention.
   */
  confirmAges: (confirmations: { characterId: string; age: number }[]) =>
    request<{
      confirmed: { characterId: string; age: number }[];
      rejected: { characterId: string; reason: string }[];
    }>('/admin/characters/age-confirmations', {
      method: 'POST',
      body: JSON.stringify({ confirmations }),
    }),
  /**
   * A NAME is enough to create a character. Supply an image too and the server
   * also creates visual identity v1, activates it and files the image as her
   * primary reference; omit it and she simply exists, with her first identity
   * provisioned by her first upload. The persona is filled in afterwards, by
   * hand or by Autofill.
   */
  quickCreate: (input: { name: string; displayName?: string; file?: File | null }) => {
    const form = new FormData();
    form.append('name', input.name);
    if (input.displayName) form.append('displayName', input.displayName);
    if (input.file) form.append('file', input.file);
    return postMultipart<QuickCreatedCharacter>(
      '/admin/characters/quick',
      form,
      "Couldn't create the character",
    );
  },
  /**
   * Everything this character has, on her own page: approved, pending and
   * rejected, each with an opaque preview locator, its category membership and
   * its Hero position. Saves a trip to Review just to find out what exists.
   */
  content: (characterId: string) =>
    request<{ assets: CharacterContentAsset[]; identityLineage: IdentityLineage }>(
      `/admin/characters/${encodeURIComponent(characterId)}/content`,
    ),
  /** What this character still needs, derived from the configuration. */
  requirements: (characterId: string) =>
    request<{
      totals: { required: number; approved: number; pending: number; missing: number; complete: boolean };
      requirements: RequirementEntryView[];
      triageCount: number;
    }>(`/admin/characters/${encodeURIComponent(characterId)}/requirements`),
  /** Proposes a persona. Returns a draft only — call `update` to save it. */
  autofill: (characterId: string) =>
    request<{ draft: CharacterProfileDraft }>(
      `/admin/characters/${encodeURIComponent(characterId)}/autofill`,
      { method: 'POST' },
    ),
  get: (id: string) => request<AdminCharacterDetail>(`/admin/characters/${encodeURIComponent(id)}`),
  /**
   * Creates a character. Only `name` is required — the server defaults the rest
   * and the persona is written (or Autofilled) afterwards. The full draft shape
   * stays available for callers that have one.
   */
  create: (draft: Partial<CharacterDraft> & { name: string }) =>
    request<AdminCharacterView>('/admin/characters', {
      method: 'POST',
      body: JSON.stringify(draft),
    }),
  update: (id: string, patch: Partial<CharacterDraft>) =>
    request<AdminCharacterView>(`/admin/characters/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  listIdentities: (characterId: string) =>
    request<VisualIdentityView[]>(`/admin/characters/${encodeURIComponent(characterId)}/identities`),
  createIdentity: (
    characterId: string,
    body: { visualDna?: Record<string, unknown>; label?: string; fromIdentityId?: string },
  ) =>
    request<VisualIdentityView>(
      `/admin/characters/${encodeURIComponent(characterId)}/identities`,
      { method: 'POST', body: JSON.stringify(body) },
    ),
  activateIdentity: (identityId: string) =>
    request<VisualIdentityView>(`/admin/identities/${encodeURIComponent(identityId)}/activate`, {
      method: 'POST',
    }),
  listReferences: (identityId: string) =>
    request<PrimaryReferenceView[]>(
      `/admin/identities/${encodeURIComponent(identityId)}/references`,
    ),
  /**
   * Uploads her main image, whichever state her visual identity is in.
   *
   * Character-scoped on purpose: a character saved without a photo has NO
   * identity version, so there was no id to post to and her portrait could
   * not be supplied at all. The server resolves her active version or
   * provisions her first one, the same way a content upload always has.
   */
  uploadCharacterReference: (characterId: string, file: File) => {
    const form = new FormData();
    form.append('file', file);
    return postMultipart<PrimaryReferenceView>(
      `/admin/characters/${encodeURIComponent(characterId)}/references`,
      form,
      'Upload failed',
    );
  },
  /** Multipart, so the browser must set the boundary — see postMultipart. */
  uploadReference: (identityId: string, file: File) => {
    const form = new FormData();
    form.append('file', file);
    return postMultipart<PrimaryReferenceView>(
      `/admin/identities/${encodeURIComponent(identityId)}/references`,
      form,
      'Upload failed',
    );
  },
  removePrimary: (assetId: string) =>
    request<PrimaryReferenceView>(`/admin/references/${encodeURIComponent(assetId)}/primary`, {
      method: 'DELETE',
    }),
  makePrimary: (assetId: string) =>
    request<PrimaryReferenceView>(`/admin/references/${encodeURIComponent(assetId)}/primary`, {
      method: 'POST',
    }),
  /* ---------------- Phase 2: avatar-derived persona ---------------- */
  getPersona: (characterId: string) =>
    request<CharacterPersonaView>(`/admin/characters/${encodeURIComponent(characterId)}/persona`),
  /** Partial. Every key sent is validated, merged in, and protected from a later regeneration. */
  savePersona: (characterId: string, edits: Partial<CharacterPersonaFields>) =>
    request<CharacterPersonaView>(
      `/admin/characters/${encodeURIComponent(characterId)}/persona`,
      { method: 'PATCH', body: JSON.stringify(edits) },
    ),
  /**
   * Re-analyses the character's primary reference image. Writes immediately
   * (unlike Autofill) — an admin-edited field is protected structurally, not
   * by a review step, so there is nothing to discard on a bad regeneration.
   */
  regeneratePersona: (characterId: string) =>
    request<CharacterPersonaView>(
      `/admin/characters/${encodeURIComponent(characterId)}/persona/regenerate`,
      { method: 'POST' },
    ),
  /**
   * Hands one hand-edited field back to autopilot — the counterpart to the
   * pin that savePersona creates. Clears the pin, not the text: the value
   * stands until the next generation updates it.
   */
  releasePersonaField: (characterId: string, field: string) =>
    request<CharacterPersonaView>(
      `/admin/characters/${encodeURIComponent(characterId)}/persona/edits/${encodeURIComponent(field)}`,
      { method: 'DELETE' },
    ),
  /** Releases every pinned field — back to full autopilot for this character. */
  releaseAllPersonaFields: (characterId: string) =>
    request<CharacterPersonaView>(
      `/admin/characters/${encodeURIComponent(characterId)}/persona/edits`,
      { method: 'DELETE' },
    ),
};

/* ------------------------------------------------------------------ *
 * Admin -> Generation: prompt files -> xAI -> Google Drive
 *
 * NOTHING IN THESE TYPES IS A SECRET. The browser learns whether the
 * providers are live and what a batch cost, never a key, a client secret, a
 * refresh token or a server filesystem path. `driveFolderId` is the operator's
 * own folder, which they configured.
 * ------------------------------------------------------------------ */

export type PromptOutputStatus =
  | 'pending'
  | 'generated'
  | 'uploading'
  | 'completed'
  | 'failed'
  | 'drive_upload_failed';

export type PromptJobStatus =
  | 'queued'
  | 'generating'
  | 'uploading'
  | 'completed'
  | 'partial'
  | 'failed'
  | 'cancelled';

export type PromptBatchStatus = 'draft' | 'running' | 'paused' | 'completed';

export interface PromptGenerationParams {
  aspectRatio: string;
  resolution: '1k' | '2k';
  quality: 'low' | 'medium';
}

export interface PromptOutputView {
  id: string;
  ordinal: number;
  status: PromptOutputStatus;
  outputFilename: string;
  driveFileId: string | null;
  driveWebViewLink: string | null;
  attempts: number;
  error: { kind: string; message: string } | null;
  generatedAt: string | null;
  uploadedAt: string | null;
}

export interface PromptJobView {
  id: string;
  ordinal: number;
  originalFilename: string;
  status: PromptJobStatus;
  requestedOutputs: number;
  succeededCount: number;
  failedCount: number;
  attempts: number;
  error: { kind: string; message: string } | null;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
  outputs: PromptOutputView[];
}

export interface PromptCostEstimate {
  prompts: number;
  outputsPerPrompt: number;
  images: number;
  pricePerImageUsd: number;
  totalUsd: number;
}

export interface PromptBatchView {
  id: string;
  name: string;
  status: PromptBatchStatus;
  model: string;
  params: PromptGenerationParams;
  outputsPerPrompt: number;
  driveFolderId: string | null;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
  totals: { prompts: number; outputs: number; completed: number; failed: number };
  estimate: PromptCostEstimate;
  jobs?: PromptJobView[];
}

export interface PromptGenerationSettings {
  model: string;
  outputsPerPrompt: number;
  params: PromptGenerationParams;
  aspectRatios: string[];
  pricePerImageUsd: number;
  xaiLive: boolean;
  driveLive: boolean;
  driveFolderId: string | null;
  /**
   * Where the destination came from. `app_created` is the folder this server
   * made for itself, and the only kind the `drive.file` scope can write to;
   * `configured` is a GOOGLE_DRIVE_FOLDER_ID override, which works only if it
   * happens to name a folder this app created earlier.
   */
  driveFolderSource: 'app_created' | 'configured' | 'none';
  driveFolderName: string | null;
  /** Never a token — an account name, a timestamp and an error KIND. */
  driveConnection: DriveConnectionStatus;
  qualityNote: string;
}

export interface DriveConnectionStatus {
  connected: boolean;
  /** 'oauth' = connected from this screen; 'env' = the legacy variable. */
  source: 'oauth' | 'env' | 'none';
  googleAccountEmail: string | null;
  scope: string | null;
  connectedAt: string | null;
  lastUsedAt: string | null;
  lastErrorKind: string | null;
  lastErrorAt: string | null;
}

export interface PromptIngestOutcome {
  filename: string;
  accepted: boolean;
  reason?: string;
  message?: string;
  jobId?: string;
}

export const promptGenerationApi = {
  settings: () =>
    request<PromptGenerationSettings>('/admin/prompt-generation/settings'),
  listBatches: () =>
    request<{ batches: PromptBatchView[] }>('/admin/prompt-generation/batches'),
  createBatch: (name: string) =>
    request<{ batch: PromptBatchView }>('/admin/prompt-generation/batches', {
      method: 'POST',
      body: JSON.stringify({ name }),
    }),
  batch: (batchId: string) =>
    request<{ batch: PromptBatchView }>(
      `/admin/prompt-generation/batches/${encodeURIComponent(batchId)}`,
    ),
  /** Multipart, so the browser must set the boundary — see postMultipart. */
  uploadFiles: (batchId: string, files: File[]) => {
    const form = new FormData();
    for (const file of files) form.append('files', file, file.name);
    return postMultipart<{
      outcomes: PromptIngestOutcome[];
      added: number;
      refused: number;
      batch: PromptBatchView;
    }>(
      `/admin/prompt-generation/batches/${encodeURIComponent(batchId)}/files`,
      form,
      'Upload failed',
    );
  },
  start: (batchId: string) =>
    request<{ started: boolean; reason: string | null; batch: PromptBatchView }>(
      `/admin/prompt-generation/batches/${encodeURIComponent(batchId)}/start`,
      { method: 'POST' },
    ),
  pause: (batchId: string) =>
    request<{ paused: boolean; batch: PromptBatchView }>(
      `/admin/prompt-generation/batches/${encodeURIComponent(batchId)}/pause`,
      { method: 'POST' },
    ),
  /**
   * Starts the Google consent flow. The server returns a URL; the browser
   * navigates to it. NO CREDENTIAL PASSES THROUGH HERE — the client secret
   * never leaves the API, and the code that comes back is exchanged there.
   */
  connectDrive: () =>
    request<{ authorizationUrl: string }>('/admin/prompt-generation/drive/connect', {
      method: 'POST',
    }),
  disconnectDrive: () =>
    request<{ disconnected: boolean }>('/admin/prompt-generation/drive/disconnect', {
      method: 'POST',
    }),
  retryFailed: (batchId: string) =>
    request<{ retried: number; batch: PromptBatchView }>(
      `/admin/prompt-generation/batches/${encodeURIComponent(batchId)}/retry-failed`,
      { method: 'POST' },
    ),
  retryJob: (jobId: string) =>
    request<{ retried: boolean }>(
      `/admin/prompt-generation/jobs/${encodeURIComponent(jobId)}/retry`,
      { method: 'POST' },
    ),
  retryOutput: (outputId: string) =>
    request<{ retried: boolean }>(
      `/admin/prompt-generation/outputs/${encodeURIComponent(outputId)}/retry`,
      { method: 'POST' },
    ),
};
