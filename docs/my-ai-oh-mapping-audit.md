# My AI → OhAPI mapping audit

**Date:** 2026-12-11 · **Environment:** Staging
**Status:** findings accepted; all corrections implemented, validated and deployed to
staging, including the revised hair-style set.

Every selectable option in all five creation steps, checked against the provider's
real schema and vocabularies, against what the provider actually stored, and — for
four companions — against the picture that came back.

---

## How this was verified

Three independent sources, not one:

1. **The provider's own schema** — `GET /openapi.json`, the `GenerateCharacterRequest`
   object: 67 fields, with the enum for each. Plus 17 live vocabulary endpoints
   (`/api/v1/characters/skin-tones`, `/hair-lengths`, `/personalities`, …).
2. **What the provider stored** — `GET /api/v2/characters/{guid}` for four real
   companions, compared field by field with what we sent. A request being accepted
   proves nothing; this shows what the provider kept.
3. **The pictures** — the rendered portraits for Jannet, Testa and Nasrin, cropped to
   the head and compared with the selections and with the wizard's reference tiles.

Companions examined: **Jannet** (Black / braids), **Testa** (Latina / wavy),
**Shula** (Latina / wavy), **Nasrin** (Middle Eastern / curly).

---

## Headline

| # | Defect | Severity | Proof |
|---|---|---|---|
| 1 | **Skin tone is never sent.** The provider invents one, and it contradicts the chosen ethnicity. | **Critical** | Jannet: ethnicity `Black` → stored skin tone `Light Olive`. Visually confirmed. |
| 2 | **Content level is escalated by the provider.** We ask for `Sexy`; all four are stored as `Sex`, the most explicit value in the enum. | **Critical** | 4 of 4 companions. |
| 3 | **Four of eight hair styles cannot be expressed structurally** and go through free text that is not persisted. | **High** | Jannet's braids rendered only partially; her stored record has no trace of them. |
| 4 | **Relationship status is never sent** and the provider invents one that can contradict the chosen dynamic. | **High** | Shula stored as `Married`; Nasrin as `Single and looking`. |
| 5 | **Body shape is never sent** and contradicts the chosen figure. | **Medium** | Jannet: `bodyBuild: Slim` + `bodyShape: Thick hourglass`. |
| 6 | **Three of thirteen personalities send no personality at all**, only an attitude. | **Medium** | `innocent`, `obsessed`, `sassy`. |
| 7 | **Height, orientation, kinks and intimate descriptors are all auto-invented.** | **Medium** | Shula is 6'2". Two of four assigned `vaginaSize: Gilf`. |
| 8 | **Surname is random and ethnicity-blind.** | **Low** | "Jannet Sato" for a Black American character. |

**What is already correct:** ethnicity, hair colour, eye colour, figure, breasts, butt,
age, job and all 22 interests map to valid, exactly-matching provider values. The wizard
captures every selection faithfully — nothing is lost between the screen and the request.
Step 1 (realistic / anime) is fine: anime is deliberately disabled, so the hardcoded
`style: "realistic"` is correct.

---

## Part A — The mapping matrix

### Step 1 — Style

| Wizard option | Sent as | Supported values | Discrepancy | Correction |
|---|---|---|---|---|
| Realistic | `style: "realistic"` | realistic, artificial, anime, webtoon, watercolour | none | — |
| Anime | *(disabled, "Coming soon")* | — | none | — |

### Step 2 — Ethnicity
Reference tiles: `apps/web/public/create/realistic/ethnicity-<id>.jpg`

| Wizard option | Sent as | Supported | Discrepancy | Correction |
|---|---|---|---|---|
| White | `ethnicity: "White"` + `nationality: "American"` | 108 ethnicities | **No skin tone sent** → provider invents | add `skinTone: "Warm Ivory"` |
| Latina | `"Latina"` + `"Mexican"` | ✓ valid | **No skin tone sent** | add `skinTone: "Golden Olive"` |
| Black | `"Black"` + `"American"` | ✓ valid | **No skin tone sent** → got `Light Olive` | add `skinTone: "Rich Brown"` |
| Middle Eastern | `"Middle-Eastern"` + `"Lebanese"` | ✓ valid | **No skin tone sent** → got `Latte` | add `skinTone: "Olive"` |
| Asian | `"Asian"` + `"Japanese"` | ✓ valid | **No skin tone sent** | add `skinTone: "Light"` |

The ethnicity value itself is correct in every case. The defect is the **missing**
companion field, not a wrong one.

Proposed tones are read off the wizard's own reference tiles: the Black tile is a warm
medium-deep brown (so `Rich Brown`, not `Ebony` or `Espresso`); the Latina tile is a
golden-olive tan; the Middle Eastern tile a light-medium olive; the White tile fair with
a warm undertone; the Asian tile fair and neutral.

### Step 3 — Her look

**Hair colour** — all correct.

| Wizard option | Sent as | Discrepancy |
|---|---|---|
| Blonde / Brunette / Black / Red | `Blonde` / `Brunette` / `Black Hair` / `Red Hair` | none — all four exist in the 49-value list |

**Hair style** — the problem area. The provider has **no hair-style field**. It has
`hairLength`, whose 31 values are really a mix of lengths *and* styles.

| Wizard option | Sent as now | Structural value available? | Discrepancy | Proposed |
|---|---|---|---|---|
| Straight | `hairLength: "Long, Straight Hair"` | yes | none | keep |
| Bob | `"Chin-length bob"` | yes | none | keep |
| Pixie | `"Pixie cut"` | yes | none | keep |
| Braids | `"Long"` + free text | **`"Short braids"` exists** | long-braids impossible; free text not persisted | **decision needed** |
| Curly | `"Shoulder-Length Hair"` + free text | `"Short afro"` only | free text not persisted | **decision needed** |
| Wavy | `"Long"` + free text | `"Shag"` is the nearest | free text not persisted | **decision needed** |
| Ponytail | `"Long"` + free text | **none** | free text not persisted | **decision needed** |
| Bun | `"Long"` + free text | **none** | free text not persisted | **decision needed** |

The free text goes to `additionalDescription`, which the provider documents as
*traits the structured fields can't express* — its own examples are piercings, freckles,
glasses and scars, not hair. It **does** reach the reference picture (Jannet's braids are
half-visible) but it is **not stored**: her saved record shows no hair style at all, so
every later photograph of her starts without it.

**Eyes** — all correct. Brown / Blue / Green / Hazel / Grey all exist in the 42-value list.

### Step 4 — Her shape

| Wizard option | Sent as | Discrepancy |
|---|---|---|
| Petite / Slim / Athletic / Curvy / Voluptuous | `bodyBuild` — exact matches | **`bodyShape` never sent** → provider invents one that fights the figure |
| Breasts: Small / Medium / Large / XL / Huge | `Small` / `Medium` / `Large` / `Extra Large` / `Huge Boobs` | all valid |
| Butt: Small / Medium / Large / Huge | `Small` / `Medium` / `Big` / `Huge` | all valid |

Observed conflicts: Jannet `Slim` + `Thick hourglass`; Testa `Slim` + `Bottom-heavy pear`;
Nasrin `Slim` + `Bottom-heavy pear`.

### Step 5 — Her vibe

**Personality** — 13 options, 10 correct.

| Wizard option | Sent as | Discrepancy | Correction |
|---|---|---|---|
| Bratty | `personality: ["Bratty"]` + `attitude: "Bratty"` | none | — |
| Seductive, Dominant, Submissive, Loving, Flirty, Nurturing, Romantic | exact matches | none | — |
| Silly | `personality: ["Funny"]` | none | — |
| Bimbo | `personality: ["Total bimbo"]` | none | — |
| **Innocent** | `attitude: "Sweet & innocent"` only | **no personality sent** | also send `personality: ["Sweet & innocent"]` |
| **Obsessed** | `attitude: "Yandere"` only | **no personality sent** | also send `personality: ["Obsessed / clingy"]` |
| **Sassy** | `attitude: "Sassy & sarcastic"` only | **no personality sent** | also send `personality: ["Sassy & sarcastic"]` |

All three values exist in the 181-value personalities list — they were simply never wired up.

**Dynamic** — 9 options, 3 structural, 6 free text.

| Wizard option | Sent as | Discrepancy | Correction |
|---|---|---|---|
| Girlfriend | `relationshipStyle: "Monogamous girlfriend"` | status still invented | also send `relationshipStatus` |
| Wife | `"Newlywed wife"` | status still invented | also send `relationshipStatus` |
| Friends with benefits | `"Casual FWB"` | status still invented | also send `relationshipStatus` |
| Roommate, Colleague, Best friend, Classmate, Stranger, Private tutor | `backstory` free text only | **no structural field**; provider invents a contradicting status | send `relationshipStatus` as free text |

The provider's 33 relationship styles genuinely contain nothing for roommate, colleague,
classmate, stranger or tutor — that part is a real platform limitation. But
`relationshipStatus` is a **free-text field we never send**, which is why Shula came back
"Married" and Nasrin "Single and looking".

**Job** — free text at the provider; all 22 options pass. Correct.

**Interests** — all 22 validate against the provider's 114-value enum. Correct.

**Voice** — ours, not the provider's. Out of scope.

**Age** — correct. Jannet 32 → `dateOfBirth: 1994-01-01` → stored age 32.

---

## Part B — Uncontrolled defaults

Of the provider's 67 fields we send **21**. The provider fills in the rest. These are the
ones that visibly affect the customer's companion:

| Field | What happened | Risk |
|---|---|---|
| `skinTone` | invented; contradicts ethnicity | **the reported defect** |
| `contentLevel` | we send `Sexy`, stored as `Sex` | explicit reference renders |
| `bodyShape` | invented; contradicts the chosen figure | wrong body |
| `relationshipStatus` | invented; contradicts the chosen dynamic | wrong story |
| `height` | invented — 5'5" to 6'2" across four companions | Shula is 6'2" |
| `orientation` | invented — Bisexual, Fluid, Bi-curious, Sapiosexual | never chosen |
| `kinks` | **5–6 invented per companion** | includes "Choking / breath play", "Financial Domination", "Making sex tapes" — never chosen, and they shape chat |
| `vaginaSize` | invented | two of four assigned `Gilf` — on characters aged 24 and 32 |
| `whereYouLive` | invented from nationality | reasonable, but uncontrolled |
| `lastName` | **ours**, picked at random from 12 surnames, ethnicity-blind | "Jannet Sato" |

---

## Part C — Visual validation

| Companion | Selected | Stored skin tone | What the picture shows |
|---|---|---|---|
| **Jannet** | Black, braids, grey eyes | `Light Olive` | **Light olive skin — not Black.** Braids partly present (loose, half-braided). Defect confirmed. |
| **Testa** | Latina, wavy | `Mahogany` | **Medium tan** — wavy hair correct. Note: the picture does *not* match its own stored tone either. |
| **Nasrin** | Middle Eastern, curly | `Latte` | Light-medium olive, curly — broadly consistent. |

**Important caveat.** Testa's stored tone is `Mahogany` (a deep brown) yet she renders
medium tan. So skin tone alone does not deterministically drive the render — ethnicity and
skin tone influence it together. Today they **conflict**, because one is set and the other
is invented. Making them agree should fix it, but that is a prediction, and the plan below
treats it as one: it must be proved by generating test characters and looking at them.

---

## Part D — Proposed corrections

All in `apps/api/src/services/my-ai/oh-mapping.ts` unless noted. Staging only.

**1. Send `skinTone`, paired to ethnicity** (fixes the reported defect)

| Ethnicity | Skin tone |
|---|---|
| White | `Warm Ivory` |
| Latina | `Golden Olive` |
| Black | `Rich Brown` |
| Middle Eastern | `Olive` |
| Asian | `Light` |

**2. Stop the content-level escalation.** We already send the mildest value and the
provider overrides it. Needs a question to OhAPI support — flagged below.

**3. Send `bodyShape` paired to the chosen figure**, so it stops contradicting it
(Petite → `Petite hourglass`, Slim → `Slim hourglass`, Athletic → `Athletic`,
Curvy → `Hourglass`, Voluptuous → `Voluptuous hourglass`).

**4. Send `relationshipStatus` for all nine dynamics**, as free text, so the provider
stops inventing one.

**5. Send the three missing personalities** (`Sweet & innocent`, `Obsessed / clingy`,
`Sassy & sarcastic`).

**6. Also write hair style into `physicalCharacteristics`**, a stored array field we
never use, so the style survives onto later photographs instead of living only in the
one-shot `additionalDescription`.

**7. Send a fixed `height`** so companions stop varying by nine inches.

**8. Make the surname ethnicity-aware**, or drop surnames entirely.

**9. Verification, before this is called done:** generate one test companion per
ethnicity (5 renders) plus one per disputed hair style, read back the stored attributes,
and look at every picture against its selection. Report with the images.

---

## Part E — Decisions taken

The governing principle, as stated: **every customer-selected attribute must be
respected, and every automatically assigned attribute must be intentional.**

| Decision | Outcome |
|---|---|
| Skin tone | **Approved** — automatic, paired to the ethnicity reference tiles. No extra wizard step. |
| Braids | **Approved** — `Short braids`, with the wizard label and tile to match. |
| Other unsupported hair styles | **Approved** — eight structurally supported styles with descriptive labels. See Part F. |
| Missing personalities | **Approved** — all thirteen now send a personality. |
| Body shape / relationship status | **Approved** — both paired to the customer's choice. |
| Unselected sexual and physical attributes | **Approved** — all stated explicitly. |
| Height | **Approved** — one neutral default, 5'6". No wizard step. |
| Surname and nationality | **Approved** — no assigned surname, one neutral nationality. |
| Content level | **Resolved without support** — see Part G. |

The five-step creation flow is unchanged.

---

## Part F — The hair vocabulary, and the approved selection

**Approved and implemented.**

OhAPI has no hair-style field. `hairLength` is the only hair-shape field it has, and its
31 values mix lengths with styles. This is the entire vocabulary, read live from
`GET /api/v1/characters/hair-lengths`:

> Asymmetrical bob · Bald · Buzz cut · Chin-length bob · Ear-length Hair · Floor-length ·
> Knee-length · Long · Long Hair · Long, Straight Hair · Long, Waist-Grazing Hair ·
> Medium Hair Length · Mullet · None · Pageboy · Pixie cut · Shag · Shaved sides + long top ·
> Short · Short afro · Short bob · Short braids · Short crop · Short Hair · Short layered ·
> Shoulder-Length Hair · Undercut · Very Long Hair · Very Short Hair · Waist-Length Hair

Of those, the ones plausibly usable as a *style* a customer would pick are:
**Long, Straight Hair · Chin-length bob · Short bob · Asymmetrical bob · Pixie cut ·
Short braids · Short afro · Shag · Shoulder-Length Hair · Waist-Length Hair · Undercut ·
Pageboy**. The rest are either extreme lengths (floor, knee), absences (bald, none),
masculine cuts (mullet, buzz cut) or plain restatements of length.

**The approved selection — eight options, every one structural:**

| # | Wizard label | Wizard id | `hairLength` sent | Replaces | New tile |
|---|---|---|---|---|---|
| 1 | Long straight | `straight` | `Long, Straight Hair` | Straight | no |
| 2 | Bob | `bob` | `Chin-length bob` | Bob | no |
| 3 | Pixie | `pixie` | `Pixie cut` | Pixie | no |
| 4 | Short braids | `braids` | `Short braids` | Braids | **yes** |
| 5 | Short afro | `afro` | `Short afro` | Curly | **yes** |
| 6 | Shoulder length | `shoulder` | `Shoulder-Length Hair` | Wavy | **yes** |
| 7 | Waist length | `waist` | `Waist-Length Hair` | Ponytail | **yes** |
| 8 | Shaggy layers | `shaggy` | `Shag` | Bun | **yes** |

Step 3 of the wizard is unchanged in shape — still eight tiles — and the five-step flow
is untouched. Every option is now a value the provider stores, so the style survives onto
later photographs instead of living only in the one-shot reference render.

**What is lost:** ponytail and bun. Neither exists at this provider in any form.

**Companions created before the change** keep their stored ids (`wavy`, `curly`,
`ponytail`, `bun`). Those four are retired from the wizard but retained in the mapping,
each pointing at the nearest structural value, so nothing throws and no existing
companion is modified. In chat they still read naturally: the label resolver falls back
to the raw id, so "wavy hair" is what her persona says.

**The 25 new tiles** were generated through OhAPI itself — one character per
ethnicity-and-style, photographed from behind against the same warm beige backdrop and
grey crew-neck top as the existing set. That means each tile is the provider's own render
of the exact `hairLength` value it is labelled with, which is what "accurately reflects
its mapped provider value" demands.

---

## Part G — Attributes that cannot be controlled through the provider API

Flagged as requested. Each was tested live, not assumed.

| Attribute | What happens | Evidence |
|---|---|---|
| **`physicalCharacteristics`** | Whatever we send is **discarded and replaced with `["Tattoos"]`** | Sent `["long loose wavy hair"]`; all three saved test characters read back `["Tattoos"]` |
| **`tattoos`** | Sending `"None"` does not prevent the above, and the field is not echoed | 6 characters, never returned |
| **Hair style beyond `hairLength`** | No field exists. Free text reaches the one reference render but is **never stored**, so later photos lose it | Jannet's record held no trace of braids |
| **`kinks` as empty** | `[]` is ignored and five are invented | Verified twice |

Everything else the audit flagged is now controlled.

Note on free text: `additionalDescription` **does** reach the reference picture — the
wavy test character rendered correctly wavy. Its failure is persistence, not influence.

---

## Part H — Validation

Six characters were generated at the provider with the corrected payload, their stored
attributes read back, and their renders inspected. **No existing companion was touched**,
and nothing was created in the app's own database — these exist only at the provider.

### Provider attribute readback

Every corrected field held, on every character:

| Field | Before (4 live companions) | After (6 test characters) |
|---|---|---|
| `skinTone` | invented: Light Olive, Mahogany, Deep Tan, Latte | **exactly as sent**, paired to ethnicity |
| `hairLength` (braids) | `Long` + prose → half-braided | **`Short braids`** |
| `bodyShape` | invented: Thick hourglass, Bottom-heavy pear ×2 | **`Slim hourglass`** (matches the build) |
| `relationshipStatus` | invented: Open relationship, Married, Single and looking | **as sent** — "In a relationship" / "Single" |
| `height` | invented: 5'5" – 6'2" | **`5'6"`** |
| `orientation` | invented: Bisexual, Fluid, Bi-curious, Sapiosexual | **`Straight`** |
| `vaginaSize` | invented: `Gilf` ×2, Relaxed, Petite tight | **`Average`** |
| `nippleColour` | invented | **as sent**, paired to skin tone |
| `kinks` | 5–6 invented, incl. choking, financial domination | **`["Teasing"]`**, unaugmented |
| `lastName` | random from 12, ethnicity-blind ("Jannet Sato") | **`"."`** |
| `nationality` | varied → invented home towns | **`American`** for all |

### Visual validation

| Test character | Selected | Render |
|---|---|---|
| Black + braids | Black, short braids | **Deep brown skin, braided hair.** The reported defect is fixed. |
| Black + wavy | Black, wavy | Deep brown skin, long wavy hair |
| White + straight | White, blonde | Fair skin, blonde straight hair |
| Latina + straight | Latina, brunette | Golden-olive skin, brunette straight hair |
| Middle Eastern + straight | Middle Eastern, black | Olive skin, black straight hair |
| Asian + straight | Asian, black | Light skin, black straight hair |

All five ethnicities now render skin matching their wizard reference tile.

### Tests

`my-ai-oh-mapping.test.ts`: **46 passing**, up from 37. Nine new guards, each tied to a
defect measured on a live companion. `tsc --noEmit` clean across `apps/api`.

### Two things the provider forced

- **An empty surname is refused** — `400 lastName should not be empty`. So the field
  carries a placeholder (`.`) that asserts nothing, rather than being omitted.
- **An empty kinks list is ignored.** The only way to stop the provider inventing five is
  to send one. So every companion gets the same single mild value, chosen rather than
  inherited.

---

## Part I — Content level: resolved without raising a ticket

The audit flagged that we send `contentLevel: "Sexy"` and the provider stored `"Sex"` —
on all four live companions — and this was approved to raise with OhAPI support.

**It no longer reproduces.** All three saved test characters read back `contentLevel: Sexy`.

The most likely explanation is the kinks field: the provider used to invent five explicit
kinks per character — public sex, corruption, choking — and appears to have escalated the
content level to match its own invention. With an explicit mild list sent, the level we
ask for is the level that sticks.

No support ticket is needed. Worth re-checking after the next few real companions, since
this is inference from six characters rather than a documented provider rule.

---

## Part J — Appearance consistency beyond creation

The earlier validation proved the corrected attributes reach the *reference* render. The
question that matters commercially is whether they survive onto the wardrobe photographs
a customer pays for, which are a separate request made days later against a saved
character.

Three saved test characters were each sent through `POST /api/v1/images` with a wardrobe
prompt ("wearing a summer dress, in a park on a bright day"), and the results compared
with their creation attributes:

| Character | Created as | Wardrobe photograph |
|---|---|---|
| Black + short braids | `Rich Brown`, `Short braids` | Deep brown skin, braided hair — **consistent** |
| Black + wavy | `Rich Brown`, `Shoulder-Length Hair` | Deep brown skin, long wavy hair — **consistent** |
| Asian + straight | `Light`, `Long, Straight Hair` | Light skin, black straight hair — **consistent** |

Skin tone and hair both persist. This is the direct consequence of the fields being
structural: they live on the saved character, so every later image request inherits them.
It is also why the free-text channels were abandoned — a style described in prose reached
the first render and nothing after it.

**Note on image style:** `POST /api/v1/images` accepts `style` of `glam` or `amateur`
only. `realistic` — which is valid on *character* create — is rejected with a 400.

---

## Part K — Do the mandatory defaults change how she behaves?

**No, and this needed no support ticket.**

Her chat persona is built by `companionAsCharacter` in
`apps/api/src/services/my-ai/my-ai-chat.ts`, entirely from our own stored attributes, her
name and her age. That function imports nothing from the provider and reads no provider
id. OhAPI's `nationality`, `lastName`, `orientation`, `kinks`, `biography`, `backstory`
and `roleplayPrompts` are never read back into conversation at any point.

So the mandatory defaults affect OhAPI's own record and its **image generation** only.

On the image side the evidence is observational but consistent: all six validation
characters and all three wardrobe photographs were produced with `nationality: American`
and `orientation: Straight`, and every one matched its ethnicity reference tile. Neither
value is distorting appearance. Confirmation has been drafted as a question to the
provider anyway — see `docs/my-ai-ohapi-support-queries.md`.

---

## Part L — Open with the provider

Drafted and awaiting a channel: **`docs/my-ai-ohapi-support-queries.md`**.

OhAPI publishes no support address in its OpenAPI spec — `info` carries only a licence
URL — so the queries are written and ready but **not sent**. They cover the discarded
`physicalCharacteristics`, the unhonoured `tattoos`, how to disable auto-assignment of
unselected preferences, whether the mandatory fields influence the image, and
confirmation of the `contentLevel` rule.

**Content level remains under watch.** It has read back as `Sexy`, as sent, on every
character created since the correction. The explanation — that auto-generated explicit
kinks were escalating it — is inference from a clean run, not a documented rule, so it
stays on this list until the provider confirms it or a real companion contradicts it.
