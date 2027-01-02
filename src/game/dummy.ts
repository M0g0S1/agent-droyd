// language: TypeScript, file: src/game/dummy.ts
// Training dummy for the test range: sourced target-dummy model (bullseye torso +
// head on a stand, Falibu CC BY 3.0 via Poly Pizza), hit flash, floating damage
// numbers, in-world health bar, knockdown and auto-respawn. Implements the
// shell's Damageable contract: each mesh is tagged userData.hitZone 'head' /
// 'body' from its height (head target sits above 1.66 m); register with
// ctx.addDamageable(dummy) so bullets and the knife can resolve hits on it.

import * as THREE from 'three';
import type { Damageable, HitZone } from './mission';
import { instantiateModel } from './models';
import type { Collider } from './movement';

export type DummyZone = 'head' | 'body';

export interface DummyHitResult {
  damage: number;
  killed: boolean;
  zone: DummyZone;
}

const MAX_HP = 120;
const RESPAWN_TIME = 3.0;
const POOL_SIZE = 6;
const HEAD_ZONE_Y = 1.66;

interface DamageNumber {
  sprite: THREE.Sprite;
  mat: THREE.SpriteMaterial;
  tex: THREE.CanvasTexture;
  cv: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  life: number;
  active: boolean;
  vy: number;
}

export class TrainingDummy implements Damageable {
  readonly group = new THREE.Group();
  readonly position = new THREE.Vector3();
  readonly targets: THREE.Mesh[] = [];
  readonly maxHp = MAX_HP;
  hp = MAX_HP;
  alive = true;

  private readonly flashMats: THREE.MeshStandardMaterial[] = [];
  private readonly barCanvas: HTMLCanvasElement;
  private readonly barCtx: CanvasRenderingContext2D;
  private readonly barTex: THREE.CanvasTexture;
  private readonly pool: DamageNumber[] = [];
  private poolIdx = 0;

  private flashT = 0;
  private deadT = 0;
  private tilt = 0;

  constructor(scene: THREE.Scene, colliders: Collider[], template: THREE.Group, textures: THREE.Texture[], x: number, z: number) {
    this.position.set(x, 0, z);
    this.group.position.copy(this.position);
    scene.add(this.group);

    // model — faces +Z, base on y = 0, 2.1 m tall
    const model = instantiateModel(template);
    this.group.add(model);
    this.group.updateMatrixWorld(true);

    const seenMats = new Set<THREE.Material>();
    const box = new THREE.Box3();
    const center = new THREE.Vector3();
    model.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      box.setFromObject(mesh).getCenter(center);
      const zone: DummyZone = center.y > HEAD_ZONE_Y ? 'head' : 'body';
      mesh.userData.hitZone = zone;
      this.targets.push(mesh);
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const m of mats) {
        if (seenMats.has(m)) continue;
        seenMats.add(m);
        if ((m as THREE.MeshStandardMaterial).isMeshStandardMaterial) {
          this.flashMats.push(m as THREE.MeshStandardMaterial);
        }
      }
    });

    // block walking through the dummy
    colliders.push({ minX: x - 0.42, maxX: x + 0.42, minZ: z - 0.3, maxZ: z + 0.3, minY: 0, maxY: 2.1 });

    // in-world health bar sprite
    this.barCanvas = document.createElement('canvas');
    this.barCanvas.width = 256;
    this.barCanvas.height = 44;
    this.barCtx = this.barCanvas.getContext('2d')!;
    this.barTex = new THREE.CanvasTexture(this.barCanvas);
    this.barTex.colorSpace = THREE.SRGBColorSpace;
    textures.push(this.barTex);
    const barMat = new THREE.SpriteMaterial({ map: this.barTex, transparent: true, depthTest: false, depthWrite: false });
    const bar = new THREE.Sprite(barMat);
    bar.position.set(0, 2.4, 0);
    bar.scale.set(0.96, 0.165, 1);
    bar.renderOrder = 15;
    this.group.add(bar);
    this.redrawBar();

    // floating damage numbers
    for (let i = 0; i < POOL_SIZE; i++) {
      const cv = document.createElement('canvas');
      cv.width = 160;
      cv.height = 80;
      const ctx = cv.getContext('2d')!;
      const tex = new THREE.CanvasTexture(cv);
      tex.colorSpace = THREE.SRGBColorSpace;
      textures.push(tex);
      const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false, depthWrite: false, opacity: 0 });
      const sprite = new THREE.Sprite(mat);
      sprite.visible = false;
      sprite.renderOrder = 16;
      this.group.add(sprite);
      this.pool.push({ sprite, mat, tex, cv, ctx, life: 0, active: false, vy: 0.9 });
    }
  }

  /** Damageable contract used by the mission shell. */
  applyHit(damage: number, zone: HitZone, point?: THREE.Vector3): { killed: boolean } {
    return { killed: this.hit(damage, zone, point).killed };
  }

  /** Apply a hit; damage is raw points before any zone multiplier the caller applied. */
  hit(damage: number, zone: DummyZone, point?: THREE.Vector3): DummyHitResult {
    if (!this.alive) return { damage: 0, killed: false, zone };
    this.hp = Math.max(0, this.hp - damage);
    this.flashT = 0.14;
    this.spawnNumber(damage, zone, point);
    const killed = this.hp <= 0;
    if (killed) {
      this.alive = false;
      this.deadT = RESPAWN_TIME;
    }
    this.redrawBar();
    return { damage, killed, zone };
  }

  update(dt: number): void {
    if (this.flashT > 0) {
      this.flashT = Math.max(0, this.flashT - dt);
    }
    const f = this.flashT / 0.14;
    for (const m of this.flashMats) {
      m.emissive.setRGB(1, 0.42, 0.28);
      m.emissiveIntensity = f * 1.6;
    }

    if (!this.alive) {
      this.deadT -= dt;
      if (this.deadT <= 0) {
        this.alive = true;
        this.hp = MAX_HP;
        this.flashT = 0.1;
        this.redrawBar();
      }
    }

    // knockdown tilt spring
    const target = this.alive ? 0 : -1.32;
    this.tilt += (target - this.tilt) * (1 - Math.exp(-dt * 9));
    this.group.rotation.x = this.tilt;

    for (const n of this.pool) {
      if (!n.active) continue;
      n.life -= dt;
      if (n.life <= 0) {
        n.active = false;
        n.sprite.visible = false;
        continue;
      }
      n.sprite.position.y += n.vy * dt;
      n.mat.opacity = Math.min(1, n.life / 0.28);
    }
  }

  private spawnNumber(damage: number, zone: DummyZone, point?: THREE.Vector3): void {
    const n = this.pool[this.poolIdx];
    this.poolIdx = (this.poolIdx + 1) % POOL_SIZE;
    const ctx = n.ctx;
    ctx.clearRect(0, 0, n.cv.width, n.cv.height);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '900 44px "Arial Black", Impact, Arial, sans-serif';
    ctx.lineWidth = 7;
    ctx.strokeStyle = 'rgba(8,7,6,0.85)';
    const label = `${damage}`;
    ctx.strokeText(label, 80, 40);
    ctx.fillStyle = zone === 'head' ? '#ffd27a' : '#f2ede0';
    ctx.fillText(label, 80, 40);
    if (zone === 'head') {
      ctx.font = '700 18px "Arial Narrow", Arial, sans-serif';
      ctx.strokeText('HEADSHOT', 80, 68);
      ctx.fillStyle = '#d04d39';
      ctx.fillText('HEADSHOT', 80, 68);
    }
    n.tex.needsUpdate = true;

    // local coords inside the dummy group
    const lx = point ? point.x - this.position.x : (Math.random() - 0.5) * 0.3;
    const ly = point ? point.y : 1.5;
    const lz = point ? point.z - this.position.z + 0.12 : 0.2;
    n.sprite.position.set(lx + (Math.random() - 0.5) * 0.16, ly + 0.12, lz + 0.1);
    n.sprite.scale.set(0.72, 0.36, 1);
    n.mat.opacity = 1;
    n.sprite.visible = true;
    n.life = 0.8;
    n.vy = 0.95;
    n.active = true;
  }

  private redrawBar(): void {
    const ctx = this.barCtx;
    const w = this.barCanvas.width;
    const h = this.barCanvas.height;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(8,7,6,0.72)';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(236,231,219,0.55)';
    ctx.lineWidth = 3;
    ctx.strokeRect(1.5, 1.5, w - 3, h - 3);
    const pct = Math.max(0, Math.min(1, this.hp / this.maxHp));
    const innerW = w - 12;
    ctx.fillStyle = this.alive ? (pct < 0.34 ? '#d04d39' : '#c9584a') : 'rgba(120,50,40,0.5)';
    ctx.fillRect(6, 6, innerW * pct, h - 12);
    // notches at quarters
    ctx.fillStyle = 'rgba(8,7,6,0.55)';
    for (let i = 1; i < 4; i++) ctx.fillRect(6 + (innerW * i) / 4 - 1, 6, 2, h - 12);
    this.barTex.needsUpdate = true;
  }
}
