// language: TypeScript, file: src/game/movement.ts
// CoD-style first-person movement on the ground plane: WASD, sprint, crouch (Ctrl),
// lean (Q/E toggles), buffered jump with coyote time, gravity, AABB collision with
// circle-vs-box slide, step-up, plus view bob, strafe lean, landing dip and sprint FOV kick.

import * as THREE from 'three';

export interface Collider {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  minY: number;
  maxY: number;
}

export interface MoveInput {
  /** +1 forward (W), -1 back (S). */
  forward: number;
  /** +1 right (D), -1 left (A). */
  strafe: number;
  sprint: boolean;
  /** True only on the frame the jump key went down. */
  jumpQueued: boolean;
  /** True only on the frame the crouch key went down (Ctrl toggles crouch). */
  crouchPressed: boolean;
  /** True only on the frame the lean-left key went down (Q toggles). */
  leanLeftPressed: boolean;
  /** True only on the frame the lean-right key went down (E toggles). */
  leanRightPressed: boolean;
  /** Right mouse held while aiming a gun. */
  aiming: boolean;
}

export type PlayerEvent =
  | { type: 'step'; kind: 'walk' | 'sprint' | 'crouch' }
  | { type: 'jump' }
  | { type: 'land'; impact: number };

export const PLAYER = {
  radius: 0.36,
  height: 1.82,
  eye: 1.68,
  crouchHeight: 1.2,
  crouchEye: 1.04,
  crouchSpeedMul: 0.55,
  leanOffset: 0.42,
  leanRoll: 0.16,
  baseFov: 80,
  aimFov: 58,
  aimSpeedMul: 0.62,
  walkSpeed: 4.4,
  sprintSpeed: 6.6,
  maxHealth: 100,
  regenDelay: 4.0,
  regenRate: 24,
  groundAccel: 64,
  groundFriction: 52,
  /** Quake-style air acceleration multiplier (× wish speed). */
  airAccel: 2.4,
  gravity: 21,
  jumpSpeed: 6.6,
  coyoteTime: 0.1,
  jumpBufferTime: 0.12,
  stepHeight: 0.28,
  maxFall: 42,
  /** radians per mouse pixel */
  sensitivity: 0.0022,
} as const;

function moveToward(value: number, target: number, maxDelta: number): number {
  const d = target - value;
  if (Math.abs(d) <= maxDelta) return target;
  return value + Math.sign(d) * maxDelta;
}

export class Player {
  /** Feet position (bottom of the capsule). */
  readonly position = new THREE.Vector3();
  readonly velocity = new THREE.Vector3();
  yaw = 0;
  pitch = 0;
  onGround = true;
  sprinting = false;
  crouching = false;
  reducedMotion = false;
  health: number = PLAYER.maxHealth;
  /** Footstep / jump / landing cues raised during update(); drain after each frame. */
  readonly events: PlayerEvent[] = [];

  private readonly spawn = new THREE.Vector3();
  private readonly colliders: Collider[];

  private sprintBlend = 0;
  private crouchBlend = 0;
  private bodyHeight: number = PLAYER.height;
  private coyote = 0;
  private jumpBuffer = 0;
  private bobPhase = 0;
  private bobAmp = 0;
  private lastStep = 0;
  private strafeLean = 0;
  /** −1 left, 0 centred, +1 right — toggled by Q / E. */
  private leanSide = 0;
  private leanBlend = 0;
  private prevSprintIntent = false;
  private aimBlend = 0;
  private sinceDamage = 99;
  private fov = PLAYER.baseFov;
  private landDip = 0;
  private landVel = 0;
  private lastImpact = 0;

  constructor(colliders: Collider[], spawn: THREE.Vector3, yaw = 0) {
    this.colliders = colliders;
    this.spawn.copy(spawn);
    this.position.copy(spawn);
    this.yaw = yaw;
  }

  respawn(): void {
    this.position.copy(this.spawn);
    this.velocity.set(0, 0, 0);
    this.onGround = true;
    this.sprinting = false;
    this.crouching = false;
    this.health = PLAYER.maxHealth;
    this.sinceDamage = 99;
    this.aimBlend = 0;
    this.sprintBlend = 0;
    this.crouchBlend = 0;
    this.bodyHeight = PLAYER.height;
    this.coyote = 0;
    this.jumpBuffer = 0;
    this.landDip = 0;
    this.landVel = 0;
    this.leanSide = 0;
    this.leanBlend = 0;
    this.prevSprintIntent = false;
    this.lastStep = 0;
  }

  look(dx: number, dy: number): void {
    this.yaw -= dx * PLAYER.sensitivity;
    const limit = Math.PI / 2 - 0.012;
    this.pitch = THREE.MathUtils.clamp(this.pitch - dy * PLAYER.sensitivity, -limit, limit);
  }

  /** Apply weapon recoil (radians; positive up = muzzle climbs). */
  applyRecoil(up: number, side: number): void {
    const limit = Math.PI / 2 - 0.012;
    this.pitch = THREE.MathUtils.clamp(this.pitch + up, -limit, limit);
    this.yaw += side;
  }

  /** Take damage; health regenerates after a short delay. */
  damage(amount: number): void {
    if (amount <= 0 || this.health <= 0) return;
    this.health = Math.max(0, this.health - amount);
    this.sinceDamage = 0;
  }

  /** Current ADS blend, 0..1. */
  get aim(): number {
    return this.aimBlend;
  }

  update(dt: number, input: MoveInput): void {
    if (dt <= 0) return;

    /* --- health regen ------------------------------------------------------- */
    this.sinceDamage += dt;
    if (this.health > 0 && this.health < PLAYER.maxHealth && this.sinceDamage > PLAYER.regenDelay) {
      this.health = Math.min(PLAYER.maxHealth, this.health + PLAYER.regenRate * dt);
    }

    /* --- aim (ADS) blend ---------------------------------------------------- */
    const aimTarget = input.aiming ? 1 : 0;
    this.aimBlend += (aimTarget - this.aimBlend) * (1 - Math.exp(-dt * 13));

    /* --- crouch (Ctrl toggles; sprint / jump uncrouch if headroom allows) --- */
    const sprintIntent = input.sprint && input.forward > 0.5 && Math.abs(input.strafe) < 0.5;
    const sprintStarted = sprintIntent && !this.prevSprintIntent;
    this.prevSprintIntent = sprintIntent;
    if (input.crouchPressed) {
      if (this.crouching) {
        if (this.canStand()) this.crouching = false;
      } else {
        this.crouching = true;
      }
    }
    // A fresh sprint input while crouched stands you up so you can actually sprint
    // (holding Shift+W from before the crouch does not pop you back up).
    if (this.crouching && sprintStarted && this.canStand()) this.crouching = false;
    if (input.jumpQueued && this.crouching && this.canStand()) this.crouching = false;
    this.crouchBlend += ((this.crouching ? 1 : 0) - this.crouchBlend) * (1 - Math.exp(-dt * 12));
    this.bodyHeight = THREE.MathUtils.lerp(PLAYER.height, PLAYER.crouchHeight, this.crouchBlend);

    /* --- lean (Q / E toggle left / right; same side again centres) --------- */
    if (input.leanLeftPressed) this.leanSide = this.leanSide === -1 ? 0 : -1;
    if (input.leanRightPressed) this.leanSide = this.leanSide === 1 ? 0 : 1;

    /* --- wish direction (yaw = 0 looks down −Z) --------------------------- */
    const hasWish = input.forward !== 0 || input.strafe !== 0;
    const wishLen = Math.hypot(input.forward, input.strafe);
    const nf = hasWish ? input.forward / Math.max(1, wishLen) : 0;
    const ns = hasWish ? input.strafe / Math.max(1, wishLen) : 0;
    const sin = Math.sin(this.yaw);
    const cos = Math.cos(this.yaw);
    const wx = -sin * nf + cos * ns;
    const wz = -cos * nf - sin * ns;

    /* --- sprint: forward + shift, not crouched; persists through a sprint-jump */
    const wantsSprint = input.sprint && input.forward > 0.5 && Math.abs(input.strafe) < 0.5 && !this.crouching && !input.aiming;
    if (wantsSprint && (this.onGround || this.sprinting)) this.sprinting = true;
    else if (!wantsSprint) this.sprinting = false;
    this.sprintBlend += ((this.sprinting ? 1 : 0) - this.sprintBlend) * (1 - Math.exp(-dt * 9));
    const crouchMul = THREE.MathUtils.lerp(1, PLAYER.crouchSpeedMul, this.crouchBlend);
    const aimMul = THREE.MathUtils.lerp(1, PLAYER.aimSpeedMul, this.aimBlend);
    const maxSpeed = THREE.MathUtils.lerp(PLAYER.walkSpeed, PLAYER.sprintSpeed, this.sprintBlend) * crouchMul * aimMul;

    /* --- horizontal acceleration ------------------------------------------ */
    if (this.onGround) {
      if (hasWish) {
        const accel = PLAYER.groundAccel * dt;
        this.velocity.x = moveToward(this.velocity.x, wx * maxSpeed, accel);
        this.velocity.z = moveToward(this.velocity.z, wz * maxSpeed, accel);
      } else {
        const drop = PLAYER.groundFriction * dt;
        this.velocity.x = moveToward(this.velocity.x, 0, drop);
        this.velocity.z = moveToward(this.velocity.z, 0, drop);
      }
    } else if (hasWish) {
      // Quake-style air control: steer along wishdir up to wish speed, keep momentum otherwise
      const current = this.velocity.x * wx + this.velocity.z * wz;
      const add = Math.min(maxSpeed - current, PLAYER.airAccel * maxSpeed * dt);
      if (add > 0) {
        this.velocity.x += wx * add;
        this.velocity.z += wz * add;
      }
    }

    /* --- jump: buffered input + coyote time -------------------------------- */
    if (input.jumpQueued) this.jumpBuffer = PLAYER.jumpBufferTime;
    else this.jumpBuffer = Math.max(0, this.jumpBuffer - dt);
    this.coyote = this.onGround ? PLAYER.coyoteTime : Math.max(0, this.coyote - dt);

    if (this.jumpBuffer > 0 && (this.onGround || this.coyote > 0)) {
      const fromGround = this.onGround;
      this.velocity.y = PLAYER.jumpSpeed;
      this.onGround = false;
      this.coyote = 0;
      this.jumpBuffer = 0;
      if (fromGround) this.events.push({ type: 'jump' });
    }

    /* --- horizontal integrate + collide ------------------------------------ */
    this.position.x += this.velocity.x * dt;
    this.position.z += this.velocity.z * dt;
    for (let pass = 0; pass < 2; pass++) this.resolveHorizontal();

    /* --- vertical integrate (exact constant-acceleration step) + resolve ---- */
    const prevFeet = this.position.y;
    if (!this.onGround) {
      const v0 = this.velocity.y;
      const v1 = Math.max(v0 - PLAYER.gravity * dt, -PLAYER.maxFall);
      this.position.y += (v0 + v1) * 0.5 * dt;
      this.velocity.y = v1;
    }

    let groundY = 0;
    for (const c of this.colliders) {
      if (c.maxY > prevFeet + PLAYER.stepHeight + 0.001) continue;
      if (!this.footprintTouches(c)) continue;
      if (c.maxY > groundY) groundY = c.maxY;
    }

    if (this.position.y <= groundY && this.velocity.y <= 0) {
      const impact = -this.velocity.y;
      if (!this.onGround && impact > 3) {
        this.lastImpact = impact;
        this.landVel -= Math.min(impact, 16) * 0.05;
        if (impact > 2.5) this.events.push({ type: 'land', impact });
      }
      this.position.y = groundY;
      this.velocity.y = 0;
      this.onGround = true;
    } else {
      this.onGround = false;
    }

    // head bonk on the underside of anything overhead
    if (this.velocity.y > 0) {
      const head = this.position.y + this.bodyHeight;
      for (const c of this.colliders) {
        if (c.minY < prevFeet + this.bodyHeight - 0.01) continue;
        if (head > c.minY && this.position.y < c.minY && this.footprintTouches(c)) {
          this.position.y = c.minY - this.bodyHeight;
          this.velocity.y = 0;
          break;
        }
      }
    }

    // safety net — the yard is walled, but never let a bad state fall forever
    if (this.position.y < -25) this.respawn();

    /* --- view effects ------------------------------------------------------- */
    const speed = Math.hypot(this.velocity.x, this.velocity.z);
    const motion = this.reducedMotion ? 0 : 1;

    const moving = this.onGround && speed > 0.6;
    const crouchBob = THREE.MathUtils.lerp(1, 0.55, this.crouchBlend);
    const bobTarget = moving ? Math.min(1, speed / PLAYER.walkSpeed) * (1 + this.sprintBlend * 0.55) * crouchBob : 0;
    this.bobAmp += (bobTarget - this.bobAmp) * (1 - Math.exp(-dt * 10));
    if (moving) {
      this.bobPhase += speed * dt * 1.55;
      const stepIdx = Math.floor(this.bobPhase / Math.PI);
      if (stepIdx !== this.lastStep) {
        this.lastStep = stepIdx;
        this.events.push({
          type: 'step',
          kind: this.crouching ? 'crouch' : this.sprintBlend > 0.5 ? 'sprint' : 'walk',
        });
      }
    } else {
      this.lastStep = Math.floor(this.bobPhase / Math.PI);
    }

    // landing dip spring
    this.landVel += (-this.landDip * 110 - this.landVel * 15) * dt;
    this.landDip += this.landVel * dt;
    this.landDip = THREE.MathUtils.clamp(this.landDip, -0.22, 0.05);

    const strafeTarget = -input.strafe * 0.014 * (this.onGround ? 1 : 0.4) * motion;
    this.strafeLean += (strafeTarget - this.strafeLean) * (1 - Math.exp(-dt * 9));

    // Q / E peek — toggled, grounded only; eases back to centre in the air
    const peekTarget = this.onGround ? this.leanSide : 0;
    this.leanBlend += (peekTarget - this.leanBlend) * (1 - Math.exp(-dt * 10));

    const moveFov = PLAYER.baseFov + this.sprintBlend * 5 * motion;
    const fovTarget = THREE.MathUtils.lerp(moveFov, PLAYER.aimFov, this.aimBlend);
    this.fov += (fovTarget - this.fov) * (1 - Math.exp(-dt * (input.aiming ? 15 : 9)));
  }

  /** Can the player stand up here, or is there something overhead? */
  private canStand(): boolean {
    const r = PLAYER.radius;
    const standingTop = this.position.y + PLAYER.height;
    for (const c of this.colliders) {
      if (c.minY >= standingTop - 0.01) continue;
      if (c.maxY <= this.position.y + 0.01) continue;
      const cx = THREE.MathUtils.clamp(this.position.x, c.minX, c.maxX);
      const cz = THREE.MathUtils.clamp(this.position.z, c.minZ, c.maxZ);
      const dx = this.position.x - cx;
      const dz = this.position.z - cz;
      if (dx * dx + dz * dz < r * r) return false;
    }
    return true;
  }

  /** Read-only view of the internal state for automated tests. */
  debugState(): {
    x: number;
    y: number;
    z: number;
    yaw: number;
    pitch: number;
    vx: number;
    vy: number;
    vz: number;
    onGround: boolean;
    sprinting: boolean;
    crouching: boolean;
    crouchBlend: number;
    lean: number;
    leanSide: number;
    health: number;
    aimBlend: number;
    lastImpact: number;
  } {
    return {
      x: this.position.x,
      y: this.position.y,
      z: this.position.z,
      yaw: this.yaw,
      pitch: this.pitch,
      vx: this.velocity.x,
      vy: this.velocity.y,
      vz: this.velocity.z,
      onGround: this.onGround,
      sprinting: this.sprinting,
      crouching: this.crouching,
      crouchBlend: this.crouchBlend,
      lean: this.leanBlend,
      leanSide: this.leanSide,
      health: this.health,
      aimBlend: this.aimBlend,
      lastImpact: this.lastImpact,
    };
  }

  applyCamera(camera: THREE.PerspectiveCamera, dt: number): void {
    const motion = this.reducedMotion ? 0 : 1;
    const bobY = Math.sin(this.bobPhase * 2) * 0.026 * this.bobAmp * motion;
    const bobX = Math.cos(this.bobPhase) * 0.018 * this.bobAmp * motion;
    const bobPitch = Math.cos(this.bobPhase * 2) * 0.0028 * this.bobAmp * motion;
    const eyeNow = THREE.MathUtils.lerp(PLAYER.eye, PLAYER.crouchEye, this.crouchBlend);

    const sin = Math.sin(this.yaw);
    const cos = Math.cos(this.yaw);
    // right vector = (cos, 0, −sin)
    let peek = this.leanBlend * motion;
    if (peek !== 0) peek = this.clampPeek(peek, cos, -sin, eyeNow);
    const side = bobX + peek * PLAYER.leanOffset;
    camera.position.set(
      this.position.x + cos * side,
      this.position.y + eyeNow + bobY + this.landDip * motion,
      this.position.z - sin * side,
    );
    camera.rotation.order = 'YXZ';
    camera.rotation.set(this.pitch + bobPitch, this.yaw, this.strafeLean * motion - peek * PLAYER.leanRoll);

    if (dt > 0) {
      if (Math.abs(camera.fov - this.fov) > 0.01) {
        camera.fov = this.fov;
        camera.updateProjectionMatrix();
      }
    } else if (camera.fov !== this.fov) {
      camera.fov = this.fov;
      camera.updateProjectionMatrix();
    }
  }

  /** Shorten a sideways peek (signed, −1..1) so the head never pokes through a wall. */
  private clampPeek(peek: number, rightX: number, rightZ: number, eyeNow: number): number {
    const dir = Math.sign(peek);
    const max = Math.abs(peek) * PLAYER.leanOffset;
    const eyeY = this.position.y + eyeNow;
    const pad = 0.16;
    const step = 0.06;
    for (let d = step; d <= max + 1e-4; d += step) {
      const px = this.position.x + rightX * d * dir;
      const pz = this.position.z + rightZ * d * dir;
      for (const c of this.colliders) {
        if (eyeY < c.minY - 0.1 || eyeY > c.maxY + 0.1) continue;
        const cx = THREE.MathUtils.clamp(px, c.minX, c.maxX);
        const cz = THREE.MathUtils.clamp(pz, c.minZ, c.maxZ);
        const dx = px - cx;
        const dz = pz - cz;
        if (dx * dx + dz * dz < pad * pad) {
          const allowed = Math.max(0, d - step);
          return dir * (allowed / PLAYER.leanOffset);
        }
      }
    }
    return peek;
  }

  private resolveHorizontal(): void {
    const r = PLAYER.radius;
    for (const c of this.colliders) {
      // skip boxes we're standing on / above, and ones entirely above the head
      if (this.position.y >= c.maxY - 0.001) continue;
      if (this.position.y + this.bodyHeight <= c.minY + 0.001) continue;
      // low ledges can be stepped up while grounded
      if (this.onGround && c.maxY <= this.position.y + PLAYER.stepHeight + 0.001) continue;

      const cx = THREE.MathUtils.clamp(this.position.x, c.minX, c.maxX);
      const cz = THREE.MathUtils.clamp(this.position.z, c.minZ, c.maxZ);
      const dx = this.position.x - cx;
      const dz = this.position.z - cz;
      const d2 = dx * dx + dz * dz;
      if (d2 >= r * r) continue;

      if (d2 > 1e-9) {
        const d = Math.sqrt(d2);
        const nx = dx / d;
        const nz = dz / d;
        const push = r - d;
        this.position.x += nx * push;
        this.position.z += nz * push;
        const vn = this.velocity.x * nx + this.velocity.z * nz;
        if (vn < 0) {
          this.velocity.x -= nx * vn;
          this.velocity.z -= nz * vn;
        }
      } else {
        // center is inside the box footprint — exit through the nearest face
        const toLeft = this.position.x - c.minX + r;
        const toRight = c.maxX - this.position.x + r;
        const toBack = this.position.z - c.minZ + r;
        const toFront = c.maxZ - this.position.z + r;
        const m = Math.min(toLeft, toRight, toBack, toFront);
        if (m === toLeft) {
          this.position.x = c.minX - r;
          if (this.velocity.x > 0) this.velocity.x = 0;
        } else if (m === toRight) {
          this.position.x = c.maxX + r;
          if (this.velocity.x < 0) this.velocity.x = 0;
        } else if (m === toBack) {
          this.position.z = c.minZ - r;
          if (this.velocity.z > 0) this.velocity.z = 0;
        } else {
          this.position.z = c.maxZ + r;
          if (this.velocity.z < 0) this.velocity.z = 0;
        }
      }
    }
  }

  private footprintTouches(c: Collider): boolean {
    const r = PLAYER.radius * 0.85;
    const cx = THREE.MathUtils.clamp(this.position.x, c.minX, c.maxX);
    const cz = THREE.MathUtils.clamp(this.position.z, c.minZ, c.maxZ);
    const dx = this.position.x - cx;
    const dz = this.position.z - cz;
    return dx * dx + dz * dz < r * r;
  }
}
