// language: TypeScript, file: src/game/enemy.ts
// 3D soldier enemies (Quaternius SWAT rig via SoldierRig). Each soldier is a
// small state machine:
//   patrol → suspicious → combat ⇄ cover → dead → respawn
// Senses: vision cone + line-of-sight against the world colliders (crouching
// shrinks their sight range to ~9.5 m, and out of the cone you are invisible),
// plus hearing (rifle fire, footsteps — crouch steps are nearly silent).
// Movement: all walking (patrol legs, investigating a noise, hunting a lost
// target, running to cover, peeking) follows NavGrid routes around walls and
// crates; close-range combat strafing probes ahead and turns aside instead of
// grinding into obstacles.
// Combat: reaction delay, aimed bursts with spread, 24-round mag with reloads,
// strafing/range keeping, and when hurt (< 44 HP) a run to the nearest cover
// point that blocks the player's line of sight, where they reload, hide, then
// pop out from a peek spot to fire. Stealth knife kills: a knife hit from
// behind (dot < −0.2) while the player is crouched and the soldier is not yet
// in combat kills instantly. After a death the soldier respawns at its post.

import * as THREE from 'three';
import type { MenuAudio } from '../menu/audio';
import type { AttackInfo, Damageable, HitZone, MissionUpdateContext, NoiseEvent } from './mission';
import type { GameModels, SoldierAssets } from './models';
import { PLAYER, type Collider, type Player } from './movement';
import { NavGrid, blockedAt, clamp, losBlocked, pathLength, slab } from './nav';
import { SoldierRig, type ClipName } from './soldier';

/* --------------------------------------------------------------------------
   Public data types
   -------------------------------------------------------------------------- */

export interface EnemySpawnDef {
  tag: string;
  x: number;
  z: number;
  /** Initial facing in radians (0 faces +Z). */
  yaw?: number;
  /** Waypoint loop [x, z] pairs; omitted = stand guard at the post. */
  patrol?: ReadonlyArray<readonly [number, number]>;
}

/** One authored cover slot: hide spot behind solid cover + peek spot with an angle on the yard. */
export interface CoverPair {
  hide: readonly [number, number];
  peek: readonly [number, number];
}

export interface EnemySquadOptions {
  spawns: EnemySpawnDef[];
  covers: CoverPair[];
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
}

type EnemyState = 'patrol' | 'suspicious' | 'combat' | 'cover' | 'dead';
type CoverPhase = 'run' | 'hide' | 'peek' | 'return';

interface EnemyHost {
  audio: MenuAudio;
  colliders: Collider[];
  nav: NavGrid;
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  covers: CoverPair[];
  spawnTracer(from: THREE.Vector3, to: THREE.Vector3): void;
}

/* --------------------------------------------------------------------------
   Tuning
   -------------------------------------------------------------------------- */

const MAX_HP = 100;
const MAG_SIZE = 24;
const RELOAD_TIME = 2.35;
const EYE_HEIGHT = 1.56;
const BODY_RADIUS = 0.36;
const WALK_SPEED = 1.5;
const INVESTIGATE_SPEED = 1.45;
const COVER_RUN_SPEED = 4.3;
const PEEK_SPEED = 3.3;
const SIGHT_RANGE = 30;
const CROUCH_SIGHT_RANGE = 9.5;
const COVER_TRIGGER_HP = 44;
const COVER_LOW_HP = 20;
const RESPAWN_TIME = 12;
const SHOT_INTERVAL = 0.1; // ~600 rpm
const INVESTIGATE_MAX_WALK = 16; // give up reaching a far noise after this many seconds
const INVESTIGATE_SCAN = 3.2; // look around at the noise source this long before giving up
const COVER_DETOUR_CAP = 2.5; // metres a cover route may add beyond 2.1× the straight line
const COVER_RUN_MAX = 26; // longest acceptable route to a cover slot

/* --------------------------------------------------------------------------
   Small math helpers
   -------------------------------------------------------------------------- */

function wrapAngle(a: number): number {
  return Math.atan2(Math.sin(a), Math.cos(a));
}

function gauss(): number {
  let u = 0;
  let v = 0;
  while (u === 0) u = Math.random();
  while (v === 0) v = Math.random();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

/* --------------------------------------------------------------------------
   One soldier
   -------------------------------------------------------------------------- */

export class SoldierEnemy implements Damageable {
  readonly tag: string;
  readonly group: THREE.Group;
  readonly targets: THREE.Object3D[] = [];
  readonly pos = new THREE.Vector3();
  readonly maxHp = MAX_HP;

  hp = MAX_HP;
  mag = MAG_SIZE;
  state: EnemyState = 'patrol';
  awareness = 0;
  seePlayer = false;
  reloadT = 0;
  coverPhase: CoverPhase | null = null;
  backstabbed = false;
  respawns = 0;

  private readonly rig: SoldierRig;
  private readonly host: EnemyHost;
  private readonly spawnX: number;
  private readonly spawnZ: number;
  private readonly homeYaw: number;
  private readonly patrol: ReadonlyArray<readonly [number, number]>;

  private yaw = 0;
  private wpIdx = 0;
  private waitT = 0.7;
  private scanT = 0;
  private lastWayYaw = 0;
  private fastTurn = false;

  private stimX = 0;
  private stimZ = 0;
  private investigateT = 0;
  private investScanT = 0;
  private investArrived = false;
  private stimDirty = false;
  private lastSeenX = 0;
  private lastSeenZ = 0;
  private lostT = 0;

  /** Walk route (waypoints, current index); empty when there is nothing to follow. */
  private path: Array<[number, number]> = [];
  private pathIdx = 0;
  private pathGoalX = 0;
  private pathGoalZ = 0;
  private pathStuckT = 0;
  private replanT = 0;
  private routeRetries = 0;

  private reactionT = 0;
  private burstLeft = 0;
  private burstCooldown = 0;
  private shotT = 0;
  private burstIdleT = 0;
  private firingAnimT = 0;
  private strafeDir = 1;
  private strafeT = 1;
  private moving = false;
  private hitStunT = 0;
  private deadT = 0;

  private coverUsed = false;
  private coverRetryT = 0;
  private hideX = 0;
  private hideZ = 0;
  private peekX = 0;
  private peekZ = 0;
  private hideT = 0;
  private peekT = 0;
  private flankT = 0;

  private alertShowT = 0;
  private animT = 0;
  private indicatorMode: '' | '?' | '!' = '';
  private readonly indicatorSprite: THREE.Sprite;
  private readonly indicatorMat: THREE.SpriteMaterial;
  private readonly indicatorTex: THREE.CanvasTexture;
  private readonly indicatorCv: HTMLCanvasElement;
  private readonly indicatorCtx: CanvasRenderingContext2D;

  constructor(
    scene: THREE.Scene,
    assets: SoldierAssets,
    models: GameModels,
    textures: THREE.Texture[],
    host: EnemyHost,
    def: EnemySpawnDef,
  ) {
    this.tag = def.tag;
    this.host = host;
    this.spawnX = def.x;
    this.spawnZ = def.z;
    this.homeYaw = def.yaw ?? 0;
    this.yaw = this.homeYaw;
    this.lastWayYaw = this.homeYaw;
    this.patrol = def.patrol ?? [];
    this.pos.set(def.x, 0, def.z);

    this.rig = new SoldierRig(assets, models.m4a1);
    this.group = this.rig.group;
    this.group.position.copy(this.pos);
    this.group.rotation.y = this.yaw;
    scene.add(this.group);

    for (const mesh of this.rig.hitMeshes) {
      mesh.userData.hitZone = (mesh.name.startsWith('Swat_Head') ? 'head' : 'body') as HitZone;
      mesh.userData.soldier = this;
      this.targets.push(mesh);
    }

    // floating awareness marker: "?" (curious / investigating) and "!" (spotted you)
    this.indicatorCv = document.createElement('canvas');
    this.indicatorCv.width = this.indicatorCv.height = 96;
    this.indicatorCtx = this.indicatorCv.getContext('2d')!;
    this.indicatorTex = new THREE.CanvasTexture(this.indicatorCv);
    this.indicatorTex.colorSpace = THREE.SRGBColorSpace;
    textures.push(this.indicatorTex);
    this.indicatorMat = new THREE.SpriteMaterial({
      map: this.indicatorTex,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      opacity: 0,
    });
    this.indicatorSprite = new THREE.Sprite(this.indicatorMat);
    this.indicatorSprite.position.set(0, 2.16, 0);
    this.indicatorSprite.scale.set(0.34, 0.34, 1);
    this.indicatorSprite.renderOrder = 14;
    this.indicatorSprite.visible = false;
    this.group.add(this.indicatorSprite);

    this.rig.play('Idle', { fade: 0.01 });
    this.rig.update(0);
  }

  /* --- Damageable --------------------------------------------------------- */

  applyHit(
    damage: number,
    _zone: HitZone,
    _point: THREE.Vector3,
    info?: AttackInfo,
  ): { killed: boolean; ignored?: boolean } {
    if (this.state === 'dead') return { killed: false, ignored: true };

    // stealth backstab: knife from behind while crouched and not yet in a firefight
    if (
      info &&
      info.source === 'knife' &&
      info.stealth &&
      (this.state === 'patrol' || this.state === 'suspicious')
    ) {
      const dx = info.from.x - this.pos.x;
      const dz = info.from.z - this.pos.z;
      const len = Math.hypot(dx, dz) || 1;
      const dot = (Math.sin(this.yaw) * dx + Math.cos(this.yaw) * dz) / len;
      if (dot < -0.2) {
        this.backstabbed = true;
        this.hp = 0;
        this.die();
        return { killed: true };
      }
    }

    this.hp = Math.max(0, this.hp - damage);
    this.rig.flashHit();
    if (this.hp <= 0) {
      this.die();
      return { killed: true };
    }

    if (this.state === 'patrol' || this.state === 'suspicious') {
      // being shot tells you exactly where the shooter is
      this.stimX = info ? info.from.x : this.pos.x;
      this.stimZ = info ? info.from.z : this.pos.z;
      this.awareness = 1;
      this.seePlayer = false;
      this.enterCombat();
    }
    if (!(this.state === 'cover' && this.coverPhase === 'hide')) {
      this.hitStunT = 0.3;
      this.rig.play(Math.random() < 0.5 ? 'HitRecieve' : 'HitRecieve_2', { loop: 'once', fade: 0.06, restart: true });
    }
    return { killed: false };
  }

  /** Test helper: apply raw damage as a bullet hit. */
  debugDamage(amount: number): boolean {
    const p = new THREE.Vector3(this.pos.x, 1.3, this.pos.z);
    this.applyHit(amount, 'body', p, {
      source: 'bullet',
      stealth: false,
      from: new THREE.Vector3(this.pos.x, 0, this.pos.z + 1),
    });
    return true;
  }

  /* --- lifecycle ---------------------------------------------------------- */

  private die(): void {
    this.state = 'dead';
    this.deadT = RESPAWN_TIME;
    this.hp = 0;
    this.reloadT = 0;
    this.burstLeft = 0;
    this.coverPhase = null;
    this.awareness = 0;
    this.seePlayer = false;
    this.moving = false;
    this.hitStunT = 0;
    this.alertShowT = 0;
    this.resetPath();
    this.rig.die();
    this.host.audio.drop();
  }

  private resetToSpawn(countRespawn: boolean): void {
    this.pos.set(this.spawnX, 0, this.spawnZ);
    this.yaw = this.homeYaw;
    this.lastWayYaw = this.homeYaw;
    this.group.position.set(this.spawnX, 0, this.spawnZ);
    this.group.rotation.y = this.yaw;
    this.hp = MAX_HP;
    this.mag = MAG_SIZE;
    this.reloadT = 0;
    this.state = 'patrol';
    this.awareness = 0;
    this.seePlayer = false;
    this.backstabbed = false;
    this.wpIdx = 0;
    this.waitT = 0.7;
    this.scanT = 0;
    this.lastWayYaw = this.homeYaw;
    this.fastTurn = false;
    this.investigateT = 0;
    this.investScanT = 0;
    this.investArrived = false;
    this.stimDirty = false;
    this.lostT = 0;
    this.resetPath();
    this.reactionT = 0;
    this.burstLeft = 0;
    this.burstCooldown = 0;
    this.firingAnimT = 0;
    this.hitStunT = 0;
    this.deadT = 0;
    this.coverUsed = false;
    this.coverRetryT = 0;
    this.coverPhase = null;
    this.hideT = 0;
    this.peekT = 0;
    this.flankT = 0;
    this.alertShowT = 0;
    this.rig.revive();
    if (countRespawn) this.respawns++;
  }

  /** Player redeployed: everyone back on post, full health. */
  reset(): void {
    this.resetToSpawn(false);
  }

  /* --- per-frame ---------------------------------------------------------- */

  update(dt: number, ctx: MissionUpdateContext): void {
    if (dt <= 0) return;
    this.animT += dt;
    if (this.replanT > 0) this.replanT = Math.max(0, this.replanT - dt);
    this.group.position.set(this.pos.x, 0, this.pos.z);
    this.group.rotation.y = this.yaw;

    if (this.state === 'dead') {
      this.deadT -= dt;
      if (this.deadT <= 0) this.resetToSpawn(true);
      this.rig.update(dt);
      this.updateIndicator(dt);
      return;
    }

    if (this.hitStunT > 0) this.hitStunT = Math.max(0, this.hitStunT - dt);
    if (this.firingAnimT > 0) this.firingAnimT = Math.max(0, this.firingAnimT - dt);
    if (this.coverRetryT > 0) this.coverRetryT = Math.max(0, this.coverRetryT - dt);
    if (this.reloadT > 0) {
      this.reloadT -= dt;
      if (this.reloadT <= 0) {
        this.reloadT = 0;
        this.mag = MAG_SIZE;
      }
    }

    const player = ctx.player;
    this.moving = false;
    const visible = this.canSeePlayer(player, this.host.colliders);
    this.seePlayer = visible;
    if (visible) {
      this.lastSeenX = player.position.x;
      this.lastSeenZ = player.position.z;
      if (this.state !== 'combat' && this.state !== 'cover') {
        this.stimX = player.position.x;
        this.stimZ = player.position.z;
        this.stimDirty = true;
      }
    }

    this.hearNoises(ctx.noises, visible);
    this.updateAwareness(dt, player, visible);

    if (this.awareness >= 1 && this.state !== 'combat' && this.state !== 'cover') {
      this.enterCombat();
    } else if (this.state === 'patrol' && this.awareness >= 0.3) {
      this.enterSuspicious();
    }

    switch (this.state) {
      case 'patrol':
        this.updatePatrol(dt);
        break;
      case 'suspicious':
        this.updateSuspicious(dt);
        break;
      case 'combat':
        this.updateCombat(dt, ctx, visible);
        break;
      case 'cover':
        this.updateCover(dt, ctx);
        break;
    }

    this.updateAnim();
    this.group.position.set(this.pos.x, 0, this.pos.z);
    this.group.rotation.y = this.yaw;
    this.updateIndicator(dt);
    this.rig.update(dt);
  }

  /* --- senses ------------------------------------------------------------- */

  private canSeePlayer(player: Player, colliders: Collider[]): boolean {
    const crouched = player.crouching;
    const dx = player.position.x - this.pos.x;
    const dz = player.position.z - this.pos.z;
    const dist = Math.hypot(dx, dz);
    const range = crouched ? CROUCH_SIGHT_RANGE : SIGHT_RANGE;
    if (dist > range) return false;
    if (dist < 0.05) return true;

    const fx = Math.sin(this.yaw);
    const fz = Math.cos(this.yaw);
    const cos = (dx * fx + dz * fz) / dist;
    const inFight = this.state === 'combat' || this.state === 'cover';
    // Patrol: a narrow forward cone (~35° half) — guards on routine walk their
    // post and do not stare across the yard. Once alerted the cone widens.
    const half =
      inFight ? 1.2 : this.state === 'suspicious' ? 0.9 : crouched ? 0.55 : 0.62;
    if (cos < Math.cos(half)) return false;

    const eyeY = player.position.y + (crouched ? PLAYER.crouchEye : PLAYER.eye);
    const chestY = player.position.y + (crouched ? 0.72 : 1.18);
    const ex = this.pos.x;
    const ez = this.pos.z;
    if (!losBlocked(colliders, ex, EYE_HEIGHT, ez, player.position.x, eyeY, player.position.z)) return true;
    return !losBlocked(colliders, ex, EYE_HEIGHT - 0.35, ez, player.position.x, chestY, player.position.z);
  }

  private hearNoises(noises: NoiseEvent[], visible: boolean): void {
    const fighting = this.state === 'combat' || this.state === 'cover';
    for (const n of noises) {
      const d = Math.hypot(n.x - this.pos.x, n.z - this.pos.z);
      if (d > n.radius) continue;
      const att = 1 - d / n.radius;
      let add = 0;
      switch (n.kind) {
        case 'gunshot':
          add = 0.5 + 0.35 * att;
          break;
        case 'enemyGunshot':
          add = 0.1 + 0.09 * att;
          break;
        case 'knife':
          add = 0.08 + 0.3 * att;
          break;
        case 'impact':
          add = 0.25 * att;
          break;
        case 'footstep':
          // radius encodes loudness: sprint ≈ 11 m, walk / jump / land ≤ 11 m, crouch ≈ 0.9 m.
          // Walking (≈2 steps/s) outpaces the 0.4/s patrol decay so standing footsteps
          // behind a guard get noticed within a second; crouched steps never add up.
          if (n.radius > 8) add = 0.3 + 0.3 * att;
          else if (n.radius > 2.5) add = 0.27 + 0.22 * att;
          else add = 0.05 * att;
          break;
      }
      if (add <= 0 || fighting) continue;
      this.awareness = Math.min(1, this.awareness + add);
      if (!visible) {
        // turn toward the sound; a near gunshot is followed by the shooter's last position
        this.stimX = n.x;
        this.stimZ = n.z;
        this.stimDirty = true;
      }
    }
  }

  private updateAwareness(dt: number, player: Player, visible: boolean): void {
    const dist = Math.hypot(player.position.x - this.pos.x, player.position.z - this.pos.z);
    if (this.state === 'combat' || this.state === 'cover') {
      if (visible) this.awareness = 1;
      else this.awareness = Math.max(0.35, this.awareness - dt * 0.15);
      return;
    }
    if (visible) {
      const crouched = player.crouching;
      let rate = crouched
        ? clamp(0.95 - dist * 0.06, 0.2, 0.95)
        : clamp(2.3 - dist * 0.05, 0.6, 2.3);
      if (this.state === 'suspicious') rate *= 1.4;
      else if (this.state === 'patrol' && !crouched && dist > 10) {
        // routine patrol: someone far down the yard registers slower than right in front
        rate *= clamp(1 - (dist - 10) * 0.075, 0.35, 1);
      }
      this.awareness = Math.min(1, this.awareness + dt * rate);
    } else if (this.state === 'suspicious') {
      this.awareness = Math.max(0, this.awareness - dt * 0.1);
    } else {
      this.awareness = Math.max(0, this.awareness - dt * 0.4);
    }
  }

  private enterSuspicious(): void {
    if (this.state !== 'patrol') return;
    this.state = 'suspicious';
    this.investigateT = 0;
    this.investScanT = 0;
    this.investArrived = false;
    this.waitT = 0;
    this.moving = false;
    this.planPath(this.stimX, this.stimZ);
    this.stimDirty = false;
  }

  private enterCombat(): void {
    if (this.state === 'combat' || this.state === 'cover') return;
    this.state = 'combat';
    this.resetPath();
    this.awareness = 1;
    this.reactionT = 0.4 + Math.random() * 0.25;
    this.burstLeft = 0;
    this.burstCooldown = 0.3;
    this.shotT = 0;
    this.lostT = 0;
    this.strafeT = 0.7 + Math.random() * 0.9;
    this.strafeDir = Math.random() < 0.5 ? -1 : 1;
    this.alertShowT = 2.0;
    if (!this.seePlayer) {
      this.lastSeenX = this.stimX;
      this.lastSeenZ = this.stimZ;
    }
  }

  /* --- navigation --------------------------------------------------------- */

  private tryMove(dx: number, dz: number, colliders: Collider[]): boolean {
    const b = this.host.bounds;
    const r = BODY_RADIUS;
    const nx = clamp(this.pos.x + dx, b.minX + r + 0.05, b.maxX - r - 0.05);
    const nz = clamp(this.pos.z + dz, b.minZ + r + 0.05, b.maxZ - r - 0.05);
    if (!blockedAt(nx, nz, r, colliders)) {
      this.pos.x = nx;
      this.pos.z = nz;
      return true;
    }
    if (dx !== 0 && !blockedAt(nx, this.pos.z, r, colliders)) {
      this.pos.x = nx;
      return true;
    }
    if (dz !== 0 && !blockedAt(this.pos.x, nz, r, colliders)) {
      this.pos.z = nz;
      return true;
    }
    return false;
  }

  private resetPath(): void {
    this.path = [];
    this.pathIdx = 0;
    this.pathStuckT = 0;
    this.replanT = 0;
  }

  /** Compute a walkable route to (tx, tz) and store it. False when unreachable. */
  private planPath(tx: number, tz: number): boolean {
    this.pathGoalX = tx;
    this.pathGoalZ = tz;
    this.pathStuckT = 0;
    const res = this.host.nav.findPath(this.pos.x, this.pos.z, tx, tz);
    if (!res) {
      this.path = [];
      this.pathIdx = 0;
      return false;
    }
    this.path = res;
    this.pathIdx = 0;
    return true;
  }

  /**
   * Make sure a route toward (tx, tz) exists: keep the current one while the
   * goal has not drifted more than `drift` metres, otherwise plan afresh.
   * Failed plans wait 0.4 s before trying again.
   */
  private ensurePath(tx: number, tz: number, drift = 2.0): boolean {
    if (this.path.length > 0 && Math.hypot(this.pathGoalX - tx, this.pathGoalZ - tz) <= drift) {
      return true;
    }
    if (this.replanT > 0) return false;
    const ok = this.planPath(tx, tz);
    if (!ok) this.replanT = 0.4;
    return ok;
  }

  /**
   * Advance along the stored route. `arrived` when the final waypoint is
   * reached, `stuck` when progress stalls for ~0.9 s, `tx/tz` is the waypoint
   * currently being walked toward.
   */
  private followPath(
    speed: number,
    dt: number,
  ): { arrived: boolean; moved: boolean; stuck: boolean; tx: number; tz: number } {
    while (this.pathIdx < this.path.length) {
      const wp = this.path[this.pathIdx];
      const last = this.pathIdx === this.path.length - 1;
      const reach = last ? 0.22 : 0.3;
      if (Math.hypot(wp[0] - this.pos.x, wp[1] - this.pos.z) > reach) break;
      if (last) {
        this.pathIdx++;
        this.pathStuckT = 0;
        return { arrived: true, moved: false, stuck: false, tx: wp[0], tz: wp[1] };
      }
      this.pathIdx++;
      this.pathStuckT = 0;
    }
    if (this.pathIdx >= this.path.length) {
      return { arrived: true, moved: false, stuck: false, tx: this.pathGoalX, tz: this.pathGoalZ };
    }
    const wp = this.path[this.pathIdx];
    const dx = wp[0] - this.pos.x;
    const dz = wp[1] - this.pos.z;
    const dist = Math.hypot(dx, dz) || 0.001;
    const step = Math.min(speed * dt, dist);
    const ox = this.pos.x;
    const oz = this.pos.z;
    this.tryMove((dx / dist) * step, (dz / dist) * step, this.host.colliders);
    const actual = Math.hypot(this.pos.x - ox, this.pos.z - oz);
    if (actual < step * 0.3) this.pathStuckT += dt;
    else this.pathStuckT = Math.max(0, this.pathStuckT - dt * 2);
    return { arrived: false, moved: actual > 0.003, stuck: this.pathStuckT > 0.9, tx: wp[0], tz: wp[1] };
  }

  /**
   * Short-range steering (combat strafing / backing away): probe the desired
   * direction first and swing aside (±40°, ±80°) when an obstacle is in the
   * way, so a soldier never grinds into a wall or pillar.
   */
  private steerMove(ux: number, uz: number, speed: number, dt: number): boolean {
    const len = Math.hypot(ux, uz) || 1;
    ux /= len;
    uz /= len;
    const nav = this.host.nav;
    const colliders = this.host.colliders;
    const step = Math.min(speed * dt, 0.9);
    const probe = Math.max(step + 0.08, 0.45);
    const angles = [0, 0.7, -0.7, 1.35, -1.35];
    for (const a of angles) {
      const c = Math.cos(a);
      const s = Math.sin(a);
      const vx = ux * c - uz * s;
      const vz = ux * s + uz * c;
      const reach = a === 0 ? probe : probe + 0.5;
      if (!nav.clearWalk(this.pos.x, this.pos.z, this.pos.x + vx * reach, this.pos.z + vz * reach, 0.33)) continue;
      const ox = this.pos.x;
      const oz = this.pos.z;
      this.tryMove(vx * step, vz * step, colliders);
      if (Math.hypot(this.pos.x - ox, this.pos.z - oz) > step * 0.3) return true;
    }
    return false;
  }

  private turnToward(targetYaw: number, dt: number, rate: number): void {
    const d = wrapAngle(targetYaw - this.yaw);
    const step = rate * dt;
    if (Math.abs(d) <= step) this.yaw = wrapAngle(targetYaw);
    else this.yaw = wrapAngle(this.yaw + Math.sign(d) * step);
  }

  /** Patrol turning: a 180° about-face swings through north (−Z) so a guard never
   *  sweeps his rifle across the yard behind his post. */
  private turnPatrolToward(targetYaw: number, dt: number, rate: number): void {
    let d = wrapAngle(targetYaw - this.yaw);
    if (Math.abs(d) > 2.2) {
      this.fastTurn = true;
      if (Math.abs(d) > 2.4 && Math.abs(this.yaw) < 2.2) {
        const north = this.yaw >= 0 ? Math.PI : -Math.PI;
        d = wrapAngle(north - this.yaw);
      }
    }
    // about-faces are a quick, crisp pivot — the rifle only crosses the post for a beat
    const step = (this.fastTurn ? Math.max(rate, 6.5) : rate) * dt;
    if (Math.abs(d) <= step) {
      this.yaw = wrapAngle(this.yaw + d);
      this.fastTurn = false;
    } else {
      this.yaw = wrapAngle(this.yaw + Math.sign(d) * step);
    }
  }

  /* --- states ------------------------------------------------------------- */

  private updatePatrol(dt: number): void {
    if (this.patrol.length === 0) {
      this.scanT += dt;
      this.moving = false;
      this.turnPatrolToward(this.homeYaw + Math.sin(this.scanT * 0.55) * 0.32, dt, 1.4);
      return;
    }
    if (this.waitT > 0) {
      this.waitT -= dt;
      this.scanT += dt;
      this.moving = false;
      this.turnPatrolToward(this.lastWayYaw + Math.sin(this.scanT * 0.9) * 0.3, dt, 1.4);
      return;
    }
    const wp = this.patrol[this.wpIdx % this.patrol.length];
    if (this.path.length === 0 || Math.hypot(this.pathGoalX - wp[0], this.pathGoalZ - wp[1]) > 0.05) {
      if (!this.planPath(wp[0], wp[1])) {
        // no route to the waypoint: stand a beat, then try again
        this.moving = false;
        this.waitT = 1.0;
        this.scanT = 0;
        this.lastWayYaw = this.yaw;
        this.turnPatrolToward(this.homeYaw, dt, 1.4);
        return;
      }
    }
    const res = this.followPath(WALK_SPEED, dt);
    if (res.arrived) {
      this.moving = false;
      this.resetPath();
      this.wpIdx = (this.wpIdx + 1) % this.patrol.length;
      this.waitT = 0.9 + Math.random() * 1.4;
      this.scanT = 0;
      this.lastWayYaw = this.yaw;
      return;
    }
    this.moving = res.moved;
    if (res.moved) {
      this.turnPatrolToward(Math.atan2(res.tx - this.pos.x, res.tz - this.pos.z), dt, 2.6);
    } else if (res.stuck) {
      // nudged off the line or the route is blocked: replan from where we stand
      if (!this.planPath(wp[0], wp[1])) {
        this.moving = false;
        this.waitT = 1.0;
        this.scanT = 0;
        this.lastWayYaw = this.yaw;
      }
    }
  }

  private updateSuspicious(dt: number): void {
    this.investigateT += dt;
    const dx = this.stimX - this.pos.x;
    const dz = this.stimZ - this.pos.z;
    const d = Math.hypot(dx, dz);
    const desired = Math.atan2(dx, dz);

    // A fresher stimulus (another shot, a glimpse of the player) re-routes us —
    // only when it actually moved or we had already stopped to scan.
    if (this.stimDirty) {
      this.stimDirty = false;
      const shift = Math.hypot(this.stimX - this.pathGoalX, this.stimZ - this.pathGoalZ);
      if (this.investArrived || shift > 1.0) {
        this.investArrived = false;
        this.investScanT = 0;
        this.planPath(this.stimX, this.stimZ);
        this.replanT = 0;
      }
    }

    if (!this.investArrived && d <= 2.3) {
      this.investArrived = true;
      this.investScanT = 0;
      this.resetPath();
    }

    if (!this.investArrived && this.investigateT < INVESTIGATE_MAX_WALK) {
      if (this.ensurePath(this.stimX, this.stimZ, 1.6)) {
        const res = this.followPath(INVESTIGATE_SPEED, dt);
        this.moving = res.moved;
        if (res.moved) {
          this.turnToward(Math.atan2(res.tx - this.pos.x, res.tz - this.pos.z), dt, 2.2);
        }
        if (res.arrived) {
          // walked the route as far as it goes: stop at the nearest reachable spot and scan
          this.investArrived = true;
          this.investScanT = 0;
          this.resetPath();
        } else if (res.stuck) {
          if (!this.planPath(this.stimX, this.stimZ)) {
            this.investArrived = true;
            this.investScanT = 0;
            this.resetPath();
          }
        }
      } else {
        this.moving = false;
      }
    }

    if (this.investArrived || this.investigateT >= INVESTIGATE_MAX_WALK) {
      this.moving = false;
      this.investScanT += dt;
      this.turnToward(desired + Math.sin(this.investScanT * 1.3) * 0.4, dt, 2.4);
    }

    if (this.investScanT > INVESTIGATE_SCAN && this.awareness < 0.55) {
      this.state = 'patrol';
      this.awareness = 0;
      this.waitT = 0.5;
      this.scanT = 0;
      this.lastWayYaw = this.yaw;
      this.resetPath();
    }
  }

  private startReload(): void {
    if (this.reloadT > 0 || this.mag >= MAG_SIZE) return;
    this.reloadT = RELOAD_TIME;
    this.burstLeft = 0;
    this.host.audio.enemyReload();
  }

  private updateBurst(dt: number, ctx: MissionUpdateContext, dist: number, canFire: boolean): void {
    if (this.burstLeft > 0) {
      if (canFire) {
        this.burstIdleT = 0;
        this.shotT -= dt;
        if (this.shotT <= 0) {
          this.fireShot(ctx, dist);
          this.burstLeft--;
          this.shotT = SHOT_INTERVAL;
          if (this.burstLeft <= 0) {
            this.burstCooldown = 0.5 + Math.random() * 0.65;
            this.burstLeft = 0;
          }
        }
      } else {
        this.burstIdleT += dt;
        if (this.burstIdleT > 0.8) {
          this.burstLeft = 0;
          this.burstCooldown = Math.max(this.burstCooldown, 0.3);
        }
      }
    } else if (canFire && this.burstCooldown <= 0 && this.mag > 0) {
      this.burstLeft = 3 + Math.floor(Math.random() * 3);
      this.shotT = 0;
      this.burstIdleT = 0;
    }
  }

  private updateCombat(dt: number, ctx: MissionUpdateContext, visible: boolean): void {
    const p = ctx.player;
    const dx = p.position.x - this.pos.x;
    const dz = p.position.z - this.pos.z;
    const dist = Math.hypot(dx, dz) || 0.001;
    const desiredYaw = Math.atan2(dx, dz);
    const lx = this.lastSeenX - this.pos.x;
    const lz = this.lastSeenZ - this.pos.z;
    const ld = Math.hypot(lx, lz);
    // Face the player while they are in sight; otherwise face the last known spot.
    const lookYaw = visible ? desiredYaw : ld > 0.2 ? Math.atan2(lx, lz) : this.yaw;
    this.turnToward(lookYaw, dt, 5.0);
    const facingOk = Math.abs(wrapAngle(desiredYaw - this.yaw)) < 0.26;

    const eyeY = EYE_HEIGHT;
    const chestY = p.position.y + (p.crouching ? 0.72 : 1.16);
    this.rig.setAimPitch(visible ? Math.atan2(chestY - eyeY, dist) : 0);

    if (visible) this.lostT = 0;
    else {
      this.lostT += dt;
      if (this.lostT > 6.5) {
        this.state = 'suspicious';
        this.stimX = this.lastSeenX;
        this.stimZ = this.lastSeenZ;
        this.investigateT = 0;
        this.investScanT = 0;
        this.investArrived = false;
        this.stimDirty = false;
        this.awareness = 0.5;
        this.burstLeft = 0;
        this.coverPhase = null;
        this.reactionT = 0;
        this.resetPath();
        this.planPath(this.stimX, this.stimZ);
        return;
      }
    }

    // hurt enough: look for cover that blocks the player's line of sight
    if (this.hp <= COVER_TRIGGER_HP && !this.coverUsed && this.coverRetryT <= 0) {
      if (this.tryEnterCover(ctx)) return;
      this.coverRetryT = 2.0;
    }

    // reload when the mag runs dry, or a tactical top-up while behind the curve
    if (this.reloadT <= 0 && this.burstLeft <= 0) {
      if (this.mag <= 0 || (this.mag <= 4 && this.burstCooldown > 0.1 && dist > 5)) {
        this.startReload();
      }
    }

    // positioning: keep a fighting distance, strafe, back off while reloading, close on last seen
    this.strafeT -= dt;
    if (this.strafeT <= 0) {
      this.strafeT = 1.1 + Math.random() * 1.5;
      this.strafeDir = Math.random() < 0.5 ? -1 : 1;
    }
    let moved = false;
    if (this.reloadT > 0) {
      // back away while reloading; if the back is to a wall, side-step instead
      this.resetPath();
      moved = this.steerMove(-dx / dist, -dz / dist, 2.15, dt);
      if (!moved) moved = this.steerMove(dz / dist, -dx / dist, 2.15, dt);
    } else if (!visible) {
      // hunt the last place we saw the player
      if (ld > 2.4) {
        if (this.ensurePath(this.lastSeenX, this.lastSeenZ, 1.0)) {
          const res = this.followPath(2.5, dt);
          moved = res.moved;
          if (res.arrived) this.resetPath();
          else if (res.stuck) {
            if (!this.planPath(this.lastSeenX, this.lastSeenZ)) this.replanT = 0.4;
          }
        }
      } else {
        this.resetPath();
      }
    } else if (dist > 18) {
      // too far to be effective: close in along a route
      if (this.ensurePath(p.position.x, p.position.z, 2.0)) {
        const res = this.followPath(2.6, dt);
        moved = res.moved;
        if (res.arrived) this.resetPath();
        else if (res.stuck) {
          if (!this.planPath(p.position.x, p.position.z)) this.replanT = 0.4;
        }
      }
    } else if (dist < 6.5) {
      this.resetPath();
      moved = this.steerMove(-dx / dist, -dz / dist, 2.35, dt);
      if (!moved) moved = this.steerMove(dz / dist, -dx / dist, 2.35, dt);
    } else {
      this.resetPath();
      moved = this.steerMove((-dz / dist) * this.strafeDir, (dx / dist) * this.strafeDir, 1.85, dt);
      if (!moved) this.strafeDir = -this.strafeDir;
    }
    this.moving = moved;

    if (this.reactionT > 0) this.reactionT -= dt;
    if (this.burstCooldown > 0) this.burstCooldown -= dt;
    const canFire =
      this.reloadT <= 0 &&
      this.reactionT <= 0 &&
      this.hitStunT <= 0 &&
      facingOk &&
      (visible || this.lostT < 0.3);
    this.updateBurst(dt, ctx, dist, canFire);
  }

  private eyeBlockedFrom(x: number, z: number, px: number, py: number, pz: number, colliders: Collider[]): boolean {
    const eyeBlocked = losBlocked(colliders, x, EYE_HEIGHT, z, px, py, pz);
    const chestBlocked = losBlocked(colliders, x, 1.2, z, px, py, pz);
    return eyeBlocked && chestBlocked;
  }

  private spotFree(x: number, z: number, colliders: Collider[]): boolean {
    const b = this.host.bounds;
    if (x < b.minX + 0.6 || x > b.maxX - 0.6 || z < b.minZ + 0.6 || z > b.maxZ - 0.6) return false;
    return !blockedAt(x, z, BODY_RADIUS + 0.08, colliders);
  }

  private tryEnterCover(ctx: MissionUpdateContext): boolean {
    const p = ctx.player;
    const colliders = this.host.colliders;
    const pEyeY = p.position.y + (p.crouching ? PLAYER.crouchEye : PLAYER.eye);
    let best: CoverPair | null = null;
    let bestPath: Array<[number, number]> | null = null;
    let bestLen = Infinity;
    for (const c of this.host.covers) {
      const hx = c.hide[0];
      const hz = c.hide[1];
      const d = Math.hypot(hx - this.pos.x, hz - this.pos.z);
      if (d < 0.8 || d > 17) continue;
      if (Math.hypot(hx - p.position.x, hz - p.position.z) < 3.2) continue;
      if (!this.spotFree(hx, hz, colliders)) continue;
      // the hide spot must block the player's view (eye + chest), or it is no cover at all
      if (!this.eyeBlockedFrom(hx, hz, p.position.x, pEyeY, p.position.z, colliders)) continue;
      const path = this.host.nav.findPath(this.pos.x, this.pos.z, hx, hz);
      if (!path) continue;
      const len = pathLength(this.pos.x, this.pos.z, path);
      if (len > Math.min(COVER_RUN_MAX, d * 2.1 + COVER_DETOUR_CAP)) continue;
      if (len < bestLen) {
        bestLen = len;
        best = c;
        bestPath = path;
      }
    }
    if (!best || !bestPath) return false;
    this.hideX = best.hide[0];
    this.hideZ = best.hide[1];
    this.peekX = best.peek[0];
    this.peekZ = best.peek[1];
    this.state = 'cover';
    this.coverUsed = true;
    this.coverPhase = 'run';
    this.path = bestPath;
    this.pathIdx = 0;
    this.pathGoalX = this.hideX;
    this.pathGoalZ = this.hideZ;
    this.pathStuckT = 0;
    this.routeRetries = 0;
    this.burstLeft = 0;
    this.hitStunT = 0;
    this.flankT = 0;
    this.hideT = 0;
    return true;
  }

  private exitCover(): void {
    this.state = 'combat';
    this.coverPhase = null;
    this.coverUsed = false;
    this.coverRetryT = 3.2;
    this.burstLeft = 0;
    this.reactionT = 0.22;
    this.hitStunT = 0;
    this.resetPath();
    this.routeRetries = 0;
    this.rig.setAimPitch(0);
  }

  private updateCover(dt: number, ctx: MissionUpdateContext): void {
    const p = ctx.player;
    const colliders = this.host.colliders;
    const pEyeY = p.position.y + (p.crouching ? PLAYER.crouchEye : PLAYER.eye);
    const dx = p.position.x - this.pos.x;
    const dz = p.position.z - this.pos.z;
    const dist = Math.hypot(dx, dz) || 0.001;
    const desiredYaw = Math.atan2(dx, dz);

    switch (this.coverPhase) {
      case 'run': {
        const res = this.followPath(COVER_RUN_SPEED, dt);
        this.moving = res.moved;
        if (res.moved) this.turnToward(Math.atan2(res.tx - this.pos.x, res.tz - this.pos.z), dt, 7);
        if (res.arrived) {
          this.coverPhase = 'hide';
          this.hideT = 0.75 + Math.random() * 0.6;
          this.flankT = 0;
          if (this.mag < MAG_SIZE) this.startReload();
        } else if (res.stuck) {
          if (this.routeRetries < 1 && this.planPath(this.hideX, this.hideZ)) {
            this.routeRetries++;
          } else {
            this.exitCover();
          }
        }
        break;
      }
      case 'hide': {
        this.moving = false;
        this.turnToward(desiredYaw, dt, 6);
        this.rig.setAimPitch(Math.atan2(p.position.y + (p.crouching ? 0.72 : 1.16) - EYE_HEIGHT, dist));
        this.hideT -= dt;
        const exposed = !this.eyeBlockedFrom(this.pos.x, this.pos.z, p.position.x, pEyeY, p.position.z, colliders);
        this.flankT = exposed ? this.flankT + dt : Math.max(0, this.flankT - dt * 2);
        if (this.flankT > 1.0) {
          this.exitCover();
          break;
        }
        if (this.reloadT <= 0 && this.hideT <= 0) {
          if (this.mag <= 0) {
            this.startReload();
            break;
          }
          if (this.peekX !== 0 || this.peekZ !== 0) {
            if (!this.planPath(this.peekX, this.peekZ)) {
              this.exitCover();
              break;
            }
            this.coverPhase = 'peek';
            this.peekT = 2.2 + Math.random() * 0.9;
            this.reactionT = 0.16;
            this.burstLeft = 0;
            this.burstCooldown = 0.1;
          } else {
            this.exitCover();
          }
        }
        break;
      }
      case 'peek': {
        this.turnToward(desiredYaw, dt, 6.5);
        this.rig.setAimPitch(Math.atan2(p.position.y + (p.crouching ? 0.72 : 1.16) - EYE_HEIGHT, dist));
        const pdx = this.peekX - this.pos.x;
        const pdz = this.peekZ - this.pos.z;
        if (Math.hypot(pdx, pdz) > 0.14) {
          const res = this.followPath(PEEK_SPEED, dt);
          this.moving = res.moved;
          if (res.stuck) {
            this.coverPhase = 'return';
            this.burstLeft = 0;
            const back = this.planPath(this.hideX, this.hideZ);
            if (!back) this.exitCover();
            break;
          }
        } else {
          this.moving = false;
        }
        const los =
          !losBlocked(colliders, this.pos.x, EYE_HEIGHT, this.pos.z, p.position.x, pEyeY, p.position.z) ||
          !losBlocked(
            colliders,
            this.pos.x,
            EYE_HEIGHT - 0.3,
            this.pos.z,
            p.position.x,
            p.position.y + (p.crouching ? 0.72 : 1.16),
            p.position.z,
          );
        this.seePlayer = los;
        if (los) {
          this.lastSeenX = p.position.x;
          this.lastSeenZ = p.position.z;
        }
        this.peekT -= dt;
        if (this.reactionT > 0) this.reactionT -= dt;
        if (this.burstCooldown > 0) this.burstCooldown -= dt;
        const facingOk = Math.abs(wrapAngle(desiredYaw - this.yaw)) < 0.3;
        const canFire =
          this.hitStunT <= 0 && los && facingOk && this.reloadT <= 0 && this.reactionT <= 0;
        this.updateBurst(dt, ctx, dist, canFire);
        if (this.hp <= COVER_LOW_HP) this.peekT = Math.min(this.peekT, 0.25);
        if (this.peekT <= 0 || this.mag <= 0) {
          this.coverPhase = 'return';
          this.burstLeft = 0;
          if (!this.planPath(this.hideX, this.hideZ)) this.exitCover();
        }
        break;
      }
      case 'return': {
        const res = this.followPath(COVER_RUN_SPEED * 0.9, dt);
        this.moving = res.moved;
        if (res.moved) this.turnToward(Math.atan2(res.tx - this.pos.x, res.tz - this.pos.z), dt, 7);
        if (res.arrived) {
          this.coverPhase = 'hide';
          this.hideT = 0.7 + Math.random() * 0.8 + (this.hp <= COVER_LOW_HP ? 1.1 : 0);
          this.flankT = 0;
          if (this.mag < MAG_SIZE) this.startReload();
        } else if (res.stuck) {
          if (this.routeRetries < 1 && this.planPath(this.hideX, this.hideZ)) {
            this.routeRetries++;
          } else {
            this.exitCover();
          }
        }
        break;
      }
      case null:
        this.exitCover();
        break;
    }
  }

  /* --- firing ------------------------------------------------------------- */

  private fireShot(ctx: MissionUpdateContext, dist: number): void {
    const p = ctx.player;
    this.mag = Math.max(0, this.mag - 1);
    this.firingAnimT = 0.3;
    this.rig.flash();
    this.host.audio.enemyRifle(dist);

    const ex = this.pos.x;
    const ey = EYE_HEIGHT;
    const ez = this.pos.z;
    const targetY = p.position.y + (p.crouching ? 0.78 : 1.2);
    let ax = p.position.x - ex;
    let ay = targetY - ey;
    let az = p.position.z - ez;
    const al = Math.hypot(ax, ay, az) || 1;
    ax /= al;
    ay /= al;
    az /= al;

    const pSpeed = Math.hypot(p.velocity.x, p.velocity.z);
    let spread = 0.022;
    if (pSpeed > 2.2) spread += 0.012;
    if (this.moving) spread += 0.011;
    if (this.reactionT > -0.4) spread += 0.01;
    if (p.crouching) spread += 0.004;

    // orthonormal basis around the aim direction, then Gaussian angular error
    let rx = -az;
    let rz = ax;
    const rl = Math.hypot(rx, rz) || 1;
    rx /= rl;
    rz /= rl;
    const ux = -ax * ay;
    const uy = ax * ax + az * az;
    const uz = -az * ay;
    const ul = Math.hypot(ux, uy, uz) || 1;
    const g1 = gauss() * spread;
    const g2 = gauss() * spread;
    let dx = ax + (rx * g1 + (ux / ul) * g2);
    let dy = ay + (uy / ul) * g2;
    let dz = az + (rz * g1 + (uz / ul) * g2);
    const dl = Math.hypot(dx, dy, dz) || 1;
    dx /= dl;
    dy /= dl;
    dz /= dl;

    const colliders = this.host.colliders;
    let wallT = 60;
    for (const c of colliders) {
      const t = slab(ex, ey, ez, dx, dy, dz, c, wallT);
      if (t !== null && t > 0.05 && t < wallT) wallT = t;
    }

    // player capsule: vertical cylinder r 0.42 (standing) / 0.36 (crouched)
    const pr = p.crouching ? 0.36 : 0.42;
    const ph = p.crouching ? 1.22 : 1.84;
    const ox = ex - p.position.x;
    const oz = ez - p.position.z;
    const a2 = dx * dx + dz * dz;
    const b2 = 2 * (ox * dx + oz * dz);
    const c2 = ox * ox + oz * oz - pr * pr;
    let playerT = Infinity;
    if (a2 > 1e-6) {
      const disc = b2 * b2 - 4 * a2 * c2;
      if (disc >= 0) {
        const sq = Math.sqrt(disc);
        const t1 = (-b2 - sq) / (2 * a2);
        const t2 = (-b2 + sq) / (2 * a2);
        for (const t of [t1, t2]) {
          if (t <= 0.1 || t >= playerT) continue;
          const y = ey + dy * t;
          if (y >= p.position.y - 0.02 && y <= p.position.y + ph) {
            playerT = t;
            break;
          }
        }
      }
    }

    const hitPlayer = playerT < wallT && playerT < 59;
    const endT = hitPlayer ? playerT : Math.min(wallT, 45);
    const tx = ex + dx * endT;
    const ty = ey + dy * endT;
    const tz = ez + dz * endT;

    const muzzle = tmpMuzzle;
    this.rig.muzzleWorld(muzzle);
    tmpMuzzleEnd.set(tx, ty, tz);
    this.host.spawnTracer(muzzle, tmpMuzzleEnd);

    ctx.noises.push({ x: this.pos.x, y: 1.4, z: this.pos.z, radius: 26, kind: 'enemyGunshot' });

    if (hitPlayer) {
      const dmg = 8 + Math.floor(Math.random() * 4);
      ctx.damagePlayer(dmg);
    }
  }

  /* --- animation + marker ------------------------------------------------- */

  private updateAnim(): void {
    if (this.hitStunT > 0) return;
    let clip: ClipName = 'Idle';
    let timeScale = 1;
    switch (this.state) {
      case 'patrol':
        clip = this.moving ? 'Walk' : 'Idle';
        timeScale = 1.05;
        break;
      case 'suspicious':
        clip = this.moving ? 'Walk' : 'Idle_Gun_Pointing';
        timeScale = 1.15;
        break;
      case 'combat':
        if (this.moving) {
          clip = this.reloadT > 0 ? 'Run_Back' : 'Run_Shoot';
          timeScale = 1.05;
        } else if (this.reloadT > 0) {
          clip = 'Idle_Gun_Pointing';
        } else if (this.firingAnimT > 0) {
          clip = 'Idle_Gun_Shoot';
          timeScale = 1.15;
        } else {
          clip = 'Idle_Gun_Pointing';
        }
        break;
      case 'cover':
        if (this.coverPhase === 'run' || this.coverPhase === 'return') {
          clip = 'Run';
          timeScale = 1.1;
        } else if (this.coverPhase === 'peek') {
          if (this.moving) clip = 'Run_Shoot';
          else if (this.firingAnimT > 0) {
            clip = 'Idle_Gun_Shoot';
            timeScale = 1.15;
          } else clip = 'Idle_Gun_Pointing';
        } else {
          clip = 'Idle';
        }
        break;
      case 'dead':
        return;
    }
    this.rig.play(clip, { fade: 0.16, timeScale });
  }

  private drawIndicator(mode: '' | '?' | '!'): void {
    const ctx = this.indicatorCtx;
    const s = 96;
    ctx.clearRect(0, 0, s, s);
    if (mode === '') return;
    const hot = mode === '!';
    ctx.beginPath();
    ctx.arc(s / 2, s / 2, 38, 0, Math.PI * 2);
    ctx.fillStyle = hot ? 'rgba(150,32,24,0.92)' : 'rgba(14,12,10,0.82)';
    ctx.fill();
    ctx.lineWidth = 5;
    ctx.strokeStyle = hot ? 'rgba(255,226,214,0.92)' : 'rgba(233,170,74,0.9)';
    ctx.stroke();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '900 58px "Arial Black", Impact, Arial, sans-serif';
    ctx.fillStyle = hot ? '#fff1e6' : '#f0b558';
    ctx.fillText(mode, s / 2, s / 2 + 4);
    this.indicatorTex.needsUpdate = true;
  }

  private updateIndicator(dt: number): void {
    if (this.alertShowT > 0) this.alertShowT = Math.max(0, this.alertShowT - dt);
    let mode: '' | '?' | '!' = '';
    if (this.state === 'combat' || this.state === 'cover') mode = this.alertShowT > 0.04 ? '!' : '';
    else if (this.state === 'dead') mode = '';
    else if (this.state === 'suspicious' || this.awareness > 0.22) mode = '?';
    if (mode !== this.indicatorMode) {
      this.indicatorMode = mode;
      this.drawIndicator(mode);
      this.indicatorSprite.visible = mode !== '';
    }
    if (!this.indicatorSprite.visible) return;
    this.indicatorSprite.position.y = 2.16 + Math.sin(this.animT * 5) * 0.025;
    if (mode === '!') this.indicatorMat.opacity = clamp(this.alertShowT / 0.5, 0, 1);
    else this.indicatorMat.opacity = clamp(this.awareness * 1.4, 0.4, 1);
  }

  /* --- diagnostics -------------------------------------------------------- */

  debug(): Record<string, unknown> {
    return {
      tag: this.tag,
      x: +this.pos.x.toFixed(2),
      z: +this.pos.z.toFixed(2),
      yaw: +this.yaw.toFixed(2),
      hp: Math.round(this.hp),
      state: this.state,
      awareness: +this.awareness.toFixed(2),
      mag: this.mag,
      reloadT: +this.reloadT.toFixed(2),
      reloading: this.reloadT > 0,
      coverPhase: this.coverPhase,
      hide: this.state === 'cover' ? [+this.hideX.toFixed(2), +this.hideZ.toFixed(2)] : null,
      peek: this.state === 'cover' ? [+this.peekX.toFixed(2), +this.peekZ.toFixed(2)] : null,
      see: this.seePlayer,
      moving: this.moving,
      clip: this.rig.clip,
      backstabbed: this.backstabbed,
      respawns: this.respawns,
      burstLeft: this.burstLeft,
    };
  }
}

const tmpMuzzle = new THREE.Vector3();
const tmpMuzzleEnd = new THREE.Vector3();

/* --------------------------------------------------------------------------
   Tracers
   -------------------------------------------------------------------------- */

class TracerPool {
  private readonly items: { line: THREE.Line; mat: THREE.LineBasicMaterial; life: number }[] = [];
  private next = 0;

  constructor(scene: THREE.Scene) {
    for (let i = 0; i < 14; i++) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
      const mat = new THREE.LineBasicMaterial({
        color: 0xffdf9e,
        transparent: true,
        opacity: 0.85,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const line = new THREE.Line(geo, mat);
      line.frustumCulled = false;
      line.visible = false;
      scene.add(line);
      this.items.push({ line, mat, life: 0 });
    }
  }

  spawn(from: THREE.Vector3, to: THREE.Vector3): void {
    const it = this.items[this.next];
    this.next = (this.next + 1) % this.items.length;
    const pos = it.line.geometry.getAttribute('position') as THREE.BufferAttribute;
    pos.setXYZ(0, from.x, from.y, from.z);
    pos.setXYZ(1, to.x, to.y, to.z);
    pos.needsUpdate = true;
    it.line.visible = true;
    it.life = 0.085;
    it.mat.opacity = 0.85;
  }

  update(dt: number): void {
    for (const it of this.items) {
      if (it.life <= 0) continue;
      it.life -= dt;
      if (it.life <= 0) {
        it.line.visible = false;
        it.life = 0;
      } else {
        it.mat.opacity = (it.life / 0.085) * 0.85;
      }
    }
  }
}

/* --------------------------------------------------------------------------
   Squad
   -------------------------------------------------------------------------- */

export class EnemySquad {
  readonly enemies: SoldierEnemy[] = [];
  private readonly tracers: TracerPool;
  private readonly host: EnemyHost;

  constructor(
    scene: THREE.Scene,
    assets: SoldierAssets,
    models: GameModels,
    audio: MenuAudio,
    colliders: Collider[],
    textures: THREE.Texture[],
    options: EnemySquadOptions,
  ) {
    this.tracers = new TracerPool(scene);
    this.host = {
      audio,
      colliders,
      nav: new NavGrid(colliders, options.bounds),
      bounds: options.bounds,
      covers: options.covers,
      spawnTracer: (from, to) => this.tracers.spawn(from, to),
    };
    for (const def of options.spawns) {
      this.enemies.push(new SoldierEnemy(scene, assets, models, textures, this.host, def));
    }
  }

  update(dt: number, ctx: MissionUpdateContext): void {
    for (const e of this.enemies) e.update(dt, ctx);
    this.tracers.update(dt);
  }

  /** Player redeployed after KIA: every soldier back on post, full health. */
  reset(): void {
    for (const e of this.enemies) e.reset();
  }

  find(id: string | number): SoldierEnemy | undefined {
    if (typeof id === 'number') return this.enemies[id];
    return this.enemies.find((e) => e.tag === id);
  }

  /** Test helper: apply raw damage to a soldier by tag (or index). */
  damageEnemy(id: string | number, amount: number): boolean {
    const e = this.find(id);
    if (!e) return false;
    return e.debugDamage(amount);
  }

  debug(): Record<string, unknown>[] {
    return this.enemies.map((e) => e.debug());
  }
}
