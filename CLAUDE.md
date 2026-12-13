# CLAUDE.md

Realistic rigged people (Rocketbox, MIT) for a three.js hospital sim.

**Read `docs/RULES.md` before any change.** It defines folder layout, asset conventions (GLB, metres, +Z forward), standard clip names, the add-a-character recipe, prototype rules and licensing.

Key habits:
- Characters are declared in `assets/manifest.json` and built with `python3 tools/build.py <id>` (headless Blender). Never hand-edit files in `assets/models/` or `assets/source/`.
- Every visible step is a new numbered prototype in `prototypes/NN-name/` plus an entry in `prototypes/prototypes.json` (with a `thumb.jpg`) and a dated entry in `docs/PROGRESS.md`. Old prototypes must keep working.
- Shared three.js code lives in `prototypes/shared/`. three.js is pinned to `0.170.0` via the importmap in each page.
- When the user pastes "Copy settings" JSON, fold the look values into `DEFAULT_LOOK` (`prototypes/shared/characters.js`) or the character's manifest entry.
- Verify visually: serve with `./serve.sh` and screenshot with headless Chrome before reporting a prototype as done.
- This repo is also the npm package `hospital-people` (public API = `index.js`; guide = `docs/INTEGRATION.md`; keep both in sync, see R22–R25). QA procedure and report: `docs/QA.md`.
