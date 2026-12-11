# OhAPI support — open queries

**Status:** drafted, NOT SENT. OhAPI publishes no support address in its OpenAPI spec
(`info` carries only a licence URL, `https://api.oh.xyz/terms`), so the channel needs
confirming before this goes anywhere.

Everything below was measured against the live API from our staging service between
2026-12-11 09:00 and 12:00 UTC, on characters we created for the purpose. Account and key
details are deliberately left out of this draft — add them when sending.

---

## 1. `physicalCharacteristics` is discarded and replaced

**What we send:** `physicalCharacteristics: ["long loose wavy hair"]` on
`POST /api/v2/characters/generate`.

**What is stored:** `["Tattoos"]` — on every character, regardless of what we sent.
Confirmed on three saved characters by reading `GET /api/v2/characters/{characterId}`
(`character.appearance.physicalCharacteristics`).

Your schema documents the field as *"Array of additional physical features not covered by
other fields (e.g., glasses, freckles, pregnancy, piercings)"*, so we expected our values
to be kept.

**Questions**
- Is the field writable on create, or is it generated server-side regardless of input?
- If it is writable, what format is accepted?
- Where does `"Tattoos"` come from, given we also send `tattoos: "None"`?

## 2. `tattoos` appears not to be honoured

**What we send:** `tattoos: "None"`.
**What we observe:** `"Tattoos"` still appears in `physicalCharacteristics`, and the
`tattoos` field itself is never echoed back on any read endpoint we have tried.

Your schema notes the field is *"Auto-generated if missing"* — which implies that
supplying it should prevent generation.

**Questions**
- What value suppresses tattoos entirely? Is there a canonical "none"?
- Is `tattoos` readable anywhere after creation?

## 3. Preventing automatic assignment of attributes the customer did not choose

This is our main concern. Our product lets a customer choose a defined set of attributes,
and we need everything else to be either explicitly set by us or left genuinely blank.
Before we began sending them explicitly, the API assigned, per character:

| Field | Examples assigned across four characters |
|---|---|
| `skinTone` | `Light Olive` on a `Black` character; `Mahogany` on a `Latina` |
| `bodyShape` | `Thick hourglass` alongside a `Slim` `bodyBuild` |
| `relationshipStatus` | `Married`, `Open relationship`, `Single and looking` |
| `height` | 5'5" to 6'2" |
| `orientation` | `Bisexual`, `Fluid`, `Bi-curious`, `Sapiosexual` |
| `vaginaSize` | `Gilf` — on characters aged 24 and 32 |
| `kinks` | 5–6 each, including choking, financial domination, public sex |

We have since set all of them explicitly, which works. One does not:

**`kinks: []` is ignored.** An empty array is treated as "unspecified" and five kinks are
generated. A non-empty array is honoured exactly and not augmented. So the only way to
hold the field down is to send a value we invented.

**Questions**
- Is there a flag to disable profile auto-generation entirely on
  `POST /api/v2/characters/generate`, so unspecified fields stay unset?
- Is there a supported way to specify "no kinks"?
- Which fields are auto-generated when omitted? A definitive list would let us decide
  each one deliberately rather than discovering them by reading characters back.

## 4. Do the mandatory fields influence the generated image?

`nationality`, `ethnicity`, `firstName`, `lastName` and `gender` are required, and
`lastName` additionally rejects an empty string (`400 lastName should not be empty`).

Our wizard asks for a single first name and does not ask for nationality, so we currently
send `lastName: "."` and one neutral `nationality` for every character.

**Questions**
- Do `nationality`, `lastName` or `orientation` affect the generated reference image, or
  are they profile metadata only?
- Is there a supported way to omit a surname?

## 5. `contentLevel` — please confirm the rule

We send `contentLevel: "Sexy"`. On four characters created before 2026-12-11 the stored
value read back as `"Sex"`. After we began sending an explicit `kinks` list, three
characters in a row stored `"Sexy"` as sent.

Our working theory is that auto-generated explicit kinks were escalating the content
level. We would like that confirmed rather than inferred.

**Questions**
- Can `contentLevel` be raised server-side based on other fields?
- If so, which fields, and how do we pin it?

---

## Already answered without support

**Do these defaults change how the character behaves in conversation?** No — for our
product. Our chat persona is built entirely from our own stored attributes
(`companionAsCharacter` in `apps/api/src/services/my-ai/my-ai-chat.ts`); it never reads
OhAPI's profile, biography, kinks, orientation, nationality or surname back. These fields
affect OhAPI's own record and its image generation only. No query needed.
