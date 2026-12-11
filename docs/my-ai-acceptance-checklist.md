# My AI — product acceptance on Staging

**Where:** https://over18-web-staging-staging.up.railway.app
**Sign in as:** the staging customer test account (`staging.customer@over18.test`).
**Time needed:** about 25 minutes. Steps 1–4 must be done in order on ONE new
companion, because the 24-hour offer only exists on a freshly made one.

Tick what passes. Anything that fails, tell me the step number.

---

## 1 · Make her (5 minutes)

- [ ] **My AI → Create New.** The flow says **STEP 1 OF 5** and never more than 5.
- [ ] Pick **Black** at step 2. Every tile after it shows a Black woman.
- [ ] Step 3 offers exactly these eight styles: Long straight, Bob, Pixie,
      Short braids, Short afro, Shoulder length, Waist length, Shaggy layers.
- [ ] Each tile actually shows the hair it names.
- [ ] Choose **Short braids**. Finish the flow and create her.
- [ ] She appears in the grid **immediately**, with no screen to dismiss.

## 2 · The introduction and the countdown (3 minutes)

- [ ] A popup offers her first wardrobe photo, with a **ticking** countdown.
- [ ] **Close it.** You are NOT charged and the free photo is NOT used up.
- [ ] It does not reappear for her on a later visit.
- [ ] Her card in the grid shows the offer and the same countdown.
- [ ] Open the same account on a phone: the countdown shows the **same time**
      (it is measured against the server, not the device).

## 3 · Her first photograph, and being told about it (5 minutes)

- [ ] Tap the offer on her card. The picker opens in its **free** state.
- [ ] The price is visible **before** you confirm anything.
- [ ] Confirm. **Go straight to chat with her and send a message.**
- [ ] Chat still works normally while the photo is being made.
- [ ] The bar above the message box says a photo is being made. **No percentage.**
- [ ] When it lands, a toast appears **in chat**. Tap **View** → her gallery opens.
- [ ] She looks like what you picked: **deep brown skin and braids.**

## 4 · After the offer (3 minutes)

- [ ] Her card is back to the standard layout — no offer, no countdown.
- [ ] **+ Add** → the picker now shows the ordinary **price and your balance**.
- [ ] Spend down to under the price: the picker says so **before** you tap, and
      **Get Credits** opens the Credits store.

## 5 · Her gallery and her face (5 minutes)

- [ ] Make a second photo in a different outfit. The caption names the garment
      and the setting.
- [ ] Open it full screen. **Set as profile.**
- [ ] Her card in the grid, and her page, now show that photo.
- [ ] The **Profile** badge is on it in both the grid and the viewer.
- [ ] **Download** saves the file.
- [ ] **Delete** always asks first.
- [ ] Delete the profile photo → she falls back to her original picture, not a
      blank card.

## 6 · Mobile and desktop (2 minutes)

- [ ] At phone width nothing overflows and buttons are comfortably tappable.
- [ ] At desktop width her page is the same two-column layout a character gets.
- [ ] She says **Private** where a catalogue character says VIP, and offers no
      Call and no Premium.

## 7 · Admin — read-only configuration (2 minutes)

Sign in as the staging admin test account (`staging.admin@over18.test`).

- [ ] **Admin → Economy → Ruleset.** The published version is shown **read-only**.
- [ ] Action costs list `my_ai_companion` and `my_ai_photo`.
- [ ] Offers list `welcome_wardrobe` with its duration, photo count and price.
- [ ] Allowances show the companion limit.

---

## Not in scope for this pass

- Production. Nothing here has been deployed to Production.
- The OhAPI support queries — you are handling the provider directly.
- Tattoos and `physicalCharacteristics`: the provider overwrites these whatever
  we send, so ignore any tattoo you see. It is not coming from your selection.
