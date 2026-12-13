"""Print the structure of an FBX (objects, meshes, materials, bones, actions).

blender -b --factory-startup -P tools/blender/inspect_fbx.py -- path/to/file.fbx
"""
import sys
import bpy

path = sys.argv[sys.argv.index("--") + 1]
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.fbx(filepath=path, automatic_bone_orientation=False)

for ob in bpy.data.objects:
    line = f"OBJ {ob.name!r} type={ob.type} parent={ob.parent.name if ob.parent else None} scale={tuple(round(s,3) for s in ob.scale)} rot={tuple(round(r,3) for r in ob.rotation_euler)}"
    if ob.type == "MESH":
        me = ob.data
        line += f" verts={len(me.vertices)} tris={sum(len(p.vertices)-2 for p in me.polygons)} mats={[m.name for m in me.materials if m]} vgroups={len(ob.vertex_groups)} shapekeys={len(me.shape_keys.key_blocks) if me.shape_keys else 0}"
        dims = ob.dimensions
        line += f" dims={tuple(round(d,3) for d in dims)}"
    print(line)
    if ob.type == "ARMATURE":
        bones = ob.data.bones
        print(f"  bones={len(bones)} dims={tuple(round(d,3) for d in ob.dimensions)}")
        print("  ", [b.name for b in bones])

for m in bpy.data.materials:
    imgs = []
    if m.use_nodes:
        for n in m.node_tree.nodes:
            if n.type == "TEX_IMAGE" and n.image:
                imgs.append((n.image.name, [l.to_socket.name for o in n.outputs for l in o.links]))
    print("MAT", m.name, imgs, "blend", getattr(m, "blend_method", None))

for a in bpy.data.actions:
    print("ACTION", a.name, "frames", tuple(a.frame_range), "fps", bpy.context.scene.render.fps)
