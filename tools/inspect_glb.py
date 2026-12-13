#!/usr/bin/env python3
"""Quick sanity check of a GLB: nodes, skins, materials, textures, animations.

    python3 tools/inspect_glb.py assets/models/<id>/<id>_1024.glb
"""
import json
import struct
import sys


def read_glb(path):
    with open(path, "rb") as f:
        data = f.read()
    magic, version, length = struct.unpack_from("<4sII", data, 0)
    assert magic == b"glTF", "not a GLB"
    clen, ctype = struct.unpack_from("<I4s", data, 12)
    return json.loads(data[20:20 + clen]), data


def main(path):
    g, raw = read_glb(path)
    print(f"file {path}  {len(raw)/1e6:.2f} MB")
    print("scene roots:", [g["nodes"][i]["name"] for i in g["scenes"][0]["nodes"]])
    for m in g.get("meshes", []):
        tris = 0
        for p in m["primitives"]:
            acc = g["accessors"][p["indices"]]
            tris += acc["count"] // 3
        print(f"mesh {m['name']}: {len(m['primitives'])} primitives, {tris} tris")
    for s in g.get("skins", []):
        print(f"skin joints: {len(s['joints'])}")
    for mat in g.get("materials", []):
        pbr = mat.get("pbrMetallicRoughness", {})
        print(f"material {mat['name']}: alpha={mat.get('alphaMode','OPAQUE')} "
              f"baseTex={'baseColorTexture' in pbr} normal={'normalTexture' in mat} "
              f"mrTex={'metallicRoughnessTexture' in pbr} metal={pbr.get('metallicFactor',1)} rough={pbr.get('roughnessFactor',1)}")
    for im in g.get("images", []):
        bv = g["bufferViews"][im["bufferView"]]
        print(f"image {im.get('name')} {im.get('mimeType')} {bv['byteLength']/1e3:.0f} KB")
    for a in g.get("animations", []):
        tmax = 0
        for s in a["samplers"]:
            acc = g["accessors"][s["input"]]
            tmax = max(tmax, acc["max"][0])
        paths = {}
        for c in a["channels"]:
            paths[c["target"]["path"]] = paths.get(c["target"]["path"], 0) + 1
        print(f"anim {a['name']}: {tmax:.2f}s channels {paths}")


if __name__ == "__main__":
    main(sys.argv[1])
