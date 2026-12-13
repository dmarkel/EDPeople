# Progress log

Newest first. Each entry: what changed, decisions made, what to review.

## 2026-12-13 (later): QA pass + ready to use as a package in another app (v0.1.0)

**Done**
- **Published** to https://github.com/dmarkel/EDPeople (branch `main`, tag `v0.1.0`). Apps install it with `npm install github:dmarkel/EDPeople#v0.1.0`.
- **QA of everything built so far**: full report in [docs/QA.md](QA.md). 11 issues found and fixed:
  - Q1, Q10: the local server dropped connections and cut off downloads (the "stuck at loading" you saw).
  - Q2: stale browser cache.
  - Q3: grey glasses on the female clerk.
  - Q4: a one-frame 1.2 m pose pop when standing up from a desk.
  - Q5: local paths in build reports.
  - Q6: old viewer title.
  - Q7–Q9, Q11: gaps that would block integration.
  - The full 127-cycle body-vs-furniture run passes with no pass-throughs, and the test now also flags animation pops.
- **Package**: `package.json` (name `hospital-people`, three.js ≥ 0.170 peer dependency).
  - `index.js` exports everything.
  - `npx hospital-people-assets <public dir>` copies the models into an app's static folder.
  - `setAssetBase()` tells the code where they are.
  - Tested from a packed tarball in a fresh Vite app, on three.js 0.170 and 0.187.
- **`CharacterDriver`** (`shared/driver.js`): the app moves a character and the driver animates it.
  - Walking is speed-matched, and stays smooth at 10 Hz server ticks.
  - `approachFor()`, then `sit()` / `lie()`; the character turns into the seat first.
  - Typing at desks, `perform()` gestures, `standUp()`.
  - `Convoy({route: null})` gives app-moved wheelchairs; `Companion` and `Cane` work with drivers too.
  - `Character.dispose()`, `releaseTemplate()` and `entry.id` were added.
- **[docs/INTEGRATION.md](INTEGRATION.md)**: install from GitHub, serving the models, conventions, a table mapping your app's functions to package calls, API reference, using your own furniture, performance, limits, troubleshooting, and notes for AI assistants working in the app.
- Prototype **07 · App integration**: a stand-in app drives 8 people through the driver (adjustable app update rate). It is the code reference for the guide.

**To review**
- Prototype 07: does the `approachFor` → `sit`/`lie` → exit flow match how your app models agents?
- `package.json`: package name, and the licence for your own code (currently `UNLICENSED`, i.e. private; the Rocketbox models are MIT either way).

## 2026-12-13: Radiology, older patients, mobility aids, lying down, no clipping (25 characters)

**Done**
- **9 new characters** (1024 px, 4.9–7.2 MB):
  | ID | Source | Notes |
  |---|---|---|
  | `radiology_tech_f01` / `_m01` | **variants** of Medical_Female_01 / Medical_Male_04 | wine scrubs; male cap + mask removed |
  | `patient_older_f01` / `_f02` | Female_Adult_09 / Female_Adult_14 | hair greyed at build time (new `recolor` `mode: "grey"`) |
  | `patient_older_m01` / `_m02` / `_m03` | Male_Adult_03 / _05 / _14 | naturally older models |
  | `visitor_adult_f01` / `_m01` | Female_Adult_11 / Male_Adult_12 | caretakers / family |
- **Patient clip sets** (`female_patient` / `male_patient`, built with `extends`): core + `walk_slow`, `walk_tired` (limp) and **lying down**: `lie_down_bed`, `lie_idle`, `get_up_bed`. Rocketbox has no lying mocap, so the build generates them from real poses (sit on the edge → legs lifted level → turn onto the bed → lie back, head on the pillow, breathing). The existing patients were rebuilt onto these sets.
- **Beds, exam table, exam chair, CT, X-ray**: `makeHospitalBed({style})`, `makeExamChair()` (`seating.js`); `makeCTScanner()` + `CTRig` (cradle rises 0.43 m and slides 1.25 m into an 80 cm bore, ring lights while scanning, holds until the patient is back out), `makeXRayRoom()` (`imaging.js`). Route stop `{sit: 'bed', seat: bedSeat(pose), rig}`.
- **Mobility** (`mobility.js`): rollator and walking frame (pushed like a vehicle, hands IK-locked), `Cane` (tip plants with the opposite foot, leans by the bed/chair while sitting or lying), `Companion` (walks beside someone in step). Wheelchairs pushed by a radiology tech and by a caretaker.
- **No body part through furniture** (your request): measured instead of guessed.
  - New vertex-level checker `shared/collision.js` + test page `tools/web-tests/sit_collision.html`: walks a character through each sit/lie cycle and finds the deepest skin vertex inside any furniture part (`?view=` renders the moment with hits in red).
  - What it found and what changed: seats were 5 cm too high (mocap seat ≈ 0.45 m) → `seatHeight` 0.45; the desk sit-down walked through the chair → the **chair is now pulled out**, slides under the person as they sit, they roll in to the desk and roll back before standing; stand-up stepped into the desk corner → roll back 0.4 m first; hands pressed into the desk top (hands land 0.71–0.75 m depending on body size) → `HandGuard` IK keeps palms on the surface; bellies met the desk edge → edge 0.16 m from the hip; duty belts hit armrests → armrests ±0.32 m (waiting chair, wheelchair); legs swept through the mattress → legs lift before turning onto the bed; hands brushed the CT bore → wide bore (80 cm).
  - Full run: **127 cycles (25 characters × desk / chair / exam chair / wheelchair, + 9 patients × bed / exam table / CT): nothing passes through a desk, chair, bed or scanner.** Remaining: up to 2 cm extra cushion sink on sitting down; white-coat hems 4 cm into the thick exam-chair cushion (staff only).
- Prototype **06 · Radiology, exam & patient mobility** (11 people, 60 fps, ~300 draw calls) with a "Patient bench" mode (all 7 patients: exam chair ↔ hospital bed) and a live "body vs furniture check".
- Prototype **04** now uses the chair pull-out / roll-in and hand guard; **05** stretcher and cot patients use the real lying pose.
- Gallery page rewritten: newest first, accurate titles/summaries, a capability table (who can do what) and characters grouped by role.

**Notes / limits**
- Lying clips are generated poses, not mocap: good at normal viewing distance; arms rest at the sides (no hands-on-chest variant yet).
- The cane is a primitive prop; the companion simply waits standing while the patient sits or lies.
- Staff don't have lying clips (not needed so far); visitors do (they share the patient clip set).

## 2026-12-12: Sitting, patient transport, EMS, registration, security (16 characters)

**Done**
- **Everyone can sit.** Six new clips in both clip sets, from Rocketbox's own mocap:
  `sit_down_desk` / `sit_idle_desk` / `stand_up_desk` (pull up to a desk) and `sit_down_chair` / `sit_idle_chair` / `stand_up_chair` (waiting chairs, wheelchairs).
  - Build: sit clips keep their root motion ("absolute" mode) and each kind's three clips are aligned to one frame, so a whole sit → stay → stand plays with the character standing still and smooth cross-fades. Catalog stores the pelvis pose at the start and end of each clip.
  - Measured: seated hip joint 0.61 m, so desks are 0.74 m and seats 0.50 m (`FURNITURE` in `shared/seating.js`).
  - **Computer work:** Rocketbox has no typing clip, so `Typing` (`shared/ik.js`) leans the seated body in and puts the hands on the keyboard (right hand moves to the mouse now and then) with two-bone IK.
  - `Walker` sit stops: `{sit: 'desk'|'chair', seat, dwellTime}`. Checked for pops by logging the pelvis every frame through full cycles: the largest jump per frame was 0.09 m at 2× speed, which is just walking.
- **10 new characters** (all 1024 px, 4–7.4 MB, all 12 clips):
  | ID | Source | Notes |
  |---|---|---|
  | `ems_paramedic_f01` / `_m01` | Medical_Female_03 / Medical_Male_02 | blue EMS uniform with reflective stripes |
  | `transport_tech_f01` | **variant** of Medical_Female_01 | white uniform recoloured to navy scrubs |
  | `transport_tech_m01` | **variant** of Medical_Male_04 | green scrubs → navy; surgical cap + mask removed from the mesh (new `hideMaterials` option) |
  | `security_f01` / `_m01` | Security_Female_01 / Security_Male_01 | |
  | `registration_clerk_f01` / `_m01` | Business_Female_02 / Business_Male_06 | office clothes |
  | `patient_adult_f01` / `_m01` | Female_Adult_02 / Male_Adult_13 | everyday clothes (no gowns in Rocketbox) |
- **Patient transport** (`shared/transport.js`): wheelchair, hospital stretcher, EMS cot, ambulance. A `Convoy` moves pusher + vehicle + rider (+ a second paramedic guiding at the foot end) with one Walker; hands are IK-locked to the handles. Wheelchair riders use `sit_idle_chair`; stretcher riders lie under a blanket (the idle pose turned flat, since Rocketbox has no lying clips).
- Build pipeline: keyframes start at frame 0 (no one-frame hold), seated idles trimmed to a 12 s seamless loop, face bones left un-keyed (smaller files), `--sizes=` and `--catalog-only` flags, `recolor` `mode: "green"`.
- Prototype **04 · Sitting at stations**: nurse station (4 desks), physician station (2), registration (2 clerks), security desk, 5 waiting chairs; 14 people on routines plus 2 clerks seated. Line-up mode seats all 16 at desks or chairs, with a "stand up + sit again" button. 16 people: 60 fps, about 320 draw calls.
- Prototype **05 · Patient transport & EMS**: ED entrance with an ambulance bay; EMS crew bring a patient in on a cot, stop at Trauma 1 and go back out; a transporter pushes a wheelchair through the lobby and another pushes a stretcher down the main corridor. 60 fps.

**Notes / limits**
- The desk sit-down clip approaches from the sitter's **right** and stand-up leaves to the **left**. Keep that side of a desk free. The body passes the front of the chair as it sits (there's no chair pull-out).
- Chair sit-down starts with the back to the chair, so the Walker turns on the spot (about 90°) before sitting.
- Lying patients don't move (no breathing or adjusting), and the blanket is a simple soft box.
- The new characters only have 1024 px textures. Add `2048` to their `textureSizes` if you need close-ups.
- Each GLB has 12 clips instead of 6, so it grew by about 1 MB. Mostly that's the two seated idles, even after trimming.

**Review**
- 04: do the stations read right (desk height, keyboard reach, lean)? Is the walk-in/sit-down convincing at the camera distance the app uses?
- 05: the pusher's posture and grip, the speed of the convoys, the blanket shape, and the second paramedic's position.
- Should registration clerks and patients have more variety (more Business_* / Adults avatars)? Each new one is a manifest line plus a build.

## 2026-12-12: Full provider team (6 characters)

**Done**
- Built 5 more providers. All share the same animations and props:
  | ID | Source | Notes |
  |---|---|---|
  | `provider_doctor_m01` | Medical_Male_03 | senior physician, white coat, tie, stethoscope |
  | `provider_nurse_f01` | Medical_Female_01 | white tunic and trousers |
  | `provider_nurse_m01` | Medical_Male_01 | all white; **wears a white coat, so reads more like a doctor** |
  | `provider_surgeon_m01` | Medical_Male_04 | green scrubs, cap and mask are part of the model |
  | `provider_surgeon_f01` | **variant** of Medical_Female_01 | Rocketbox has no female surgeon. The white uniform is recoloured to surgical green (colour sampled from the male surgeon) and a procedural surgical cap is added |
- Build pipeline: `recolor` option in the manifest (re-dye light cloth, keep the folds, exclude UV boxes such as the shoes). Variant texture names (`*_color_blue.tga`) are now picked up. Male clip set gained `check_chart`.
- Shared code:
  - `equipProps(ch)`: clipboard plus catalog-listed props such as `surgical_cap`; head props are placed from the eye positions.
  - The walker picks whichever walk clip is closest to its target speed. The male `walk` is 1.01 m/s and `walk_alt` 1.35 m/s, so men use `walk_alt` at normal pace.
  - `applySpacing()`: people slow behind someone in their path and stand idle if blocked.
  - `makeRoundRoute()` plus named `STATIONS` give everyone their own corridor round.
- Prototype **03 · Care team**: line-up and corridor modes, labels, follow-camera per person, and a stress test. Result: **50 people at 60 fps** (vsync cap, 213 draw calls, 423k triangles) in Chrome on this Mac.
- Prototype 01 fix: the animation dropdown broke when switching characters.

**Notes / open questions**
- The male nurse in a white coat reads as a doctor. Options: recolour him to blue or green scrubs like the female surgeon, or use the male surgeon body without cap and mask. The mask is part of the mesh, so it needs a texture edit.
- 2048 px GLBs for the new characters are 9–13.5 MB, because the roughness maps are stored as PNG. Fine for close-ups; use 1024 px (3.5–5.4 MB) for the sim.
- People queue rather than overtake. Fine for a corridor; overtaking or side-stepping would be the next locomotion upgrade.

## 2026-12-12: First realistic provider

**Done**
- Researched sources (see `RESEARCH.md`) and picked **Microsoft Rocketbox** (MIT). It has 8 medical avatars, a shared Biped skeleton and 417 mocap clips.
- Built the pipeline: `tools/build.py` → `tools/fetch_rocketbox.py` → headless Blender `tools/blender/build_character.py` → GLB + `catalog.json`.
  - Baked the Biped `Bip01` centre-of-mass motion into the pelvis, retargeted clips by absolute local rotation, and scaled hip height by leg ratio.
  - Made walks in place, with measured natural speed: `walk` 1.214 m/s, `walk_alt` 1.322 m/s, `walk_fast` 1.53 m/s.
  - PBR materials: roughness derived from the specular maps; hair rendered as a cut-out with alpha-to-coverage.
- First character: **`provider_doctor_f01`** (Rocketbox `Medical_Female_02`, physician in a white coat). 9,264 triangles, 1.73 m, 4.1 MB at 1024 px and 8.55 MB at 2048 px. Clips: idle, walk, walk_alt, walk_fast, look_around, check_chart.
- Prototype **01 · Provider model viewer**: turntable, clip picker, material and lighting sliders, 1024/2048 toggle.
- Prototype **02 · Provider corridor walk**: route following with speed-matched feet, arc turns, slow-down before stops, a look into a patient room, and a clipboard check at the nurse station (procedural clipboard attached to the right hand). Includes an old-capsule-figure toggle for before/after.

**Decisions**
- Rocketbox over Mixamo: the licence allows redistribution, it includes a medical cast, and it can be scripted with no login.
- GLB built offline, not FBX loaded at runtime: smaller, faster, and the corrections are baked once.
- Defaults: 1024 px textures for the sim and 2048 px for close-ups.

**Review / open questions**
- Is the realism level right? Rocketbox is about 2015-era game quality. The next tier up (MetaHuman-like) costs 10–20× the download per person.
- Material defaults: tune in prototype 01 and send settings back.
- Patients: Rocketbox has no hospital gown, so decide between casual adults and building a gown (see RESEARCH, "Known gaps").

**Next steps (proposed)**
1. ~~Add the rest of the provider cast~~ done (see above).
2. ~~Several providers at once with performance numbers~~ done (prototype 03).
3. Patient clip set: `walk_slow`, `walk_injured`, `sit_down`/`sit_idle`/`stand_up`, `cough`. Then a waiting-room prototype.
4. Hook into the main hospital app: swap the primitive figures for `Character` + `Walker`.
