// Shared three.js stage: renderer, camera, orbit controls, PBR lighting, resize, tick loop.
// Every prototype starts with createStage() so lighting/colour management stay identical
// between prototypes (otherwise "looks more realistic" comparisons are meaningless).
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

export function createStage(container, opts = {}) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: !!opts.screenshots });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = opts.exposure ?? 1.0;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(opts.background ?? 0xdfe5ea);

  // Image-based light gives skin/cloth believable soft reflections.
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environment = envTex;
  scene.environmentIntensity = opts.envIntensity ?? 0.6;

  const camera = new THREE.PerspectiveCamera(opts.fov ?? 35, 1, 0.05, 200);
  camera.position.set(...(opts.cameraPos ?? [2.2, 1.6, 3.4]));
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.set(...(opts.target ?? [0, 1.0, 0]));
  controls.enableDamping = true;
  controls.maxPolarAngle = Math.PI * 0.495;
  controls.update();

  const hemi = new THREE.HemisphereLight(0xf4f7ff, 0x8a8f96, opts.hemiIntensity ?? 0.9);
  scene.add(hemi);
  const key = new THREE.DirectionalLight(0xfff6ea, opts.keyIntensity ?? 2.2);
  key.position.set(3, 6, 4);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.camera.near = 0.5;
  key.shadow.camera.far = 30;
  const s = opts.shadowExtent ?? 4;
  Object.assign(key.shadow.camera, { left: -s, right: s, top: s, bottom: -s });
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 0.02;
  scene.add(key, key.target);

  const clock = new THREE.Clock();
  const tickers = new Set();
  function resize() {
    const w = container.clientWidth, h = container.clientHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / Math.max(1, h);
    camera.updateProjectionMatrix();
  }
  new ResizeObserver(resize).observe(container);
  resize();

  renderer.setAnimationLoop(() => {
    const dt = Math.min(clock.getDelta(), 0.1);
    for (const fn of tickers) fn(dt);
    controls.update();
    renderer.render(scene, camera);
  });

  return {
    THREE, renderer, scene, camera, controls, hemi, key, envTex,
    onTick(fn) { tickers.add(fn); return () => tickers.delete(fn); },
  };
}

// Plain studio floor (prototype 01). Hospital set dressing lives in hospital.js.
export function addStudioFloor(scene, size = 12) {
  const geo = new THREE.CircleGeometry(size, 64);
  const mat = new THREE.MeshStandardMaterial({ color: 0xcfd6dc, roughness: 0.85 });
  const floor = new THREE.Mesh(geo, mat);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);
  const grid = new THREE.GridHelper(size * 2, size * 2, 0xb5bec6, 0xc4ccd3);
  grid.position.y = 0.001;
  scene.add(grid);
  return floor;
}
