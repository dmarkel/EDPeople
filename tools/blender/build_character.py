"""Convert a Rocketbox avatar FBX + Rocketbox animation FBXs into ONE web-ready GLB.

Run through tools/build.py (it writes the job JSON and calls Blender):
    blender -b --factory-startup -P tools/blender/build_character.py -- job.json

What it does
  1. Imports the avatar FBX (3ds Max Biped skeleton, "Bip01 ..." bones, cm units).
  2. For each clip: imports the animation FBX and RETARGETS it onto the avatar by
     copying each bone's absolute local rotation. Bone lengths stay the avatar's own,
     so proportions never get stretched. The Biped "Bip01" centre-of-mass motion
     (which Blender imports as *object* animation) is baked into the Pelvis bone.
     Pelvis height is scaled by leg-length ratio; horizontal drift is removed so every
     clip is in-place (the app moves the character, not the animation).
  3. Rebuilds materials as glTF-friendly PBR: color + normal + roughness (derived
     from the Rocketbox specular map). Hair/eyelash "opacity" material keeps alpha.
  4. Normalises: facing +Z in glTF (three.js), feet on y=0, 1 unit = 1 metre.
  5. Exports GLB with one animation per clip, named with the standard clip names.
"""
import json
import math
import os
import sys

import bpy
import numpy as np
from mathutils import Matrix, Quaternion, Vector

job = json.load(open(sys.argv[sys.argv.index("--") + 1]))
LOG = []


def log(*a):
    s = " ".join(str(x) for x in a)
    LOG.append(s)
    print("[build]", s)


# ---------------------------------------------------------------- helpers
def import_fbx(path):
    before = set(bpy.data.objects)
    acts_before = set(bpy.data.actions)
    bpy.ops.import_scene.fbx(filepath=path, automatic_bone_orientation=False,
                             ignore_leaf_bones=False, use_anim=True)
    new = [o for o in bpy.data.objects if o not in before]
    new_acts = [a for a in bpy.data.actions if a not in acts_before]
    arm = next(o for o in new if o.type == "ARMATURE")
    return arm, new, new_acts


def hierarchy_order(arm):
    out = []

    def walk(b):
        out.append(b.name)
        for c in b.children:
            walk(c)
    for b in arm.data.bones:
        if b.parent is None:
            walk(b)
    return out


def leg_length(arm):
    bones = arm.data.bones
    return sum(bones[n].length for n in ("Bip01 L Thigh", "Bip01 L Calf"))


def delete_objects(objs):
    for o in objs:
        if o.name in bpy.data.objects:
            bpy.data.objects.remove(o, do_unlink=True)


# ---------------------------------------------------------------- 1. avatar
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.fps = 30

arm_t, avatar_objs, avatar_acts = import_fbx(job["avatar_fbx"])
arm_t.animation_data_clear()
for a in avatar_acts:
    bpy.data.actions.remove(a)
meshes = [o for o in avatar_objs if o.type == "MESH"]
delete_objects([o for o in avatar_objs if o.type == "EMPTY"])  # "Bip01 Footsteps"
for m in meshes:
    m.animation_data_clear()
bpy.context.view_layer.update()

M_t = arm_t.matrix_world.copy()
M_t_inv = M_t.inverted()
order_t = hierarchy_order(arm_t)
bones_t = arm_t.data.bones
rest_rel = {}
for n in order_t:
    b = bones_t[n]
    rest_rel[n] = (b.parent.matrix_local.inverted() @ b.matrix_local) if b.parent else b.matrix_local.copy()
ROOT = order_t[0]
# Face rig (eyes, jaw, lips, brows...): everything under the head. Body mocap only adds noise
# there and we don't animate faces yet, so these stay at rest (saves ~40% animation data).
FACE_BONES = set()
for _b in bones_t["Bip01 Head"].children_recursive:
    FACE_BONES.add(_b.name)
leg_t = leg_length(arm_t)
log("avatar", os.path.basename(job["avatar_fbx"]), "bones", len(order_t), "root", ROOT,
    "meshes", [(m.name, len(m.data.polygons)) for m in meshes])

for pb in arm_t.pose.bones:
    pb.rotation_mode = "QUATERNION"

# optional: remove parts of the outfit, e.g. the surgeon's cap+mask ("protection")
import bmesh  # noqa: E402
for m in meshes:
    hide = [i for i, mt in enumerate(m.data.materials)
            if mt and any(mt.name.endswith("_" + h) for h in job.get("hide_materials", []))]
    if hide:
        bm = bmesh.new()
        bm.from_mesh(m.data)
        faces = [f for f in bm.faces if f.material_index in hide]
        bmesh.ops.delete(bm, geom=faces, context="FACES")
        bm.to_mesh(m.data)
        bm.free()
        for i in sorted(hide, reverse=True):
            log(f"hid material {m.data.materials[i].name} ({len(faces)} faces removed)")
            m.data.materials.pop(index=i)

# ---------------------------------------------------------------- 2. clips
actions = []
clip_bases0 = {}       # clip -> first-frame bases (for synthetic clips)
clip_modes = job.get("clip_modes", {})
# clip_align: {clip: [other_clip, "first"|"last"]} rigidly moves/turns a clip about the vertical
# so its first pelvis pose equals another clip's first/last one (sit_idle starts where sit_down
# ends, stand_up starts where sit_idle sits). Then a whole sit routine plays under one fixed root.
clip_align = job.get("clip_align", {})
clip_poses = {}
# new keys LINEAR -> exported as glTF LINEAR (Bezier would export as CUBICSPLINE = 3x data)
bpy.context.preferences.edit.keyframe_new_interpolation_type = "LINEAR"
for clip_name, clip_path in job["clips"].items():
    arm_a, anim_objs, anim_acts = import_fbx(clip_path)
    act_a = arm_a.animation_data.action
    f0, f1 = (int(round(x)) for x in act_a.frame_range)
    names_a = {b.name for b in arm_a.data.bones}
    scale = leg_t / leg_length(arm_a)

    # sample animation (world space -> avatar armature space)
    frames = list(range(f0, f1 + 1))
    max_f = job.get("clip_max_frames", {}).get(clip_name)
    trimmed = bool(max_f and len(frames) > max_f)
    if trimmed:
        frames = frames[:max_f]
    X = []  # per frame: {bone: matrix in target armature space}
    for f in frames:
        scene.frame_set(f)
        W = arm_a.matrix_world
        X.append({n: M_t_inv @ W @ arm_a.pose.bones[n].matrix for n in names_a})

    # Root handling:
    #  inplace  (walks, idles): remove linear horizontal drift, centre on the clip's mean
    #  absolute (sit down / stand up / seated idles): keep the real root path relative to the
    #           world origin, so chained clips line up (sit_down ends where sit_idle sits)
    mode = clip_modes.get(clip_name, "inplace")
    p_first = X[0][ROOT].translation.copy()
    p_last = X[-1][ROOT].translation.copy()
    up_local = (M_t_inv.to_3x3() @ Vector((0, 0, 1))).normalized()

    def horiz(v):
        return v - up_local * v.dot(up_local)

    drift_h = horiz(p_last - p_first) if mode == "inplace" else Vector((0, 0, 0))
    log(f"clip {clip_name} [{mode}]: frames {f0}-{f1} ({len(frames)}), leg scale {scale:.3f}, "
        f"root drift removed {drift_h.length/100:.3f} m")

    act = bpy.data.actions.new(clip_name)
    act.use_fake_user = True
    arm_t.animation_data_create()
    arm_t.animation_data.action = act

    origin = M_t_inv @ Vector((0, 0, 0))        # world origin (floor) in armature space
    ground_h = origin.dot(up_local)
    origin_h = horiz(origin)
    n_f = len(frames)
    root_pos = [X[i][ROOT].translation - drift_h * (i / max(1, n_f - 1)) for i in range(n_f)]
    rest_h = horiz(bones_t[ROOT].matrix_local.translation)
    if mode == "inplace":
        mean_h = sum((horiz(p) for p in root_pos), Vector()) / n_f
        place_h = lambda p: rest_h + (horiz(p) - mean_h) * scale
    else:
        place_h = lambda p: origin_h + (horiz(p) - origin_h) * scale

    # Root pose summary (pelvis position + facing) at first/last frame, in avatar-armature
    # space; converted to glTF/three.js metres + facing angle at report time (glpose()).
    G_rot, G_t = Matrix.Identity(3), Vector((0, 0, 0))

    def pose_of(i):
        p = root_pos[i]
        pos = place_h(p) - origin_h                      # horizontal, armature units (cm)
        left = horiz(X[i]["Bip01 L Thigh"].translation - X[i]["Bip01 R Thigh"].translation)
        return (G_rot @ pos + G_t, G_rot @ left)

    al = clip_align.get(clip_name)
    if al and al[0] in clip_poses:
        pos0, left0 = pose_of(0)
        posT, leftT = clip_poses[al[0]][0 if al[1] == "first" else 1]
        a0, aT = left0.normalized(), leftT.normalized()
        theta = math.atan2(up_local.dot(a0.cross(aT)), a0.dot(aT))
        G_rot = Matrix.Rotation(theta, 3, up_local)
        G_t = posT - G_rot @ pos0
        log(f"  aligned {clip_name} to {al[1]} frame of {al[0]}: "
            f"turn {math.degrees(theta):.1f} deg, move {G_t.length/100:.3f} m")

    rm_first, rm_last = pose_of(0), pose_of(n_f - 1)
    clip_poses[clip_name] = (rm_first, rm_last)
    # 1) compute every bone's pose basis per frame
    BLEND = 20                                   # frames blended into frame 0 when trimmed
    keyed = [n for n in order_t if n in names_a and n not in FACE_BONES]
    bases = []
    for i, f in enumerate(frames):
        Xi = X[i]
        fb = {}
        for n in keyed:
            if n == ROOT:
                p = root_pos[i]
                v = (p.dot(up_local) - ground_h) * scale + ground_h
                pos = place_h(p) + up_local * v
                pos = origin_h + G_rot @ (pos - origin_h) + G_t
                rot = G_rot @ Xi[n].to_quaternion().to_matrix()
                full = Matrix.Translation(pos) @ rot.to_4x4()
                basis = bones_t[n].matrix_local.inverted() @ full
            else:
                parent = bones_t[n].parent.name
                local = Xi[parent].inverted() @ Xi[n]
                rot = local.to_quaternion().normalized().to_matrix().to_4x4()
                want = Matrix.Translation(rest_rel[n].translation) @ rot
                basis = rest_rel[n].inverted() @ want
            fb[n] = (basis.to_translation(), basis.to_quaternion())
        bases.append(fb)
    # 2) trimmed loops: ease the last frames back into frame 0 so the loop is seamless
    if trimmed:
        for k in range(BLEND):
            i = len(bases) - BLEND + k
            w = (k + 1) / (BLEND + 1)
            w = w * w * (3 - 2 * w)
            for n, (loc, q) in bases[i].items():
                loc0, q0 = bases[0][n]
                bases[i][n] = (loc.lerp(loc0, w), q.slerp(q0, w))
        log(f"  trimmed {clip_name} to {len(frames)} frames with a {BLEND}-frame loop blend")
    clip_bases0[clip_name] = bases[0]
    # 3) keyframe
    for n in order_t:
        arm_t.pose.bones[n].matrix_basis = Matrix.Identity(4)   # face bones stay at rest
    for i, fb in enumerate(bases):
        for n, (loc, q) in fb.items():
            pb = arm_t.pose.bones[n]
            pb.rotation_quaternion = q
            pb.keyframe_insert("rotation_quaternion", frame=i, group=n)
            if n == ROOT:
                pb.location = loc
                pb.keyframe_insert("location", frame=i, group=n)
    # quaternion continuity is handled by the exporter's sampling; frames start at 1
    dur = (len(frames) - 1) / scene.render.fps
    speed = (drift_h.length / 100.0) * scale / dur  # metres per second, avatar-scaled
    rootinfo = {"mode": mode, "first": rm_first, "last": rm_last}
    n_keys = 0
    for layer in act.layers:              # Blender 4.4+ layered actions
        for strip in layer.strips:
            for cb in strip.channelbags:
                for fc in cb.fcurves:
                    for kp in fc.keyframe_points:
                        kp.interpolation = "LINEAR"
                        n_keys += 1
    actions.append((clip_name, act, len(frames), round(speed, 3), rootinfo))

    arm_t.animation_data.action = None
    delete_objects(anim_objs)
    for a in anim_acts:
        bpy.data.actions.remove(a)


# ---------------------------------------------------------------- 2b. synthetic clips (lying)
# Rocketbox has no lying-down mocap. We generate it from real poses, chained to the chair clips:
#   sit_idle_chair[0] (sitting on the bed edge) -> long-sitting (knees straight, turned 90 deg,
#   moved back onto the mattress) -> supine (the standing idle pose laid flat, head on a pillow).
# lie_down_bed = that path, get_up_bed = reversed, lie_idle = supine + breathing.
# Geometry (metres) from job["lie"]: back = seat-to-lying pelvis shift, height = pelvis height.
def fk(basis):
    F = {}
    for n in order_t:
        loc, q = basis.get(n, (Vector((0, 0, 0)), Quaternion()))
        B = Matrix.Translation(loc) @ q.to_matrix().to_4x4()
        F[n] = (bones_t[n].matrix_local @ B) if n == ROOT else (F[bones_t[n].parent.name] @ rest_rel[n] @ B)
    return F


def unfk(F):
    out = {}
    for n in order_t:
        if n in FACE_BONES:
            continue
        if n == ROOT:
            B = bones_t[n].matrix_local.inverted() @ F[n]
        else:
            B = rest_rel[n].inverted() @ F[bones_t[n].parent.name].inverted() @ F[n]
        out[n] = (B.to_translation(), B.to_quaternion().normalized())
    return out


def subtree(n):
    out = [n]
    for c in bones_t[n].children:
        out += subtree(c.name)
    return out


def transform(F, M, names=None):
    for n in (names or order_t):
        F[n] = M @ F[n]


def about(pivot, R3):
    return Matrix.Translation(pivot) @ R3.to_4x4() @ Matrix.Translation(-pivot)


def key_action(name, seq):
    act = bpy.data.actions.new(name)
    act.use_fake_user = True
    arm_t.animation_data_create()
    arm_t.animation_data.action = act
    for n in order_t:
        arm_t.pose.bones[n].matrix_basis = Matrix.Identity(4)
    for i, fb in enumerate(seq):
        for n, (loc, q) in fb.items():
            pb = arm_t.pose.bones[n]
            pb.rotation_quaternion = q
            pb.keyframe_insert("rotation_quaternion", frame=i, group=n)
            if n == ROOT:
                pb.location = loc
                pb.keyframe_insert("location", frame=i, group=n)
    for layer in act.layers:
        for strip in layer.strips:
            for cb in strip.channelbags:
                for fc in cb.fcurves:
                    for kp in fc.keyframe_points:
                        kp.interpolation = "LINEAR"
    arm_t.animation_data.action = None
    return act


def blend(a, b, w):
    out = {}
    for n, (la, qa) in a.items():
        lb, qb = b[n]
        if qa.dot(qb) < 0:
            qb = -qb
        out[n] = (la.lerp(lb, w), qa.slerp(qb, w))
    return out


synth = job.get("synthetic", {})
if synth and "sit_idle_chair" in clip_bases0 and "idle" in clip_bases0:
    lp = job.get("lie", {})
    up = M_t_inv.to_3x3() @ Vector((0, 0, 1))
    U = up.length                                   # armature units per metre
    up = up.normalized()
    origin = M_t_inv @ Vector((0, 0, 0))
    ground = origin.dot(up)
    hz = lambda v: v - up * v.dot(up)
    leftv = lambda F: hz(F["Bip01 L Thigh"].translation - F["Bip01 R Thigh"].translation).normalized()

    F_sit = fk(clip_bases0["sit_idle_chair"])
    Ps = F_sit[ROOT].translation.copy()
    left_s = leftv(F_sit)
    fwd_s = left_s.cross(up).normalized()
    back = lp.get("back", 0.33) * U
    # 1) legs lifted: knees straightened and each leg raised at the hip until it is level
    #    (pointing a little down), so the legs clear the mattress when they swing onto it
    F_lift = {k: v.copy() for k, v in F_sit.items()}
    for S in ("L", "R"):
        hip, knee, foot = (F_lift[f"Bip01 {S} {b}"].translation.copy() for b in ("Thigh", "Calf", "Foot"))
        q = (foot - knee).normalized().rotation_difference((knee - hip).normalized())
        q = Quaternion().slerp(q, 0.92)
        transform(F_lift, about(knee, q.to_matrix()), subtree(f"Bip01 {S} Calf"))
        foot = F_lift[f"Bip01 {S} Foot"].translation.copy()
        d = foot - hip
        level = (hz(d).normalized() * math.cos(lp.get("legTilt", 0.07)) - up * math.sin(lp.get("legTilt", 0.07))).normalized()
        q2 = d.normalized().rotation_difference(level)
        transform(F_lift, about(hip, q2.to_matrix()), subtree(f"Bip01 {S} Thigh"))
    # 2) long sitting on the bed: turned +90 deg (legs to the sitter's left) and moved back
    F_mid = {k: v.copy() for k, v in F_lift.items()}
    transform(F_mid, Matrix.Translation(-fwd_s * back) @ about(Ps, Matrix.Rotation(math.pi / 2, 3, up)))
    # supine: the standing idle laid flat; pelvis `back` behind the seat, at `height` above floor
    F_idle = fk(clip_bases0["idle"])
    Pi = F_idle[ROOT].translation.copy()
    left_i = leftv(F_idle)
    fwd_i = left_i.cross(up).normalized()
    fwd_t, up_t = up.copy(), -left_s
    left_t = up_t.cross(fwd_t).normalized()
    Bt = Matrix((fwd_t, left_t, up_t)).transposed()
    Bi = Matrix((fwd_i, left_i, up))
    R = Bt @ Bi
    Pl = hz(Ps) - fwd_s * back + up * (ground + lp.get("height", 0.6) * U)
    F_lie = {k: v.copy() for k, v in F_idle.items()}
    transform(F_lie, Matrix.Translation(Pl) @ R.to_4x4() @ Matrix.Translation(-Pi))
    neck = F_lie["Bip01 Neck"].translation.copy()
    transform(F_lie, about(neck, Matrix.Rotation(lp.get("headLift", 0.22), 3, left_t)), subtree("Bip01 Neck"))
    # arms a little out from the body so they rest beside it, not on the hips
    for S, sgn in (("L", 1), ("R", -1)):
        sh = F_lie[f"Bip01 {S} UpperArm"].translation.copy()
        transform(F_lie, about(sh, Matrix.Rotation(sgn * 0.12, 3, fwd_t)), subtree(f"Bip01 {S} UpperArm"))
        # ...and raised a little toward the ceiling so the hands rest ON the mattress
        transform(F_lie, about(sh, Matrix.Rotation(-lp.get("armLift", 0.1), 3, left_t)), subtree(f"Bip01 {S} UpperArm"))

    B_sit, B_lift, B_mid, B_lie = unfk(F_sit), unfk(F_lift), unfk(F_mid), unfk(F_lie)
    ease = lambda t: t * t * (3 - 2 * t)
    keys = [(0, B_sit), (32, B_lift), (70, B_mid), (125, B_lie)]
    down = []
    for (a, A), (b, B) in zip(keys, keys[1:]):
        down += [blend(A, B, ease((i - a) / (b - a))) for i in range(a, b)]
    down.append(B_lie)
    # breathing: chest rises (upper body tilts a touch toward the ceiling) every 4 s
    breath = []
    for i in range(120):
        F = {k: v.copy() for k, v in F_lie.items()}
        a = 0.012 * (0.5 - 0.5 * math.cos(2 * math.pi * i / 120))
        sp = F["Bip01 Spine1"].translation.copy()
        transform(F, about(sp, Matrix.Rotation(a, 3, left_t)), subtree("Bip01 Spine1"))
        breath.append(unfk(F))

    def rpose(F):
        return (hz(F[ROOT].translation) - hz(origin), hz(F["Bip01 L Thigh"].translation - F["Bip01 R Thigh"].translation))

    made = {"lie_down": down, "get_up": list(reversed(down)), "lie_idle": breath}
    ends = {"lie_down": (F_sit, F_lie), "get_up": (F_lie, F_sit), "lie_idle": (F_lie, F_lie)}
    for clip_name, kind in synth.items():
        if kind not in made:
            log(f"unknown synthetic clip {kind}")
            continue
        act = key_action(clip_name, made[kind])
        a, b = ends[kind]
        actions.append((clip_name, act, len(made[kind]), 0.0, {"mode": "absolute", "first": rpose(a), "last": rpose(b)}))
        log(f"synthetic clip {clip_name} ({kind}): {len(made[kind])} frames")

# Pose back to rest for export
for pb in arm_t.pose.bones:
    pb.matrix_basis = Matrix.Identity(4)

# ---------------------------------------------------------------- 3. materials
TEX = job["textures_dir"]
CACHE = job["cache_dir"]
SIZE = int(job["tex_size"])
os.makedirs(CACHE, exist_ok=True)


def find_tex(mat_name, kind):
    p = os.path.join(TEX, f"{mat_name}_{kind}.tga")
    if os.path.exists(p):
        return p
    # some avatars use variants, e.g. f154_body_color_blue.tga / sm002_body_color_acu.tga
    import glob
    hits = sorted(glob.glob(os.path.join(TEX, f"{mat_name}_{kind}_*.tga")))
    if hits:
        log(f"  {mat_name}: using variant texture {os.path.basename(hits[0])}")
        return hits[0]
    return None


def load_scaled(path, colorspace):
    img = bpy.data.images.load(path, check_existing=False)
    img.colorspace_settings.name = colorspace
    if img.size[0] > SIZE:  # only ever downscale
        img.scale(SIZE, int(SIZE * img.size[1] / img.size[0]))
    return img


def save_as(img, path, fmt):
    img.filepath_raw = path
    img.file_format = fmt
    try:
        img.save(quality=90)
    except TypeError:  # older Blender without the quality argument
        img.save()
    img.filepath = path
    return img


def px(img):
    a = np.empty(img.size[0] * img.size[1] * 4, dtype=np.float32)
    img.pixels.foreach_get(a)
    return a.reshape(-1, 4)


def make_rough_from_spec(spec_path, out_path):
    spec = load_scaled(spec_path, "Non-Color")
    s = px(spec)[:, :3].mean(axis=1)
    # Rocketbox specular maps are dark (0-0.4). Bright spec -> smoother surface.
    lo, hi = np.percentile(s, 2), np.percentile(s, 98)
    sn = np.clip((s - lo) / max(1e-4, hi - lo), 0, 1)
    rough = 0.92 - 0.45 * sn
    out = np.zeros((s.size, 4), dtype=np.float32)
    out[:, 1] = rough   # glTF: G = roughness
    out[:, 2] = 0.0     # B = metallic
    out[:, 3] = 1.0
    img = bpy.data.images.new(os.path.basename(out_path), spec.size[0], spec.size[1], alpha=False)
    img.colorspace_settings.name = "Non-Color"
    img.pixels.foreach_set(out.ravel())
    save_as(img, out_path, "JPEG")
    bpy.data.images.remove(spec)
    log(f"  roughness from spec {os.path.basename(spec_path)}: spec p2={lo:.3f} p98={hi:.3f}")
    return img


def flip_green(img):
    a = px(img)
    a[:, 1] = 1.0 - a[:, 1]
    img.pixels.foreach_set(a.ravel())


def _hex(c):
    c = c.lstrip("#")
    return np.array([int(c[i:i + 2], 16) / 255 for i in (0, 2, 4)], dtype=np.float32)


def recolor(img, rc):
    """Re-dye light, unsaturated cloth (e.g. white uniform) to rc["color"], keeping folds.
    rc: {material, color "#rrggbb", maxSat 0.15, minValue 0.5, refLum 0.8,
         exclude: [[u0, v0, u1, v1], ...] in image coords, top-left origin, 0..1}"""
    w, h = img.size
    a = px(img)
    rgb = a[:, :3]
    mx, mn = rgb.max(1), rgb.min(1)
    sat = (mx - mn) / np.maximum(mx, 1e-3)
    lum = rgb.mean(1)
    smooth = lambda e0, e1, x: np.clip((x - e0) / (e1 - e0), 0, 1)
    if rc.get("mode") == "grey":
        # hair: darker than skin and not red (lips / inner mouth) -> silver grey, strands kept
        m = smooth(0.54, 0.42, lum) * smooth(0.22, 0.12, rgb[:, 0] - rgb[:, 2] - 0.15)
        ys, xs = np.divmod(np.arange(w * h), w)
        u, v = xs / w, 1.0 - ys / h
        for u0, v0, u1, v1 in rc.get("exclude", []):
            m[(u >= u0) & (u <= u1) & (v >= v0) & (v <= v1)] = 0
        tint = _hex(rc.get("color", "#aca79f"))
        new = np.clip(tint[None, :] * (0.42 + 1.2 * lum[:, None]), 0, 1)
        rgb[:] = rgb * (1 - m[:, None]) + new * m[:, None]
        img.pixels.foreach_set(a.ravel())
        log(f"  recolor {img.name}: grey hair on {float((m > 0.5).mean()) * 100:.0f}% of pixels")
        return
    if rc.get("mode") == "green":
        # saturated green cloth (e.g. surgical scrubs): green clearly above red and blue
        g_dom = rgb[:, 1] - np.maximum(rgb[:, 0], rgb[:, 2])
        m = smooth(0.04, 0.10, g_dom)
    else:
        # light, unsaturated cloth (white uniforms)
        m = smooth(rc.get("maxSat", 0.15), rc.get("maxSat", 0.15) * 0.6, sat) * \
            smooth(rc.get("minValue", 0.5) - 0.1, rc.get("minValue", 0.5), mx)
    ys, xs = np.divmod(np.arange(w * h), w)
    u = xs / w
    v = 1.0 - ys / h          # Blender rows start at the bottom
    for u0, v0, u1, v1 in rc.get("exclude", []):
        m[(u >= u0) & (u <= u1) & (v >= v0) & (v <= v1)] = 0
    target = _hex(rc["color"])
    shade = np.clip(lum / rc.get("refLum", 0.8), 0, 1.3)[:, None]
    new = np.clip(target[None, :] * shade, 0, 1)
    rgb[:] = rgb * (1 - m[:, None]) + new * m[:, None]
    img.pixels.foreach_set(a.ravel())
    log(f"  recolor {img.name}: {rc['color']} on {float((m > 0.5).mean()) * 100:.0f}% of pixels")


def build_material(mat):
    name = mat.name
    color_p = find_tex(name, "color")
    normal_p = find_tex(name, "normal")
    spec_p = find_tex(name, "specular")
    is_opacity = "opacity" in name
    has_alpha = is_opacity
    if not color_p:
        # e.g. glasses: Rocketbox ships "<mat>_opacity_color" (frame colour + see-through lenses)
        color_p = find_tex(name, "opacity_color")
        has_alpha = bool(color_p)
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    bsdf.inputs["Metallic"].default_value = 0.0
    bsdf.inputs["Roughness"].default_value = 0.8
    bsdf.inputs["Specular IOR Level"].default_value = 0.5

    if color_p:
        img = load_scaled(color_p, "sRGB")
        for rc in job.get("recolor", []):
            if name.endswith("_" + rc["material"]):
                recolor(img, rc)
        ext = "PNG" if has_alpha else "JPEG"
        save_as(img, os.path.join(CACHE, f"{name}_color.{ext.lower().replace('jpeg','jpg')}"), ext)
        tn = nt.nodes.new("ShaderNodeTexImage")
        tn.image = img
        nt.links.new(tn.outputs["Color"], bsdf.inputs["Base Color"])
        if has_alpha:
            nt.links.new(tn.outputs["Alpha"], bsdf.inputs["Alpha"])
        if is_opacity:
            bsdf.inputs["Roughness"].default_value = 0.9
            bsdf.inputs["Specular IOR Level"].default_value = 0.2
    if normal_p and not is_opacity:
        img = load_scaled(normal_p, "Non-Color")
        if job.get("flip_normal_green"):
            flip_green(img)
        save_as(img, os.path.join(CACHE, f"{name}_normal.jpg"), "JPEG")
        tn = nt.nodes.new("ShaderNodeTexImage")
        tn.image = img
        nm = nt.nodes.new("ShaderNodeNormalMap")
        nt.links.new(tn.outputs["Color"], nm.inputs["Color"])
        nt.links.new(nm.outputs["Normal"], bsdf.inputs["Normal"])
    if spec_p and not is_opacity:
        img = make_rough_from_spec(spec_p, os.path.join(CACHE, f"{name}_rough.jpg"))
        tn = nt.nodes.new("ShaderNodeTexImage")
        tn.image = img
        sep = nt.nodes.new("ShaderNodeSeparateColor")
        nt.links.new(tn.outputs["Color"], sep.inputs["Color"])
        nt.links.new(sep.outputs["Green"], bsdf.inputs["Roughness"])
    log(f"  material {name}: color={bool(color_p)} normal={bool(normal_p)} spec={bool(spec_p)} alpha={has_alpha}")


for m in meshes:
    for mat in m.data.materials:
        if mat and not mat.get("_built"):
            build_material(mat)
            mat["_built"] = True

# ---------------------------------------------------------------- 4. normalise
bpy.context.view_layer.update()
# facing: toes in front of feet -> forward vector (world)
mw = arm_t.matrix_world
foot = mw @ bones_t["Bip01 L Foot"].head_local
toe = mw @ bones_t["Bip01 L Toe0"].head_local
fwd = Vector((toe.x - foot.x, toe.y - foot.y, 0)).normalized()
# glTF +Z (three.js forward) == Blender -Y
target = Vector((0, -1, 0))
yaw = math.atan2(target.y, target.x) - math.atan2(fwd.y, fwd.x)
yaw = round(yaw / (math.pi / 2)) * (math.pi / 2)  # Biped rigs are axis aligned
R = Matrix.Rotation(yaw, 4, "Z")
arm_t.matrix_world = R @ arm_t.matrix_world
bpy.context.view_layer.update()
# feet on the floor (rest pose)
zs = []
for m in meshes:
    zs += [(m.matrix_world @ v.co).z for v in m.data.vertices]
min_z = min(zs)
arm_t.matrix_world = Matrix.Translation((0, 0, -min_z)) @ arm_t.matrix_world
height = max(zs) - min_z
log(f"facing fix yaw={math.degrees(yaw):.0f} deg, floor offset {-min_z:.3f} m, height {height:.3f} m")

# ---------------------------------------------------------------- 5. export
for name, act, n, _, _r in actions:
    act.name = name  # keep exact standard names
arm_t.animation_data.action = actions[0][1] if actions else None
out = job["out_glb"]
os.makedirs(os.path.dirname(out), exist_ok=True)
bpy.ops.export_scene.gltf(
    filepath=out,
    export_format="GLB",
    export_yup=True,
    export_animations=True,
    export_animation_mode="ACTIONS",
    export_force_sampling=True,    # bake; optimiser then drops constant (unkeyed) channels
    export_optimize_animation_size=True,
    export_anim_slide_to_zero=True,
    export_skins=True,
    export_image_format="AUTO",
    export_jpeg_quality=88,
    export_extras=False,
)
log(f"wrote {out} ({os.path.getsize(out)/1e6:.2f} MB)")

def glpose(pose):
    """armature-space (pos, left-hip vector) -> {x, z, facing} in the exported glTF frame.
    facing = three.js rotation.y that turns +Z onto the body's forward direction."""
    pos, left = pose
    R3 = arm_t.matrix_world.to_3x3()                # includes the facing fix + 0.01 scale
    pw, lw = R3 @ pos, R3 @ left
    gx, gz = pw.x, -pw.y                            # Blender (x, y) -> glTF (x, z)
    lx, lz = lw.x, -lw.y
    fx, fz = -lz, lx                                # forward = left rotated -90 deg
    return {"x": round(gx, 3), "z": round(gz, 3), "facing": round(math.atan2(fx, fz), 3)}


def glroot(ri):
    return {"start": glpose(ri["first"]), "end": glpose(ri["last"])}


report = {
    "id": job["id"], "tex_size": SIZE, "height_m": round(height, 3),
    "clips": {n: {"frames": k, "seconds": round((k - 1) / 30, 3), "speed_mps": sp,
                  **({"root": glroot(ri)} if ri["mode"] != "inplace" else {})}
              for n, _, k, sp, ri in actions},
    "log": LOG,
}
with open(job["report"], "w") as f:
    json.dump(report, f, indent=2)
