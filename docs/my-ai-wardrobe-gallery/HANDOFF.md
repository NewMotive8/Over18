# My AI — Wardrobe, Personal Gallery & 24-hour Free Photo · Build Handoff

Approved by the Product Owner (Erez) on 2026-12-11. This folder is the full spec for
building the six My AI screens (WF-MAI-01…06) and the introductory free-photo offer.

| | |
|---|---|
| Design canvas (source of truth for layout) | https://claude.ai/artifact/V8aNv8mZsfAM22HhtPpwFx |
| Wireframes, offline | `wireframes/index.html`: every frame as a plain HTML page that opens in a browser |
| Screenshots | `screenshots/<frame>.png`: one per frame (mobile 390×844, desktop 1440×900) |
| Original brief | "OVER18 — My AI: Wardrobe & Personal Gallery, UI/UX Design Brief V1.0" + the 24-hour offer addendum |

Every repo path below was read from the working tree on 2026-12-11, not from memory.

---

## 0. Read this first: guardrails

1. **`epic-11-ops` deploys to STAGING, not production.** *(Corrected 2026-12-11:
   this guardrail previously said a push went straight to production, citing
   `docs/CHAT-HANDOFF.md` §1. That document was written on 2026-09-06, before
   the staging environment existed, and has now been corrected too.)* Read live
   from Railway: `epic-11-ops` → the `staging` environment
   (`Over18 API Staging`, `Over18 Web Staging`); production tracks its own
   `production` branch. **No production deployment without explicit approval.**
2. **The working tree already holds uncommitted My AI backend work.** It covers the free
   photo, the countdown helpers and the companion cap, in these files:
   `apps/api/src/db/schema.ts`, `apps/api/drizzle/meta/_journal.json`,
   `apps/api/src/routes/my-ai.ts`, `apps/api/src/services/my-ai/my-ai-photos.ts`,
   `apps/api/src/services/my-ai/my-ai-service.ts`, `packages/shared/src/economy.ts`,
   `packages/shared/src/index.ts` and `packages/shared/src/myAi.ts`.
   **Build on it. Never stash, reset or discard it.** If you are unsure whether it is
   finished, ask Erez before you change it.
3. **The wireframes set the layout, not the look.** Their colours came from a mock-up:
   dark greys, purple `#9333ea` buttons, lilac `#cba8f8` accents and Lato. The app's real
   My AI UI uses Tailwind with `zinc` surfaces and `rose` actions (see
   `apps/web/src/pages/MyAiPage.tsx`, `DressHerPrompt.tsx`). **Use the app's existing
   classes and components.** Match the wireframes for structure, hierarchy, copy and
   states. Where a wireframe uses purple, use the app's primary (`rose-600`).
4. `[X]` and `[Y]` in the wireframes are placeholders for the photo price and the
   user's balance. `[Outfit]` / `[Setting]` are placeholders for catalogue items (see §3.4).
5. No fake progress. Generation shows an indeterminate state and "about a minute",
   never a percentage.

---

## 1. What already exists (reuse it)

| Need | Already in the repo |
|---|---|
| Character list | `apps/web/src/pages/MyAiPage.tsx` (`CompanionCard`), route `/my-ai` |
| Character page / gallery | `apps/web/src/pages/MyAiCompanionPage.tsx` (`GalleryPhoto`, delete-photo confirm, delete-companion confirm), route `/my-ai/:id` |
| Chat | `apps/web/src/pages/MyAiChatPage.tsx`, route `/my-ai/:id/chat` |
| Post-creation "dress her" prompt | `apps/web/src/components/my-ai/DressHerPrompt.tsx` (dismissal stored per companion in `localStorage`, waits for `canAddPhotos`) |
| New-photo composer | `apps/web/src/components/my-ai/PhotoComposer.tsx` (outfit **or** free-text prompt, style, `initialOutfit`) |
| Full-screen viewer | `apps/web/src/components/MediaViewer.tsx` (← → Esc, backdrop close; `fit="contain"` option) |
| Outfit catalogue | `MY_AI_OUTFITS` in `packages/shared/src/myAi.ts`: bikini, lingerie, nightdress, summerdress, blackdress, gym, office, jeans. The server composes each outfit's setting (`outfitPhotoPrompt`). |
| Welcome offer (server) | `MyAiCompanion.offer: { expiresAt, photosRemaining, creditCost } | null` — null when she never had one, or it is spent or expired. `MyAiCompanion.photoCredits` is the ordinary price. `GET /api/my-ai` returns `serverTime`. **Terms are a snapshot taken when she is finished**, not live config: an Admin edit never changes an offer already granted. |
| Offer configuration (Admin) | Economy → **Offers & promotions**, the fourth part of the ruleset draft. Enabled, availability, photos per character, price per photo, eligibility. *(Replaces the interim `my_ai_free_photo_hours` allowance, which no longer exists.)* |
| Countdown helpers (shared) | `serverClockFrom`, `msUntil`, `formatCountdown`, `offerOpen` in `packages/shared/src/myAi.ts` |
| Charging | `chargePhoto` in `my-ai-charging.ts`: claims her offer photo first (which may itself carry a promotional price), then falls back to the ordinary price. Refusals: `402 insufficient_credits` (body includes `credits` = price), `503 photo_not_priced`. |
| One photo at a time | `POST` photo returns `409 already_generating` while one is in progress |

> ⚠️ **Two functions are both called `formatCountdown`.** The Credits store has its own
> in `apps/web/src/lib/creditsStore.ts`, and it prints days (`3d 01:02:03`). For My AI,
> import **`formatCountdown` from `@over18/shared`**, which always prints `HH:MM:SS` and
> rounds seconds up.

### Business rules the backend already enforces (the UI must match them)

- The free photo is redeemed **when generation is accepted**. A render accepted inside
  the window stays free even if it finishes after the window closes.
- **A failed render gives the offer photo back** (`offerClaim`), and never extends its
  original expiry. A failed paid render
  releases the Credit reservation. Either way, the failure UI can say "you weren't charged".
- Deleting a finished photo does **not** give back the free photo or the Credits.
- One generation at a time per character.

---

## 2. What is new (gaps to build)

| # | Gap | Notes |
|---|---|---|
| G1 | **Countdown UI** everywhere the offer shows (card overlay, intro popup, empty gallery, picker footer) | Built: `OfferCountdown.tsx` ticks every second with `msUntil` + `formatCountdown`. Read `serverTime` → `serverClockFrom` when the list is fetched. At 0, hide the offer UI with no reload (`offerOpen`, which checks both the clock AND `photosRemaining`). An offer may be priced, not only free — label from `offer.creditCost`. |
| G2 | **Offer-state character card** on `/my-ai` | §3.2 |
| G3 | **Intro popup** replaces `DressHerPrompt`'s current inline panel | Bottom sheet on mobile, centred modal on desktop. Keep its dismissal-per-companion and `canAddPhotos` behaviour. §3.1 |
| G4 | **Price shown before confirming** in the picker | Server half DONE: `photoCredits: number | null` is on every companion in `GET /api/my-ai`, read from `readMyAiEconomy`. Still to do: show it in the picker, with the user's balance (check how `CreditsPill.tsx` gets it). |
| G5 | **Set as profile photo** | No endpoint exists yet. Add `PUT /api/my-ai/:id/profile-photo { photoId }` (owner-only; photo must be `ready`). `imageUrl` then returns that photo. Mark it "Profile" in the gallery and viewer. |
| G6 | **Download** | Use the existing owner-scoped image route as an `<a download>` link. No new endpoint. |
| G7 | **Pending photo tile + "ready" toast** | Poll as the page already does. Show a toast when a pending photo becomes `ready` while the user is elsewhere in My AI (including chat). |
| G8 | **Insufficient-Credits state** in the picker | Shown before tapping when `balance < photoCredits`. Also handle the `402` response if the balance changed in the meantime. "Get Credits" goes to the existing Credits store page. |
| G9 | **Outfit setting labels** for display | `MY_AI_OUTFITS` has labels only. Add a display-only `setting` string per outfit in shared. The server prompt stays the source of truth for what is rendered. Copy for the five outfits without a brief label is needed from the PO (§5). |

---

## 3. Screen specs

Frame names refer to `wireframes/<name>.html` and `screenshots/<name>.png`.

### 3.1 WF-MAI-01 · Creation complete popup — `Main`, `MAI01-Desktop`

- When: straight after a character is created successfully. Shown once per companion
  (reuse `DressHerPrompt`'s `localStorage` key).
- Mobile: a bottom sheet with the new character visible behind it; closes with ×,
  "Maybe later" or a swipe down. Desktop: a centred modal (×, "Maybe later", Esc,
  backdrop click).
- Copy:
  - Title: **"{name} is ready!"**
  - Body: "Give her a new look and start building your personal photo collection."
  - Highlight: **"Your first new photo is FREE"**
  - Under it: "Available for {H} hours" plus a live chip, `HH:MM:SS left`. {H} is the
    granted window, worked out as `round((offer.expiresAt − createdAt) / 1h)`.
    Don't hard-code 24: it is Admin-configurable and snapshotted per character.
  - Three outfit tiles: **Bikini · Beach**, **Night dress · At home**, **Summer dress ·
    Outdoors**. The first is selected by default. (Today `DressHerPrompt` offers four,
    including lingerie. The brief says three. See §5.)
  - Info block: **"Your personal gallery"**, "All photos are saved automatically. Create,
    view or delete them anytime.", "My AI → {name} → Gallery"
  - Primary button **"Create free photo"** starts generation with the selected outfit.
    Secondary: **"Maybe later"**.
- Closing the popup must **not** use up the free photo.
- If the offer is already gone (`companion.offer === null`), hide the highlight and
  the countdown, and change the button to "Generate photo · {X} Credits" using
  `companion.photoCredits`. If the offer exists but is PRICED (`offer.creditCost > 0`),
  the button names that promotional price instead.
- Buttons stay disabled until `canAddPhotos`. The existing "Finishing her off" logic applies.

### 3.2 WF-MAI-02 · Character list — `MAI02-*`, `OFFER-*`

Standard card (no offer): current profile image, name, photo count, **Chat** and
**Gallery** buttons. Gallery goes straight to `/my-ai/:id` without opening the chat.
Keep the existing "Create character" action.

**Offer card**, shown while `offerOpen(companion, clock)` is true:
- A larger image card, so the character stays the main visual.
- A compact overlay in the image's bottom-left corner. It must not cover the face.
  It is a small dark translucent pill containing:
  clock icon · eyebrow "FREE WARDROBE PHOTO" · `HH:MM:SS` in tabular figures · "left".
  Give it `role="timer"` and a visually hidden label. Don't announce every second to
  screen readers.
- Below the image: **"Create free photo"** as a full-width primary button. It opens the
  wardrobe picker (§3.4) in its free state, for this character. Then Chat and Gallery.

The four states (`OFFER-Mobile-*`, `OFFER-Desktop-*`):

| State | Card |
|---|---|
| Offer available | Offer card with the live countdown and "Create free photo" |
| Generation in progress | Offer card. The overlay changes to a spinner, "Creating free photo…" and "About a minute". The button changes to a non-interactive status line, "Your free photo is being created". Chat and Gallery stay enabled. |
| Offer redeemed | **Standard card**: overlay and button removed, photo count updated. New photos go through Gallery → New photo, at the normal price. |
| Offer expired | **Standard card**, unchanged otherwise. When the countdown hits 0 the card switches live, with no reload. |

Other characters with a photo in progress show a small "New photo in progress" line on
their card (see Mia in `MAI02-*`).

### 3.3 WF-MAI-03 · Character gallery — `MAI03-*`

- Header: avatar, name, "{n} photo(s)" (singular for 1), a "Private" lock label,
  **Chat** and **New photo** buttons. While the offer runs, the second button reads
  **"Free photo"** with a sparkle icon.
- Grid: 3 columns on mobile, 6 on desktop, 3:4 tiles, newest first. The original
  creation image comes last and is labelled **Original**. The current profile photo
  carries a **Profile** badge.
- Pending tile: dashed accent border, spinner, "Creating…" and "About a minute". Failed
  tile: see §3.5.
- Each photo: tap opens the full-screen viewer. Mobile: long-press or "⋯" opens an
  action sheet (View full screen, Set as profile photo, Download, **Delete photo** in
  red, Cancel). Desktop: hovering a tile shows icon buttons for profile, download and
  delete.
- Delete always asks first: **"Delete this photo?"** / "It will be permanently removed
  from {name}'s gallery. This can't be undone." with **Delete photo** (destructive) and
  **Cancel**. Reuse the confirm in `GalleryPhoto`.
- Empty state (only the original image): hanger icon, **"No new photos yet"**, "Give
  {name} a new look. Your free wardrobe photo is available for a limited time, and every
  photo is saved here automatically.", the countdown chip while the offer runs, and
  **"Choose an outfit"**. Without an offer, drop the countdown and the offer sentence.
- The gallery is private to its owner. The API already checks ownership on every route;
  don't add any public URL.

### 3.4 WF-MAI-04 · New photo popup (full wardrobe) — `MAI04-*`

- Mobile bottom sheet; desktop modal 760px wide (3 columns).
- Title **"New photo for {name}"**, sub "Pick an outfit. The setting is chosen for you."
  No background picker.
- Grid of every `MY_AI_OUTFITS` item: thumbnail, label and setting label (G9). Single
  selection, using `role="radiogroup"`. The selected tile has an accent border and a
  check.
- Footer, which stays visible while the grid scrolls: "✓ Selected: **{outfit}** ·
  {setting}", then the price block:

| State | Price block | Button |
|---|---|---|
| Free (offer running) | "Price: ✦ Free wardrobe photo" + "Offer ends in `HH:MM:SS`" | **"Create free photo"** |
| Paid | "Price: {X} Credits" + "Your balance: {Y} Credits" | **"Generate photo · {X} Credits"** |
| Not enough Credits | Alert: "Not enough Credits" / "This photo costs {X} Credits. Your balance is {Y} Credits." | **"Get Credits"** (primary) + "Generate photo · {X} Credits" disabled |

- If the offer expires while the picker is open, switch to the paid state live.
- The free-text "describe a photo" path in `PhotoComposer` stays, as a secondary option
  ("or describe your own"). The brief didn't ask to remove it.

### 3.5 WF-MAI-05 · Generation in progress — `MAI05-*`

- After confirming: a sheet with a dimmed preview of the character, a spinner, **"Your
  new photo is being created."**, "You can continue chatting while you wait. Your photo
  will be saved automatically." and "{outfit} · usually about a minute". Buttons:
  **Continue chatting** (primary) and **Go to gallery**.
- Nothing blocks navigation or chat while a photo is generating.
- In chat: a slim status bar under the header reading "Creating {name}'s new photo…",
  with a **Gallery** link. On desktop, a pill in the chat header and "New photo"
  disabled.
- When it's ready: a toast with a thumbnail, "✓ New photo is ready" / "Saved to
  {name}'s gallery" and **View**, which opens the viewer on that photo. Desktop: bottom
  right, dismissible. This is in-app only for now (push notifications are §5).
- Failed: a red-bordered tile reading "Couldn't create", plus a banner: **"We couldn't
  create this photo"** / "Your free photo wasn't used. Please try again." (for a paid
  photo: "You weren't charged. Please try again."), with **Try again** (same outfit)
  and **Dismiss**.

### 3.6 WF-MAI-06 · Full-screen viewer — `MAI06-*`

- Extend `MediaViewer` (or wrap it) for My AI photos: close, "n / total", previous and
  next (swipe on mobile, ← → keys and arrow buttons on desktop), caption
  "{outfit label} · {setting}" and "Created {date}".
- Actions: **Set as profile** (when it's already the profile photo: "Current profile",
  disabled, plus a "Profile photo" badge on the image), **Download** and **Delete** (red,
  with the same confirm as §3.3).
- After "Set as profile": toast "✓ Profile photo updated".
- Desktop: a lightbox with the actions in the top bar and a filmstrip of thumbnails at
  the bottom.

---

## 4. Acceptance checklist

- [ ] The countdown shows the same time on two devices signed in to the same account
      (it is measured against the server clock, not the device's).
- [ ] When the countdown reaches 00:00:00, every piece of offer UI disappears without a
      reload. A free tap is never possible after expiry.
- [ ] Closing the intro popup doesn't use up the free photo. The popup appears only once
      per companion.
- [ ] Tapping "Create free photo" on the card opens the picker in its free state for
      that character.
- [ ] While generating, chat and navigation work. The card, gallery tile and chat bar
      show the pending state. No percentages anywhere.
- [ ] A failed free render brings the offer back, and the UI says the free photo wasn't
      used.
- [ ] Once redeemed or expired, the card goes back to the standard layout, and New photo
      → paid works normally.
- [ ] The price is visible before confirming. The insufficient-Credits state links to
      the Credits store. A `402` from the server shows the same state.
- [ ] Delete always confirms. Set as profile updates the list card and the gallery
      badge. Download saves the file.
- [ ] Mobile works at 390px and desktop at 1280px or wider. Touch targets are at least
      44px. Every icon-only button has an `aria-label`. Text contrast is at least 4.5:1.
- [ ] Tests: extend the existing `apps/api/src/test/my-ai*.test.ts` for G4 and G5.
      Add web tests for the countdown hook (expiry flips the state) and the card's four
      states.

---

## 5. Still open: decide before building the affected part

| # | Question | What the wireframes assume |
|---|---|---|
| Q1 | The intro popup shows 3 outfits (brief), but `DressHerPrompt` offers 4, including lingerie. Which? | 3, as in the brief |
| Q2 | Setting labels for blackdress, gym, office and jeans, and lingerie if it stays (G9) | Placeholders |
| Q3 | Deleting the current profile photo: which photo becomes the profile? | The original creation image |
| Q4 | The original image is deletable today (see `GalleryPhoto`'s copy). Keep that? | Deletable, with a confirm |
| Q5 | Should the "photo ready" alert also be a push notification when the app is in the background? | In-app toast only |
| Q6 | Should the countdown change style in its final hour? | No change |

---

## 6. Frame index

| Screen | Mobile | Desktop |
|---|---|---|
| WF-MAI-01 popup | `Main` | `MAI01-Desktop` |
| WF-MAI-02 list | `MAI02-Mobile` | `MAI02-Desktop` |
| WF-MAI-03 gallery | `MAI03-Mobile-Default`, `-Empty`, `-Actions`, `-Delete` | `MAI03-Desktop` |
| WF-MAI-04 picker | `MAI04-Mobile-Free`, `-Paid`, `-Insufficient` | `MAI04-Desktop-Free`, `MAI04-Desktop` (paid) |
| WF-MAI-05 generation | `MAI05-Mobile-Started`, `-Chatting`, `-Ready`, `-Failed` | `MAI05-Desktop-Pending`, `-Ready` |
| WF-MAI-06 viewer | `MAI06-Mobile-Default`, `-Profile`, `-Delete` | `MAI06-Desktop` |
| Intro offer states | `OFFER-Mobile-Available`, `-Progress`, `-Redeemed`, `-Expired` | `OFFER-Desktop-Available`, `-Progress`, `-Redeemed`, `-Expired` |
