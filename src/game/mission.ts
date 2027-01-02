// language: TypeScript, file: src/game/mission.ts
// Shared mission shell — everything a launch needs regardless of level: scene +
// camera + renderer state, pointer lock and pause veil, the Player, inventory,
// M4A1 / OKC-3S / flashlight, viewmodel, torch, pickup physics, bullet marks,
// HUD, damageable registry, the frame loop, debug hook and disposal.
// A mission is a MissionDef (see missions/testRange.ts): it builds its world
// into the context, returns the spawn point, lists starting pickups, and can
// hook per-frame update / debug / dispose. The shell knows nothing about any
// particular level.

import * as THREE from 'three';
import type { MenuAudio } from '../menu/audio';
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
import { disposeInstance, type GameModels, type SoldierAssets } from './models';
import { Player, PLAYER, type Collider, type MoveInput } from './movement';
import { Viewmodel } from './viewmodel';

/* --------------------------------------------------------------------------
   Public types
   -------------------------------------------------------------------------- */

export interface MissionOptions {
  renderer: THREE.WebGLRenderer;
  canvas: HTMLCanvasElement;
  audio: MenuAudio;
  models: GameModels;
  /** Rigged soldier template + animation clips for enemy missions. */
  soldier: SoldierAssets;
  onExit: () => void;
  motionEnabled?: boolean;
}

export interface MissionHandle {
  /** Ask for pointer lock — call from inside the launch gesture. */
  requestStart(): void;
  dispose(): void;
}

export type HitZone = 'head' | 'body';

/** Noise cues enemies can hear: rifle fire, footsteps, knife work, falling bodies, thrown items. */
export type NoiseKind = 'gunshot' | 'footstep' | 'knife' | 'impact' | 'enemyGunshot';

export interface NoiseEvent {
  x: number;
  y: number;
  z: number;
  /** Audible radius in metres. */
  radius: number;
  kind: NoiseKind;
}

/** Context handed to Damageable.applyHit so targets know how they were hit. */
export interface AttackInfo {
  source: 'bullet' | 'knife';
  /** Player was crouched (stealthing) at the moment of the hit. */
  stealth: boolean;
  /** Attacker feet position (player). */
  from: THREE.Vector3;
}

/**
 * Anything bullets and the knife can hurt (training dummy, enemies).
 * Every mesh in `targets` joins the hit raycasts and must carry
 * `userData.hitZone` ('head' | 'body'); the shell tags `userData.damageable`.
 */
export interface Damageable {
  targets: THREE.Object3D[];
  applyHit(
    damage: number,
    zone: HitZone,
    point: THREE.Vector3,
    info?: AttackInfo,
  ): { killed: boolean; ignored?: boolean };
}

export interface VeilCopy {
  title: string;
  text: string;
  action: string;
}

export interface WorldPickup {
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

export interface PickupSpawn {
  id: PickupId;
  x: number;
  y: number;
  z: number;
}

/** Services the shell hands to a mission definition. */
export interface MissionContext {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  models: GameModels;
  soldier: SoldierAssets;
  audio: MenuAudio;
  /** Textures created by the mission — push here so the shell disposes them on exit. */
  textures: THREE.Texture[];
  /** Solid world AABBs (player + thrown pickups collide, pickups bounce off). */
  colliders: Collider[];
  /** Static geometry bullets leave marks on (floors, walls, crates). */
  shootables: THREE.Object3D[];
  /** Register a damageable target; its meshes join the bullet + knife raycasts. */
  addDamageable(target: Damageable): void;
  /** Spawn a pickup at runtime (starting pickups come from MissionDef.pickups). */
  spawnPickup(id: PickupId, x: number, y: number, z: number, flying?: boolean, vel?: THREE.Vector3): WorldPickup;
}

export interface MissionSpawn {
  spawn: THREE.Vector3;
  yaw?: number;
}

/** MissionContext plus live combat state for per-frame mission updates. */
export interface MissionUpdateContext extends MissionContext {
  player: Player;
  /** Noises raised this frame (player weapons / steps; enemies may append their own gunfire). Cleared each frame. */
  noises: NoiseEvent[];
  /** Damage the player from a world source (enemy fire): flashes the hit vignette and plays the hurt cue. */
  damagePlayer(amount: number): void;
}

export interface MissionDef {
  /** Stable id, e.g. 'testRange'. */
  id: string;
  /** HUD top-left tag (slides off-screen left after 5 s). */
  hudTag?: { kicker: string; title: string; sub: string };
  /** Pause / KIA veil copy overrides. */
  veil?: { ready?: Partial<VeilCopy>; paused?: Partial<VeilCopy>; kia?: Partial<VeilCopy> };
  /** Build the world: environment, geometry, colliders, targets. Called once per launch. */
  build(ctx: MissionContext): MissionSpawn;
  /** Starting pickups in the world. */
  pickups?: PickupSpawn[];
  /** Per-frame gameplay while the player has control (enemies, scripts, dummy, …). */
  update?(dt: number, ctx: MissionUpdateContext): void;
  /** Player redeployed after being killed: reset waves, targets, scripts. */
  reset?(): void;
  /** Extra read-only fields merged into window.__droydMission.getState(). */
  debug?(): Record<string, unknown>;
  /** Extra test helpers merged into window.__droydMission (e.g. damageEnemy). */
  debugApi?: Record<string, (...args: never[]) => unknown>;
  /** Release mission-owned resources that are neither scene objects nor ctx.textures. */
  dispose?(): void;
}

/* --------------------------------------------------------------------------
   Shell
   -------------------------------------------------------------------------- */

const DEFAULT_VEIL: { ready: VeilCopy; paused: VeilCopy; kia: VeilCopy } = {
  ready: {
    title: 'Mission',
    text: 'Click to capture the mouse and take control.',
    action: 'Capture mouse',
  },
  paused: {
    title: 'Paused',
    text: 'Cursor released. Resume when ready, or abort back to the main menu.',
    action: 'Resume',
  },
  kia: {
    title: 'Killed in Action',
    text: 'You went down. Redeploy to reset the range and try again.',
    action: 'Redeploy',
  },
};

export function createMission(opts: MissionOptions, def: MissionDef): MissionHandle {
  const { renderer, canvas, audio, onExit, models } = opts;
  const ac = new AbortController();
  const { signal } = ac;
  let destroyed = false;

  /* --- renderer state for this scene -------------------------------------- */
  renderer.toneMappingExposure = 1.0;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.setSize(window.innerWidth, window.innerHeight, false);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(PLAYER.baseFov, window.innerWidth / window.innerHeight, 0.05, 240);
  scene.add(camera);

  const textures: THREE.Texture[] = [];
  const colliders: Collider[] = [];
  const shootTargets: THREE.Object3D[] = [];
  const damageableTargets: THREE.Object3D[] = [];

  const raycaster = new THREE.Raycaster();
  const rayNdc = new THREE.Vector2();
  const tmpV = new THREE.Vector3();
  const tmpV2 = new THREE.Vector3();
  const markNormal = new THREE.Vector3();
  const normalMat = new THREE.Matrix3();

  /* --- pickups ------------------------------------------------------------- */

  const pickups: WorldPickup[] = [];
  const pickupRoots: THREE.Object3D[] = [];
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

  const ctx: MissionContext = {
    scene,
    camera,
    renderer,
    models,
    soldier: opts.soldier,
    audio,
    textures,
    colliders,
    shootables: shootTargets,
    addDamageable(target: Damageable): void {
      for (const obj of target.targets) {
        obj.userData.damageable = target;
        damageableTargets.push(obj);
      }
    },
    spawnPickup,
  };

  /* --- mission builds its world ------------------------------------------- */
  const spawn = def.build(ctx);
  const shootables: THREE.Object3D[] = [...shootTargets, ...damageableTargets];

  /* --- player -------------------------------------------------------------- */
  const player = new Player(colliders, spawn.spawn, spawn.yaw ?? 0);
  player.reducedMotion = opts.motionEnabled === false;

  const inventory = new Inventory();
  const viewmodel = new Viewmodel(camera, textures, models);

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
  const damageEl = document.getElementById('g-damage') as HTMLElement | null;
  const slotEls = Array.from(document.querySelectorAll<HTMLElement>('#g-slots .g-slot'));
  ui.hidden = false;
  if (def.hudTag) {
    const kickerEl = hudTitle.querySelector<HTMLElement>('.g-kicker');
    const titleEl = hudTitle.querySelector<HTMLElement>('.g-title');
    const subEl = hudTitle.querySelector<HTMLElement>('.g-sub');
    if (kickerEl) kickerEl.textContent = def.hudTag.kicker;
    if (titleEl) titleEl.textContent = def.hudTag.title;
    if (subEl) subEl.textContent = def.hudTag.sub;
  }
  // mission tag slides off-screen left after 5 s
  hudTitle.classList.remove('is-out');
  const titleTimer = window.setTimeout(() => hudTitle.classList.add('is-out'), 5000);

  const veilCopy: { ready: VeilCopy; paused: VeilCopy; kia: VeilCopy } = {
    ready: { ...DEFAULT_VEIL.ready, ...def.veil?.ready },
    paused: { ...DEFAULT_VEIL.paused, ...def.veil?.paused },
    kia: { ...DEFAULT_VEIL.kia, ...def.veil?.kia },
  };

  let locked = false;
  let everLocked = false;
  let skipMouse = false;
  /** Player health hit zero: pointer released, KIA veil shown until redeploy. */
  let down = false;
  /** 0..1 red hit vignette pulse after enemy fire connects. */
  let hurtFlash = 0;
  /** Noises raised this frame (weapons, steps, enemies) — enemies read them in def.update. */
  const noises: NoiseEvent[] = [];

  function veilKind(): 'ready' | 'paused' | 'kia' {
    return down ? 'kia' : everLocked ? 'paused' : 'ready';
  }

  function showVeil(kind: 'ready' | 'paused' | 'kia'): void {
    const copy = veilCopy[kind];
    veilTitle.textContent = copy.title;
    veilText.textContent = copy.text;
    resumeBtn.textContent = copy.action;
    veil.classList.remove('is-hidden');
  }

  function hideVeil(): void {
    veil.classList.add('is-hidden');
  }

  function redeploy(): void {
    down = false;
    hurtFlash = 0;
    noises.length = 0;
    player.respawn();
    def.reset?.();
  }

  function requestLock(): void {
    if (destroyed || document.pointerLockElement === canvas) return;
    if (down) redeploy();
    try {
      const maybe = canvas.requestPointerLock() as unknown;
      if (maybe && typeof (maybe as Promise<void>).catch === 'function') {
        (maybe as Promise<void>).catch(() => {
          if (!destroyed) showVeil(veilKind());
        });
      }
    } catch {
      showVeil(veilKind());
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
      showVeil(veilKind());
    }
  }

  function onLockError(): void {
    if (destroyed) return;
    showVeil(veilKind());
  }

  /** Enemy fire (or other world damage) hitting the player: health, vignette pulse, hurt cue. */
  function applyPlayerDamage(amount: number): void {
    if (destroyed || down || amount <= 0 || player.health <= 0) return;
    player.damage(amount);
    hurtFlash = 1;
    audio.hurt();
  }

  const updateCtx: MissionUpdateContext = {
    ...ctx,
    player,
    noises,
    damagePlayer: applyPlayerDamage,
  };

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
              if (simulate) noises.push({ x: p.pos.x, y: p.pos.y, z: p.pos.z, radius: 5, kind: 'impact' });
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

  /* --- bullet marks -------------------------------------------------------- */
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

  /* --- weapons ------------------------------------------------------------- */

  function shoot(): void {
    gunState.mag -= 1;
    gunState.cooldown = 60 / GUN.rpm;
    audio.rifle();
    viewmodel.fire();
    noises.push({ x: player.position.x, y: player.position.y, z: player.position.z, radius: 38, kind: 'gunshot' });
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
    const target = hit.object.userData.damageable as Damageable | undefined;
    if (target) {
      const zone = (hit.object.userData.hitZone ?? 'body') as HitZone;
      const dmg = Math.round(GUN.damage * (zone === 'head' ? GUN.headMul : 1) + (Math.random() * 4 - 2));
      const res = target.applyHit(dmg, zone, hit.point, {
        source: 'bullet',
        stealth: player.crouching,
        from: new THREE.Vector3(player.position.x, player.position.y, player.position.z),
      });
      if (!res.ignored) {
        audio.hit();
        flashHitmarker(res.killed);
      }
    } else {
      spawnBulletMark(hit.point, hit.object, hit.face ? hit.face.normal : null);
      audio.impact(hit.object.userData.surface === 'wood' ? 'wood' : 'metal');
    }
  }

  function resolveKnifeHit(): void {
    raycaster.setFromCamera(rayNdc.set(0, 0), camera);
    raycaster.far = KNIFE.range;
    const hits = raycaster.intersectObjects(damageableTargets, false);
    raycaster.far = Infinity;
    const hit = hits[0];
    if (!hit) return;
    const target = hit.object.userData.damageable as Damageable;
    const zone = (hit.object.userData.hitZone ?? 'body') as HitZone;
    noises.push({ x: player.position.x, y: player.position.y, z: player.position.z, radius: 6, kind: 'knife' });
    const res = target.applyHit(KNIFE.damage, zone, hit.point, {
      source: 'knife',
      stealth: player.crouching,
      from: new THREE.Vector3(player.position.x, player.position.y, player.position.z),
    });
    if (!res.ignored) {
      audio.knifeHit();
      flashHitmarker(res.killed);
    }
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

  /* --- HUD ----------------------------------------------------------------- */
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
          const itemDef = ITEM_DEFS[looked.id];
          text = inventory.full ? `F  ·  Swap for ${itemDef.name}` : `F  ·  Pick up ${itemDef.name}`;
        }
      }
    }
    if (text !== promptSig) {
      promptSig = text;
      promptEl.textContent = text;
      promptEl.classList.toggle('is-on', text !== '');
    }
  }

  /* --- starting pickups ---------------------------------------------------- */
  for (const p of def.pickups ?? []) spawnPickup(p.id, p.x, p.y, p.z);

  /* --- loop ---------------------------------------------------------------- */
  let last = 0;
  let lastHurtOpacity = -1;

  function triggerDown(): void {
    down = true;
    hurtFlash = 1;
    fireHeld = false;
    aimHeld = false;
    if (document.pointerLockElement === canvas) document.exitPointerLock();
    else showVeil('kia');
  }

  function frame(now: number): void {
    if (destroyed) return;
    const dt = last === 0 ? 0 : Math.min((now - last) / 1000, 0.05);
    last = now;

    if (locked) {
      noises.length = 0;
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
        if (ev.type === 'step') {
          audio.step(ev.kind);
          const radius = ev.kind === 'sprint' ? 11 : ev.kind === 'walk' ? 5.5 : 0.85;
          noises.push({ x: player.position.x, y: player.position.y, z: player.position.z, radius, kind: 'footstep' });
        } else if (ev.type === 'jump') {
          audio.jump();
          noises.push({ x: player.position.x, y: player.position.y, z: player.position.z, radius: 3, kind: 'footstep' });
        } else {
          audio.land(ev.impact);
          noises.push({
            x: player.position.x,
            y: player.position.y,
            z: player.position.z,
            radius: Math.min(11, 4 + ev.impact * 0.6),
            kind: 'footstep',
          });
        }
      }
      player.events.length = 0;
      def.update?.(dt, updateCtx);
      if (player.health <= 0 && !down) triggerDown();
      if (hurtFlash > 0) hurtFlash = Math.max(0, hurtFlash - dt * 1.35);
    } else {
      updateActiveItem();
    }
    if (damageEl) {
      const op = hurtFlash > 0 ? +Math.min(1, 0.25 + hurtFlash * 0.75).toFixed(2) : 0;
      if (op !== lastHurtOpacity) {
        lastHurtOpacity = op;
        damageEl.style.opacity = String(op);
      }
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

  // read-only diagnostics for automated tests (def.debug() adds mission fields,
  // def.debugApi() adds test helpers)
  const debugApi: Record<string, unknown> = {
    getState: () => ({
      ...player.debugState(),
      locked,
      everLocked,
      down,
      hurt: +hurtFlash.toFixed(2),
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
      ...(def.debug?.() ?? {}),
    }),
    damagePlayer: (n: number) => applyPlayerDamage(n),
    healPlayer: (n: number) => {
      player.health = Math.min(PLAYER.maxHealth, player.health + Math.max(0, n));
    },
    teleportPlayer: (x: number, z: number, yaw?: number, pitch?: number) => {
      player.position.set(x, 0, z);
      player.velocity.set(0, 0, 0);
      if (typeof yaw === 'number') player.yaw = yaw;
      if (typeof pitch === 'number') player.pitch = pitch;
    },
  };
  for (const [name, fn] of Object.entries(def.debugApi ?? {})) debugApi[name] = fn;
  (window as unknown as Record<string, unknown>).__droydMission = debugApi;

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

      markGeo.dispose();
      markMat.dispose();
      pickupProxyGeo.dispose();
      pickupProxyMat.dispose();
      def.dispose?.();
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
      if (damageEl) {
        damageEl.style.opacity = '0';
        lastHurtOpacity = -1;
      }
      ui.hidden = true;
      veil.classList.remove('is-hidden');
      keys.clear();
    },
  };
}
