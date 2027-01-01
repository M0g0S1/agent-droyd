// language: TypeScript, file: src/game/mission1.ts
// Operation 01 — Training Grounds. Walled concrete test range: CoD-style controller,
// health bar, 3-slot item system (pick up / equip / throw), M4A1 carbine, OKC-3S
// knife, flashlight, and a bullseye training dummy with floating damage numbers.

import * as THREE from 'three';
import type { MenuAudio } from '../menu/audio';
import { TrainingDummy, type DummyZone } from './dummy';
import {
  AMMO_BOX_ROUNDS,
  AMMO_DEF,
  GUN,
  ITEM_DEFS,
  Inventory,
  KNIFE,
  buildAmmoMesh,
  buildItemMesh,
  type ItemId,
  type PickupId,
} from './items';
import { disposeInstance, type GameModels } from './models';
import { Player, PLAYER, type Collider, type MoveInput } from './movement';
import { Viewmodel } from './viewmodel';

interface WorldPickup {
  id: PickupId;
  group: THREE.Group;
  /** Resting: ground contact point. Flying: item centre. */
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  flying: boolean;
  spinAxis: THREE.Vector3;
  spinSpeed: number;
  age: number;
  seed: number;
  bounced: boolean;
}

export interface MissionOneOptions {
  renderer: THREE.WebGLRenderer;
  canvas: HTMLCanvasElement;
  audio: MenuAudio;
  models: GameModels;
  onExit: () => void;
  motionEnabled?: boolean;
}

export interface MissionHandle {
  /** Ask for pointer lock — call from inside the launch gesture. */
  requestStart(): void;
  dispose(): void;
}

/* --------------------------------------------------------------------------
   Procedural test-range textures
   -------------------------------------------------------------------------- */

function makeConcreteTexture(): THREE.CanvasTexture {
  const s = 256;
  const cv = document.createElement('canvas');
  cv.width = cv.height = s;
  const ctx = cv.getContext('2d')!;
  ctx.fillStyle = '#d6d3cc';
  ctx.fillRect(0, 0, s, s);
  const img = ctx.getImageData(0, 0, s, s);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (Math.random() - 0.5) * 34;
    d[i] += n;
    d[i + 1] += n;
    d[i + 2] += n;
  }
  ctx.putImageData(img, 0, 0);
  for (let i = 0; i < 22; i++) {
    const x = Math.random() * s;
    const y = Math.random() * s;
    const r = 14 + Math.random() * 46;
    const dark = Math.random() < 0.55;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, dark ? 'rgba(46,43,38,0.16)' : 'rgba(255,252,244,0.10)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  return tex;
}

function makeFloorTexture(): THREE.CanvasTexture {
  const s = 512;
  const cv = document.createElement('canvas');
  cv.width = cv.height = s;
  const ctx = cv.getContext('2d')!;
  ctx.fillStyle = '#cfccc5';
  ctx.fillRect(0, 0, s, s);
  const img = ctx.getImageData(0, 0, s, s);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (Math.random() - 0.5) * 30;
    d[i] += n;
    d[i + 1] += n;
    d[i + 2] += n;
  }
  ctx.putImageData(img, 0, 0);
  // stains and scuffs
  for (let i = 0; i < 34; i++) {
    const x = Math.random() * s;
    const y = Math.random() * s;
    const r = 16 + Math.random() * 70;
    const dark = Math.random() < 0.6;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, dark ? 'rgba(52,48,42,0.16)' : 'rgba(255,252,246,0.10)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  // expansion joints: one tile = 8 m, inner seam = 4 m
  const seam = (pos: number, thick: number, alpha: number): void => {
    ctx.fillStyle = `rgba(38,35,31,${alpha})`;
    ctx.fillRect(0, pos - thick / 2, s, thick);
    ctx.fillRect(pos - thick / 2, 0, thick, s);
  };
  seam(0, 4, 0.5);
  seam(256, 3, 0.34);
  seam(s, 0, 0); // edge handled by wrap seam at 0
  const hl = (pos: number): void => {
    ctx.fillStyle = 'rgba(255,253,248,0.12)';
    ctx.fillRect(0, pos + 2, s, 2);
    ctx.fillRect(pos + 2, 0, 2, s);
  };
  hl(2);
  hl(258);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(8, 8);
  tex.anisotropy = 8;
  return tex;
}

function makeStencilTexture(): THREE.CanvasTexture {
  const w = 1024;
  const h = 256;
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  const ctx = cv.getContext('2d')!;
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = 'rgba(236,231,219,0.82)';
  ctx.textBaseline = 'alphabetic';
  ctx.font = '900 132px "Arial Black", Impact, Arial, sans-serif';
  ctx.fillText('BAY 01', 24, 140);
  ctx.fillRect(24, 166, 976, 6);
  ctx.font = '700 36px "Arial Narrow", Arial, sans-serif';
  ctx.fillText('BIGGATECH DEFENSE INITIATIVE  ·  TEST RANGE  ·  KEEP CLEAR', 24, 218);
  // worn paint — knock speckles out of the stencil
  ctx.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < 2600; i++) {
    const x = Math.random() * w;
    const y = Math.random() * h;
    const r = 0.6 + Math.random() * 2.2;
    ctx.fillStyle = `rgba(0,0,0,${0.25 + Math.random() * 0.65})`;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalCompositeOperation = 'source-over';
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function makeCrateTexture(): THREE.CanvasTexture {
  const s = 256;
  const cv = document.createElement('canvas');
  cv.width = cv.height = s;
  const ctx = cv.getContext('2d')!;
  ctx.fillStyle = '#9aa082';
  ctx.fillRect(0, 0, s, s);
  const img = ctx.getImageData(0, 0, s, s);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (Math.random() - 0.5) * 26;
    d[i] += n;
    d[i + 1] += n;
    d[i + 2] += n;
  }
  ctx.putImageData(img, 0, 0);
  // dark steel frame
  ctx.strokeStyle = 'rgba(38,40,32,0.6)';
  ctx.lineWidth = 18;
  ctx.strokeRect(9, 9, s - 18, s - 18);
  ctx.strokeStyle = 'rgba(30,32,26,0.3)';
  ctx.lineWidth = 4;
  ctx.strokeRect(64, 64, s - 128, s - 128);
  // stencil mark
  ctx.fillStyle = 'rgba(236,231,219,0.72)';
  ctx.font = '900 58px "Arial Black", Impact, Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('BT-01', s / 2, s / 2 + 20);
  ctx.fillStyle = 'rgba(187,58,44,0.75)';
  ctx.fillRect(48, 176, 160, 10);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function makeSkyTexture(): THREE.CanvasTexture {
  const cv = document.createElement('canvas');
  cv.width = 8;
  cv.height = 256;
  const ctx = cv.getContext('2d')!;
  const g = ctx.createLinearGradient(0, 0, 0, 256);
  g.addColorStop(0, '#6f8096');
  g.addColorStop(0.45, '#97a4b2');
  g.addColorStop(0.72, '#c2c8cb');
  g.addColorStop(1, '#d3d4cf');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 8, 256);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/* --------------------------------------------------------------------------
   Mission 01
   -------------------------------------------------------------------------- */

const VEIL_COPY = {
  ready: {
    title: 'Test Range',
    text: 'Click to capture the mouse and take control of the yard. Nothing here shoots back — yet.',
    action: 'Capture mouse',
  },
  paused: {
    title: 'Paused',
    text: 'Cursor released. Resume when ready, or abort back to the main menu.',
    action: 'Resume',
  },
} as const;

export function createMissionOne(opts: MissionOneOptions): MissionHandle {
  const { renderer, canvas, audio, onExit, models } = opts;
  const ac = new AbortController();
  const { signal } = ac;
  let destroyed = false;

  /* --- renderer state for this scene -------------------------------------- */
  renderer.toneMappingExposure = 1.06;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.setSize(window.innerWidth, window.innerHeight, false);

  const scene = new THREE.Scene();
  const skyTex = makeSkyTexture();
  scene.background = skyTex;
  scene.fog = new THREE.FogExp2(0xc3c7c6, 0.0075);

  const camera = new THREE.PerspectiveCamera(PLAYER.baseFov, window.innerWidth / window.innerHeight, 0.05, 240);

  /* --- lights -------------------------------------------------------------- */
  const hemi = new THREE.HemisphereLight(0xdfe7f0, 0x4c463d, 0.95);
  scene.add(hemi);

  const sun = new THREE.DirectionalLight(0xfff0d6, 2.5);
  sun.position.set(22, 34, 14);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.left = -34;
  sun.shadow.camera.right = 34;
  sun.shadow.camera.top = 34;
  sun.shadow.camera.bottom = -34;
  sun.shadow.camera.near = 2;
  sun.shadow.camera.far = 95;
  sun.shadow.bias = -0.0006;
  sun.shadow.normalBias = 0.035;
  scene.add(sun);

  const fill = new THREE.DirectionalLight(0xaebdd0, 0.4);
  fill.position.set(-16, 12, -20);
  scene.add(fill);

  /* --- materials ----------------------------------------------------------- */
  const textures: THREE.Texture[] = [];
  const concreteTex = makeConcreteTexture();
  const floorTex = makeFloorTexture();
  const stencilTex = makeStencilTexture();
  const crateTex = makeCrateTexture();
  textures.push(concreteTex, floorTex, stencilTex, crateTex);

  const matFloor = new THREE.MeshStandardMaterial({ map: floorTex, color: 0xdcd9d2, roughness: 0.95, metalness: 0.0 });
  const matWall = new THREE.MeshStandardMaterial({ map: concreteTex, color: 0xbdbab2, roughness: 0.93, metalness: 0.02 });
  const matWallDark = new THREE.MeshStandardMaterial({ map: concreteTex, color: 0xa3a09a, roughness: 0.93, metalness: 0.02 });
  const matCrate = new THREE.MeshStandardMaterial({ map: crateTex, roughness: 0.82, metalness: 0.08 });
  const matSteel = new THREE.MeshStandardMaterial({ color: 0x565b62, roughness: 0.55, metalness: 0.4 });
  const matRed = new THREE.MeshStandardMaterial({ color: 0xbb3a2c, roughness: 0.7, metalness: 0.05 });

  /* --- floor + stencil ----------------------------------------------------- */
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(64, 64), matFloor);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);

  const stencil = new THREE.Mesh(
    new THREE.PlaneGeometry(8.4, 2.1),
    new THREE.MeshBasicMaterial({ map: stencilTex, transparent: true, depthWrite: false, toneMapped: true }),
  );
  stencil.rotation.x = -Math.PI / 2;
  stencil.position.set(0, 0.012, 12.2);
  scene.add(stencil);

  /* --- colliders + boxes --------------------------------------------------- */
  const colliders: Collider[] = [];
  const shootTargets: THREE.Object3D[] = [floor];

  function addBox(
    x: number,
    z: number,
    w: number,
    d: number,
    h: number,
    mat: THREE.Material,
    opts2: { y?: number; collide?: boolean; cast?: boolean; receive?: boolean } = {},
  ): THREE.Mesh {
    const y = opts2.y ?? 0;
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    mesh.position.set(x, y + h / 2, z);
    mesh.castShadow = opts2.cast ?? true;
    mesh.receiveShadow = opts2.receive ?? true;
    scene.add(mesh);
    mesh.userData.surface = mat === matCrate ? 'wood' : 'concrete';
    shootTargets.push(mesh);
    if (opts2.collide ?? true) {
      colliders.push({
        minX: x - w / 2,
        maxX: x + w / 2,
        minZ: z - d / 2,
        maxZ: z + d / 2,
        minY: y,
        maxY: y + h,
      });
    }
    return mesh;
  }

  // perimeter — inner faces at ±24, 6 m tall
  addBox(0, -24.5, 50, 1, 6, matWallDark);
  addBox(0, 24.5, 50, 1, 6, matWallDark);
  addBox(-24.5, 0, 1, 48, 6, matWallDark);
  addBox(24.5, 0, 1, 48, 6, matWallDark);

  // low cover walls (0.9 m — jumpable; red cap marks the edge)
  const lowWalls: Array<[number, number, number, number]> = [
    [-5, 11, 7, 0.55],
    [5.5, 7.5, 0.55, 6],
  ];
  for (const [x, z, w, d] of lowWalls) {
    addBox(x, z, w, d, 0.9, matWall);
    addBox(x, z, w + 0.02, d + 0.02, 0.07, matRed, { y: 0.9, collide: false, cast: false });
  }

  // mid-height walls — gap at x −5..5, then the corridor walls
  addBox(-9.5, -1, 9, 0.6, 2.6, matWall);
  addBox(9.5, -1, 9, 0.6, 2.6, matWall);
  addBox(-1.9, -9, 0.6, 10, 2.6, matWall);
  addBox(2.3, -9, 0.6, 10, 2.6, matWall);

  // back yard walls + tall east wall
  addBox(-13, -15, 12, 0.6, 3.0, matWall);
  addBox(12, -16, 0.6, 10, 3.2, matWall);
  addBox(17, 4, 0.6, 18, 3.4, matWall);

  // crates — 0.9 m bases are a jump; the second tier is a short hop on top
  addBox(8.2, 13, 1.5, 1.5, 0.9, matCrate);
  addBox(8.2, 14.65, 1.5, 1.5, 0.9, matCrate);
  addBox(8.2, 13, 1.2, 1.2, 0.7, matCrate, { y: 0.9 });
  addBox(-8, 15, 1.6, 1.6, 0.9, matCrate);
  addBox(-6.25, 15, 1.3, 1.3, 0.9, matCrate);
  addBox(-8, 15, 1.1, 1.1, 0.75, matCrate, { y: 0.9 });

  // low step near spawn — auto step-up
  addBox(2.8, 15.5, 1.6, 1.2, 0.25, matWall);

  // steel pillars
  const pillars: Array<[number, number]> = [
    [6, -15],
    [-6, -15],
    [-17, 7],
    [13, 10],
    [4, 16.5],
  ];
  for (const [x, z] of pillars) addBox(x, z, 0.9, 0.9, 3.2, matSteel);

  /* --- player -------------------------------------------------------------- */
  const spawn = new THREE.Vector3(0, 0, 17);
  const player = new Player(colliders, spawn, 0);
  player.reducedMotion = opts.motionEnabled === false;

  /* --- dummy, pickups, viewmodel, flashlight ------------------------------ */
  scene.add(camera);
  const dummy = new TrainingDummy(scene, colliders, models.dummy, textures, 1.2, 6.4);
  const shootables: THREE.Object3D[] = [...shootTargets, ...dummy.targets];

  const inventory = new Inventory();
  const viewmodel = new Viewmodel(camera, textures, models);
  const pickups: WorldPickup[] = [];
  const pickupRoots: THREE.Object3D[] = [];

  // wrist-mounted flashlight beam (on only while the flashlight is equipped + switched on)
  // origin sits just ahead of the viewmodel so the beam never blows out the torch itself
  const torch = new THREE.SpotLight(0xfff0cf, 0, 44, 0.52, 0.65, 1.45);
  torch.position.set(0.14, -0.06, -0.85);
  const torchTarget = new THREE.Object3D();
  torchTarget.position.set(0.04, -0.08, -4);
  camera.add(torch);
  camera.add(torchTarget);
  torch.target = torchTarget;
  torch.visible = false;

  /* --- HUD / veil ---------------------------------------------------------- */
  const ui = document.getElementById('game-ui') as HTMLElement;
  const veil = document.getElementById('g-veil') as HTMLElement;
  const veilTitle = document.getElementById('g-veil-title') as HTMLElement;
  const veilText = document.getElementById('g-veil-text') as HTMLElement;
  const resumeBtn = document.getElementById('g-resume') as HTMLButtonElement;
  const abortBtn = document.getElementById('g-abort') as HTMLButtonElement;
  const hudTitle = document.getElementById('g-hud-tl') as HTMLElement;
  const crosshairEl = document.getElementById('g-crosshair') as HTMLElement;
  const healthFill = document.getElementById('g-health-fill') as HTMLElement;
  const ammoEl = document.getElementById('g-ammo') as HTMLElement;
  const ammoMag = document.getElementById('g-ammo-mag') as HTMLElement;
  const ammoReserve = document.getElementById('g-ammo-reserve') as HTMLElement;
  const ammoState = document.getElementById('g-ammo-state') as HTMLElement;
  const promptEl = document.getElementById('g-prompt') as HTMLElement;
  const hitmarkerEl = document.getElementById('g-hitmarker') as HTMLElement;
  const slotEls = Array.from(document.querySelectorAll<HTMLElement>('#g-slots .g-slot'));
  ui.hidden = false;
  // mission tag slides off-screen left after 5 s
  hudTitle.classList.remove('is-out');
  const titleTimer = window.setTimeout(() => hudTitle.classList.add('is-out'), 5000);

  let locked = false;
  let everLocked = false;
  let skipMouse = false;

  function showVeil(kind: keyof typeof VEIL_COPY): void {
    const copy = VEIL_COPY[kind];
    veilTitle.textContent = copy.title;
    veilText.textContent = copy.text;
    resumeBtn.textContent = copy.action;
    veil.classList.remove('is-hidden');
  }

  function hideVeil(): void {
    veil.classList.add('is-hidden');
  }

  function requestLock(): void {
    if (destroyed || document.pointerLockElement === canvas) return;
    try {
      const maybe = canvas.requestPointerLock() as unknown;
      if (maybe && typeof (maybe as Promise<void>).catch === 'function') {
        (maybe as Promise<void>).catch(() => {
          if (!destroyed) showVeil(everLocked ? 'paused' : 'ready');
        });
      }
    } catch {
      showVeil(everLocked ? 'paused' : 'ready');
    }
  }

  function onLockChange(): void {
    if (destroyed) return;
    locked = document.pointerLockElement === canvas;
    keys.clear();
    jumpQueued = false;
    crouchQueued = false;
    leanLeftQueued = false;
    leanRightQueued = false;
    interactQueued = false;
    reloadQueued = false;
    fireHeld = false;
    aimHeld = false;
    if (locked) {
      everLocked = true;
      skipMouse = true; // Chromium can report one huge movement delta right after locking
      hideVeil();
    } else {
      showVeil(everLocked ? 'paused' : 'ready');
    }
  }

  function onLockError(): void {
    if (destroyed) return;
    showVeil(everLocked ? 'paused' : 'ready');
  }

  /* --- input --------------------------------------------------------------- */
  const keys = new Set<string>();
  let jumpQueued = false;
  let crouchQueued = false;
  let leanLeftQueued = false;
  let leanRightQueued = false;
  let fireHeld = false;
  let aimHeld = false;
  let interactQueued = false;
  let reloadQueued = false;
  let dryLatch = false;
  let lightOn = true;
  const gunState: { mag: number; reserve: number; reloading: number; cooldown: number } = {
    mag: GUN.magSize,
    reserve: GUN.reserveMax,
    reloading: 0,
    cooldown: 0,
  };
  let knifeCooldown = 0;
  let knifeHitTimer = -1;

  function readMove(): MoveInput {
    const f = (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0) - (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0);
    const s = (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0) - (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0);
    return {
      forward: f,
      strafe: s,
      sprint: keys.has('ShiftLeft') || keys.has('ShiftRight'),
      jumpQueued,
      crouchPressed: crouchQueued,
      leanLeftPressed: leanLeftQueued,
      leanRightPressed: leanRightQueued,
      aiming: aimHeld && inventory.active === 'm4a1' && gunState.reloading <= 0,
    };
  }

  function onKeyDown(e: KeyboardEvent): void {
    if (!locked) return;
    if (e.code === 'Space' || e.code === 'ArrowUp' || e.code === 'ArrowDown' || e.code === 'ArrowLeft' || e.code === 'ArrowRight') {
      e.preventDefault();
    }
    if (e.code === 'Space' && !e.repeat) jumpQueued = true;
    if ((e.code === 'ControlLeft' || e.code === 'ControlRight') && !e.repeat) crouchQueued = true;
    if (e.code === 'KeyQ' && !e.repeat) leanLeftQueued = true;
    if (e.code === 'KeyE' && !e.repeat) leanRightQueued = true;
    if (e.code === 'KeyF' && !e.repeat) interactQueued = true;
    if (e.code === 'KeyR' && !e.repeat) reloadQueued = true;
    if ((e.code === 'Digit1' || e.code === 'Digit2' || e.code === 'Digit3') && !e.repeat) {
      inventory.pressSlot(Number(e.code.slice(5)) - 1);
    }
    keys.add(e.code);
  }

  function onKeyUp(e: KeyboardEvent): void {
    keys.delete(e.code);
  }

  function onMouseMove(e: MouseEvent): void {
    if (!locked || destroyed) return;
    if (skipMouse) {
      skipMouse = false;
      return;
    }
    player.look(e.movementX, e.movementY);
  }

  function onMouseDown(e: MouseEvent): void {
    if (!locked) return;
    if (e.button === 0) {
      fireHeld = true;
      firePress();
    } else if (e.button === 2) {
      aimHeld = true;
    }
  }

  function onMouseUp(e: MouseEvent): void {
    if (e.button === 0) fireHeld = false;
    else if (e.button === 2) aimHeld = false;
  }

  function onWheel(e: WheelEvent): void {
    if (!locked || e.deltaY === 0) return;
    e.preventDefault();
    inventory.scroll(e.deltaY > 0 ? 1 : -1);
  }

  function onContextMenu(e: Event): void {
    e.preventDefault();
  }

  function onResize(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }

  function onVeilClick(e: MouseEvent): void {
    const target = e.target as HTMLElement;
    if (target.closest('button')) return;
    requestLock();
  }

  document.addEventListener('pointerlockchange', onLockChange, { signal });
  document.addEventListener('pointerlockerror', onLockError, { signal });
  window.addEventListener('keydown', onKeyDown, { signal });
  window.addEventListener('keyup', onKeyUp, { signal });
  window.addEventListener('blur', () => {
    keys.clear();
    fireHeld = false;
    aimHeld = false;
  }, { signal });
  document.addEventListener('mousemove', onMouseMove, { signal });
  document.addEventListener('mousedown', onMouseDown, { signal });
  document.addEventListener('mouseup', onMouseUp, { signal });
  document.addEventListener('wheel', onWheel, { signal, passive: false });
  window.addEventListener('contextmenu', onContextMenu, { signal });
  window.addEventListener('resize', onResize, { signal });
  veil.addEventListener('click', onVeilClick, { signal });
  resumeBtn.addEventListener('click', () => requestLock(), { signal });
  abortBtn.addEventListener('click', () => onExit(), { signal });

  showVeil('ready');

  /* --- item + weapon systems ----------------------------------------------- */

  const raycaster = new THREE.Raycaster();
  const rayNdc = new THREE.Vector2();
  const tmpV = new THREE.Vector3();
  const tmpV2 = new THREE.Vector3();
  const markNormal = new THREE.Vector3();
  const normalMat = new THREE.Matrix3();

  let lastActive: ItemId | null = null;

  function updateActiveItem(): void {
    const active = inventory.active;
    if (active === lastActive) return;
    lastActive = active;
    viewmodel.setItem(active);
    if (active !== 'm4a1') {
      gunState.reloading = 0;
      aimHeld = false;
    }
    if (active === 'flashlight') viewmodel.setLightOn(lightOn);
  }

  // generous invisible hit volume so small spinning items are easy to look at
  const pickupProxyMat = new THREE.MeshBasicMaterial({ visible: false });
  const pickupProxyGeo = new THREE.SphereGeometry(0.33, 8, 6);

  function spawnPickup(id: PickupId, x: number, y: number, z: number, flying = false, vel?: THREE.Vector3): WorldPickup {
    const group = id === 'ammo' ? buildAmmoMesh(models) : buildItemMesh(id, models).group;
    group.traverse((o) => {
      o.userData.pickupRoot = group;
      o.castShadow = true;
    });
    const proxy = new THREE.Mesh(pickupProxyGeo, pickupProxyMat);
    proxy.position.set(0, 0.02, -0.04);
    proxy.castShadow = false;
    proxy.userData.pickupRoot = group;
    proxy.userData.pickupProxy = true;
    group.add(proxy);
    const p: WorldPickup = {
      id,
      group,
      pos: new THREE.Vector3(x, y, z),
      vel: vel ?? new THREE.Vector3(),
      flying,
      spinAxis: new THREE.Vector3(0, 1, 0),
      spinSpeed: 0.9,
      age: Math.random() * 6,
      seed: Math.random() * Math.PI * 2,
      bounced: false,
    };
    group.userData.pickup = p;
    group.rotation.y = p.seed;
    scene.add(group);
    pickups.push(p);
    pickupRoots.push(group);
    return p;
  }

  function removePickup(p: WorldPickup): void {
    scene.remove(p.group);
    // drop the shared invisible look-volume before releasing instance materials
    for (const c of [...p.group.children]) {
      if (c.userData.pickupProxy) p.group.remove(c);
    }
    disposeInstance(p.group);
    const i = pickups.indexOf(p);
    if (i >= 0) pickups.splice(i, 1);
    const j = pickupRoots.indexOf(p.group);
    if (j >= 0) pickupRoots.splice(j, 1);
  }

  function findLookedPickup(): WorldPickup | null {
    if (destroyed) return null;
    raycaster.setFromCamera(rayNdc.set(0, 0), camera);
    raycaster.far = 3.7;
    const hits = raycaster.intersectObjects(pickupRoots, true);
    raycaster.far = Infinity;
    for (const h of hits) {
      const root = h.object.userData.pickupRoot as THREE.Object3D | undefined;
      const p = root?.userData.pickup as WorldPickup | undefined;
      if (p && !p.flying) return p;
    }
    return null;
  }

  function onInteract(): void {
    const looked = findLookedPickup();
    if (looked && looked.id === 'ammo') {
      // ammo boxes only register when the reserve isn't already full
      if (gunState.reserve < GUN.reserveMax) {
        gunState.reserve = Math.min(GUN.reserveMax, gunState.reserve + AMMO_BOX_ROUNDS);
        removePickup(looked);
        audio.pickup();
        return;
      }
    } else if (looked) {
      const id = looked.id as ItemId; // 'ammo' handled above
      const gx = looked.pos.x;
      const gy = looked.pos.y;
      const gz = looked.pos.z;
      removePickup(looked);
      if (inventory.firstEmpty() >= 0) {
        inventory.add(id);
      } else {
        const dropped = inventory.swapActive(id);
        if (dropped) spawnPickup(dropped, gx, gy, gz);
      }
      audio.pickup();
      return;
    }
    if (!inventory.active) return;
    const id = inventory.takeActive();
    if (!id) return;
    if (id === 'm4a1') gunState.reloading = 0;
    camera.getWorldDirection(tmpV);
    const start = tmpV2.copy(camera.position).addScaledVector(tmpV, 0.45);
    start.y -= 0.12;
    const vel = tmpV.clone().multiplyScalar(9.2);
    vel.y += 1.7;
    vel.x += player.velocity.x * 0.5;
    vel.z += player.velocity.z * 0.5;
    const p = spawnPickup(id, start.x, start.y, start.z, true, vel);
    p.spinAxis.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize();
    p.spinSpeed = 8 + Math.random() * 6;
    p.vel.copy(vel);
    audio.throwItem();
  }

  function groundHeightAt(x: number, z: number, fromY: number): number {
    let g = 0;
    for (const c of colliders) {
      if (x < c.minX || x > c.maxX || z < c.minZ || z > c.maxZ) continue;
      if (c.maxY <= fromY + 0.12 && c.maxY > g) g = c.maxY;
    }
    return g;
  }

  function updatePickups(dt: number, simulate: boolean): void {
    const r = 0.1;
    for (const p of pickups) {
      p.age += dt;
      if (p.flying && simulate) {
        p.vel.y -= 21 * dt;
        p.pos.addScaledVector(p.vel, dt);
        p.group.rotateOnWorldAxis(p.spinAxis, p.spinSpeed * dt);
        for (const c of colliders) {
          if (p.pos.y < c.minY || p.pos.y > c.maxY) continue;
          if (p.pos.y > c.maxY - 0.14 && p.vel.y <= 0) continue; // landing on the top face
          if (p.pos.x > c.minX - r && p.pos.x < c.maxX + r && p.pos.z > c.minZ - r && p.pos.z < c.maxZ + r) {
            const dl = p.pos.x - (c.minX - r);
            const dr = c.maxX + r - p.pos.x;
            const db = p.pos.z - (c.minZ - r);
            const df = c.maxZ + r - p.pos.z;
            const m = Math.min(dl, dr, db, df);
            if (m === dl) {
              p.pos.x = c.minX - r;
              if (p.vel.x > 0) p.vel.x *= -0.35;
            } else if (m === dr) {
              p.pos.x = c.maxX + r;
              if (p.vel.x < 0) p.vel.x *= -0.35;
            } else if (m === db) {
              p.pos.z = c.minZ - r;
              if (p.vel.z > 0) p.vel.z *= -0.35;
            } else {
              p.pos.z = c.maxZ + r;
              if (p.vel.z < 0) p.vel.z *= -0.35;
            }
          }
        }
        const gy = groundHeightAt(p.pos.x, p.pos.z, p.pos.y);
        if (p.pos.y - 0.12 < gy) {
          p.pos.y = gy + 0.12;
          if (p.vel.y < 0) {
            const impact = -p.vel.y;
            p.vel.y = impact > 1.6 ? impact * 0.36 : 0;
            p.vel.x *= 0.62;
            p.vel.z *= 0.62;
            if (!p.bounced && impact > 2.5) {
              p.bounced = true;
              audio.drop();
            }
            if (Math.abs(p.vel.y) < 1.3 && Math.hypot(p.vel.x, p.vel.z) < 0.6) {
              p.flying = false;
              p.vel.set(0, 0, 0);
              p.pos.y = gy;
              if (!p.bounced) audio.drop();
              p.bounced = true;
            }
          }
        }
      }
      if (!p.flying) {
        const hover = 0.46 + Math.sin(p.age * 2.2) * 0.05;
        p.group.position.set(p.pos.x, p.pos.y + hover, p.pos.z);
        p.group.rotation.set(0.05, p.age * 0.9 + p.seed, 0);
      } else {
        p.group.position.copy(p.pos);
      }
    }
  }

  const marks: THREE.Mesh[] = [];
  let markIdx = 0;
  const markGeo = new THREE.CircleGeometry(0.032, 8);
  const markMat = new THREE.MeshBasicMaterial({
    color: 0x15120e,
    transparent: true,
    opacity: 0.8,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -3,
  });

  function spawnBulletMark(point: THREE.Vector3, object: THREE.Object3D, faceNormal: THREE.Vector3 | null): void {
    let mark: THREE.Mesh;
    if (marks.length < 40) {
      mark = new THREE.Mesh(markGeo, markMat);
      scene.add(mark);
      marks.push(mark);
    } else {
      mark = marks[markIdx % marks.length];
      markIdx++;
    }
    mark.visible = true;
    markNormal.copy(faceNormal ?? tmpV.set(0, 1, 0));
    normalMat.getNormalMatrix(object.matrixWorld);
    markNormal.applyMatrix3(normalMat).normalize();
    mark.position.copy(point).addScaledVector(markNormal, 0.012);
    mark.lookAt(tmpV2.copy(mark.position).add(markNormal));
    mark.rotateZ(Math.random() * Math.PI * 2);
    mark.scale.setScalar(0.75 + Math.random() * 0.6);
  }

  function flashHitmarker(kill: boolean): void {
    hitmarkerEl.classList.remove('is-on', 'is-kill');
    void hitmarkerEl.offsetWidth;
    hitmarkerEl.classList.add('is-on');
    if (kill) hitmarkerEl.classList.add('is-kill');
  }

  function shoot(): void {
    gunState.mag -= 1;
    gunState.cooldown = 60 / GUN.rpm;
    audio.rifle();
    viewmodel.fire();
    const aim = player.aim;
    const speed = Math.hypot(player.velocity.x, player.velocity.z);
    const spread =
      THREE.MathUtils.lerp(GUN.spreadHip, GUN.spreadAim, aim) + Math.min(1, speed / 6.6) * 0.016 * (1 - aim * 0.7);
    player.applyRecoil(
      GUN.recoilUp * (1 - aim * 0.28),
      (Math.random() * 2 - 1) * GUN.recoilSide * (1 - aim * 0.4),
    );
    const halfTan = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    const nx = ((Math.random() + Math.random() - 1) * spread) / halfTan;
    const ny = ((Math.random() + Math.random() - 1) * spread) / halfTan;
    raycaster.setFromCamera(rayNdc.set(nx, ny), camera);
    raycaster.far = 120;
    const hits = raycaster.intersectObjects(shootables, false);
    raycaster.far = Infinity;
    const hit = hits[0];
    if (!hit) return;
    const zone = hit.object.userData.dummyZone as DummyZone | undefined;
    if (zone) {
      const dmg = Math.round(GUN.damage * (zone === 'head' ? GUN.headMul : 1) + (Math.random() * 4 - 2));
      const res = dummy.hit(dmg, zone, hit.point);
      audio.hit();
      flashHitmarker(res.killed);
    } else {
      spawnBulletMark(hit.point, hit.object, hit.face ? hit.face.normal : null);
      audio.impact(hit.object.userData.surface === 'wood' ? 'wood' : 'metal');
    }
  }

  function resolveKnifeHit(): void {
    raycaster.setFromCamera(rayNdc.set(0, 0), camera);
    raycaster.far = KNIFE.range;
    const hits = raycaster.intersectObjects(dummy.targets, false);
    raycaster.far = Infinity;
    const hit = hits[0];
    if (!hit) return;
    const zone = hit.object.userData.dummyZone as DummyZone;
    const res = dummy.hit(KNIFE.damage, zone, hit.point);
    audio.knifeHit();
    flashHitmarker(res.killed);
  }

  function firePress(): void {
    const active = inventory.active;
    if (active === 'okc3s') {
      if (knifeCooldown > 0) return;
      knifeCooldown = KNIFE.cooldown;
      knifeHitTimer = KNIFE.hitDelay;
      viewmodel.startSwing();
      audio.knifeSwing();
    } else if (active === 'flashlight') {
      lightOn = !lightOn;
      viewmodel.setLightOn(lightOn);
      audio.click();
    }
  }

  function startReload(): void {
    if (gunState.reloading > 0 || gunState.mag >= GUN.magSize || gunState.reserve <= 0) return;
    gunState.reloading = GUN.reloadTime;
    viewmodel.startReload(GUN.reloadTime);
    audio.reload();
  }

  function updateWeapons(dt: number): void {
    gunState.cooldown = Math.max(0, gunState.cooldown - dt);
    if (knifeCooldown > 0) knifeCooldown = Math.max(0, knifeCooldown - dt);
    if (gunState.reloading > 0) {
      gunState.reloading -= dt;
      if (gunState.reloading <= 0) {
        gunState.reloading = 0;
        const take = Math.min(GUN.magSize - gunState.mag, gunState.reserve);
        gunState.mag += take;
        gunState.reserve -= take;
      }
    }
    if (knifeHitTimer > 0) {
      knifeHitTimer -= dt;
      if (knifeHitTimer <= 0) {
        knifeHitTimer = -1;
        resolveKnifeHit();
      }
    }
    if (inventory.active !== 'm4a1') {
      gunState.reloading = 0;
      dryLatch = false;
    }
  }

  function updateTorch(dt: number): void {
    const on = locked && inventory.active === 'flashlight' && lightOn;
    const target = on ? 135 : 0;
    torch.intensity += (target - torch.intensity) * (1 - Math.exp(-dt * 18));
    torch.visible = on || torch.intensity > 0.2;
  }

  let slotSig = '';
  let ammoSig = '';
  let promptSig = '';
  let lastHealthPct = -1;

  function updateHud(): void {
    const pct = Math.round(Math.max(0, Math.min(100, player.health)));
    if (pct !== lastHealthPct) {
      lastHealthPct = pct;
      healthFill.style.width = `${pct}%`;
      healthFill.classList.toggle('is-low', pct < 35);
    }

    const sig = inventory.slots.join(',') + '|' + inventory.selected + '|' + inventory.equipped;
    if (sig !== slotSig) {
      slotSig = sig;
      slotEls.forEach((el, i) => {
        const id = inventory.slots[i];
        el.classList.toggle('is-filled', id !== null);
        el.classList.toggle('is-active', inventory.equipped && inventory.selected === i);
        const name = el.querySelector('.g-slot-name') as HTMLElement;
        name.textContent = id ? ITEM_DEFS[id].short : 'Empty';
      });
    }

    const active = inventory.active;
    const isGun = active === 'm4a1';
    const asig = `${isGun}|${gunState.mag}|${gunState.reserve}|${gunState.reloading > 0 ? 1 : 0}`;
    if (asig !== ammoSig) {
      ammoSig = asig;
      ammoEl.classList.toggle('is-on', isGun);
      if (isGun) {
        ammoMag.textContent = String(gunState.mag).padStart(2, '0');
        ammoReserve.textContent = String(gunState.reserve);
        ammoMag.classList.toggle('is-low', gunState.mag <= 6);
        ammoState.textContent =
          gunState.reloading > 0 ? 'Reloading' : gunState.mag === 0 ? (gunState.reserve > 0 ? 'Empty · R' : 'Empty') : '';
      }
    }

    crosshairEl.classList.toggle('is-ads', active === 'm4a1' && player.aim > 0.55);
    crosshairEl.classList.toggle('is-melee', active === 'okc3s');

    // Interaction prompt only — no control hints while holding an item.
    let text = '';
    if (locked) {
      const looked = findLookedPickup();
      if (looked) {
        if (looked.id === 'ammo') {
          const full = gunState.reserve >= GUN.reserveMax;
          text = full
            ? inventory.active
              ? 'Ammo Full  ·  F Throw'
              : 'Ammo Full'
            : `F  ·  Take ${AMMO_DEF.name} (+${AMMO_BOX_ROUNDS})`;
        } else {
          const def = ITEM_DEFS[looked.id];
          text = inventory.full ? `F  ·  Swap for ${def.name}` : `F  ·  Pick up ${def.name}`;
        }
      }
    }
    if (text !== promptSig) {
      promptSig = text;
      promptEl.textContent = text;
      promptEl.classList.toggle('is-on', text !== '');
    }
  }

  // starting item pickups scattered across the spawn yard
  spawnPickup('m4a1', -1.7, 0, 14.3);
  spawnPickup('okc3s', 1.7, 0, 14.0);
  spawnPickup('flashlight', 0.0, 0, 12.6);

  // ammo boxes around the yard — F tops up the rifle reserve (+60, capped at 120)
  spawnPickup('ammo', 2.8, 0.25, 15.5); // on the low step by spawn
  spawnPickup('ammo', -8.0, 0, 13.5); // in front of the left crate stack
  spawnPickup('ammo', 14.8, 0, 12.8); // right yard, by the east wall
  spawnPickup('ammo', 0.2, 0, -7.0); // down the corridor in the back yard

  /* --- loop ---------------------------------------------------------------- */
  let last = 0;

  function frame(now: number): void {
    if (destroyed) return;
    const dt = last === 0 ? 0 : Math.min((now - last) / 1000, 0.05);
    last = now;

    if (locked) {
      if (interactQueued) {
        interactQueued = false;
        onInteract();
      }
      if (reloadQueued) {
        reloadQueued = false;
        if (inventory.active === 'm4a1') startReload();
      }
      updateActiveItem();
      updateWeapons(dt);
      if (inventory.active === 'm4a1' && fireHeld && gunState.reloading <= 0) {
        if (gunState.mag <= 0) {
          if (!dryLatch) {
            dryLatch = true;
            audio.dryFire();
            if (gunState.reserve > 0) startReload();
          }
        } else if (gunState.cooldown <= 0) {
          shoot();
        }
      }
      if (!fireHeld) dryLatch = false;

      player.update(dt, readMove());
      jumpQueued = false;
      crouchQueued = false;
      leanLeftQueued = false;
      leanRightQueued = false;
      for (const ev of player.events) {
        if (ev.type === 'step') audio.step(ev.kind);
        else if (ev.type === 'jump') audio.jump();
        else audio.land(ev.impact);
      }
      player.events.length = 0;
      dummy.update(dt);
    } else {
      updateActiveItem();
    }
    updatePickups(dt, locked);
    updateTorch(dt);
    player.applyCamera(camera, dt);
    const activeNow = inventory.active;
    viewmodel.update(dt, {
      aiming: locked && activeNow === 'm4a1' && aimHeld && gunState.reloading <= 0,
      speed: Math.hypot(player.velocity.x, player.velocity.z),
      onGround: player.onGround,
      motion: opts.motionEnabled !== false,
    });
    updateHud();
    renderer.render(scene, camera);
  }

  renderer.setAnimationLoop(frame);

  // read-only diagnostics for automated tests
  (window as unknown as Record<string, unknown>).__droydMission = {
    getState: () => ({
      ...player.debugState(),
      locked,
      everLocked,
      veilHidden: veil.classList.contains('is-hidden'),
      camera: {
        x: camera.position.x,
        y: camera.position.y,
        z: camera.position.z,
        fov: camera.fov,
        roll: camera.rotation.z,
      },
      inventory: {
        slots: [...inventory.slots],
        selected: inventory.selected,
        equipped: inventory.equipped,
        active: inventory.active,
      },
      gun: { mag: gunState.mag, reserve: gunState.reserve, reloading: gunState.reloading },
      lightOn,
      torch: torch.intensity,
      dummy: { hp: dummy.hp, maxHp: dummy.maxHp, alive: dummy.alive, x: dummy.position.x, z: dummy.position.z },
      pickups: pickups.map((p) => ({
        id: p.id,
        x: +p.pos.x.toFixed(2),
        y: +p.pos.y.toFixed(2),
        z: +p.pos.z.toFixed(2),
        flying: p.flying,
      })),
      viewmodel: viewmodel.debugState(),
      looked: findLookedPickup()?.id ?? null,
      prompt: promptEl.textContent ?? '',
    }),
    damagePlayer: (n: number) => player.damage(n),
  };

  return {
    requestStart(): void {
      requestLock();
    },
    dispose(): void {
      if (destroyed) return;
      destroyed = true;
      ac.abort();
      renderer.setAnimationLoop(null);
      if (document.pointerLockElement === canvas) document.exitPointerLock();
      delete (window as unknown as Record<string, unknown>).__droydMission;

      scene.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        // model-template geometry is shared across missions and stays loaded
        if (mesh.geometry && !mesh.geometry.userData.shared) mesh.geometry.dispose();
        const mat = mesh.material as THREE.Material | THREE.Material[] | undefined;
        if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
        else if (mat) mat.dispose();
      });
      for (const t of textures) t.dispose();
      skyTex.dispose();

      markGeo.dispose();
      markMat.dispose();
      pickupProxyGeo.dispose();
      pickupProxyMat.dispose();
      renderer.shadowMap.enabled = false;
      renderer.toneMappingExposure = 1.0;
      window.clearTimeout(titleTimer);
      hudTitle.classList.remove('is-out');
      promptEl.classList.remove('is-on');
      promptEl.textContent = '';
      hitmarkerEl.classList.remove('is-on', 'is-kill');
      crosshairEl.classList.remove('is-ads', 'is-melee');
      ammoEl.classList.remove('is-on');
      healthFill.style.width = '100%';
      healthFill.classList.remove('is-low');
      ui.hidden = true;
      veil.classList.remove('is-hidden');
      keys.clear();
    },
  };
}
