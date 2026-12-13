// Small hand-held props built from primitives (no extra downloads).
// Convention (see Character.attachHandProp): X = along the fingers (hand grips the -X edge),
// Y = across the hand, +Z = face toward the eyes.
import * as THREE from 'three';

export function makeClipboard() {
  const g = new THREE.Group();
  g.name = 'prop_clipboard';
  const board = new THREE.Mesh(new THREE.BoxGeometry(0.23, 0.31, 0.006),
    new THREE.MeshStandardMaterial({ color: 0x8a6a45, roughness: 0.55 }));
  const paper = new THREE.Mesh(new THREE.BoxGeometry(0.205, 0.27, 0.002),
    new THREE.MeshStandardMaterial({ color: 0xf7f7f2, roughness: 0.9 }));
  paper.position.set(0, -0.012, 0.004);
  // a few "lines of text" so it reads as a chart
  const ink = new THREE.MeshBasicMaterial({ color: 0x9aa4ad });
  for (let i = 0; i < 7; i++) {
    const l = new THREE.Mesh(new THREE.PlaneGeometry(i % 3 === 0 ? 0.12 : 0.16, 0.006), ink);
    l.position.set(-0.01, 0.08 - i * 0.03, 0.0052);
    g.add(l);
  }
  const clip = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.03, 0.012),
    new THREE.MeshStandardMaterial({ color: 0xb8bcc0, metalness: 0.9, roughness: 0.3 }));
  clip.position.set(0, 0.145, 0.006);
  for (const m of [board, paper, clip]) { m.castShadow = true; g.add(m); }
  return g;
}

// Surgical bouffant cap: a slightly flattened dome that sits over the crown and back of the head.
// Built in the head frame of Character.attachHeadProp (Y up, Z forward, origin between the eyes).
export function makeSurgicalCap(color = 0x7db9a6) {
  const g = new THREE.Group();
  g.name = 'prop_surgical_cap';
  const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.95, side: THREE.DoubleSide });
  const dome = new THREE.Mesh(new THREE.SphereGeometry(0.096, 40, 20, 0, Math.PI * 2, 0, Math.PI * 0.58), mat);
  dome.scale.set(0.98, 0.84, 1.36);
  dome.position.set(0, 0.0, -0.095);  // skull centre sits well behind the eyes
  // tilt so the front edge sits on the forehead and the back drops over the nape
  dome.rotation.x = -0.22;
  dome.castShadow = true;
  g.add(dome);
  return g;
}

// Placement knobs, tuned by eye in prototype 01 (metres in the attach frame).
export const PROP_TUNING = {
  clipboard: [0.08, 0, 0.012],      // along fingers, across hand, toward eyes
  surgical_cap: [0, 0.045, 0.0],    // across, up, forward from between the eyes
};

/**
 * Give a character its standard props:
 *  - a clipboard in the right hand while `check_chart` plays (every character that has the clip)
 *  - anything listed in its catalog entry `props` (e.g. "surgical_cap"), always worn
 */
export function equipProps(ch) {
  if (ch.actions.check_chart) {
    ch.attachHandProp(makeClipboard(), { side: 'R', clip: 'check_chart', time: 6, offset: PROP_TUNING.clipboard });
  }
  for (const p of ch.entry.props ?? []) {
    if (p === 'surgical_cap') ch.attachHeadProp(makeSurgicalCap(), { offset: PROP_TUNING.surgical_cap });
  }
}
