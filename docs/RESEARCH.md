# Research: realistic rigged humans for a three.js hospital

*Researched 2026-12-12. Goal: replace the simple primitive staff/patient figures with realistic, rigged, animated people that run in a browser (three.js), with licensing we can actually ship.*

## Recommendation (short)

**Use the Microsoft Rocketbox Avatar Library as the primary source.**

- **License:** MIT, which allows commercial use, modification and redistribution. The only condition is to keep the copyright notice (`assets/models/LICENSE-rocketbox.md`).
- **Hospital-ready cast:** it has **8 medical avatars**, including doctors in white coats, a nurse, a surgeon in scrubs and paramedics. It also has 41 everyday adults and 4 children who can serve as patients and visitors, and 115 avatars in total.
- **Rigged:** every avatar uses the **same 3ds Max Biped skeleton** (80 bones, including face bones), so one animation set fits every character.
- **Animations included:** 417 motion-captured clips on the same skeleton. These include several walk styles (neutral, fast, slow, stroll, injured, "bruised"), idles, look-around, sitting down and standing up on chairs, turns, gestures, talking, coughing and holding documents.
- **Web-friendly:** about 9k triangles per character. After our build step each one is a single 4 MB GLB at 1024 px textures, or 8.5 MB at 2048 px.

Contact sheet of the medical avatars: `assets/previews/rocketbox_medical_avatars.jpg`

| Folder name | What it is |
|---|---|
| Medical_Female_01 | Nurse, white tunic and trousers |
| **Medical_Female_02** | **Physician, white coat, stethoscope, ID badge** ← first provider built |
| Medical_Female_03 | Paramedic (blue/reflective) |
| Medical_Male_01 | Doctor/nurse in all-white |
| Medical_Male_02 | Paramedic (blue/reflective) |
| Medical_Male_03 | Senior physician, white coat, tie, stethoscope |
| Medical_Male_04 | Surgeon, green scrubs, cap, mask |
| Medical_Male_05 | Surgeon / radiology, scrubs + lead apron, cap, mask |

### Known gaps

- **No hospital gowns.** For patients, start with casual adults (`Adults/*`). Later options are a re-textured gown in Blender, or a gown mesh skinned to the same Biped skeleton.
- **Few women in scrubs**, and the cast is mostly young-to-middle-aged adults. Colours can be re-tinted, because scrubs are a texture.
- **Faces are not animated by default.** `*_facial.fbx` variants with blendshapes exist; we don't use them yet.
- **The art dates from 2010–2015.** It reads as realistic at simulation distance, but it is not MetaHuman-level close up.

## Options compared

| Source | Realism | Rigged / animated | License | Hospital fit | Verdict |
|---|---|---|---|---|---|
| **Microsoft Rocketbox** ([GitHub](https://github.com/microsoft/Microsoft-Rocketbox)) | Good (scanned-style textures) | Same Biped rig on all 115; 417 mocap clips | **MIT** | 8 medical staff + civilians | **Primary choice** |
| Mixamo (Adobe) | Medium | Auto-rig + large animation library | Free incl. commercial, but **raw files may not be redistributed**; Adobe login required (cannot be scripted) | A few generic characters; no real medical cast | Possible extra *animations* (retarget), not primary |
| Quaternius Universal Animation Library 1 & 2 ([site](https://quaternius.com/packs/universalanimationlibrary.html)) | Stylised | 120–130+ clips on a universal humanoid rig | **CC0** | No characters of this style | Backup animation source |
| MakeHuman / MPFB2 for Blender ([extension](https://extensions.blender.org/add-ons/mpfb/)) | Good, fully customisable bodies | Game-engine rig available | Plugin is GPL-3; MakeHuman states exported characters are CC0 (verify per asset) | No scrubs/coats built in, so we would model clothes | Best path for **custom patients** (gowns, ages, body types) later |
| Polygonal Mind "100 Avatars" | Stylised / VRChat | Rigged | CC0 | Not clinical | Not a fit |
| Ready Player Me | Stylised | Rigged | — | — | **Service shut down Jan 31 2026** (acquired by Netflix); not usable |
| MetaHuman (Epic) | Best-in-class | Full rig | Moved to the Unreal EULA from UE 5.6; use outside Unreal reported as allowed but **not confirmed** in Epic's text | Excellent | Too heavy for many web characters (100k+ tris, 4K textures); revisit only for a "hero" close-up |
| Sketchfab / CGTrader free models | Varies | Varies | Mixed (CC-BY, "royalty-free no-AI", etc.) | Some nurse/doctor models | Case by case only; check every licence |
| CMU Motion Capture DB | n/a (motion only) | BVH mocap | Free for any use | Huge variety | Possible later source for special motions (retarget) |

## How the pipeline works (why it's built this way)

1. **Rocketbox FBX → Blender (headless) → one GLB per character.** three.js can load FBX directly. GLB is smaller, loads faster, and lets us bake corrections once.
2. **The Biped "Bip01" quirk.** In 3ds Max Biped rigs, the root `Bip01` (centre of mass) carries the hip motion. Blender imports it as *object* animation, which the glTF export would lose. The build script bakes that motion into the `Pelvis` bone.
3. **Retargeting.** The build copies each bone's absolute local rotation from the animation skeleton to the character. Bone *lengths* stay the character's own, so a short and a tall character can share the same walk. Pelvis height is scaled by the leg-length ratio.
4. **In-place clips + measured speed.** Walk clips have their forward drift removed, and the build records the natural speed of each clip, for example `walk` = 1.214 m/s and `walk_fast` = 1.53 m/s, in `catalog.json`. The app moves the character and sets the animation playback rate to *ground speed ÷ natural speed*, so feet don't slide.
5. **Materials.** The Rocketbox specular maps are converted into glTF roughness maps. Hair and eyelashes are alpha "cards", so three.js renders them as a cut-out with alpha-to-coverage, not as blended transparency, which sorts badly.

## Sources

- Microsoft Rocketbox repo and MIT licence: https://github.com/microsoft/Microsoft-Rocketbox
- Rocketbox paper (Gonzalez-Franco et al., 2020, *Frontiers in VR*): https://www.frontiersin.org/journals/virtual-reality/articles/10.3389/frvir.2020.561558/full
- MoveBox (mocap onto Rocketbox): https://github.com/microsoft/MoveBox-for-Microsoft-Rocketbox
- Quaternius Universal Animation Library: https://quaternius.com/packs/universalanimationlibrary.html · UAL2: https://quaternius.com/packs/universalanimationlibrary2.html
- MPFB2: https://extensions.blender.org/add-ons/mpfb/ · export docs: https://static.makehumancommunity.org/mpfb/docs/exporting.html
- Ready Player Me shutdown: https://genies.com/blog/ready-player-me-shutdown · https://learn.framevr.io/blog/rpm-closure
- MetaHuman licence page: https://www.unrealengine.com/eula/mhc · coverage: https://digitalproduction.com/2025/06/05/metahumans-graduate-ready-for-unity-godot-and-the-fab-cash-register.md
- Mixamo licensing FAQ (community, points to Adobe's Additional Terms): https://community.adobe.com/t5/mixamo-discussions/mixamo-faq-licensing-royalties-ownership-eula-and-tos/td-p/13234775
- Free rigged character overview: https://app.cinevva.com/guides/free-rigged-3d-character-models
