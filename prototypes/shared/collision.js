// Body-vs-furniture penetration check (a test tool, also usable live in prototypes).
// Uses the real skinned vertex positions (SkinnedMesh.getVertexPosition) against every furniture
// mesh marked userData.collider (boxes, see seating.js / transport.js). Padded surfaces people
// rest on (userData.support) may be sunk into: seat tops by `supportTol` (cushions compress,
// loose clothing hems drape), backrests by `backTol`; everything else counts from `tol`.
import * as THREE from 'three';

/** Collect collider meshes under one or more roots. */
export function collectColliders(...roots) {
  const out = [];
  for (const r of roots) r.traverse(o => {
    if (!o.isMesh || !o.userData.collider) return;
    const g = o.geometry.parameters ?? {};
    const face = o.userData.support === true ? 'y' : (o.userData.support || null);   // 'y' top, 'z' front
    if (o.userData.depthFn) out.push({ obj: o, name: o.userData.collider, support: !!face, fn: o.userData.depthFn });
    else if (g.width != null) out.push({ obj: o, name: o.userData.collider, support: !!face, face, half: new THREE.Vector3(g.width / 2, g.height / 2, g.depth / 2) });
  });
  return out;
}

function boneOf(m, i) {
  const si = m.geometry.attributes.skinIndex, sw = m.geometry.attributes.skinWeight;
  let best = 0;
  for (let k = 1; k < 4; k++) if (sw.getComponent(i, k) > sw.getComponent(i, best)) best = k;
  return m.skeleton.bones[si.getComponent(i, best)].name;
}
const _p = new THREE.Vector3(), _l = new THREE.Vector3(), _inv = new THREE.Matrix4();

/**
 * Probe for one character. sample() checks the current pose and keeps the worst result.
 *   new BodyProbe(ch, colliders, { stride: 3, tol: 0.01, supportTol: 0.03 })
 */
export class BodyProbe {
  constructor(ch, colliders, { stride = 3, tol = 0.01, supportTol = 0.05, backTol = 0.03 } = {}) {
    Object.assign(this, { ch, colliders, stride, tol, supportTol, backTol });
    this.meshes = [];
    ch.model.traverse(o => { if (o.isSkinnedMesh) this.meshes.push(o); });
    this.reset();
  }
  reset() { this.worst = { depth: 0, collider: null, at: null, frame: '', through: false }; this.hits = 0; this.samples = 0; this.points = []; }

  sample(label = '') {
    this.ch.root.updateMatrixWorld(true);
    const inv = this.colliders.map(c => { c.obj.updateWorldMatrix(true, false); return _inv.copy(c.obj.matrixWorld).invert().clone(); });
    // quick reject: body bounding sphere vs collider centres
    let frameWorst = 0;
    for (const m of this.meshes) {
      const pos = m.geometry.attributes.position;
      for (let i = 0; i < pos.count; i += this.stride) {
        m.getVertexPosition(i, _p).applyMatrix4(m.matrixWorld);
        for (let k = 0; k < this.colliders.length; k++) {
          const c = this.colliders[k];
          let d, thin = Infinity;
          if (c.fn) d = c.fn(_p);
          else {
            _l.copy(_p).applyMatrix4(inv[k]);
            const h = c.half;
            if (c.face) {
              // padded part: depth below its contact face (+y top or +z front), so sinking deep
              // into a thin cushion still reads as deep (the far face is ignored)
              if (Math.abs(_l.x) > h.x || Math.abs(_l.y) > h.y || Math.abs(_l.z) > h.z) continue;
              d = Math.min(h.x - Math.abs(_l.x), c.face === 'y' ? h.y - _l.y : h.y - Math.abs(_l.y), c.face === 'z' ? h.z - _l.z : h.z - Math.abs(_l.z));
            } else {
              d = Math.min(h.x - Math.abs(_l.x), h.y - Math.abs(_l.y), h.z - Math.abs(_l.z));
              thin = Math.min(h.x, h.y, h.z);
            }
          }
          if (d <= 0) continue;
          const allowed = c.face === 'y' ? this.supportTol : c.support ? this.backTol : this.tol;
          if (d <= allowed) continue;
          const over = d - allowed;
          this.hits++;
          if (this.keepPoints) this.points.push(_p.clone());
          if (over > frameWorst) frameWorst = over;
          // d close to the part's half-thickness = the vertex is in the middle of it (went through)
          const through = d > thin * 0.9;
          if (over > this.worst.depth || (through && !this.worst.through)) {
            if (!(this.worst.through && !through)) this.worst = { depth: over, collider: c.name, at: _p.toArray().map(v => +v.toFixed(2)), frame: label, through, bone: boneOf(m, i) };
          }
        }
      }
    }
    this.samples++;
    return frameWorst;
  }
}
