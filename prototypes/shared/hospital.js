// Minimal hospital corridor set for walking tests. Cut-away near wall so the camera
// can look in from the south side. Units: metres. Corridor runs along X.
//   north wall z = -1.6 (full height, patient-room doors)
//   south wall z = +1.6 (0.3 m cut-away kick wall)
//   nurse-station alcove in the north wall at x 2..6
import * as THREE from 'three';

function floorTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const g = c.getContext('2d');
  g.fillStyle = '#d9d6cf';
  g.fillRect(0, 0, 512, 512);
  // vinyl speckle
  for (let i = 0; i < 9000; i++) {
    const v = 180 + Math.random() * 60 | 0;
    g.fillStyle = `rgba(${v},${v - 4},${v - 10},0.35)`;
    g.fillRect(Math.random() * 512, Math.random() * 512, 1.5, 1.5);
  }
  // tile seams (texture = 2 x 2 tiles of 0.6 m)
  g.strokeStyle = 'rgba(120,115,105,0.35)';
  g.lineWidth = 2;
  g.strokeRect(0, 0, 256, 256);
  g.strokeRect(256, 0, 256, 256);
  g.strokeRect(0, 256, 256, 256);
  g.strokeRect(256, 256, 256, 256);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}

export function buildCorridor(scene) {
  const g = new THREE.Group();
  const L = 30, W = 3.2, H = 2.7;
  const wallMat = new THREE.MeshStandardMaterial({ color: 0xf1efe9, roughness: 0.9 });
  const accentMat = new THREE.MeshStandardMaterial({ color: 0x6fa8a3, roughness: 0.7 });
  const trimMat = new THREE.MeshStandardMaterial({ color: 0x9aa3a8, roughness: 0.5 });
  const doorMat = new THREE.MeshStandardMaterial({ color: 0xb9a27e, roughness: 0.6 });
  const counterMat = new THREE.MeshStandardMaterial({ color: 0xe9e6df, roughness: 0.4 });
  const box = (w, h, d, mat, x, y, z) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    m.castShadow = m.receiveShadow = true;
    g.add(m);
    return m;
  };

  // floor
  const ft = floorTexture();
  ft.repeat.set(L / 1.2, 14 / 1.2);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(L, 14),
    new THREE.MeshStandardMaterial({ map: ft, roughness: 0.55 }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.z = 2.5;
  floor.receiveShadow = true;
  g.add(floor);
  // wayfinding stripe
  const stripe = new THREE.Mesh(new THREE.PlaneGeometry(L, 0.08),
    new THREE.MeshStandardMaterial({ color: 0x4f8f8a, roughness: 0.6 }));
  stripe.rotation.x = -Math.PI / 2;
  stripe.position.set(0, 0.002, -1.2);
  g.add(stripe);

  // north wall: patient-room doors + a nurse-station alcove
  const openings = [
    { x: -9, w: 1.3, kind: 'room' }, { x: -4, w: 1.3, kind: 'room' },
    { x: 4, w: 4.0, kind: 'station' }, { x: 10, w: 1.3, kind: 'room' },
  ];
  const doorH = 2.15, NZ = -W / 2 - 0.075;
  let x0 = -L / 2;
  for (const o of [...openings, { x: L / 2, w: 0 }]) {
    const a = o.x - o.w / 2, b = o.x + o.w / 2;
    if (a > x0) box(a - x0, H, 0.15, wallMat, (a + x0) / 2, H / 2, NZ);
    if (b > a) box(b - a, H - doorH, 0.15, wallMat, (a + b) / 2, doorH + (H - doorH) / 2, NZ);
    x0 = b;
  }
  const roomFloor = new THREE.MeshStandardMaterial({ color: 0xcfd8d6, roughness: 0.8 });
  for (const o of openings) {
    const d = o.x, hw = o.w / 2;
    box(0.06, doorH, 0.2, trimMat, d - hw, doorH / 2, NZ);
    box(0.06, doorH, 0.2, trimMat, d + hw, doorH / 2, NZ);
    box(o.w + 0.12, 0.06, 0.2, trimMat, d, doorH, NZ);
    const depth = o.kind === 'room' ? 4 : 2.4, rw = o.kind === 'room' ? 4 : o.w + 0.3;
    const cz = -W / 2 - 0.15 - depth / 2;
    box(rw, 0.02, depth, roomFloor, d, 0.005, cz);
    box(rw, H, 0.12, wallMat, d, H / 2, cz - depth / 2);
    box(0.12, H, depth, wallMat, d - rw / 2, H / 2, cz);
    box(0.12, H, depth, wallMat, d + rw / 2, H / 2, cz);
    if (o.kind === 'room') {
      const leaf = box(o.w - 0.1, doorH - 0.05, 0.05, doorMat, 0, 0, 0);
      leaf.position.set(d - hw + 0.05, doorH / 2, -W / 2 - 0.15 - (o.w - 0.1) / 2);
      leaf.rotation.y = Math.PI / 2;
      box(1.0, 0.55, 2.1, new THREE.MeshStandardMaterial({ color: 0xf6f6f6, roughness: 0.7 }), d + 0.9, 0.35, cz - 0.3);
      box(0.3, 0.18, 0.02, accentMat, d + hw + 0.35, 1.6, -W / 2 + 0.01);
    } else {
      // nurse station: counter along the alcove back wall, monitors, chair
      box(o.w - 0.2, 1.0, 0.6, counterMat, d, 0.5, cz - depth / 2 + 0.36);
      box(o.w - 0.1, 0.04, 0.7, new THREE.MeshStandardMaterial({ color: 0x5d7f8f, roughness: 0.35 }), d, 1.02, cz - depth / 2 + 0.38);
      const scr = new THREE.MeshStandardMaterial({ color: 0x1f2428, roughness: 0.3 });
      for (const sx of [-1, 0.6]) {
        box(0.55, 0.34, 0.03, scr, d + sx, 1.32, cz - depth / 2 + 0.25);
        box(0.05, 0.12, 0.05, trimMat, d + sx, 1.1, cz - depth / 2 + 0.27);
      }
      const stoolMat = new THREE.MeshStandardMaterial({ color: 0x3a4a55, roughness: 0.6 });
      const seat = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.07, 24), stoolMat);
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.55, 12), trimMat);
      const base = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.25, 0.03, 24), trimMat);
      seat.position.set(d - 0.3, 0.6, cz + 0.1); pole.position.set(d - 0.3, 0.3, cz + 0.1); base.position.set(d - 0.3, 0.015, cz + 0.1);
      for (const m of [seat, pole, base]) { m.castShadow = m.receiveShadow = true; g.add(m); }
      box(o.w * 0.6, 0.22, 0.02, accentMat, d, 2.4, NZ + 0.09);
    }
  }
  // handrail + baseboard on the north wall (skip the station opening)
  for (const [a, b] of [[-L / 2, 2], [6, L / 2]]) {
    box(b - a, 0.05, 0.06, accentMat, (a + b) / 2, 0.9, -W / 2 + 0.05);
    box(b - a, 0.1, 0.02, trimMat, (a + b) / 2, 0.05, -W / 2 + 0.01);
  }
  // south side: low cut-away kick wall so the camera can see in
  box(L, 0.3, 0.15, wallMat, 0, 0.15, W / 2 + 0.075);
  scene.add(g);
  return g;
}

// The provider's demo round: walk the corridor, check a chart at the nurse station,
// look into a patient room, walk on. Dwell points use STANDARD clip names.
export const PROVIDER_ROUTE = [
  { x: -12, z: 0.2 },
  { x: -4.6, z: -0.2 },
  { x: -4.0, z: -1.15, dwell: 'look_around', dwellTime: 4.4, face: [-4.0, -4] },
  { x: -1.0, z: 0.1 },
  { x: 3.4, z: -0.9, dwell: 'check_chart', dwellTime: 9, face: [5.5, 3.0] },
  { x: 7.5, z: 0.3 },
  { x: 12, z: 0.0 },
  { x: 12.5, z: 0.9 },
  { x: 7, z: 0.9 },
  { x: -2, z: 0.6 },
  { x: -12.5, z: 0.9 },
  { x: -13, z: 0.0 },
];

// Named places where people stop. `face` = point they turn toward while stopped.
export const STATIONS = {
  room_w: { x: -9, z: -1.15, dwell: 'look_around', dwellTime: 4.4, face: [-9, -4] },
  room_m: { x: -4, z: -1.15, dwell: 'look_around', dwellTime: 4.4, face: [-4, -4] },
  room_e: { x: 10, z: -1.15, dwell: 'look_around', dwellTime: 4.4, face: [10, -4] },
  desk_a: { x: 2.9, z: -0.95, dwell: 'check_chart', dwellTime: 8, face: [1.5, 3] },
  desk_b: { x: 5.1, z: -0.95, dwell: 'check_chart', dwellTime: 8, face: [6.5, 3] },
};

/**
 * A loop round of the corridor: east along the north lane, west along the south lane.
 *   lane   -1..1  shifts both lanes sideways (keeps people from sharing one line)
 *   stops  [{ station: 'room_m', dir: 'e'|'w', dwellTime? }]
 *   phase  0..1   where on the loop the person starts
 */
export function makeRoundRoute({ lane = 0, stops = [], phase = 0 } = {}) {
  const zE = -0.2 + lane * 0.32, zW = 0.8 + lane * 0.3;
  const leg = (dir, x0, x1, z) => {
    const pts = [{ x: x0, z }];
    const mine = stops.filter(s => s.dir === dir).map(s => ({ ...STATIONS[s.station], ...(s.dwellTime ? { dwellTime: s.dwellTime } : {}) }))
      .sort((a, b) => (dir === 'e' ? a.x - b.x : b.x - a.x));
    const sgn = dir === 'e' ? 1 : -1;
    for (const st of mine) pts.push({ x: st.x - sgn * 0.9, z }, st, { x: st.x + sgn * 0.9, z });
    return pts;
  };
  const route = [
    ...leg('e', -12.5, 12.5, zE), { x: 12.6, z: zE }, { x: 13.1, z: (zE + zW) / 2 },
    ...leg('w', 12.6, -12.5, zW), { x: -12.6, z: zW }, { x: -13.1, z: (zE + zW) / 2 },
  ];
  const k = Math.floor(phase * route.length) % route.length;
  return route.slice(k).concat(route.slice(0, k));
}
