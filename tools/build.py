#!/usr/bin/env python3
"""Build one or more characters from assets/manifest.json into web-ready GLBs.

    python3 tools/build.py provider_doctor_f01        # one character
    python3 tools/build.py --all                      # everything in the manifest
    python3 tools/build.py <id> --sizes=1024          # only some texture sizes
    python3 tools/build.py --catalog-only             # just regenerate catalog.json

Output (per character, per texture size):
    assets/models/<id>/<id>_<size>.glb      <- what three.js loads
    assets/models/<id>/build_report.json    <- clip lengths, height, build log
    assets/models/catalog.json              <- index the prototypes read

Steps: fetch sources (tools/fetch_rocketbox.py) -> Blender headless
(tools/blender/build_character.py) -> catalog update.
"""
import json
import os
import shutil
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "tools"))
import fetch_rocketbox as fr  # noqa: E402

MANIFEST = os.path.join(ROOT, "assets", "manifest.json")
BLENDER = shutil.which("blender") or "/Applications/Blender.app/Contents/MacOS/Blender"


def resolve_clip_set(manifest, name):
    """Clip sets may say {"extends": "female_core", ...extra clips}."""
    cs = dict(manifest["clipSets"][name])
    base = cs.pop("extends", None)
    cs = {k: v for k, v in cs.items() if not k.startswith("_")}      # "_note" etc.
    return {**(resolve_clip_set(manifest, base) if base else {}), **cs}


def build(cid, manifest):
    ch = manifest["characters"][cid]
    clips = resolve_clip_set(manifest, ch["clipSet"])
    # "synthetic:<kind>" clips are generated in Blender from other clips (no source file)
    synthetic = {n: s.split(":", 1)[1] for n, s in clips.items() if s.startswith("synthetic:")}
    clips = {n: s for n, s in clips.items() if not s.startswith("synthetic:")}
    if ch["source"] != "rocketbox":
        sys.exit(f"{cid}: only 'rocketbox' sources are automated so far")

    fr.fetch_avatar(ch["avatar"])
    for c in clips.values():
        fr.fetch_anim(c)

    short = ch["avatar"].split("/")[-1]
    avatar_dir = os.path.join(fr.SRC, "avatars", short)
    out_dir = os.path.join(ROOT, "assets", "models", cid)
    os.makedirs(out_dir, exist_ok=True)
    sizes = ch.get("textureSizes", [1024])
    if ONLY_SIZES:
        sizes = [x for x in sizes if x in ONLY_SIZES]
    reports = {}
    old = os.path.join(out_dir, "build_report.json")
    if os.path.exists(old):
        reports = {int(k): v for k, v in json.load(open(old)).items()}   # keep other sizes
    for size in sizes:
        job = {
            "id": cid,
            "avatar_fbx": os.path.join(avatar_dir, "Export", short + ".fbx"),
            "textures_dir": os.path.join(avatar_dir, "Textures"),
            "clips": {name: os.path.join(fr.SRC, "animations", *src.split("/")) + ".fbx"
                      for name, src in clips.items()},
            # sit/stand transitions + seated idles keep their real root position (see RULES)
            # seated idles are 26-33 s of near-stillness: keep ~12 s (seamless loop blend)
            "clip_max_frames": {name: 360 for name in clips if name.startswith("sit_idle")},
            "clip_align": {name: ([name.replace("sit_idle", "sit_down"), "last"] if name.startswith("sit_idle")
                                  else [name.replace("stand_up", "sit_idle"), "first"])
                           for name in clips if name.startswith(("sit_idle", "stand_up"))},
            "clip_modes": {name: ("absolute" if ("motextr_xyz" in src or "_sit_" in src) else "inplace")
                           for name, src in clips.items()},
            "tex_size": size,
            "flip_normal_green": ch.get("flipNormalGreen", False),
            "recolor": ch.get("recolor", []),
            "hide_materials": ch.get("hideMaterials", []),
            "synthetic": synthetic,
            "lie": {**manifest.get("lie", {}), **ch.get("lie", {})},
            "cache_dir": os.path.join(ROOT, "build", f"{cid}_{size}"),
            "out_glb": os.path.join(out_dir, f"{cid}_{size}.glb"),
            "report": os.path.join(ROOT, "build", f"{cid}_{size}_report.json"),
        }
        os.makedirs(os.path.dirname(job["report"]), exist_ok=True)
        job_path = os.path.join(ROOT, "build", f"{cid}_{size}_job.json")
        with open(job_path, "w") as f:
            json.dump(job, f, indent=2)
        print(f"== Blender: {cid} @ {size}px")
        r = subprocess.run([BLENDER, "-b", "--factory-startup", "-P",
                            os.path.join(ROOT, "tools", "blender", "build_character.py"),
                            "--", job_path], capture_output=True, text=True)
        for line in r.stdout.splitlines():
            if line.startswith("[build]") or "Error" in line or "Traceback" in line:
                print("  ", line)
        if r.returncode != 0 or not os.path.exists(job["report"]):
            print(r.stdout[-4000:], r.stderr[-4000:])
            sys.exit(f"Blender build failed for {cid} @ {size}")
        with open(job["report"]) as f:
            reports[size] = json.load(f)
        reports[size]["glb_mb"] = round(os.path.getsize(job["out_glb"]) / 1e6, 2)

    # project-relative paths only: reports are committed, so no machine-specific absolute paths
    text = json.dumps(reports, indent=2).replace(ROOT.rstrip("/") + "/", "").replace(ROOT, ".")
    with open(os.path.join(out_dir, "build_report.json"), "w") as f:
        f.write(text)
    return reports


def write_catalog(manifest):
    cat = {}
    for cid, ch in manifest["characters"].items():
        d = os.path.join(ROOT, "assets", "models", cid)
        rep_p = os.path.join(d, "build_report.json")
        if not os.path.exists(rep_p):
            continue
        rep = json.load(open(rep_p))
        if not rep:
            continue
        cat[cid] = {
            "role": ch["role"], "label": ch["label"], "source": ch["source"],
            "avatar": ch["avatar"],
            "variantOf": ch.get("variantOf"),
            "props": ch.get("props", []),
            "files": {s: f"assets/models/{cid}/{cid}_{s}.glb" for s in rep},
            "sizesMB": {s: r["glb_mb"] for s, r in rep.items()},
            "height_m": next(iter(rep.values()))["height_m"],
            "clips": next(iter(rep.values()))["clips"],
        }
    with open(os.path.join(ROOT, "assets", "models", "catalog.json"), "w") as f:
        json.dump(cat, f, indent=2)
    print("catalog:", ", ".join(cat))


ONLY_SIZES = []


def main():
    global ONLY_SIZES
    for a in sys.argv[1:]:
        if a.startswith("--sizes="):
            ONLY_SIZES = [int(x) for x in a.split("=", 1)[1].split(",")]
    if "--catalog-only" in sys.argv:
        write_catalog(json.load(open(MANIFEST)))
        return
    manifest = json.load(open(MANIFEST))
    ids = list(manifest["characters"]) if "--all" in sys.argv else [a for a in sys.argv[1:] if not a.startswith("-")]
    if not ids:
        sys.exit(__doc__)
    for cid in ids:
        build(cid, manifest)
    write_catalog(manifest)


if __name__ == "__main__":
    main()
