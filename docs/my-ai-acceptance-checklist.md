# My AI — acceptance testing on Staging

**Where:** https://over18-web-staging-staging.up.railway.app
**Deployed:** see the commit named in my report. API and Web both SUCCESS, 2026-12-11.
**Feature freeze is in force.** Defects only, after this pass.

The work is split. **Part 1 is yours** — customer experience and Admin
usability. **Part 2 is mine** — technical and economy edge cases, already run;
results are recorded so you can see what is covered without repeating it.

---

# PART 1 · Yours

**Sign in as** the staging customer test account (`staging.customer@over18.test`)
for §1–§6, the staging admin account (`staging.admin@over18.test`) for §7–§9.

About 35 minutes. **§1–§4 must run in order on ONE newly created companion** —
the 24-hour offer only exists on a fresh one and most of the criteria hang off
it.

## 1 · Make her (5 min)

- [ ] **My AI → Create New.** It says **STEP 1 OF 5** and never goes above 5.
- [ ] Pick **Black** at step 2. Every tile after it shows a Black woman.
- [ ] Step 3 offers exactly: Long straight, Bob, Pixie, Short braids, Short
      afro, Shoulder length, Waist length, Shaggy layers.
- [ ] Each tile shows the hair it names.
- [ ] Choose **Short braids**, finish, create her.
- [ ] She appears in the grid **immediately**, with no screen to dismiss.

## 2 · The introduction and the countdown (3 min)

- [ ] A popup offers her first wardrobe photo, with a **ticking** countdown.
- [ ] **Close it.** You are not charged and the free photo is not used up.
- [ ] It does not reappear for her later.
- [ ] Her card in the grid shows the offer and the same countdown.
- [ ] Open the same account on a phone — the countdown shows the **same time**.

## 3 · Her first photograph, and being told about it (5 min)

- [ ] **Write down your Credit balance before you start.**
- [ ] Tap the offer on her card. The picker opens in its **free** state.
- [ ] The price is visible **before** you confirm anything.
- [ ] Confirm, then **go straight to chat and send her a message.**
- [ ] Chat works normally while the photo is being made.
- [ ] The bar above the message box says a photo is being made. **No percentage.**
- [ ] When it lands, a toast appears **in chat**. **View** opens her gallery.
- [ ] **Your balance is unchanged.** A free photo costs nothing.
- [ ] She matches what you picked: **deep brown skin and braids.**

## 4 · After the offer (4 min)

- [ ] Her card returns to the standard layout — no offer, no countdown.
- [ ] **+ Add** now shows the ordinary **price and your balance**.
- [ ] Make one. **Your balance drops by exactly the price shown**, not more.
- [ ] Drop below the price: the picker says so **before** you tap, and
      **Get Credits** opens the Credits store.

## 5 · Her gallery and her face (5 min)

- [ ] Make a second photo in a different outfit. The caption names the garment
      and the setting.
- [ ] Open it full screen. **Set as profile.**
- [ ] Her grid card and her page both show that photo.
- [ ] The **Profile** badge appears in both the grid and the viewer.
- [ ] **Download** saves the file.
- [ ] **Delete** always asks first.
- [ ] Delete the profile photo → she falls back to her original picture, not a
      blank card.

## 6 · One at a time, and being told once (5 min)

*Corrected. Only ONE photo may be generating per account, whichever companion
it is of. A duplicate tap must cost nothing at all.*

- [ ] Make a **second companion**. Start a photo on her.
- [ ] While it is still being made, try to start one on the **first**
      companion. **It is refused** — "One photo is still being made."
- [ ] **Your balance has not moved** for the refused attempt.
- [ ] If the refused attempt was on a companion with a **free** photo still
      owing, **she still has it** — the refusal did not spend it.
- [ ] **Double-tap** the confirm button on a photo. Exactly **one** photo is
      made and you are charged **once**.
- [ ] When the first finishes, the second companion's photo can be started
      normally.
- [ ] You are told about each photo **once** — no repeat toast every few seconds.
- [ ] Leave a photo running, walk to Discover and back. **No toast for a photo
      you have already seen.**
- [ ] If a generation **fails**: you are told, **your balance is back where it
      was**, and if it was the free one, **the offer returns** with the
      original deadline (not a fresh 24 hours).
- [ ] **Double-tap Create** on a new companion. Exactly **one** companion is
      made.
- [ ] Start a photo, let it **finish**, then force your phone or browser to
      resend that same request (airplane mode mid-request, then back on, or a
      flaky connection). **No second photo, no second deduction.** This is the
      case the one-at-a-time rule could not cover.
- [ ] Then tap for a **genuinely new** photo in the same outfit. It **is** made
      and **is** charged -- a duplicate guard must not block a real request.

## 7 · Admin — read-only configuration (3 min)

- [ ] **Admin → Economy → Ruleset.** The published version shows **read-only**.
- [ ] Action costs list `my_ai_companion` and `my_ai_photo`.
- [ ] Offers list `welcome_wardrobe` with duration, photo count and price.
- [ ] Allowances show the companion limit.

## 8 · Admin — changing the offer (3 min)

*New section. Do this AFTER §1–§6, and keep the companion from §1.*

- [ ] Draft a new ruleset version. Change `welcome_wardrobe` — e.g. a
      different price, duration or photo count.
- [ ] **Publish it.**
- [ ] The Admin screens show the new values as published.
- [ ] **A companion created BEFORE the publish keeps her original terms** —
      her countdown does not jump, and her price does not change.
- [ ] A **newly created** companion gets the new terms.

> This is the one check that cannot be faked in a test environment and is worth
> your time: an operator changing a promotion must never reach backwards into
> a window somebody is already watching.

## 9 · Admin usability (2 min)

- [ ] You can tell at a glance which version is **published** vs **draft**.
- [ ] Read-only fields are obviously read-only, not just disabled-looking.
- [ ] Nothing lets you edit a published version in place.

---

# PART 2 · Mine — technical and economy edge cases

Run 2026-12-11 against a real Postgres. **183 API + 119 web My AI tests, all
passing.** Each row names the guarantee and where it is proven.

## Credit deductions

| Check | Result |
|---|---|
| Free photo inside the window costs nothing, even with Credits to spend | ✅ |
| Promotional price charged when the operator set one | ✅ |
| Ordinary photo debits exactly the configured price | ✅ |
| Credits are **reserved**, and consumed only when the photo arrives | ✅ |
| Refused, and **nothing charged**, when the balance will not cover it | ✅ |
| Refused rather than given away when nothing prices a photo | ✅ |
| Charges only after ownership and readiness are settled | ✅ |
| Deleting a rendered photo quickly is **not** free | ✅ |

## Failed generations

| Check | Result |
|---|---|
| A failed render costs no Credits | ✅ |
| The promotional photograph is given back | ✅ |
| Both Credits **and** the photograph come back for a *priced* offer | ✅ |
| Handing it back does **not** extend the window | ✅ |
| The same promotional photo cannot be handed back twice | ✅ |
| A reservation is released even if the photo was never recorded | ✅ |
| A **succeeded** render stays spent | ✅ |

## Duplicate requests  *(corrected)*

| Check | Result |
|---|---|
| Two taps on the free photo: spent **once**, never twice | ✅ |
| Claimed by one conditional update, so two taps cannot both win | ✅ |
| Two taps on a **priced** photo → one photo, charged **once** | ✅ *corrected* |
| The refused tap is refused **before** the money, so it costs nothing | ✅ *corrected* |
| The refused tap does **not** spend her welcome photograph | ✅ *corrected* |
| Two taps on **Create** → one companion, charged once | ✅ *new* |

## Retries after the first request finished  *(new)*

The client mints one key per tap and repeats it on every attempt. Driven
against a real database.

| Check | Result |
|---|---|
| Same key while the first is still rendering -> one photo, charged once | OK |
| Same key **after** the first finished -> one photo, charged once | OK |
| The retry is **answered** with the original, never refused as a collision | OK |
| A **new** tap still buys a genuine second photo | OK |
| A retry does not spend her welcome photograph twice | OK |
| One paid action in the ledger, not two | OK |
| Scoped per companion, so her sister is not mistaken for a retry | OK |
| Scoped per customer, so two people may hold the same key | OK |
| The **unique index** refuses a duplicate even if the lookup is raced | OK |
| Unkeyed rows from before this existed do not collide | OK |
| Making a companion: same key -> one companion, charged once | OK |
| A request with **no** key is refused, not quietly charged | OK |
| A replay starts **no** render, so the provider is billed once | OK |

## The offer duration, stored not inferred  *(new)*

| Check | Result |
|---|---|
| The configured minutes are stored on her grant | OK |
| ...and reported on the wire, so no client subtracts anything | OK |
| 1, 29, 37, 90, 1501 and 4320 minutes all stored exactly | OK |
| The deadline still matches the duration to the millisecond | OK |
| The introduction says "1 hour 30 minutes", not "2 hours" | OK |
| No rounding, no flooring to an hour, no tolerance anywhere | OK |
| Half a set of terms is refused by the database | OK |

## Concurrency — one at a time, per account  *(corrected)*

| Check | Result |
|---|---|
| A second companion cannot be photographed while the first is | ✅ *corrected* |
| The rule is per **account**, not per companion | ✅ *corrected* |
| Another customer is **never** blocked by yours | ✅ *new* |
| The slot reopens once the first photo finishes | ✅ *new* |
| The check is taken **under the lock**, not before it | ✅ *new* |
| A failure inside the slot rolls the charge back with it | ✅ *new* |

## Offer expiration

| Check | Result |
|---|---|
| Expired → the photo is charged instead | ✅ |
| Exhausted → the next photo is charged | ✅ |
| Never offered to a companion who was never granted one | ✅ |
| The deadline is judged on the **database** clock, not the container's | ✅ |
| The client is sent the server's own clock to count against | ✅ |
| The countdown can **never exceed** the configured duration | ✅ *new* |
| ...nor on a device an hour, or five days, out of step | ✅ *new* |
| It reaches zero at the deadline and never counts upward | ✅ *new* |

## Admin offer configuration & preservation of existing grants

| Check | Result |
|---|---|
| Her price comes from **her grant**, never the live ruleset | ✅ |
| Re-configuring the duration cannot shorten an open window | ✅ |
| Every term is captured at the grant, not just the deadline | ✅ |
| Eligibility is read once, at the grant | ✅ |
| Offer and cap are **Admin settings, not constants** — no hardcoded price anywhere | ✅ |
| A **real second publish** leaves a running window exactly where it was | ✅ *new* |
| ...and the next companion gets the new terms, on the new clock | ✅ *new* |
| Shortening the window cannot retroactively close an open one | ✅ *new* |
| Withdrawing the promotion stops it being granted at all | ✅ *new* |

## Duplicate notifications

| Check | Result |
|---|---|
| A landing is announced only against what was on screen before it | ✅ *new* |
| At most **one** announcement per poll (`find`, not `filter`) | ✅ *new* |
| One announcement slot, so notices replace rather than stack | ✅ *new* |
| A photo already finished when the screen opened is **never** announced | ✅ *new* |
| Both her own page **and** chat hold these guards | ✅ *new* |

## Simulated provider failure, end to end  *(new)*

Driven for real against a **stubbed provider that refuses every call**, with
the wallet and her offer read back from the database afterwards.

| Check | Result |
|---|---|
| The photograph ends `failed` | ✅ |
| A paying customer gets **every Credit back** | ✅ |
| The welcome photograph comes back... | ✅ |
| ...with **the window it had left**, not a fresh day | ✅ |
| The account is freed to try again | ✅ |

## What I could not prove here, and why

- **A real OhAPI outage** cannot be summoned on Staging. The path is proven
  end to end against a simulated refusal, which exercises the same code; the
  live confirmation is §6's failure line, which is yours.
- **A real 24-hour expiry** is not waited out. Expiry is proven with
  controlled timestamps on the stored deadline — the same path the clock
  reaches.
- **I did not change the Staging ruleset.** Publishing a new version would
  alter the environment you are about to test in, so §8 is deliberately yours.
  The mechanism itself is now proven by two real publishes in an isolated
  database.
