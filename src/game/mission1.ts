// language: TypeScript, file: src/game/mission1.ts
// Operation 01 — Training Grounds. Test range for the movement engine: a walled
// concrete yard on a flat plane, a handful of cover walls, crates and pillars,
// and a pointer-locked CoD-style FPS controller.

import * as THREE from 'three';
import type { MenuAudio } from '../menu/audio';
import { Player, PLAYER, type Collider, type MoveInput } from './movement';

export interface MissionOneOptions {
  renderer: THREE.WebGLRenderer;
  canvas: HTMLCanvasElement;
  audio: MenuAudio;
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
  const { renderer, canvas, audio, onExit } = opts;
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

  /* --- HUD / veil ---------------------------------------------------------- */
  const ui = document.getElementById('game-ui') as HTMLElement;
  const veil = document.getElementById('g-veil') as HTMLElement;
  const veilTitle = document.getElementById('g-veil-title') as HTMLElement;
  const veilText = document.getElementById('g-veil-text') as HTMLElement;
  const resumeBtn = document.getElementById('g-resume') as HTMLButtonElement;
  const abortBtn = document.getElementById('g-abort') as HTMLButtonElement;
  const hudTitle = document.getElementById('g-hud-tl') as HTMLElement;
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
  }, { signal });
  document.addEventListener('mousemove', onMouseMove, { signal });
  window.addEventListener('resize', onResize, { signal });
  veil.addEventListener('click', onVeilClick, { signal });
  resumeBtn.addEventListener('click', () => requestLock(), { signal });
  abortBtn.addEventListener('click', () => onExit(), { signal });

  showVeil('ready');

  /* --- loop ---------------------------------------------------------------- */
  let last = 0;

  function frame(now: number): void {
    if (destroyed) return;
    const dt = last === 0 ? 0 : Math.min((now - last) / 1000, 0.05);
    last = now;

    if (locked) {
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
    }
    player.applyCamera(camera, dt);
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
    }),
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
        if (mesh.geometry) mesh.geometry.dispose();
        const mat = mesh.material as THREE.Material | THREE.Material[] | undefined;
        if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
        else if (mat) mat.dispose();
      });
      for (const t of textures) t.dispose();
      skyTex.dispose();

      renderer.shadowMap.enabled = false;
      renderer.toneMappingExposure = 1.0;
      window.clearTimeout(titleTimer);
      hudTitle.classList.remove('is-out');
      ui.hidden = true;
      veil.classList.remove('is-hidden');
      keys.clear();
    },
  };
}
