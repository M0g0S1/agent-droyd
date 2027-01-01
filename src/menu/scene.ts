// language: TypeScript, file: src/menu/scene.ts
// Main menu 3D scene — World at War battlefield treatment: a fog-blanketed ridge,
// silhouetted rifle-stakes with helmets receding into the mist, and Agent Droyd
// on the crest as a camera-facing 2D sprite. Full-bleed monochrome with the
// character card in full colour.

import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import droydUrl from '../../assets/images/droyd.webp';

export interface MenuSceneApi {
  setPointer(x: number, y: number): void;
  setMotionEnabled(on: boolean): void;
  setBloomEnabled(on: boolean): void;
  dispose(): void;
}

// Fetch + decode the Droyd sprite up front so the menu never draws an empty crest.
export function loadDroydSprite(): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.fetchPriority = 'high';
    img.onload = () => {
      const decoded = typeof img.decode === 'function' ? img.decode() : Promise.resolve();
      decoded.then(
        () => resolve(img),
        () => resolve(img), // already loaded; decode failure is non-fatal
      );
    };
    img.onerror = () => reject(new Error('Droyd sprite failed to load'));
    img.src = droydUrl;
  });
}

/* --------------------------------------------------------------------------
   Deterministic noise (sky + terrain)
   -------------------------------------------------------------------------- */

function hash2(ix: number, iy: number, seed: number): number {
  let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  n = n ^ (n >>> 16);
  return (n >>> 0) / 4294967295;
}

function vnoise(x: number, y: number, seed = 0): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy, seed);
  const b = hash2(ix + 1, iy, seed);
  const c = hash2(ix, iy + 1, seed);
  const d = hash2(ix + 1, iy + 1, seed);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function fbm(x: number, y: number, oct = 4, seed = 0): number {
  let amp = 0.5;
  let freq = 1;
  let sum = 0;
  let norm = 0;
  for (let i = 0; i < oct; i++) {
    sum += amp * vnoise(x * freq, y * freq, seed + i * 17);
    norm += amp;
    amp *= 0.5;
    freq *= 2.03;
  }
  return sum / norm;
}

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (e0: number, e1: number, v: number): number => {
  const t = clamp01((v - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
};

/* --------------------------------------------------------------------------
   Terrain height — a long ridge rising under Droyd, falling away to camera
   -------------------------------------------------------------------------- */

function groundHeight(x: number, z: number): number {
  const s = (v: number): number => v * v;
  // main crest under Droyd — the peak sits slightly toward camera so he reads
  // against the sky, with the ground falling away behind him
  const mound = 1.6 * Math.exp(-(s((x - 1.45) / 3.1) + s((z - 2.55) / 3.5)));
  const leftRise = 1.05 * Math.exp(-(s((x + 3.6) / 6.8) + s((z + 3.4) / 8.0)));
  const rightRise = 0.75 * Math.exp(-(s((x - 6.0) / 4.4) + s((z - 0.4) / 5.4)));
  // foreground falls away toward the camera
  const dip = 1 - 0.85 * Math.exp(-(s((x - 1.0) / 10.0) + s((z - 10.4) / 3.2)));
  const n =
    (fbm(x * 0.2 + 31.3, z * 0.2 + 17.7, 4, 5) - 0.5) * 0.6 + (fbm(x * 0.95 + 5.1, z * 0.95 + 9.4, 2, 23) - 0.5) * 0.14;
  return Math.max(-0.5, (mound + leftRise + rightRise) * dip + n * 0.75 - 0.14);
}

/* --------------------------------------------------------------------------
   Sky backdrop — painterly monochrome cloud bank in fog
   -------------------------------------------------------------------------- */

function makeSkyTexture(): THREE.CanvasTexture {
  const W = 1024;
  const H = 512;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d')!;
  const img = g.createImageData(W, H);
  const data = img.data;

  for (let y = 0; y < H; y++) {
    const t = y / (H - 1);
    for (let x = 0; x < W; x++) {
      const sLoc = x / (W - 1);

      // domain-warped cloud mass
      const warp = fbm(sLoc * 3.1 + 1.7, t * 2.1 + 4.2, 4, 3) - 0.5;
      const cloud = fbm(sLoc * 3.4 + warp * 1.7 + 9.1, t * 2.5 + warp * 1.2 + 2.3, 5, 11);
      const fine = fbm(sLoc * 11 + warp * 3.0 + 2.0, t * 7.5 + 1.7, 3, 29);
      const detail = 0.7 * cloud + 0.3 * fine;

      const horizon = Math.exp(-Math.pow((t - 0.8) / 0.24, 2));
      const topDark = smooth(0.0, 0.5, t);
      // hero cloud glow — bright cumulus mass, upper centre-left
      const glow = Math.exp(-(Math.pow((sLoc - 0.36) / 0.27, 2) + Math.pow((t - 0.5) / 0.28, 2)));
      const glow2 = Math.exp(-(Math.pow((sLoc - 0.52) / 0.2, 2) + Math.pow((t - 0.62) / 0.2, 2)));
      // heavy dark masses: upper right and far left
      const darkR = Math.exp(-(Math.pow((sLoc - 0.95) / 0.36, 2) + Math.pow((t - 0.2) / 0.36, 2)));
      const darkL = Math.exp(-(Math.pow((sLoc + 0.08) / 0.24, 2) + Math.pow((t - 0.58) / 0.42, 2)));

      const cloudMask = 0.22 + 0.78 * Math.pow(detail, 1.25);
      let lum = 0.05 + 0.13 * topDark;
      // horizon band + hero cumulus mass, both eroded by cloud detail
      lum += (0.36 * horizon + 0.72 * glow + 0.24 * glow2) * cloudMask;
      // ragged lit cloud tops in the upper sky
      lum += 0.26 * Math.pow(detail, 2.0) * smooth(0.12, 0.6, t);
      // heavy dark cloud masses: upper right, far left, and the top edge
      lum -= 0.42 * darkR * (0.35 + 0.65 * cloud);
      lum -= 0.26 * darkL * (0.4 + 0.6 * detail);
      lum -= 0.16 * (1 - smooth(0.0, 0.42, t)) * (0.4 + 0.6 * cloud);
      lum -= 0.22 * Math.exp(-(Math.pow((sLoc - 0.06) / 0.28, 2) + Math.pow((t - 0.1) / 0.3, 2))) * (0.4 + 0.6 * cloud);
      lum = clamp01(lum);
      lum = lum * lum * (3 - 2 * lum) * 0.88 + lum * 0.12;
      lum = Math.pow(lum, 1.18) * 1.05;

      const i = (y * W + x) * 4;
      const r = clamp01(lum * 0.98 + 0.012);
      const gg = clamp01(lum * 0.955 + 0.012);
      const b = clamp01(lum * 0.9 + 0.01);
      data[i] = Math.round(r * 255);
      data[i + 1] = Math.round(gg * 255);
      data[i + 2] = Math.round(b * 255);
      data[i + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.MirroredRepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = 4;
  return tex;
}

/* --------------------------------------------------------------------------
   Drifting mist bank alpha
   -------------------------------------------------------------------------- */

function makeMistTexture(seed: number): THREE.CanvasTexture {
  const W = 256;
  const H = 128;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d')!;
  const img = g.createImageData(W, H);
  for (let y = 0; y < H; y++) {
    const t = y / (H - 1);
    for (let x = 0; x < W; x++) {
      const s = x / (W - 1);
      const n = fbm(s * 3.4 + seed * 3.1, t * 2.4 + seed * 1.7, 4, 41 + seed);
      const body = smooth(0.36, 0.78, n);
      const edgeX = smooth(0.0, 0.2, s) * smooth(0.0, 0.2, 1 - s);
      const edgeY = smooth(0.0, 0.34, t) * smooth(0.0, 0.3, 1 - t);
      const a = clamp01(body * edgeX * edgeY);
      const i = (y * W + x) * 4;
      img.data[i] = 222;
      img.data[i + 1] = 216;
      img.data[i + 2] = 202;
      img.data[i + 3] = Math.round(a * 255);
    }
  }
  g.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/* --------------------------------------------------------------------------
   Silhouette rifle-stake with helmet
   -------------------------------------------------------------------------- */

function makeStake(mat: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  const mesh = (geo: THREE.BufferGeometry, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0): THREE.Mesh => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.rotation.set(rx, ry, rz);
    g.add(m);
    return m;
  };

  // rifle sunk into the earth, muzzle up
  mesh(new THREE.BoxGeometry(0.04, 1.42, 0.03), 0, 0.68, 0); // barrel + stock spine
  mesh(new THREE.BoxGeometry(0.064, 0.48, 0.042), 0, 0.24, 0.006); // stock
  mesh(new THREE.BoxGeometry(0.09, 0.13, 0.06), 0, 0.05, 0.012, 0.1, 0, 0.1); // butt
  mesh(new THREE.BoxGeometry(0.026, 0.15, 0.024), -0.048, 0.6, 0.018, 0, 0, 0.9); // bolt handle
  mesh(new THREE.BoxGeometry(0.06, 0.03, 0.042), 0, 0.94, 0.0); // sight band
  mesh(new THREE.CylinderGeometry(0.013, 0.017, 0.42, 8), 0.005, 1.42, 0); // muzzle

  // helmet perched on the muzzle — dome + brim
  const dome = new THREE.Mesh(new THREE.SphereGeometry(0.2, 22, 14, 0, Math.PI * 2, 0, Math.PI * 0.56), mat);
  dome.scale.set(1.03, 0.9, 1.08);
  dome.position.set(0.005, 1.6, 0);
  dome.rotation.z = -0.07;
  g.add(dome);
  const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.275, 0.295, 0.03, 24), mat);
  brim.scale.set(1.03, 1, 1.08);
  brim.position.set(0.005, 1.555, 0);
  brim.rotation.z = -0.07;
  g.add(brim);
  // chin strap loop
  const strap = new THREE.Mesh(new THREE.TorusGeometry(0.1, 0.012, 6, 18, Math.PI), mat);
  strap.position.set(0.006, 1.58, 0.04);
  strap.rotation.z = Math.PI;
  g.add(strap);

  return g;
}

/* --------------------------------------------------------------------------
   Scene
   -------------------------------------------------------------------------- */

const FOG_COLOR = 0xa39f95;

export function createMenuScene(canvas: HTMLCanvasElement, droydSprite?: HTMLImageElement | null): MenuSceneApi {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  const pixelRatio = Math.min(window.devicePixelRatio, 2);
  renderer.setPixelRatio(pixelRatio);
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(FOG_COLOR);
  scene.fog = new THREE.FogExp2(FOG_COLOR, 0.028);

  const camera = new THREE.PerspectiveCamera(33, window.innerWidth / window.innerHeight, 0.1, 140);

  /* --- sky ---------------------------------------------------------------- */

  const skyTex = makeSkyTexture();
  const sky = new THREE.Mesh(
    new THREE.PlaneGeometry(170, 85),
    new THREE.MeshBasicMaterial({ map: skyTex, fog: false, toneMapped: true, depthWrite: false }),
  );
  sky.position.set(0, 20, -50);
  scene.add(sky);

  /* --- terrain ------------------------------------------------------------ */

  const groundGeo = new THREE.PlaneGeometry(76, 60, 170, 130);
  groundGeo.rotateX(-Math.PI / 2);
  {
    const pos = groundGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      pos.setY(i, groundHeight(pos.getX(i), pos.getZ(i)));
    }
    groundGeo.computeVertexNormals();
  }
  const ground = new THREE.Mesh(
    groundGeo,
    new THREE.MeshStandardMaterial({ color: 0x4a4740, metalness: 0.02, roughness: 0.96 }),
  );
  scene.add(ground);

  const gy = (x: number, z: number): number => groundHeight(x, z);

  /* --- lights ------------------------------------------------------------- */

  // the sun smothered in fog, low behind-left
  const back = new THREE.DirectionalLight(0xf6ecd7, 2.4);
  back.position.set(-8, 6.0, -10);
  back.target.position.set(0.8, 1.8, 1.4);
  scene.add(back, back.target);

  // rim light from behind-right — outlines the silhouette from both sides
  const rim = new THREE.DirectionalLight(0xf2e6cf, 1.15);
  rim.position.set(7.5, 4.6, -7);
  rim.target.position.set(1.45, 2.6, 2.55);
  scene.add(rim, rim.target);

  const hemi = new THREE.HemisphereLight(0xa6a297, 0x1a1915, 0.46);
  scene.add(hemi);

  // faint frontal lift so the hero silhouette keeps some form
  const lift = new THREE.DirectionalLight(0x8f8b81, 0.13);
  lift.position.set(3, 3.2, 9);
  lift.target.position.set(1.45, 2.4, 2.55);
  scene.add(lift, lift.target);

  /* --- Agent Droyd — 2D sprite billboard ---------------------------------- */

  const droydTex = droydSprite ? new THREE.Texture(droydSprite) : new THREE.TextureLoader().load(droydUrl);
  if (droydSprite) droydTex.needsUpdate = true; // already fetched + decoded by loadDroydSprite()
  droydTex.colorSpace = THREE.SRGBColorSpace;
  droydTex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());

  const DROYD_X = 1.45;
  const DROYD_Z = 2.55;
  const DROYD_SPRITE_H = 2.72;
  const DROYD_SPRITE_W = DROYD_SPRITE_H * (1086 / 1448);
  // bottom transparent padding in droyd.png (opaque pixels end at row 1399 of 1448)
  const DROYD_FOOT_PAD = (1448 - 1399) / 1448;
  const droydGround = gy(DROYD_X, DROYD_Z) - 0.145;
  const droydBaseY = droydGround + DROYD_SPRITE_H * (0.5 - DROYD_FOOT_PAD);

  const droydMat = new THREE.MeshBasicMaterial({
    map: droydTex,
    transparent: true,
    alphaTest: 0.04,
    depthWrite: false,
    toneMapped: true,
    side: THREE.DoubleSide,
  });
  const droyd = new THREE.Mesh(new THREE.PlaneGeometry(DROYD_SPRITE_W, DROYD_SPRITE_H), droydMat);
  droyd.position.set(DROYD_X, droydBaseY, DROYD_Z);
  droyd.renderOrder = 3; // keep the sprite crisp above the drifting mist banks
  scene.add(droyd);

  /* --- rifle-stakes with helmets ------------------------------------------ */

  const stakeMat = new THREE.MeshStandardMaterial({ color: 0x191815, metalness: 0.35, roughness: 0.62 });
  //            x      z     scale  tilt   yaw
  const stakes: Array<[number, number, number, number, number]> = [
    [2.55, 4.55, 0.9, -0.08, 0.3], // big one, right foreground
    [0.3, 0.6, 0.8, 0.08, -0.2],
    [-0.9, -1.2, 0.76, -0.07, 0.4],
    [-2.0, -3.2, 0.72, 0.1, -0.3],
    [-3.0, -5.4, 0.68, -0.09, 0.2],
    [-3.9, -7.8, 0.64, 0.06, 0.5],
    [-4.8, -10.4, 0.6, -0.05, -0.4],
    [4.25, 0.5, 0.76, 0.09, 0.2],
    [5.75, -2.3, 0.68, -0.08, -0.3],
    [2.9, -3.6, 0.62, 0.05, 0.4],
    [-1.6, -9.6, 0.58, 0.06, 0.1],
  ];
  const stakeObjs: Array<{ obj: THREE.Group; baseX: number }> = [];
  for (const [x, z, sc, tilt, yaw] of stakes) {
    const st = makeStake(stakeMat);
    st.scale.setScalar(sc);
    st.position.set(x, gy(x, z) - 0.12, z);
    st.rotation.z = tilt;
    st.rotation.y = yaw;
    scene.add(st);
    stakeObjs.push({ obj: st, baseX: x });
  }

  /* --- drifting mist banks ------------------------------------------------ */

  interface Mist { mesh: THREE.Mesh; baseX: number; phase: number; amp: number; }
  const mists: Mist[] = [];
  const addMist = (
    seed: number,
    w: number,
    h: number,
    x: number,
    y: number,
    z: number,
    opacity: number,
    phase: number,
    amp = 1.4,
  ): void => {
    const mat = new THREE.MeshBasicMaterial({
      map: makeMistTexture(seed),
      transparent: true,
      opacity,
      depthWrite: false,
      fog: false,
      color: 0xe4dfd2,
    });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
    mesh.position.set(x, y, z);
    mesh.renderOrder = 2;
    scene.add(mesh);
    mists.push({ mesh, baseX: x, phase, amp });
  };
  addMist(1, 36, 10, -3, 2.9, -9, 0.52, 0.0, 1.8);
  addMist(2, 50, 15, 4, 4.4, -21, 0.56, 2.1, 2.4);
  addMist(3, 20, 6, -7.5, 1.8, -3.0, 0.28, 4.0, 1.2);
  addMist(4, 24, 5, 8, 1.2, 1.4, 0.16, 1.2, 1.5);
  addMist(5, 18, 4.5, -4.5, 0.9, 4.2, 0.14, 3.1, 1.0);

  /* --- dust --------------------------------------------------------------- */

  const DUST = 110;
  const dustGeo = new THREE.BufferGeometry();
  const dustPos = new Float32Array(DUST * 3);
  for (let i = 0; i < DUST; i++) {
    dustPos[i * 3] = -5 + Math.random() * 12;
    dustPos[i * 3 + 1] = 0.4 + Math.random() * 4.2;
    dustPos[i * 3 + 2] = -2 + Math.random() * 5.5;
  }
  dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPos, 3));
  const dust = new THREE.Points(
    dustGeo,
    new THREE.PointsMaterial({
      color: 0xf4ece0,
      size: 0.022,
      transparent: true,
      opacity: 0.38,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      sizeAttenuation: true,
      toneMapped: false,
    }),
  );
  scene.add(dust);

  /* --- post -------------------------------------------------------------- */

  const composer = new EffectComposer(renderer);
  composer.setPixelRatio(pixelRatio);
  composer.setSize(window.innerWidth, window.innerHeight);
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new THREE.Vector2(window.innerWidth, window.innerHeight), 0.3, 0.55, 0.82);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());

  /* --- camera layout ----------------------------------------------------- */

  interface Layout {
    fov: number;
    pos: THREE.Vector3;
    look: THREE.Vector3;
  }
  function layoutFor(aspect: number): Layout {
    if (aspect >= 1.5) {
      return { fov: 33, pos: new THREE.Vector3(0.15, 1.72, 10.5), look: new THREE.Vector3(0.35, 2.55, 1.0) };
    }
    if (aspect >= 1.05) {
      return { fov: 34, pos: new THREE.Vector3(0.15, 1.72, 12.2), look: new THREE.Vector3(0.3, 2.5, 1.0) };
    }
    return { fov: 37, pos: new THREE.Vector3(0.3, 1.75, 15.4), look: new THREE.Vector3(0.6, 2.55, 1.0) };
  }

  let layout = layoutFor(window.innerWidth / window.innerHeight);
  camera.fov = layout.fov;
  camera.updateProjectionMatrix();

  function resize(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    renderer.setSize(w, h, false);
    composer.setSize(w, h);
    camera.aspect = w / h;
    layout = layoutFor(w / h);
    camera.fov = layout.fov;
    camera.updateProjectionMatrix();
    bloom.setSize(w, h);
  }
  window.addEventListener('resize', resize);

  /* --- state + loop ------------------------------------------------------ */

  const pointer = { x: 0, y: 0 };
  const smoothPtr = { x: 0, y: 0 };
  const look = new THREE.Vector3();
  let motionEnabled = true;
  let bloomEnabled = true;
  let t = 0;
  let lastMs = 0;

  function setPointer(x: number, y: number): void {
    pointer.x = THREE.MathUtils.clamp(x, -1, 1);
    pointer.y = THREE.MathUtils.clamp(y, -1, 1);
  }

  function animate(timeMs: number): void {
    const dt = lastMs === 0 ? 0.016 : Math.min((timeMs - lastMs) / 1000, 0.05);
    lastMs = timeMs;
    t += dt;

    const k = 1 - Math.exp(-dt * 2.4);
    smoothPtr.x += (pointer.x - smoothPtr.x) * k;
    smoothPtr.y += (pointer.y - smoothPtr.y) * k;
    const m = motionEnabled ? 1 : 0;

    // low, slow push + pointer parallax
    const driftX = Math.sin(t * 0.13) * 0.12 * m;
    const driftY = Math.sin(t * 0.17 + 0.8) * 0.035 * m;
    const driftZ = Math.sin(t * 0.1 + 0.4) * 0.14 * m;
    camera.position.set(
      layout.pos.x + smoothPtr.x * 0.42 * m + driftX,
      layout.pos.y - smoothPtr.y * 0.16 * m + driftY,
      layout.pos.z + driftZ,
    );
    look.set(
      layout.look.x + smoothPtr.x * 0.16 * m,
      layout.look.y - smoothPtr.y * 0.06 * m + Math.sin(t * 0.11 + 1.2) * 0.03 * m,
      layout.look.z,
    );
    camera.lookAt(look);

    // sky drifts glacially
    sky.position.x = Math.sin(t * 0.02) * 1.6 * m;

    // mist banks slide across the ridge
    for (const mi of mists) {
      mi.mesh.position.x = mi.baseX + Math.sin(t * 0.045 + mi.phase) * mi.amp * m;
    }

    // droyd idle — 2D sprite always turns to face the camera, with a breathing bob
    droyd.position.y = droydBaseY + Math.sin(t * 1.05) * 0.01;
    droyd.rotation.y = Math.atan2(camera.position.x - DROYD_X, camera.position.z - DROYD_Z);

    // dust drifting through the backlight
    for (let i = 0; i < DUST; i++) {
      let y = dustPos[i * 3 + 1] + dt * (0.03 + (i % 5) * 0.006);
      if (y > 4.8) y = 0.3;
      dustPos[i * 3 + 1] = y;
      dustPos[i * 3] += Math.sin(t * 0.4 + i * 1.7) * dt * 0.02;
    }
    dustGeo.attributes.position.needsUpdate = true;

    if (bloomEnabled) composer.render();
    else renderer.render(scene, camera);
  }

  renderer.setAnimationLoop(animate);

  return {
    setPointer,
    setMotionEnabled(on: boolean): void {
      motionEnabled = on;
    },
    setBloomEnabled(on: boolean): void {
      bloomEnabled = on;
    },
    dispose(): void {
      window.removeEventListener('resize', resize);
      renderer.setAnimationLoop(null);
      scene.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (mesh.geometry) mesh.geometry.dispose();
        const mat = mesh.material as THREE.Material | THREE.Material[] | undefined;
        if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
        else if (mat) mat.dispose();
      });
      skyTex.dispose();
      droydTex.dispose();
      composer.dispose();
      renderer.dispose();
    },
  };
}
