// language: TypeScript, file: src/game/dummy.ts
// Training dummy for the test range: bullseye torso + head targets, hit flash,
// floating damage numbers, in-world health bar, knockdown and auto-respawn.

import * as THREE from 'three';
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

function makeTargetTexture(textures: THREE.Texture[], w: number, h: number, seed: string): THREE.CanvasTexture {
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  const ctx = cv.getContext('2d')!;
  ctx.fillStyle = '#b3a583';
  ctx.fillRect(0, 0, w, h);
  // burlap noise
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (Math.random() - 0.5) * 30;
    d[i] += n;
    d[i + 1] += n;
    d[i + 2] += n;
  }
  ctx.putImageData(img, 0, 0);
  // weave lines
  ctx.strokeStyle = 'rgba(60,50,34,0.12)';
  ctx.lineWidth = 1;
  for (let y = 8; y < h; y += 9) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.stroke();
  }
  // rings
  const cx = w / 2;
  const cy = h * 0.48;
  const r = Math.min(w, h) * 0.38;
  const ring = (rad: number, color: string): void => {
    ctx.beginPath();
    ctx.arc(cx, cy, rad, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
  };
  ring(r, '#2a2723');
  ring(r * 0.86, '#d8cdb2');
  ring(r * 0.7, '#a83a2c');
  ring(r * 0.54, '#d8cdb2');
  ring(r * 0.38, '#2a2723');
  ring(r * 0.2, '#d8cdb2');
  ring(r * 0.09, '#a83a2c');
  // stencil id
  ctx.fillStyle = 'rgba(42,39,35,0.78)';
  ctx.font = `700 ${Math.round(w * 0.1)}px "Arial Narrow", Arial, sans-serif`;
  ctx.textAlign = 'center';
  ctx.fillText(seed, cx, h - Math.round(h * 0.05));
  // worn scuffs
  ctx.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < w * 0.6; i++) {
    const x = Math.random() * w;
    const y = Math.random() * h;
    const rr = 0.4 + Math.random() * 1.6;
    ctx.fillStyle = `rgba(0,0,0,${0.15 + Math.random() * 0.4})`;
    ctx.beginPath();
    ctx.arc(x, y, rr, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalCompositeOperation = 'source-over';
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  textures.push(tex);
  return tex;
}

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

export class TrainingDummy {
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

  constructor(scene: THREE.Scene, colliders: Collider[], textures: THREE.Texture[], x: number, z: number) {
    this.position.set(x, 0, z);
    this.group.position.copy(this.position);
    scene.add(this.group);

    const torsoTex = makeTargetTexture(textures, 256, 384, 'D-01');
    const headTex = makeTargetTexture(textures, 128, 128, 'D-01');

    const matFrame = new THREE.MeshStandardMaterial({ color: 0x6b5a43, roughness: 0.9, metalness: 0.02 });
    const matBase = new THREE.MeshStandardMaterial({ color: 0x3c4046, roughness: 0.6, metalness: 0.45 });
    const matBurlap = new THREE.MeshStandardMaterial({ color: 0xa2937a, roughness: 0.92, metalness: 0.0 });
    const torsoMat = new THREE.MeshStandardMaterial({ map: torsoTex, roughness: 0.9, metalness: 0.0 });
    const headMat = new THREE.MeshStandardMaterial({ map: headTex, roughness: 0.9, metalness: 0.0 });
    this.flashMats.push(torsoMat, headMat);

    const add = (
      geo: THREE.BufferGeometry,
      mat: THREE.Material | THREE.Material[],
      px: number,
      py: number,
      pz: number,
    ): THREE.Mesh => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(px, py, pz);
      m.castShadow = true;
      m.receiveShadow = true;
      this.group.add(m);
      return m;
    };

    // steel foot + post
    add(new THREE.BoxGeometry(0.8, 0.1, 0.66), matBase, 0, 0.05, -0.04);
    add(new THREE.BoxGeometry(0.11, 1.2, 0.09), matFrame, 0, 0.68, -0.13);
    // shoulders
    add(new THREE.BoxGeometry(0.94, 0.09, 0.1), matFrame, 0, 1.52, -0.1);
    // arms
    add(new THREE.BoxGeometry(0.12, 0.4, 0.12), matBurlap, 0.45, 1.26, -0.02);
    add(new THREE.BoxGeometry(0.12, 0.4, 0.12), matBurlap, -0.45, 1.26, -0.02);

    // torso — front (+Z) is the bullseye
    const side = matBurlap;
    const torsoMats = [side, side, side, side, torsoMat, side];
    const torso = add(new THREE.BoxGeometry(0.62, 0.95, 0.16), torsoMats, 0, 1.2, 0);
    torso.userData.dummyZone = 'body';
    torso.userData.dummy = this;
    this.targets.push(torso);

    // head — front (+Z) is the bullseye
    const headMats = [side, side, side, side, headMat, side];
    const head = add(new THREE.BoxGeometry(0.3, 0.34, 0.17), headMats, 0, 1.83, 0);
    head.userData.dummyZone = 'head';
    head.userData.dummy = this;
    this.targets.push(head);

    // backplate so bullets don't pass through from behind
    const back = add(new THREE.BoxGeometry(0.62, 1.32, 0.06), matFrame, 0, 1.5, -0.12);
    back.userData.dummyZone = 'body';
    back.userData.dummy = this;
    this.targets.push(back);

    // block walking through the dummy
    colliders.push({ minX: x - 0.42, maxX: x + 0.42, minZ: z - 0.34, maxZ: z + 0.34, minY: 0, maxY: 2.02 });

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
    bar.position.set(0, 2.44, 0);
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
    const lz = point ? point.z - this.position.z + 0.12 : 0.12;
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
