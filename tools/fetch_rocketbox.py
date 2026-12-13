#!/usr/bin/env python3
"""Download Microsoft Rocketbox avatars / animations into assets/source/rocketbox/.

Source repo : https://github.com/microsoft/Microsoft-Rocketbox  (MIT license)
Usage:
    python3 tools/fetch_rocketbox.py avatar Professions/Medical_Female_02
    python3 tools/fetch_rocketbox.py anim all_animations_max_motextr_xy/f_walk_neutral_01
    python3 tools/fetch_rocketbox.py list Medical          # search avatar names
    python3 tools/fetch_rocketbox.py list-anims walk       # search animation names

Files are only downloaded if missing (re-runs are cheap). Nothing in
assets/source/ is ever edited by hand - the Blender build step reads from it.
"""
import json
import os
import sys
import urllib.parse
import urllib.request

REPO = "microsoft/Microsoft-Rocketbox"
BRANCH = "master"
RAW = f"https://raw.githubusercontent.com/{REPO}/{BRANCH}/"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "assets", "source", "rocketbox")
TREE_CACHE = os.path.join(SRC, "_repo_tree.json")


def tree():
    if not os.path.exists(TREE_CACHE):
        os.makedirs(SRC, exist_ok=True)
        url = f"https://api.github.com/repos/{REPO}/git/trees/{BRANCH}?recursive=1"
        with urllib.request.urlopen(url) as r:
            data = json.load(r)
        with open(TREE_CACHE, "w") as f:
            json.dump(data, f)
    with open(TREE_CACHE) as f:
        return [x for x in json.load(f)["tree"] if x["type"] == "blob"]


def download(repo_path, dest):
    if os.path.exists(dest):
        print("  have", os.path.relpath(dest, ROOT))
        return
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    url = RAW + urllib.parse.quote(repo_path)
    print("  get ", repo_path)
    tmp = dest + ".part"
    urllib.request.urlretrieve(url, tmp)
    os.replace(tmp, dest)


def fetch_avatar(name):
    # name like "Professions/Medical_Female_02"
    prefix = f"Assets/Avatars/{name}/"
    files = [x["path"] for x in tree() if x["path"].startswith(prefix)
             and not x["path"].endswith(".meta")
             and not x["path"].endswith("_facial.fbx")]  # facial rig not needed yet
    if not files:
        sys.exit(f"No avatar found at {prefix}")
    short = name.split("/")[-1]
    for p in files:
        download(p, os.path.join(SRC, "avatars", short, p[len(prefix):]))


def fetch_anim(name):
    # name like "all_animations_max_motextr_xy/f_walk_neutral_01"
    p = f"Assets/Animations/{name}.max.fbx"
    if p not in {x["path"] for x in tree()}:
        sys.exit(f"No animation {p}")
    folder, clip = name.split("/")
    download(p, os.path.join(SRC, "animations", folder, clip + ".fbx"))


def main():
    if len(sys.argv) < 3:
        sys.exit(__doc__)
    cmd, args = sys.argv[1], sys.argv[2:]
    if cmd == "avatar":
        for a in args:
            fetch_avatar(a)
    elif cmd == "anim":
        for a in args:
            fetch_anim(a)
    elif cmd == "list":
        seen = sorted({"/".join(x["path"].split("/")[2:4]) for x in tree()
                       if x["path"].startswith("Assets/Avatars/")})
        print("\n".join(s for s in seen if args[0].lower() in s.lower()))
    elif cmd == "list-anims":
        for x in tree():
            p = x["path"]
            if p.startswith("Assets/Animations/") and p.endswith(".max.fbx") and args[0].lower() in p.lower():
                print(p[len("Assets/Animations/"):-len(".max.fbx")])
    else:
        sys.exit(__doc__)


if __name__ == "__main__":
    main()
