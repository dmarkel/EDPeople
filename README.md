# 3D Walking Models: realistic people for the hospital sim

Realistic, rigged, motion-captured staff and patients for a three.js hospital, built from the MIT-licensed **Microsoft Rocketbox** avatar library.

## See the prototypes

```bash
./serve.sh            # starts http://localhost:8080 (tools/serve.py: no-cache, handles many parallel downloads)
```
Open **http://localhost:8080/prototypes/**. The gallery links to every prototype in order. Each prototype has an **Adjust** panel; use **📋 Copy settings** to send tuned values back.

> The pages must be served over http (not opened as `file://`), because they load GLB files and ES modules. three.js loads from the jsDelivr CDN, so you need an internet connection.

## Build / add characters

Requirements: Blender 4.2+ on PATH (tested with 5.2), Python 3.

```bash
python3 tools/build.py provider_doctor_f01     # one character (from assets/manifest.json)
python3 tools/build.py --all                   # everything
python3 tools/fetch_rocketbox.py list Medical  # browse avatars
python3 tools/fetch_rocketbox.py list-anims walk
python3 tools/inspect_glb.py assets/models/provider_doctor_f01/provider_doctor_f01_1024.glb
```

## Docs

- [docs/INTEGRATION.md](docs/INTEGRATION.md): ★ using the package in an existing app
- [docs/QA.md](docs/QA.md): what was tested, issues fixed, how to re-run
- [docs/RULES.md](docs/RULES.md): conventions and the recipe for adding characters, clips and prototypes
- [docs/RESEARCH.md](docs/RESEARCH.md): which model sources were considered, licences, and why Rocketbox
- [docs/PROGRESS.md](docs/PROGRESS.md): dated log and next steps

## Use it in your app (package)

This repo is an npm package called **`hospital-people`**. Your app installs it from GitHub; its own code keeps moving the people, and the package animates them. The full guide is **[docs/INTEGRATION.md](docs/INTEGRATION.md)**, and prototype 07 is a working example.

```bash
npm install github:dmarkel/EDPeople three
npx hospital-people-assets public/hospital-people      # copy the models to your static folder
```

```js
import { setAssetBase, loadCatalog, loadTemplate, Character, CharacterDriver } from 'hospital-people';
setAssetBase('/hospital-people/');
const catalog = await loadCatalog();
const nurse = new Character(await loadTemplate(catalog.provider_nurse_f01), catalog.provider_nurse_f01);
scene.add(nurse.root);
const driver = new CharacterDriver(nurse);
// every frame: your code sets nurse.root.position / rotation.y, then
driver.update(dt);
// behaviours:
await driver.sit('desk', deskPose, { furniture: workstation, duration: 30 });
await driver.lie(bedPose, { duration: Infinity });  driver.standUp();
```

## GitHub and releases

The package lives at **https://github.com/dmarkel/EDPeople** (branch `main`). To release a change:

```bash
# bump "version" in package.json, add a dated entry to docs/PROGRESS.md, run the QA in docs/QA.md
git add -A && git commit -m "hospital-people v0.2.0: <what changed>"
git tag v0.2.0 && git push origin main --tags   # apps pin it: npm install github:dmarkel/EDPeople#v0.2.0
```

`.gitignore` already leaves out the 1.7 GB of raw downloads (`assets/source/`) and the build scratch (`build/`). The repo is about 215 MB, mostly the 31 GLBs (the largest is 14.5 MB, well under GitHub's 100 MB limit). If you'll rebuild characters often, consider Git LFS for `*.glb` so the history stays small. Licence: the models are MIT (Rocketbox); `package.json` marks your own code `UNLICENSED` (private) until you choose a licence.

## Route-driven characters (prototypes)

```js
import { loadCatalog, loadTemplate, Character } from './prototypes/shared/characters.js';
import { Walker } from './prototypes/shared/locomotion.js';

const catalog = await loadCatalog();
const entry = catalog.provider_doctor_f01;
const gltf = await loadTemplate(entry, '1024');   // load once, share between instances
const doc = new Character(gltf, entry);           // SkeletonUtils clone + mixer + clips
scene.add(doc.root);
const walker = new Walker(doc, [{ x: 0, z: 0 }, { x: 5, z: 0, dwell: 'check_chart', dwellTime: 6 }]);
// each frame: walker.update(dt)
```

Licence: the Rocketbox-derived models are MIT, © 2020 Microsoft. Keep `assets/models/LICENSE-rocketbox.md` with them.
