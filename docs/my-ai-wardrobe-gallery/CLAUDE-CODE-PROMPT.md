# Starter prompt for Claude Code

Paste this into Claude Code, started in `C:\Users\tantu\Documents\OVER18`:

---

Build the approved My AI Wardrobe & Personal Gallery feature, including the 24-hour free-photo offer.

1. Read `docs/my-ai-wardrobe-gallery/HANDOFF.md` in full. Start with §0, the guardrails.
2. Run `git status`. Leave the uncommitted My AI backend changes in place: build on them,
   and never stash, reset or discard them. Create a feature branch
   `feat/my-ai-wardrobe-gallery` from the current branch. **Never push `epic-11-ops`,
   because pushing it deploys to production.**
3. Look at the screenshots in `docs/my-ai-wardrobe-gallery/screenshots/` for the screens
   you are working on. Use the app's existing Tailwind styles and components, not the
   wireframes' purple palette.
4. Before you write code, give me a short plan: the order of work, the files you'll
   touch, and the two small API additions (G4 photo price, G5 set-as-profile). Wait for
   my OK.
5. Build in this order. Make each step a separate commit with its own tests:
   countdown hook (G1) → offer card and four states (G2) → intro popup (G3) → picker with
   price, free, paid and insufficient states (G4, G8, G9) → pending tile, chat bar and
   ready toast (G7) → viewer actions (G5, G6).
6. Don't build anything that depends on an open question in HANDOFF §5 until I've
   answered it. Ask me instead.
7. Finish by checking against the acceptance checklist in HANDOFF §4. Report which items
   pass, and how you checked each one.
