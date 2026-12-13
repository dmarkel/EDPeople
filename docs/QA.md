# QA report

**Date:** 2026-12-13 · **Package version:** 0.1.0 · **three.js:** 0.170.0 (prototypes), also tested with 0.187.0

Scope: everything built so far (25 characters, clips, shared modules, prototypes 01–07), plus getting it ready to be used as a package in another app.

---

## 1. Results at a glance

| Area | Check | Result |
|---|---|---|
| Assets | manifest ↔ catalog (25 ↔ 25), every GLB file present | ✅ |
| Assets | 31 GLBs: one root (`Bip01`), 80 joints, every material textured, 12 clips (staff) / 17 clips (patients and visitors) | ✅ after fix Q3 |
| Assets | Clip sets identical within each set; every sit/stand/lie clip has root info; every walk has `speed_mps` | ✅ |
| Code | All shared modules parse (`node --check`); no top-level `await` in the package | ✅ |
| Body vs furniture | 127 sit/lie cycles: all 25 characters × desk, chair, exam chair, wheelchair, plus 9 patients and visitors × bed, exam table, CT | ✅ all completed; **0 pass-throughs**. 76 clean, 36 ≤ 1 cm, 12 ≤ 2 cm, 3 × 4 cm (coat hems on the exam chair cushion; limit 5 cm) |
| Animation pops | Pelvis jump per frame across all 127 cycles | ✅ max 5.4 cm (= a walking step) after fix Q4 (was 1.2 m) |
| Prototypes | 01–07 + gallery load with no errors; 60 fps on 04 (16 people), 05, 06 (both modes), 07 | ✅ |
| Server | 3 rounds × 4 heavy pages loading at the same time, fresh cache: 129 GLB downloads, sizes checked byte for byte | ✅ 0 failures after fixes Q1, Q10 |
| Package | `npm pack` → installed into a fresh Vite app → `vite build` → run in a browser | ✅ |
| Package | Same app on three.js 0.187.0 | ✅ |
| Package | App-driven movement at 60 Hz and 10 Hz ticks; sit / lie / CT / desk typing / gesture / app-moved wheelchair / companion / cane | ✅ |
| Privacy | No local paths, user names or e-mail in any file that will be committed | ✅ after fix Q5 |

## 2. Issues found and fixed

| # | Issue | Cause | Fix |
|---|---|---|---|
| Q1 | Pages stuck at "Loading characters…" (reported) | Python's `http.server` accepts only 5 queued connections; module-heavy pages got some requests reset | `tools/serve.py` (used by `serve.sh`): backlog of 256, keep-alive |
| Q2 | Updated pages ran against old shared code; new gallery cards missing | No cache headers, so the browser kept old `.js` / `.json` files for hours | `serve.py` sends `Cache-Control: no-cache`; catalog and gallery fetches use `cache: 'no-cache'` |
| Q3 | Registration clerk (f) had flat grey glasses | Rocketbox ships glasses colour as `*_opacity_color`; the build only looked for `*_color` | Build falls back to `opacity_color` and keeps its alpha (see-through lenses). Clerk rebuilt |
| Q4 | One-frame pose pop (up to 1.2 m) as anyone stood up from a desk | A 0-second three.js cross-fade keeps the old clip at full weight for one frame after the root moves | `Character.play(name, 0)` is now a hard switch; `SitRoutine` poses the skeleton as it finishes. The collision test now measures per-frame pelvis jumps |
| Q5 | Build reports contained this Mac's absolute paths (would be public on GitHub) | `build.py` wrote raw paths | Reports are written with project-relative paths; existing reports scrubbed |
| Q6 | Prototype 01 was titled "Provider model viewer" but shows all 25 characters | Out of date | Renamed "Character viewer" |
| Q7 | Asset URLs break once a bundler moves the code | Paths were resolved relative to `characters.js` | `setAssetBase(url)`; `loadCatalog()` rejects with the URL it tried |
| Q8 | No way to remove characters or free GPU memory | Missing API | `Character.dispose()`, `releaseTemplate()` |
| Q9 | An existing app couldn't drive characters with its own movement | Only the route-based `Walker` existed | `CharacterDriver` (speed-matched animation from external movement, robust to 10 Hz updates, smooth turn into seats, sit / lie / gesture promises, typing at desks); `Convoy` with `route: null` |
| Q10 | Occasional cut-off GLB download (`ERR_CONTENT_LENGTH_MISMATCH`) under heavy load | macOS briefly runs out of socket buffers (`ENOBUFS`); Python's `sendall` gives up | `serve.py` sends in chunks and retries those errors |
| Q11 | Catalog entries didn't know their own id | Missing field | `loadCatalog()` adds `entry.id` |

## 3. Known limitations (accepted for now)

- **Lying is generated**, not mocap: on the back, arms at the sides.
- **Companions wait standing** while their patient sits or lies.
- **White-coat hems sink up to 4 cm** into the exam-chair cushion (within the 5 cm cushion limit).
- **No facial animation or speech.**
- **No collision avoidance** in `CharacterDriver`; that's the app's job.

## 4. How to re-run the QA

```bash
./serve.sh 8765                       # or: python3 tools/serve.py 8765
```

1. **Body vs furniture + pops:** open `http://localhost:8765/tools/web-tests/sit_collision.html` (all characters, about 15 min) or `?chars=patient_older_f01&kinds=bed,ct`. Pass when every row is "sat", nothing is "through", overlaps are ≤ 5 cm on cushions / 1 cm on hard parts, and "max pelvis jump" is ≤ 6 cm.
2. **Every prototype:** open each card in the gallery. The loading overlay should clear, the browser console should show no errors, and the stats line should show fps.
3. **Asset sanity:** `python3 tools/inspect_glb.py assets/models/<id>/<id>_1024.glb`: one `Bip01` root, 80 joints, `baseTex=True` on every material.
4. **Package:** `npm pack`, install the `.tgz` into a scratch Vite app, `npx hospital-people-assets public/hospital-people`, `setAssetBase('/hospital-people/')`, then `vite build` and open it (prototype 07's code is a good test body).
