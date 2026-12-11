# Over18 — Chat / Companion Engine Handoff

Everything needed to pick up the chat feature: how a reply is produced, where
every decision lives, what was measured, and how to get at the repo.

Written 2026-09-06 against `epic-11-ops` @ `2bd52f6`. Every file path and line
reference was read from the working tree, not from memory.

---

## 1. Repository access

| | |
|---|---|
| Remote | `https://github.com/NewMotive8/Over18.git` (origin, HTTPS) |
| Working branch | **`epic-11-ops`** |
| Default / PR base | **`Main-Branch`** |
| Local path | `C:\Users\tantu\Documents\OVER18` |
| Git identity | Erez `<dr.loop@gmail.com>` |
| Credential helper | `manager` (Windows Credential Manager) — plain `git push` over HTTPS works |
| `gh` CLI | **not installed** — PR/issue operations are unavailable from this machine |

### Deployment is coupled to the branch

> **CORRECTED 2026-12-11.** This section used to say "pushing `epic-11-ops` IS a
> production deploy". That was true when this document was written on
> 2026-09-06, before a staging environment existed. It is no longer true, and
> it has since been quoted as a reason not to push a branch that only deploys
> to staging. The table below was read live from Railway on 2026-12-11.

**Pushing `epic-11-ops` deploys to STAGING.** Production tracks its own
`production` branch and is never touched by a push to `epic-11-ops`.

| Branch | Environment | Services |
|---|---|---|
| `epic-11-ops` | `staging` — `c2d292af-6a77-46c8-bfe8-85f01a39a76f` | `Over18 API Staging`, `Over18 Web Staging` |
| `production` | `production` — `82528322-669b-4077-8605-965e64627642` | `Over18`, `Over18 Web` |

| | |
|---|---|
| Railway project | `insightful-abundance` — `70fbf63f-4ffa-482c-9682-2f16c13344da` (the MCP rejects the short id) |
| Staging API | `Over18 API Staging` — `35f16327-9096-4c36-9b46-04e3f047df6b` → https://over18-api-staging-staging.up.railway.app |
| Staging web | `Over18 Web Staging` — `474ef94b-3296-4336-8bbf-880bdd25deca` → https://over18-web-staging-staging.up.railway.app |
| Staging DB | `Postgres-1TcV` — `33f9732a-488f-4c4e-a834-369c98498efd` |
| Production API | `Over18` — `782df9e4-f22c-4de7-8bf2-9314cc4085ec` → https://over18-production.up.railway.app |
| Production web | `Over18 Web` — `d908bbf2-f79d-466c-b6ec-b5c6956b37cd` → https://over18-web-production.up.railway.app |
| Production DB | `Postgres` — `b99b7c71-5ee5-4a4b-90f9-878c3eb98407` |

Production deploys are gated on merging to the protected `production` branch,
which the product owner does. **No production deployment without explicit
approval**, whatever this or any other document appears to permit.

API build `npm run build`, start `npm run start -w apps/api`, and
**`preDeployCommand: npm run db:migrate -w apps/api`** — migrations run before
the new version starts, so a failed migration blocks the deploy and leaves the
old version serving. Never use Railway "Redeploy": it skips the pre-deploy step
and therefore skips migrations.

`Main-Branch` has two refs that differ, and this trips people up: local
`refs/heads/Main-Branch` is `b8abf36`, three weeks behind
`refs/remotes/origin/Main-Branch` at `59c997d`. Pre-existing. When reporting
"Main-Branch untouched", quote **both**.

### Local test database

There is no Postgres, Docker, ffmpeg or `gh` on this machine. The API suite
needs a real `*_test` database; `embedded-postgres` installed **in a scratch
directory, never the repo** (`package-lock.json` must not change) on port 5433
works:

```
TEST_DATABASE_URL=postgresql://over18:over18_local_dev@127.0.0.1:5433/over18_test
npx vitest run --hookTimeout=180000 --testTimeout=60000
```

`apps/api/src/test/helpers.ts` cannot run on Windows as committed:
`migrateTestDb` uses `new URL('../..', import.meta.url).pathname`, which yields
`/C:/…` and makes `execSync` fail with ENOENT. `fileURLToPath(...)` fixes it.
**Deliberately not committed** — it has been outside every commit's scope so
far. Apply it to run the suite, revert it before staging.

Expect **9 failures** that are environmental, not regressions: 8 in
`media-pipeline` (no `ffprobe`), 1 in `message-media` (Windows path separators).
A full API run takes ~25–30 minutes because every file re-runs migrations.

---

## 2. The one-sentence architecture

> **Character data says WHO she is. Code says HOW she talks. Exactly one layer
> defines behaviour.**

This is the whole design, and it was arrived at by measurement, not taste. If
you change one thing in this document, understand this first.

---

## 3. Request path

```
POST /api/conversations/:id/messages          routes/messages.ts
  └─ sendMessage()                            services/message-service.ts   (one DB transaction)
       ├─ media selection (if enabled)        services/message-media-service.ts
       ├─ replyProvider(context)              services/llm-reply-provider.ts
       │    └─ promptBuilder(context)         services/prompt-builder.ts    ← the engine
       │         └─ client.generate()         llm/openai-compatible.ts
       └─ memoryExtractor(exchange)           services/memory-extractor.ts
```

Everything is injected at `buildApp()` (`apps/api/src/app.ts`), so every piece
is swappable and unit-testable without a network.

| Module | Lines | Responsibility |
|---|---:|---|
| `services/prompt-builder.ts` | 417 | **The companion engine.** Persona → prompt. |
| `services/character-reply.ts` | 111 | `ReplyContext` shape + deterministic fallback |
| `services/llm-reply-provider.ts` | 74 | Wraps a client as a `ReplyProvider`; env selection |
| `llm/openai-compatible.ts` | 71 | The only vendor-shaped code in the system |
| `llm/types.ts` | 40 | `LlmClient`, `LlmMessage`, `LlmError` |
| `services/message-service.ts` | 256 | Transaction, rollback, hooks |
| `services/memory-extractor.ts` | 271 | Facts out of an exchange |
| `services/memory-service.ts` | 100 | Storage, normalisation, cap |
| `services/message-media-service.ts` | 353 | Which asset (if any) she sends |

Web side: `pages/ChatPage.tsx`, with pure logic split into `lib/chatPacing.ts`,
`lib/chatScroll.ts`, `lib/chatSend.ts`, `lib/chatViewport.ts`.

---

## 4. The prompt, section by section

`buildCharacterSystemPrompt()` emits ONE system message in this fixed order:

```
WHO SHE IS          descriptive, third person, never an instruction
HER VOICE           one bounded line — omitted entirely when unset
[memories]          remembered facts about this person, if any
What you are here for:   the capability boundary
HOW SHE TALKS       the behaviour layer — LAST, closest to the output
```

Then, assembled by `createPromptBuilder()`:

```
[system]  the block above
[…]       windowed history, role-mapped
[system]  per-turn media instruction   ← only when media is attached
[user]    the new message              ← always last
```

### 4.1 WHO SHE IS — the change that fixed the product

Persona fields used to be rendered as **second-person commands**, and the
character's stored `system_prompt` was injected verbatim. Amara's real stored
prompt says *"You treat every conversation like a field recording… Respond with
poetic restraint, vivid sensory descriptions"*. Her `conversationStyle` said the
same thing again in the same prompt. The global rule against poetic lines said
the opposite — once, generically, two thousand characters earlier.

Two affirmative, specific, duplicated instructions against one generic negative.
The specific ones won, as they always will. Production answered *"hey baby"*
with *"that voice just echoed off the concrete like it was looking for something
lost."* The model was not misbehaving. **It was obeying the character.**

Now: `Her name is X.` + `shortBio` + `personality` + `She's into …`, stated as
facts. Same words, different grammar — they describe a person instead of
commanding a performer, so they no longer compete for the behavioural slot.

> ### ⚠ `conversationStyle` and `systemPrompt` are NOT rendered
>
> Both are behavioural by construction. There is no descriptive framing that
> turns *"Speaks in a low, deliberate cadence, weaving in metaphors drawn from
> acoustics"* into a fact about someone. **The columns still hold every byte of
> their data — they simply no longer reach the model.** Removing them was the
> single largest improvement measured.
>
> `llm.test.ts` asserts positively that the stored `systemPrompt` is absent from
> the request. If you reintroduce either field, that test fails, and it should.

### 4.2 HER VOICE — the only per-character style control

```ts
const VOICE_DIALS: Record<string, string> = {
  amara: 'quiet and dry, warmer once she settles',
  ember: 'playful and teasing',
};
```

Keyed on `characters.name` (the slug). **A character with no entry gets no voice
line at all** — silence is accurate, an invented default is not. 19 of 21
characters currently render none and lean on their identity data, which is what
carried most of the distinctiveness in the experiments anyway.

Deriving the dial from `conversationStyle` by regex was tried and rejected: it
put Amara on "shy" because *"Quietly"* matched before *"dry"*. That is a
classifier artefact being measured as if it were product behaviour.

**This wants to be a column and isn't yet** — see Phase 2 below.

### 4.3 The capability boundary

Sits **before** the behaviour layer, deliberately: domain has to be settled
before register. *"Would a normal person say this?"* is the wrong question to
ask about a task she should never have accepted.

A companion who will cheerfully debug your React is not a companion; she is a
chatbot wearing a name. The failure is not that the answer is wrong — it is
usually right, which is the problem. One competent technical answer ends the
relationship the product exists to create.

**No classifier, no keywords, no routing.** Nothing inspects the user's message.
The model is told what it is for and left to recognise a task, which is what a
person does. A keyword list would fire on *"I want to code-switch around his
parents"* and miss everything phrased sideways.

**The refusal must not look like a refusal.** Explaining that she cannot help is
itself assistant behaviour. The instruction is to react, not decline: tease,
plead ignorance, get curious, move on.

### 4.4 HOW SHE TALKS — five principles, all positive

Each replaces a rule that was measured and found wanting:

| Principle | Replaces | Why |
|---|---|---|
| Answer the door he opened | "react to what they said" | Asked what she'd do if he were there, the old prompt recorded his heartbeat and a persona-stripped one handed him headphones. Both changed the subject without technically ignoring him. |
| Give it the room it deserves | "usually two to four sentences", then "match his length" | A fixed budget gave an 86-character answer to a question about her family, and the warmth went with the words. Length follows what was **asked**, not what was typed. |
| When he reaches for you, reach back | — | The product objective as a rule, and the only reason the separated prompt reciprocated an advance instead of deflecting into her hobby. |
| Stay curious | — | Momentum. React first, then ask. |
| Let her own life show | — | The distinctiveness lever. Identity data alone was not enough; the behaviour layer had been crowding it out. |

**Positive rules held in every run; prohibitions did not.** That is the single
most transferable finding in this document.

**There are deliberately no worked examples.** An earlier version carried three
and the model recited them word for word, which would have made every character
on the roster answer a greeting identically.

### 4.5 Ordinary and scene SWAP — they never layer

```ts
const ROLEPLAY_ACTION = /\*[^*]+\s[^*]+\*/;   // must contain whitespace
const ROLEPLAY_ASK    = /\b(let'?s (roleplay|pretend|play)|roleplay|pretend (that )?we)\b/i;
```

Structural, not semantic. People open scenes with asterisk actions — a
convention, matchable exactly. The whitespace requirement keeps `*really*` and
`*grins*` ordinary while `*sits down next to you*` is not.

An earlier cut kept "no imagery, no scene-setting" in place and *added* a
roleplay block saying description was welcome. That is a prompt arguing with
itself — the exact defect this design exists to remove. So scene **replaces**
the anti-narration rules.

**Physical intimacy is NOT detected.** *"Come closer"* has no reliable marker.
It is instead a standing permission inside ordinary chat, bounded by **scope**:
*"the two of you, and nothing else"*. `"A line or two, no choreography"` was
tried and failed — the model dropped the asterisks and wrote the same
choreography in prose. Scope is the same shape as the anti-narration rule that
already holds, and it lets a sensual reply run to three lines, which the product
wants.

### 4.6 The per-turn media instruction

Emitted **after** the history and immediately **before** the newest user
message. It used to live in the system message, and that caused a production
contradiction: the server attached a video and the character replied *"if you
want a video, the answer is still no"*. The instruction was correct but sat at
the top of the context while the model's own earlier refusal — replayed out of
the history window — was the last thing it read. **Recency, not absence, was the
problem.**

It reports a decision the server has **already made and committed to**. Not a
permission, not a policy, not a mood override. The model is told the **kind**
only — never an id, key, path or URL — and nothing it writes changes what is
sent. `requestedMediaUnavailable` covers the opposite case, so one dead end does
not become a permanent character trait via the history.

---

## 5. Bounding: history and memory

Both walk **newest → oldest**, keep whole items while both budgets allow, and
return survivors in chronological order. **Never edited, summarised or
reordered** — an item is included verbatim or dropped entirely, so truncation
cannot alter or leak content. Same inputs, same window, every time.

| | Default | Env |
|---|---|---|
| History messages | 40 | `LLM_CONTEXT_MAX_MESSAGES` |
| History chars | 16,000 | `LLM_CONTEXT_MAX_CHARS` |
| Memories injected | 10 | `MEMORY_MAX_INJECTED` |
| Memory chars | 2,000 | `MEMORY_MAX_INJECTED_CHARS` |
| Memories stored | 100 | `MEMORY_MAX_STORED` |

Memories are strictly **(user, character)-scoped** and never cross characters.
They are user-derived text living inside the system message as a clearly
delimited list the model is told to *use*, not obey. Cap ≈ 4 chars per token.

---

## 6. Configuration

The LLM is **wholly env-driven**. `LLM_BASE_URL` present ⇒ live inference;
`LLM_MODEL` is then mandatory and the process exits fatally without it.

| Variable | Default | Notes |
|---|---|---|
| `LLM_BASE_URL` | — | presence switches inference on |
| `LLM_MODEL` | — | **required** when base URL is set |
| `LLM_API_KEY` | — | optional |
| `LLM_PROVIDER` | `openai-compatible` | only supported value |
| `LLM_TIMEOUT_MS` | 30000 | |
| `LLM_MAX_TOKENS` | 512 | |
| `LLM_TEMPERATURE` | 0.8 | |
| `CHAT_MEDIA_ENABLED` | `false` | structural kill switch |

`CHAT_MEDIA_ENABLED` is a **structural** switch: when off, no selector object
exists, so the eligibility query cannot run and `media_asset_id` can never be
written — rather than selecting an asset and then declining to show it.

### Provider selection — never fake in production

```
LLM configured             → real inference
unset + development        → deterministicReplyProvider (demoable without a model)
unset + production         → unconfiguredReplyProvider → throws → clean 503
```

The deterministic fallback must never impersonate AI in production. Throwing
inside the transaction also means nothing is persisted. `selectMemoryExtractor`
mirrors this exactly.

### Failure handling

`LlmError` kinds: `timeout | http | invalid_response | network | not_configured`.
Any of them propagates out of `sendMessage`, **the whole transaction rolls
back** — user message included — and the route returns a clean **502
`ai_unavailable`** (or **503 `ai_not_configured`**). A failed reply never leaves
a half-exchange in the database.

---

## 7. Tests

| File | Covers |
|---|---|
| `prompt-builder.test.ts` | 30 cases — identity described not commanded, `conversationStyle`/`systemPrompt` absent, voice bounded and omitted, each of the five principles, no canned replies, roleplay detection across 7 inputs including negatives, scene replacing rather than contradicting, boundary preserved |
| `llm.test.ts` | provider through the API with a fake client, rollback, provider selection, adapter against a local mock endpoint |
| `context-window.test.ts` | window determinism and bounds |
| `memory.test.ts` | extraction, storage, scoping, injection bounds |
| `media-reply-consistency.test.ts` | the reply cannot contradict the attachment |
| `message-media-selection.test.ts`, `message-media.test.ts` | selection rules, serving |
| `chat-content-boundary.test.ts` | chat media never reaches a public surface |

`apps/web`: `chatPacing`, `chatScroll`, `chatSend` are pure and unit-tested
(the web suite runs in node with **no DOM** — no jsdom is installed).

---

## 8. Evidence behind the current design

126 live calls across two deliberately opposite characters: **Amara**, whose
generated persona is contaminated with behavioural instructions, and **Amber**,
whose hand-written one is not. Three variants — A: production-exact (including
the stored `systemPrompt`, exported from the real database, not approximated),
B: persona-stripped, C: the separated architecture.

Findings that drove the code:

- Variant A **reproduced the production bug almost verbatim**.
- Persona contamination is systemic: **13 of 18 characters explicitly direct
  metaphor/poetic speech; 12 of 18 share a "quietly intense" archetype.**
- C reciprocated an advance where **both** A and B deflected into her hobby.
- Two characters stayed unmistakably different women on identical behaviour
  rules — distinctiveness comes from identity data, not from style commands.
- Positive rules held in every run; prohibitions did not.

### Known limitation of that evidence

**Single-turn, two characters.** Real conversations are multi-turn and the
roster is 33. Anything about drift, escalation over many turns, or how the other
31 read is **not** covered. If a character feels flat or roleplay misfires,
that is the gap.

---

## 9. Roadmap — what was deliberately deferred

**Phase 1 shipped** (`948f31a`). The rest is not started.

### Phase 2 — make the generator stop creating the problem
- Stop the auto-persona generator writing behavioural fields. It is the source
  of the contamination; Phase 1 only stopped the reader.
- Add an imperative/style validator so new personas cannot contain commands.
- Move the voice dial out of `VOICE_DIALS` into a character column, and
  backfill the 19 characters with no entry.

### Phase 3 — relationship memory scope
Fabricated shared history. The fix attempted in the harness **failed 4/4** on
the trap message and was not shipped. Do not assume it is easy.

### Phase 4
Her-background persistence; scene stickiness across turns.

---

## 10. Rules that are not negotiable

1. **Never push without explicit approval, every time.** Approval for one push
   does not carry to the next. A push is a production deploy.
2. **Never touch `Main-Branch`.** Never force-push.
3. **Never use Railway "Redeploy"** — it skips migrations.
4. **The operator is not a developer.** Never ask them to run SQL or use
   DevTools.
5. **Never print a secret into a transcript**, including via a tool result.
6. `conversationStyle` and the stored `systemPrompt` must not reach the model.
7. The composed prompt is **server-side only** and never appears in any API
   response. `llm.test.ts` asserts the wire response never contains it.

The first four exist only in `media-optimized/OVER18-GENERATION-HANDOVER.md`,
which is **gitignored** — they are not recoverable from the repository itself,
which is why they are restated here.
