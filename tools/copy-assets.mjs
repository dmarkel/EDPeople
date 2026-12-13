#!/usr/bin/env node
// Copy the built characters (assets/models) into your app's static/public folder, so the browser
// can fetch them. Then call setAssetBase('<url of that folder>') in the app.
//
//   npx hospital-people-assets public/hospital-people            # 1024 textures only (default)
//   npx hospital-people-assets public/hospital-people --all-sizes # also the 2048 variants
//   npx hospital-people-assets public/hospital-people --only patient_older_f01,provider_nurse_f01
//
// Result: <dest>/assets/models/catalog.json + one folder per character (GLB + LICENSE).
// The catalog is rewritten to list only the copied files/characters.
import { cpSync, mkdirSync, readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const src = resolve(here, '..', 'assets', 'models');
const args = process.argv.slice(2);
const dest = args.find(a => !a.startsWith('--') && args[args.indexOf(a) - 1] !== '--only');
if (!dest) {
  console.error('usage: hospital-people-assets <dest-folder> [--all-sizes] [--only id1,id2]');
  process.exit(1);
}
const allSizes = args.includes('--all-sizes');
const onlyArg = args.includes('--only') ? args[args.indexOf('--only') + 1] : null;
const only = onlyArg ? new Set(onlyArg.split(',')) : null;

const catalog = JSON.parse(readFileSync(join(src, 'catalog.json'), 'utf8'));
const out = join(resolve(dest), 'assets', 'models');
mkdirSync(out, { recursive: true });
const kept = {};
let bytes = 0, files = 0;
for (const [id, entry] of Object.entries(catalog)) {
  if (only && !only.has(id)) continue;
  const sizes = Object.keys(entry.files).filter(s => allSizes || s === '1024' || Object.keys(entry.files).length === 1);
  const e = { ...entry, files: {} };
  for (const s of sizes) {
    const rel = entry.files[s];                          // "assets/models/<id>/<id>_1024.glb"
    const from = resolve(here, '..', rel), to = join(resolve(dest), rel);
    if (!existsSync(from)) { console.warn(`missing ${rel}`); continue; }
    mkdirSync(dirname(to), { recursive: true });
    cpSync(from, to);
    bytes += readFileSync(from).length; files++;
    e.files[s] = rel;
  }
  kept[id] = e;
}
if (only) for (const id of only) if (!kept[id]) console.warn(`unknown character id: ${id}`);
for (const f of readdirSync(src)) if (/^LICENSE/i.test(f)) cpSync(join(src, f), join(out, f));
writeFileSync(join(out, 'catalog.json'), JSON.stringify(kept, null, 2));
console.log(`copied ${Object.keys(kept).length} characters, ${files} GLB files (${(bytes / 1e6).toFixed(0)} MB) to ${out}`);
console.log(`in the app: setAssetBase('<URL that serves ${resolve(dest)}>')`);
