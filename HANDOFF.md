# Handoff: Humanoit, AI character matching from 4 reference views

Last session: 26 Dec 2026, 16:40 to 27 Dec, 00:29 (GMT+7). It ended before the final checks reported and before a final report.

## Goal (from the user)
Make character creation 100% AI-driven and match image references in 4 views (front, three-quarter, left, back). Add tools that make this faster and easier for an AI. Match the mouth, lips, cheeks, brows, nose and eyes. Highly detailed hair matters most. Target: AAA-ready main character.

Later requests:
- "go ahead with the skin projection, then focus on hair"
- Combine mesh hair with as few strands as possible, if that looks more realistic.
- Tokens are limited and the user is tired of long runs. Use short isolated tests, not repeated full matches.

## Project
- Repo: `/Volumes/Untitled/Projects/oss/humanoit`, branch `feat-lowpoly` (main branch: `main`)
- Browser 3D character editor (Three.js, Vite, plain ES modules), a Companion service and an MCP server
- Style: no semicolons, 2-space indent, few comments, `node:test`
- **Read `AGENTS.md` first.** Keep restricted assets out of Git, the web build and the installer. Keep study files private. For likeness work, start with `skills/humanoit-fitting/SKILL.md`.

## Git state
- **Nothing is committed**; HEAD is `ee83b5e`. Commit or push only if the user asks.
- 78 files are staged, and 23 files have newer unstaged edits.
- `src/app/appearance/photo-tone.js` is **untracked but required**. Committing only the staged files would leave out the skin projection.
- This file is also untracked. It holds local paths and study notes, so keep it out of commits.

## What was built
- **`humanoit_match_views`**: one command that fits face, skin and hair from the 4 images. The last runs took 108 s and 275 s. Code: `src/automation/views.js`, `views-protocol.js`.
- **Face proportions**: measures and corrects eye opening, brow height and ends, lips, philtrum and chin. Code: `src/app/auto-align/proportions.js`, `src/automation/likeness-metrics.js`.
- **Skin projection**: puts the photo's color, moles and freckles on the face with shine removed. Stored as `look.faceTone`; slider `skinMapTone`. Code: `src/app/appearance/photo-tone.js`, `src/skin/*`.
- **Hair from photos**: strands, curls, fades, beard and per-strand color. Code: `src/hair-studio/views/*`. A second "strand core" pass makes strands look distinct.
- **Mesh (Hybrid) hair with photo streaks**: works in `src/hair-studio/locks/*`, but is **not the default**. It was briefly the default for combed hair, then removed before the final match. Photo hair still uses `renderMode:'strands'` (`src/hair-studio/views/style.js:53`), so the mesh-hair request is only partly done.
- **Reference scripts**: `scripts/reference-prompts.mjs`, `scripts/reference-views.mjs`. References were generated locally with mflux and FLUX.2-klein-4B.

## Final match scores

| Character | Overall | Face | Hair |
|---|---|---|---|
| Lead (long combed hair) | 81 | 86 | 75 |
| Second (short curls, beard) | 71 | 90 | 52 |

The hair score understates curls. The lead was edited by hand after scoring (less shine, cheek shadow removed), so its saved file was not rescored.

Saved results: `/Users/zaen/Documents/Humanoit-lead-character/`
- `lead.humanoit`, `second-character/second.humanoit`
- Comparison sheets, renders and references

## Do next
1. **Add the cheek-shadow fix to the tool.** It exists only in the saved lead file, so a new match can bring the gray smudge back. In `photo-tone.js`, fade only darkening by depth: where the tone's luminance (`.25*r+.65*g+.1*b` of the log gains) is below 0, multiply all three channels by `ramp(66,104,uv.depth[i])`. Then add a test.
2. **Confirm the full test suite.** The last session's final run never reported a result.
   - Rerun on 27 Dec on the current code: the web build passed, the source-only package audit found no catalogued private assets, `licenses:check` printed no problems, and `git diff --check HEAD` was clean. `npm test` had not finished when this was written.
   - Commands: `npm test`, `npm run build:web`, `npm run packages:audit -- --source-only`, `npm run licenses:check`, `git diff --check HEAD`
   - The last completed full run, before skin projection and photo-colored mesh hair, had 2185 passes and 115 failures, none new against the baseline. Many failures come from missing private assets.
   - Later, 308 targeted tests passed, but the skin shine limits in `src/app/appearance/skin-detail.js` changed after that.
3. **Decide on mesh hair.** In lead tests, Hybrid took about 13.5 ms per frame against 17.3 ms for strands, using about 12,000 fine strands instead of up to 40,000. It breaks up curls and beards, so keep those as strands.
4. **Check the skin acceptance rule.** The projection stage can now lose up to 10 points and still be kept. On the lead, that stage went from 79 to 74.

## Known gaps
- Neither character is a full match or AAA-ready.
- Lead: inner brows measured 7.6% too high; hair outline is off by 9.5 mm from the left and 5.7 mm at three-quarter.
- Second: hair outline is off by 7 to 11 mm in the front, left and three-quarter views; the beard does not follow the jaw well.
- Long coils, braids, locs and updos are unsupported.
- The generated references do not fully agree with each other, so an exact match to all 4 is impossible.
- Possible later step: shape the face surface directly where sliders cannot reach.

## Watch out for
- The old scratchpad is gone, including its test scripts, logs, test baseline and package folder. Many scripts can be recovered from the transcript: `/Users/zaen/.claude/projects/-Volumes-Untitled-Projects-oss-humanoit/75fd6ea8-768e-4849-b382-c1c846de121b.jsonl` (294 MB; search it, do not load it whole).
- Some tests (`appearance`, `face-library`, `makeup`) need `HUMANOIT_PACKAGES_ROOT` set to a folder with the installed packages.
- Reconstructed hair is labeled research-only for export. Do not relax that.
- `output/web` is an old build that failed the full package audit because of an outdated `MediaPipe.txt`.
- The MCP end-to-end test passed before the later skin and hair changes and has not been rerun.
- Do not stop the user's own editor or Companion (last seen on ports 5848 and 5868).
