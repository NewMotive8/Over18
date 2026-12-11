# My AI — consolidated status

Reviewed 2026-12-11 against the Designer handover
(`docs/my-ai-wardrobe-gallery/HANDOFF.md`) and the approved product decisions.
Staging only. Nothing in here has been deployed to Production.

**Legend** — Implemented: the code exists and typechecks. Deployed: live on
Staging. Tested: covered by automated tests that were RUN, not merely written.
Accept: needs your eyes on Staging (see `my-ai-acceptance-checklist.md`).

---

## A. The creation wizard (five steps, unchanged)

| # | Requirement | Impl | Deployed | Tested | Notes |
|---|---|---|---|---|---|
| A1 | Five-step flow, no extra step | ✅ | ✅ | ✅ | Verified in the browser on Staging: "STEP 3 OF 5" |
| A2 | Every tile re-renders in the chosen ethnicity | ✅ | ✅ | ✅ | One resolver, `myAiTileUrl`; 155 tile paths checked, 0 missing, 0 orphaned |
| A3 | Skin tone mapped automatically from ethnicity | ✅ | ✅ | ✅ | Five mappings; provider read-back confirmed |
| A4 | Eight structurally supported hairstyles | ✅ | ✅ | ✅ | All eight are real `hairLength` values |
| A5 | 25 new reference tiles, accurate to the mapped value | ✅ | ✅ | n/a | Generated through OhAPI itself; backdrop warmth measured across all 40 |
| A6 | Personality, body shape, relationship status corrected | ✅ | ✅ | ✅ | Nine guards in `my-ai-oh-mapping.test.ts` |
| A7 | No uncontrolled sexual preferences / attributes | ✅ | ✅ | ✅ | Neutral defaults sent explicitly; `kinks: ['Teasing']` |
| A8 | No invented surname or nationality | ✅ | ✅ | ✅ | `lastName: '.'`, one nationality |
| A9 | Retired ids still work for existing companions | ✅ | ✅ | ✅ | Mapping keeps all four; bio prose test added today |
| A10 | A stale saved draft cannot break the wizard | ✅ | ✅ | ✅ | `sanitise()` drops unknown ids on restore |

## B. Gallery, wardrobe and photographs

| # | Requirement | Impl | Deployed | Tested | Notes |
|---|---|---|---|---|---|
| B1 | Personal gallery per companion | ✅ | ✅ | ✅ | |
| B2 | Wardrobe generation (8 outfits + own description) | ✅ | ✅ | ✅ | |
| B3 | Outfit setting labels (G9) | ✅ | ✅ | ✅ | All eight carry a `setting` |
| B4 | Price shown BEFORE confirming (G4) | ✅ | ✅ | ✅ | Price, balance and offer all on screen first |
| B5 | Insufficient-Credits state + 402 handling (G8) | ✅ | ✅ | ✅ | Links to the Credits store |
| B6 | Full-screen viewer | ✅ | ✅ | ✅ | |
| B7 | Download (G6) | ✅ | ✅ | ✅ | Existing owner-scoped route as `<a download>` |
| B8 | Delete, always confirmed | ✅ | ✅ | ✅ | Disarms on photo change |
| B9 | Pending tile while generating (G7) | ✅ | ✅ | ✅ | |

## C. Profile image management

| # | Requirement | Impl | Deployed | Tested | Notes |
|---|---|---|---|---|---|
| C1 | `PUT /api/my-ai/:id/profile-photo` (G5) | ✅ | ✅ | ✅ | Owner-only; photo must be ready |
| C2 | "Profile" badge in gallery and viewer | ✅ | ✅ | ✅ | |
| C3 | Revert to the original creation image | ✅ | ✅ | ✅ | `{ photoId: null }`; refused if there is no original |
| C4 | Deleting the profile photo reseats her face | ✅ | ✅ | ✅ | Original → newest ready → no face, in that order |

## D. Offer, countdown and the introductory popup

| # | Requirement | Impl | Deployed | Tested | Notes |
|---|---|---|---|---|---|
| D1 | Countdown measured against the SERVER clock (G1) | ✅ | ✅ | ✅ | `serverClockFrom` on every list/get |
| D2 | Countdown on the card, popup, gallery and picker | ✅ | ✅ | ✅ | One page timer; `OfferCountdown` on the tile |
| D3 | At 00:00:00 all offer UI disappears, no reload | ✅ | ✅ | ✅ | |
| D4 | Offer-state character card (G2) | ✅ | ✅ | ✅ | |
| D5 | Intro popup, once per companion, closing costs nothing (G3) | ✅ | ✅ | ✅ | Three outfits, per the brief (Q1) |
| D6 | A failed free render returns the offer | ✅ | ✅ | ✅ | Count restored, expiry not moved |

## E. Notifications

| # | Requirement | Impl | Deployed | Tested | Notes |
|---|---|---|---|---|---|
| E1 | "Photo ready" toast in the gallery | ✅ | ✅ | ✅ | |
| E2 | In-app only, no push permission (Q5) | ✅ | ✅ | ✅ | Asserted by test |
| E3 | **Toast and pending state in CHAT (G7)** | ✅ | ⏳ | ✅ | **Was missing. Built today** — deploying as `b5e10d9` |

## F. Admin configuration

| # | Requirement | Impl | Deployed | Tested | Notes |
|---|---|---|---|---|---|
| F1 | Published ruleset shown read-only | ✅ | ✅ | ✅ | `Value on={readOnly}` across all four parts |
| F2 | Companion creation cost (`my_ai_companion`) | ✅ | ✅ | ✅ | Action costs screen |
| F3 | Photo cost (`my_ai_photo`) | ✅ | ✅ | ✅ | Action costs screen |
| F4 | Welcome offer (`welcome_wardrobe`) | ✅ | ✅ | ✅ | Offers screen: duration, count, price |
| F5 | Companion limit | ✅ | ✅ | ✅ | Allowances; zero means unlimited |

---

## Corrections applied 2026-12-11 (after review)

Two approved requirements were being met per COMPANION where they should have
been per ACCOUNT. Both are corrected, and the tests that encoded the old
behaviour were wrong and have been rewritten.

| # | Correction | Was | Now |
|---|---|---|---|
| X1 | One active photo generation per **account** | The route checked per user, but with a plain read — two taps arriving together both passed | Check, charge and insert run under a per-account advisory lock; the second tap is refused before it reaches the money |
| X2 | Duplicate taps never double-charge | Two taps on a **priced** photo made two photos and took two payments | One photo, charged once; the refused tap spends neither Credits nor her free photograph |
| X3 | Same for **creating a companion** | Same read-then-write race, and creation is charged too | Same lock, its own key |

Mechanism: `apps/api/src/services/my-ai/my-ai-slot.ts`. The lock is taken
before the wallet's own locks and nothing takes them in the other order, so it
cannot deadlock. Everything inside shares one transaction, so a failure rolls
the charge back — which replaced a hand-written release that could be
forgotten.

## Corrections applied 2026-12-11 (second round)

| # | Correction | Was | Now |
|---|---|---|---|
| X4 | Client-supplied idempotency keys | A fresh UUID per call defeated the paid-action framework's own replay, so a retry arriving after the first request finished was a second render and a second charge | The client mints one key per tap and repeats it on every attempt; the key is looked up under the account lock before the busy check and before the money, and a unique index backs it |
| X5 | The offer duration is stored, not inferred | The grant held only the deadline, so the introduction subtracted her creation time and rounded to the nearest hour -- which also carried the provider's render time, and turned 90 minutes into "2 hours" | `offer_duration_minutes` is stored on the grant and reported on the wire; all inference, snapping and tolerance removed |

Migration `0068_my_ai_request_keys`. Two notes for anyone writing the next one:
the migration runner splits on semicolons, so no procedural blocks and no
semicolons inside comments; and the client encoding is not UTF8 everywhere, so
migrations stay plain ASCII (every earlier one already is).

## Still outstanding

| # | Item | Owner | Note |
|---|---|---|---|
| O1 | Product acceptance on Staging | **You** | `my-ai-acceptance-checklist.md` |
| O2 | OhAPI support queries | **You** | Documented in `my-ai-ohapi-support-queries.md`; you are handling the provider |
| O3 | `physicalCharacteristics` / `tattoos` uncontrollable | Provider | Overwritten with `["Tattoos"]` whatever we send |
| O4 | Content level on watch | — | `Sexy` as sent on all 11 characters made since the fix |
| O5 | Test companion `Testa` on Staging | **You** | Created for verification; say the word and I delete it |
| O6 | Production deployment | **You** | Nothing proposed; explicitly out of scope |

## Known limits, by decision not defect

- **Hair style has no provider field of its own.** `hairLength` carries it, which
  is why only eight styles are offered. Ponytail and bun have no equivalent in
  any form.
- **Full API regression not re-run.** Per the agreed test cadence that happens
  once at a release gate, not per change. The My AI suites were run in full:
  **193 API + 124 web tests, all passing**, against a real Postgres, plus the
  three adjacent economy suites because the corrections touch the charging
  path: **368 API + 2118 web tests, all passing**, against a real Postgres.
