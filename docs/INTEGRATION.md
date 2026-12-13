# Integrating hospital-people into an existing three.js app

This guide is for wiring these characters and animations into **an app that already exists**, with its own scene, render loop and agent logic (who goes where, who is in which bed). It covers installing the package, serving the models, connecting your app's functions to the characters, the full API, and known limits.

**Live reference:** prototype **07 · App integration** (`prototypes/07-app-integration/index.html`) is a working example of everything in §5. A stand-in "app" moves its own agents (at an update rate you can set, down to 5 Hz) and the package animates them. Its source is laid out as *1. the app*, *2. the package calls*, *3. the frame loop*, so you can copy from it.

> **TL;DR**
> 1. `npm install github:dmarkel/EDPeople` (three.js ≥ 0.170 is a peer dependency).
> 2. `npx hospital-people-assets public/hospital-people`, then `setAssetBase('/hospital-people/')`.
> 3. `new Character(await loadTemplate(catalog[id]), catalog[id])` → `scene.add(ch.root)`.
> 4. Your code moves `ch.root`. A `CharacterDriver` animates it: `driver.update(dt)` every frame.
> 5. `await driver.sit('desk' | 'chair', pose)`, `await driver.lie(bedPose)`, `driver.standUp()`, `await driver.perform('check_chart')`.

---

## 1. What's in the package

| | |
|---|---|
| **25 characters** | 14 staff (physicians, nurses, surgeons, paramedics, patient transporters, radiology techs, security, registration clerks; female + male each), 7 patients (2 adults, 5 older), 2 visitors / caretakers |
| **Animations** | Motion-captured walks (3 speeds + slow + limping), idles, gestures, sitting at desks and on chairs; generated lying down / lying / getting up (patients and visitors) |
| **Behaviour code** | Speed-matched walking, sitting at desks (chair pulls out, typing), chairs, exam chairs, wheelchairs; lying on beds, exam tables, X-ray and CT (cradle slides in); wheelchairs and stretchers pushed by a transporter; canes, rollators, walking frames; companions walking alongside |
| **Furniture** | Primitive-built desks, chairs, exam chair, hospital bed, exam table, CT scanner, X-ray room, wheelchair, stretcher, EMS cot, ambulance. All sized to the mocap, so no body part goes through them (tested: see `docs/QA.md`) |
| **Formats** | glTF binary (`.glb`), metres, Y up, characters face **+Z**, root at the feet. three.js r170+, plain ES modules, no build step required |

Source models: Microsoft Rocketbox (MIT). Keep `assets/models/LICENSE-rocketbox.md` with the GLBs you ship.

---

## 2. Install

### From GitHub (recommended)

```bash
npm install github:dmarkel/EDPeople            # or a tag: github:dmarkel/EDPeople#v0.1.0
npm install three                             # if the app doesn't have it already (>= 0.170)
```

The package name is `hospital-people` (`package.json`), so the import is `from 'hospital-people'` whatever the repo is called. Rename it in `package.json` before the first push if you'd like a scoped name (e.g. `@your-org/hospital-people`).

Other options: a git submodule, or copying `index.js`, `prototypes/shared/` and `assets/models/` into the app. Imports are relative inside the package, and `three` / `three/addons/...` are bare imports, so any bundler (or an importmap) works.

### Serve the model files

Bundlers don't serve `.glb` files from `node_modules`. Copy them to your static folder once (and after updating the package):

```bash
npx hospital-people-assets public/hospital-people              # 1024 px textures, 25 characters, ~145 MB
npx hospital-people-assets public/hospital-people --only patient_older_f01,provider_nurse_f01
npx hospital-people-assets public/hospital-people --all-sizes  # + 2048 px versions of the 6 clinicians
```

Then, **before loading anything**:

```js
import { setAssetBase } from 'hospital-people';
setAssetBase('/hospital-people/');   // the URL of the folder that contains assets/models/
```

Tip: add `"postinstall": "hospital-people-assets public/hospital-people"` to the app's `package.json` scripts so the copy stays in sync. Put `public/hospital-people/` in the app's `.gitignore`.

With a CDN, upload `assets/models/` and pass the CDN URL: `setAssetBase('https://cdn.example.com/hp/')`.

> If you serve the package repo itself (as the prototypes do), `setAssetBase` isn't needed. The default is worked out from the module's own URL, and that breaks once a bundler moves the code. **"Stuck at loading" in an app almost always means a missing or wrong `setAssetBase`**: `loadCatalog()` rejects with the URL it tried.

### Requirements

- three.js **≥ 0.170** (tested with 0.170.0 and 0.187.0).
- Browsers with ES2020 + WebGL2. The package has no top-level `await`, so the default Vite target works.
- The server must allow many parallel requests. Python's `http.server` doesn't (see `docs/QA.md`, issues Q1 and Q10); use `tools/serve.py`, Vite, nginx, or anything normal.

---

## 3. Conventions (read once)

| Convention | Value |
|---|---|
| Units | metres. Characters are 1.73–1.83 m tall |
| Up / forward | +Y up. A character with `rotation.y = 0` faces **+Z**. Heading `r` → forward vector `(sin r, cos r)` |
| Character origin | `ch.root` (a `Group`) = floor point between the feet. Move and rotate **`ch.root`**, never `ch.model` |
| Poses | Furniture and seats use 2D poses `{x, z, r}` (floor position + heading), in the coordinate frame of the parent object the character and the furniture share |
| Furniture origin | Chairs and desks: the floor under the seated person's hip joint, facing the way they sit. Beds and tables: the floor under the mattress centre; the patient lies along X with the head toward −X and gets on from the +Z side. CT: under the cradle centre, gantry at −X |
| Heights | Seat top **0.45 m**, desk top **0.725 m**, mattress top **0.45 m**. Your own furniture must match these (§7) |
| Multiple floors | Put the characters and that floor's furniture in a shared parent `Group` (y = floor height) and use local coordinates. Sitting keeps the root's y |

---

## 4. Quick start

```js
import * as THREE from 'three';
import { setAssetBase, loadCatalog, loadTemplate, Character, CharacterDriver, equipProps } from 'hospital-people';

setAssetBase('/hospital-people/');
const catalog = await loadCatalog();                 // id -> entry (role, label, clips, files, height_m)

async function spawn(id, x, z, heading = 0) {
  const entry = catalog[id];
  const gltf = await loadTemplate(entry);            // downloaded once per id, shared by all copies
  const ch = new Character(gltf, entry);             // own skeleton + AnimationMixer
  equipProps(ch);                                    // clipboard for check_chart, surgical cap, ...
  ch.root.position.set(x, 0, z);
  ch.root.rotation.y = heading;
  scene.add(ch.root);
  return { ch, driver: new CharacterDriver(ch) };
}

const nurse = await spawn('provider_nurse_f01', 0, 0);

// in your render loop, after your own code has moved the people for this frame:
function frame(dt) {
  nurse.driver.update(dt);   // walks / idles at the right speed. ALWAYS call it, even when standing still
}
```

Your scene needs lights (the models use `MeshStandardMaterial`). For the same look as the prototypes, use an environment map (`RoomEnvironment` + PMREM), `NeutralToneMapping` and sRGB output (see `prototypes/shared/stage.js`).

---

## 5. Hooking up your app's functions

There are two ways to move people. Use **A** if your app already decides where agents go (most existing apps). Use **B** for background crowds you don't need to control.

### A. Your app moves them: `CharacterDriver`

Your code keeps doing what it does: pathfinding, steering, positions from a server. Each frame you write the agent's position and heading into `ch.root`, then call `driver.update(dt)`. The driver measures how fast the root actually moved and:

- plays `idle` when stopped, and `walk` / `walk_alt` / `walk_slow` / `walk_fast` by speed (`walk_tired` for `gait: 'tired'`);
- sets the playback rate to ground speed ÷ the clip's natural speed, so **feet don't slide**;
- measures speed over a 0.3 s window, so positions that update at 10 Hz still animate smoothly;
- treats a jump of more than 1 m as a teleport, not as walking.

If your app sets only positions (no heading), pass `faceMovement: true` and the driver turns the character toward where it moves.

| Your app's function | Call |
|---|---|
| spawn person of role X | `loadTemplate(catalog[id])` → `new Character` → `equipProps` → `scene.add(ch.root)` → `new CharacterDriver(ch, opts)` |
| move along path / set position | set `ch.root.position` (+ `rotation.y`), then `driver.update(dt)` |
| walk with a limp / slowly | `new CharacterDriver(ch, { gait: 'tired' })`, or just move them slower (`walk_slow` is picked automatically for patients) |
| "go sit at desk / chair N" | path to `driver.approachFor('desk', pose)`, then `await driver.sit('desk', pose, { furniture: workstation, duration })` |
| "go lie in bed N" | path to `driver.approachFor('bed', bedPose)`, then `await driver.lie(bedPose, { duration: Infinity })` |
| patient gets out of bed / stands up | `driver.standUp()`; the pending `sit`/`lie` promise resolves when they're on their feet |
| CT scan | `await driver.lie(ctPose, { rig: new CTRig(scanner), duration: 20 })` (cradle raises, slides in, scans, comes back) |
| X-ray / exam table | `driver.lie(tablePose, …)`, the same as a bed |
| chart check, look around | `await driver.perform('check_chart', { duration: 6 })` (resolves `false` if your code moves them first) |
| already seated or in bed at load | `driver.sit(kind, pose, { seatedStart: true, duration: Infinity })` |
| wheelchair / stretcher transport | `new Convoy({ scene, pusher, vehicle: makeWheelchair(), rider, route: null })`; your code moves `convoy.unit`, and you call `convoy.update(dt)` |
| caretaker walks beside patient | `new Companion(visitorCh, patientDriver, { x: 0.8, z: -0.3 })`, then `companion.update(dt)` |
| cane | `const cane = new Cane(scene, ch, { side: 'R' })`; after `driver.update`: `cane.update(driver.phase === 'free' || driver.phase === 'gesture')` |
| rollator / walking frame | a `Convoy` with `vehicle: makeWalkingFrame({ style: 'rollator' })`, no rider, `behind: 0.3, lean: 0.16`, slow speed |
| despawn | `driver.dispose(); ch.dispose();` (and `releaseTemplate(entry)` when no one of that id is left) |

**Sitting and lying, step by step.** A sit/lie routine plays mocap whose start is aligned to one exact spot in front of the furniture: the *approach pose*.

1. `const a = driver.approachFor(kind, furniturePose)` gives `{x, z, r}`.
2. Walk your agent to `(a.x, a.z)`. Arriving from the front (for desks: from behind-right, where the chair is pulled out) looks most natural.
3. Call `driver.sit(...)` / `driver.lie(...)`. The character first **turns on the spot** to face `a.r` and slides the last few cm (phase `'align'`, about 1 s for a half turn; `align: false` skips it), then sits. Get within ~20 cm first; a longer slide is visible.
4. While the promise is pending, **don't move `ch.root`**: the routine owns it. `driver.busy === true` and `driver.phase` is `'align'` → `'down'` → `'sit'` (held) → `'up'`.
5. The promise resolves with the exit pose `{x, z, r}` where they now stand. **Read your agent's position back from `ch.root`** (or the exit pose) before pathing on. The routine moved them, and writing your old position back would teleport them.

```js
async function goLieDown(agent, bedPose, seconds) {
  const a = agent.driver.approachFor('bed', bedPose);
  await agent.walkTo(a.x, a.z);                     // ← your app's pathfinding
  const exit = await agent.driver.lie(bedPose, { duration: seconds, onPhase: p => agent.setStatus(p) });
  if (exit) agent.setPosition(exit.x, exit.z);      // null = cancelled by another sit()/lie()/dispose()
}
```

**Who can do what.** Every character can sit at desks and on chairs (`'desk'`, `'chair'`). Only patients and visitors have the lying clips (`'bed'`) and `walk_slow` / `walk_tired`. Check with `driver.can('bed')` or `canSit(ch, 'bed')`. `sit()` rejects if the character can't do that kind.

### B. Route-driven: `Walker`

For ambient people, give a `Walker` a looping route and it handles everything, including sit stops with automatic lead-in and lead-out points:

```js
import { Walker, applySpacing } from 'hospital-people';
const w = new Walker(ch, [
  { x: 0, z: 0 },
  { x: 6, z: 0, dwell: 'check_chart', dwellTime: 6, face: [6, 2] },
  { sit: 'desk', seat: deskPose, dwellTime: 20, furniture: workstation },
  { sit: 'bed', seat: bedSeat(bedPose), dwellTime: 12 },            // or lieStop(bedPose)
], { speed: 1.1 });
// per frame: applySpacing(allWalkers); w.update(dt);
```

`Walker` sets the root itself. Don't drive the same character with both a Walker and a driver.

---

## 6. API reference

Everything is exported from `'hospital-people'` (see `index.js`). Individual modules are also reachable as `'hospital-people/shared/<module>.js'`.

### Loading: `characters.js`

| Export | Description |
|---|---|
| `setAssetBase(url)` / `assetBase()` | Folder URL that contains `assets/models/`. Call before loading |
| `loadCatalog(reload?)` → `Promise<{[id]: entry}>` | Cached. Entry: `id`, `role`, `label`, `height_m`, `files: {'1024': path, '2048'?: path}`, `sizesMB`, `props`, `clips: {name: {seconds, frames, speed_mps, root?}}` |
| `loadTemplate(entry, size = '1024')` → `Promise<gltf>` | Downloads once per URL and shares it. Materials are prepared (hair alpha-to-coverage, shadows) |
| `releaseTemplate(entry, size?)` | Frees GPU geometry and textures. Call only when no Character of that template is alive |
| `new Character(gltf, entry)` | `.root` (move this), `.model`, `.mixer`, `.actions[name]`, `.current` |
| `ch.play(name, fade = 0.35, {once})` | Cross-fade to a clip (`fade = 0`: hard switch). Returns the `AnimationAction` |
| `ch.update(dt)` | Advances the mixer. Drivers, Walkers and routines call it for you |
| `ch.bone('Bip01 Head')` | Skeleton bone (Rocketbox `Bip01 …` names) |
| `ch.attachHandProp(obj, {side, clip, time, offset, clips})` / `ch.attachHeadProp(obj, {offset})` | Attach props |
| `ch.dispose()` | Stop, uncache, remove from the scene |
| `DEFAULT_LOOK`, `applyLook(root, look)` | Material tuning (roughness, normal strength, hair cut-off, env intensity) |

### Driving: `driver.js`

`new CharacterDriver(ch, opts)`. Options:

| Option | Default | Effect |
|---|---|---|
| `object3d` | `ch.root` | The object your code moves |
| `gait` | `'normal'` | `'tired'` uses the limping `walk_tired` (patients/visitors) |
| `fastThreshold` | 1.42 | Speed (m/s) above which `walk_fast` plays |
| `faceMovement` | `false` | `true` turns the character toward its movement |
| `turnRate` | 6 | rad/s, used with `faceMovement` |
| `walkAbove` / `idleBelow` | 0.15 / 0.07 | Speed hysteresis between idle and walking |
| `speedWindow` | 0.3 | Seconds the speed is averaged over |
| `teleport` | 1 | A per-update jump longer than this many metres counts as a teleport |
| `idleClip` | `'idle'` | Clip played when standing still |
| `alignRate` | 1.8 | rad/s for turning on the spot into a seat |

| Member | Description |
|---|---|
| `update(dt)` | Every frame, after you've moved the object |
| `approachFor(kind, pose)` → `{x, z, r}` | Where to walk before `sit`/`lie` |
| `sit(kind, pose, opts)` → `Promise<exit \| null>` | `kind`: `'desk'` \| `'chair'` \| `'bed'`. Opts: `duration` (s, `Infinity` = until `standUp()`), `furniture` (workstation group: chair pull-out, palms kept on the top, typing), `typing` (default true), `rig` (`CTRig`), `seatedStart`, `align` (default true), `onPhase(phase)` |
| `lie(pose, opts)` | Same as `sit('bed', …)` |
| `standUp()` | Ends a held sit/lie (a CT rig first brings the patient out of the bore). During `'align'` it cancels: the promise resolves `null` |
| `perform(clip, {duration, fade})` → `Promise<boolean>` | Gesture in place |
| `can(kind)`, `busy`, `phase` (`'free'` \| `'gesture'` \| `'align'` \| `'down'` \| `'sit'` \| `'up'`), `v` (m/s), `dispose()` | |

### Furniture and seating: `seating.js`, `imaging.js`

| Export | Description |
|---|---|
| `makeWorkstation({width, depth, chair, screens, parked})` | Desk with an office chair. `userData.chair`, `.surfaces`, `.desk` (keyboard/mouse spots). Pass it as `furniture` |
| `makeOfficeChair()`, `makeWaitingChair()`, `makeExamChair()` | Origin = seat pose |
| `makeHospitalBed({style: 'bed' \| 'exam'})` | Bed or exam table |
| `makeCTScanner()` + `new CTRig(scanner, {speed})` | CT. Pass the rig to `lie`/`sit` |
| `makeXRayRoom()` | Ceiling tube + wall stand. Put a `makeHospitalBed({style: 'exam'})` at the same pose |
| `placeAt(obj, {x, z, r})` | Positions furniture at a pose |
| `FURNITURE`, `BED`, `CT` | Measured dimensions (read-only) |
| `bedSeat(bedPose)`, `approachPose(ch, seat, kind)`, `exitPose(…)`, `lieStop(pose)` | Pose math, if you don't use the driver |
| `SitRoutine` | The low-level routine the driver and Walker use |

### Transport and mobility: `transport.js`, `mobility.js`

| Export | Description |
|---|---|
| `makeWheelchair()`, `makeStretcher({style: 'hospital' \| 'ems'})`, `makeAmbulance()` | Vehicles. +Z = direction of travel |
| `new Convoy({scene, pusher, vehicle, rider, helper, route, speed, behind, lean})` | Pusher + vehicle + rider moved as one `convoy.unit`. `route: null` means your code moves `convoy.unit`. `update(dt)` every frame. Wheelchair riders sit; stretcher riders lie under a blanket |
| `new Companion(ch, leader, {x, z})` | Walks beside a `Walker` or `CharacterDriver` in step. `update(dt)` |
| `new Cane(scene, ch, {side})` | `update(standing)` after the character's update |
| `makeWalkingFrame({style: 'rollator' \| 'frame'})` | Use as a Convoy vehicle without a rider |

### Other

`equipProps(ch)`, `makeClipboard()`, `makeSurgicalCap()` (props) · `Typing`, `HandGuard`, `twoBoneIK`, … (IK) · `collectColliders`, `BodyProbe` (collision testing, for development) · `Walker`, `applySpacing`, `routeLine` (routes).

---

## 7. Using your own furniture models

The animations were measured against real furniture heights, so your models must match:

| Item | Requirement |
|---|---|
| Chair seat top | **0.45 m**. The hip joint ends up 0.03 m behind the seat centre. Armrests no closer than ±0.32 m from the centre line |
| Desk top | **0.725 m**. Front edge 0.16 m in front of the seated hip (pose origin); room under it for knees |
| Bed / table mattress top | **0.45 m** (lowered position). Lying pelvis 0.26 m in from the +Z edge, 0.1 m toward −X from the bed centre |

Then either:
- position your model so its origin matches our convention (§3) and use its pose directly; or
- keep your model's origin, and compute the pose to pass as `{x, z, r}` = the hip point (chairs/desks) or mattress centre (beds).

Quick way to check: put one of our primitives (`makeExamChair()` etc.) at the same pose as yours, with `material.wireframe = true`, and compare. Desks want `userData.chair` (an `Object3D` the routine slides along its local Z) and `userData.surfaces` (meshes the hands stay above). Without them, sitting still works, but the chair doesn't move and hands aren't guarded.

---

## 8. Performance

Measured in the prototypes (M-series Mac, Chrome):

- **Per character:** ~7–9.5k triangles, 3–4 materials (= 3–4 draw calls, plus shadows), 4–7.5 MB GLB at 1024 px. All copies of one id share geometry and textures.
- **Scenes:** 16 people + furniture at 60 fps (prototype 04: 330 draw calls); 11 people + CT + X-ray at 60 fps (06).
- **Per frame:** CPU cost is the mixer (80 bones) plus the IK for those sitting at desks or pushing.

For bigger scenes:
- Update far-away or off-screen characters less often (e.g. `driver.update(dt * 3)` every third frame).
- Turn off `castShadow` for people beyond ~15 m.
- Load only the ids you use (`--only`).
- Use the 2048 versions only for close-ups.

`frustumCulled` is off on character meshes, because skinned bounds don't follow the animation. If you have hundreds of people, cull by distance in your own code.

---

## 9. Known limitations

- **Lying clips are generated**, not mocap. Patients lie on their back with their arms at their sides, and the breathing is subtle. Side lying, sitting up in bed and bed-to-stretcher transfers are not there yet.
- **Companions just wait standing** while the leader sits or lies. Sit them separately if you want them seated.
- **Exam chair + long white coat:** the coat hem sinks up to 4 cm into the cushion (it reads as the cushion compressing).
- **No collision avoidance** in the driver. That's your app's job. `applySpacing` exists for Walkers.
- **No facial animation or speech.** The faces are static, apart from what the head and body motion carries.
- **Rocketbox look:** high-quality game-style characters (~8k triangles), not film-grade digital humans.

---

## 10. Troubleshooting

| Symptom | Cause / fix |
|---|---|
| Stuck at "loading", `catalog.json: HTTP 404` | `setAssetBase` is missing or wrong, or the assets weren't copied |
| Some requests fail with "connection reset" | Your dev server can't handle parallel requests (Python `http.server`). Use `tools/serve.py` / Vite |
| T-pose | `driver.update(dt)` (or `ch.update`) isn't called every frame |
| Feet slide or moonwalk | Moving the character while something other than the driver plays clips, or moving `ch.model` instead of `ch.root` |
| Character walks in place at a stop | Your app nudges the position by a few cm per frame. Snap it, or raise `walkAbove` |
| Sinks into or floats above your furniture | Your furniture heights differ from §7 |
| Sits facing the wrong way | Furniture `r` is off by π. A seat pose faces the way the *sitter* looks |
| Something sits inside the CT gantry | Use `driver.standUp()` or wait for the duration. Don't `dispose()` mid-scan |

---

## 11. Notes for AI coding assistants working in the host app

If you are an AI assistant integrating this package, follow these rules:

1. Import only from `'hospital-people'`. Don't copy the shared modules into the app.
2. Call `setAssetBase()` once at startup, before any `loadCatalog` / `loadTemplate`.
3. One `CharacterDriver` per app-controlled character. Call `update(dt)` every frame after positions are written, and never write `ch.root` while `driver.busy`.
4. Map the app's states to `sit` / `lie` / `standUp` / `perform`. Path to `approachFor()` first; don't teleport into furniture.
5. Use character ids from `catalog.json` (role in `entry.role`). Don't hard-code clip names outside the standard list (`docs/RULES.md` §3).
6. New characters, clips or furniture sizes belong in **this** repo (rules in `docs/RULES.md`), not in the app.
7. Verify visually and keep the browser console free of errors.

---

## 12. Updating

- Changes to people, clips or furniture happen in this repo (`docs/RULES.md`): build → prototype → `tools/web-tests/sit_collision.html` → `docs/QA.md`. Bump `version` in `package.json` and tag (`git tag v0.2.0`).
- In the app: `npm install github:dmarkel/EDPeople#v0.2.0`, then re-run `hospital-people-assets`.
- `docs/PROGRESS.md` lists what changed in each step.
