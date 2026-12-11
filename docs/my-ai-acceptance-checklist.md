# My AI — acceptance testing on Staging

**Where:** https://over18-web-staging-staging.up.railway.app
**Deployed:** `cab8531` on `epic-11-ops`. API and Web both SUCCESS, 2026-12-11.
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

## 6 · Two at once, and being told twice (5 min)

*New section. The customer-visible half of concurrency and notifications.*

- [ ] Make a **second companion**. Start a photo on her, then **immediately**
      start one on the first companion.
- [ ] Both cards show their own pending state. Neither blocks the other.
- [ ] Each lands independently and goes to the **right** companion's gallery.
- [ ] You are told about each one **once** — no repeat toast every few seconds.
- [ ] Leave a photo running, walk to Discover and back. **No toast for a photo
      you have already seen.**
- [ ] If a generation **fails**: you are told it failed, **your balance is
      back where it was**, and if it was the free one, **the offer returns**
      with the original deadline (not a fresh 24 hours).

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

## Duplicate requests

| Check | Result |
|---|---|
| Two taps on the free photo: spent **once**, the other is charged | ✅ |
| Claimed by one conditional update, so two taps cannot both win | ✅ |
| Two taps on a **priced** photo are two photos and **both are charged** | ✅ *new* |
| Two concurrent charges never settle against one reservation | ✅ *new* |

## Cross-character concurrency

| Check | Result |
|---|---|
| Each companion's welcome photo is **hers** — one cannot spend another's | ✅ *new* |
| Two companions charged at once debit **once each**, not once for both | ✅ *new* |
| One with an offer and one without: free + paid, correctly | ✅ *new* |
| Enough for one, asked for two at once → exactly one succeeds, **balance never goes negative** | ✅ *new* |

## Offer expiration

| Check | Result |
|---|---|
| Expired → the photo is charged instead | ✅ |
| Exhausted → the next photo is charged | ✅ |
| Never offered to a companion who was never granted one | ✅ |
| The deadline is judged on the **database** clock, not the container's | ✅ |
| The client is sent the server's own clock to count against | ✅ |

## Admin offer configuration & preservation of existing grants

| Check | Result |
|---|---|
| Her price comes from **her grant**, never the live ruleset | ✅ |
| Re-configuring the duration cannot shorten an open window | ✅ |
| Every term is captured at the grant, not just the deadline | ✅ |
| Eligibility is read once, at the grant | ✅ |
| Offer and cap are **Admin settings, not constants** — no hardcoded price anywhere | ✅ |

## Duplicate notifications

| Check | Result |
|---|---|
| A landing is announced only against what was on screen before it | ✅ *new* |
| At most **one** announcement per poll (`find`, not `filter`) | ✅ *new* |
| One announcement slot, so notices replace rather than stack | ✅ *new* |
| A photo already finished when the screen opened is **never** announced | ✅ *new* |
| Both her own page **and** chat hold these guards | ✅ *new* |

## What I could not prove here, and why

- **A real provider failure** cannot be forced on Staging on demand. The refund
  and offer-return paths are proven against the charging service directly; the
  live path is §6's last line, which is yours.
- **A real 24-hour expiry** is not waited out. Expiry is proven by moving the
  stored deadline, which is the same code path the clock reaches.
- **I did not change the Staging ruleset.** Publishing a new version would
  alter the environment you are about to test in. §8 is deliberately yours.
