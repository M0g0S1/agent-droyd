// language: TypeScript, file: src/game/viewmodel.ts
// First-person viewmodels parented to the camera: equip raise, ADS, recoil kick,
// muzzle flash, reload dip, knife swing, flashlight lens state. All three items
// are held in the right hand from sourced GLB models (see models.ts).

import * as THREE from 'three';
import { KNIFE, buildItemMesh, type ItemId } from './items';
import type { GameModels } from './models';

interface Pose {
  pos: THREE.Vector3;
  rot: THREE.Euler;
}

const POSE: Record<ItemId, { rest: Pose; aim?: Pose }> = {
  m4a1: {
    rest: { pos: new THREE.Vector3(0.19, -0.185, -0.66), rot: new THREE.Euler(0.02, 0.07, 0) },
    aim: { pos: new THREE.Vector3(0, -0.16, -0.58), rot: new THREE.Euler(0, 0, 0) },
  },
  okc3s: {
    rest: { pos: new THREE.Vector3(0.23, -0.22, -0.44), rot: new THREE.Euler(0.5, 0.8, 0.2) },
  },
  flashlight: {
    rest: { pos: new THREE.Vector3(0.235, -0.18, -0.44), rot: new THREE.Euler(0.02, 0.02, 0.03) },
  },
};

const MUZZLE = new THREE.Vector3(0, 0.08, -0.47);

/* --------------------------------------------------------------------------
   Knife slash — keyframed right-hand cut.
   Phase runs 0 → 1 across KNIFE.swingTime (0.42 s); the hit resolves at 0.11 s
   (p ≈ 0.26) as the blade crosses the centre of the screen.
     0.00  rest (blade angled up-left, held low right)
     0.10  windup: snapped upright and back to the right, blade rolled flat
     0.26  strike: horizontal cut slicing through screen centre — hit lands here
     0.46  follow-through: carried across and down to the left
     1.00  eased return to the rest guard
   The blade direction is set by rx/ry (dir = (−sin ry, cos ry sin rx, −cos ry cos rx)),
   roll about the blade by rz; keys are offsets from the okc3s rest pose.
   -------------------------------------------------------------------------- */

type Vec3 = readonly [number, number, number];

interface KnifeKey {
  t: number;
  /** Offset from the rest pose, camera space (metres). */
  pos: Vec3;
  /** Euler offset from the rest pose, XYZ (radians). */
  rot: Vec3;
  /** Easing on the segment arriving at this key. */
  ease: (u: number) => number;
}

const easeOutCubic = (u: number): number => 1 - (1 - u) ** 3;
const easeInQuad = (u: number): number => u * u;
const easeOutQuad = (u: number): number => 1 - (1 - u) * (1 - u);
const easeInOutCubic = (u: number): number => (u < 0.5 ? 4 * u * u * u : 1 - (-2 * u + 2) ** 3 / 2);

const KNIFE_KEYS: readonly KnifeKey[] = [
  { t: 0.0, pos: [0, 0, 0], rot: [0, 0, 0], ease: easeOutCubic },
  { t: 0.10, pos: [0.09, 0.08, 0.04], rot: [0.704, -1.379, 0.8], ease: easeOutCubic },
  { t: 0.262, pos: [-0.17, 0.06, -0.08], rot: [-0.263, 0.231, -0.4], ease: easeInQuad },
  { t: 0.46, pos: [-0.38, -0.05, -0.06], rot: [-1.425, -0.074, 0.4], ease: easeOutQuad },
  { t: 1.0, pos: [0, 0, 0], rot: [0, 0, 0], ease: easeInOutCubic },
];

/** Sample the slash at phase p into position / rotation offsets. */
function sampleKnifeSlash(p: number, pos: THREE.Vector3, rot: THREE.Vector3): void {
  for (let i = 1; i < KNIFE_KEYS.length; i++) {
    const a = KNIFE_KEYS[i - 1];
    const b = KNIFE_KEYS[i];
    if (p > b.t && i < KNIFE_KEYS.length - 1) continue;
    const u = b.ease(THREE.MathUtils.clamp((p - a.t) / (b.t - a.t), 0, 1));
    pos.set(
      THREE.MathUtils.lerp(a.pos[0], b.pos[0], u),
      THREE.MathUtils.lerp(a.pos[1], b.pos[1], u),
      THREE.MathUtils.lerp(a.pos[2], b.pos[2], u),
    );
    rot.set(
      THREE.MathUtils.lerp(a.rot[0], b.rot[0], u),
      THREE.MathUtils.lerp(a.rot[1], b.rot[1], u),
      THREE.MathUtils.lerp(a.rot[2], b.rot[2], u),
    );
    return;
  }
}

export interface ViewmodelState {
  /** True while the gun is in ADS. */
  aiming: boolean;
  /** Horizontal speed in m/s. */
  speed: number;
  onGround: boolean;
  /** False when the Camera drift setting is off. */
  motion: boolean;
}

function makeFlashTexture(textures: THREE.Texture[]): THREE.CanvasTexture {
  const s = 128;
  const cv = document.createElement('canvas');
  cv.width = cv.height = s;
  const ctx = cv.getContext('2d')!;
  ctx.translate(s / 2, s / 2);
  const g = ctx.createRadialGradient(0, 0, 0, 0, 0, s / 2);
  g.addColorStop(0, 'rgba(255,244,214,1)');
  g.addColorStop(0.25, 'rgba(255,206,120,0.95)');
  g.addColorStop(0.6, 'rgba(255,150,60,0.35)');
  g.addColorStop(1, 'rgba(255,120,40,0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(0, 0, s / 2, 0, Math.PI * 2);
  ctx.fill();
  // star spikes
  ctx.fillStyle = 'rgba(255,238,196,0.95)';
  for (let i = 0; i < 6; i++) {
    ctx.save();
    ctx.rotate((i / 6) * Math.PI * 2 + 0.24);
    ctx.beginPath();
    ctx.moveTo(0, -7);
    ctx.lineTo(s * 0.48, 0);
    ctx.lineTo(0, 7);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  textures.push(tex);
  return tex;
}

export class Viewmodel {
  readonly root = new THREE.Group();
  lightOn = true;

  private readonly nodes = new Map<ItemId, { group: THREE.Group; lensMat?: THREE.MeshStandardMaterial }>();
  private current: ItemId | null = null;

  private equipBlend = 0;
  private aimBlend = 0;
  private kick = 0;
  private swing = 0;
  private readonly swingPos = new THREE.Vector3();
  private readonly swingRot = new THREE.Vector3();
  private reload = 0;
  private reloadDur = 1;
  private bobT = 0;
  private flashT = 0;

  private readonly flash: THREE.Sprite;
  private readonly flashMat: THREE.SpriteMaterial;
  private readonly flashLight: THREE.PointLight;

  constructor(camera: THREE.PerspectiveCamera, textures: THREE.Texture[], models: GameModels) {
    this.root.name = 'viewmodel';
    camera.add(this.root);

    const ids: ItemId[] = ['m4a1', 'okc3s', 'flashlight'];
    for (const id of ids) {
      const mesh = buildItemMesh(id, models);
      const g = mesh.group;
      g.visible = false;
      g.traverse((o) => {
        o.frustumCulled = false;
      });
      this.root.add(g);
      this.nodes.set(id, { group: g, lensMat: mesh.lensMat });
    }

    // muzzle flash sprite lives on the rifle node at the muzzle
    const flashMat = new THREE.SpriteMaterial({
      map: makeFlashTexture(textures),
      blending: THREE.AdditiveBlending,
      depthTest: false,
      depthWrite: false,
      transparent: true,
      opacity: 1,
    });
    const flash = new THREE.Sprite(flashMat);
    flash.position.copy(MUZZLE);
    flash.scale.set(0.34, 0.34, 1);
    flash.visible = false;
    flash.renderOrder = 20;
    this.nodes.get('m4a1')!.group.add(flash);
    this.flash = flash;
    this.flashMat = flashMat;

    const light = new THREE.PointLight(0xffc27a, 0, 16, 2);
    light.position.set(0.18, -0.02, -0.55);
    this.root.add(light);
    this.flashLight = light;

    this.setLightOn(true);
  }

  /** Show one item (or nothing) and reset transient animation state. */
  setItem(id: ItemId | null): void {
    if (id === this.current) return;
    this.current = id;
    for (const [key, node] of this.nodes) node.group.visible = key === id;
    this.equipBlend = 0;
    this.kick = 0;
    this.swing = 0;
    this.reload = 0;
    this.flashT = 0;
    this.flash.visible = false;
    this.flashLight.intensity = 0;
    if (id !== 'm4a1') this.aimBlend = 0;
    this.applyLens();
  }

  fire(): void {
    this.kick = Math.min(1.25, this.kick + 0.85);
    this.flashT = 0.05;
    this.flashLight.intensity = 42;
    this.flash.visible = true;
    this.flashMat.rotation = Math.random() * Math.PI * 2;
    const s = 0.28 + Math.random() * 0.14;
    this.flash.scale.set(s, s, 1);
  }

  startReload(duration: number): void {
    this.reload = 1;
    this.reloadDur = duration;
  }

  startSwing(): void {
    this.swing = 1;
  }

  setLightOn(on: boolean): void {
    this.lightOn = on;
    this.applyLens();
  }

  private applyLens(): void {
    const node = this.nodes.get('flashlight');
    if (!node?.lensMat) return;
    node.lensMat.emissiveIntensity = this.lightOn ? 1.15 : 0.05;
    node.lensMat.color.setHex(this.lightOn ? 0xfff0c8 : 0x3a3831);
  }

  update(dt: number, st: ViewmodelState): void {
    this.equipBlend += (1 - this.equipBlend) * (1 - Math.exp(-dt * 13));
    this.aimBlend += ((st.aiming && this.current === 'm4a1' ? 1 : 0) - this.aimBlend) * (1 - Math.exp(-dt * 13));
    this.kick *= Math.exp(-dt * 15);
    if (this.swing > 0) this.swing = Math.max(0, this.swing - dt / KNIFE.swingTime);
    if (this.reload > 0) this.reload = Math.max(0, this.reload - dt / this.reloadDur);
    if (this.flashT > 0) {
      this.flashT -= dt;
      if (this.flashT <= 0) this.flash.visible = false;
    }
    this.flashLight.intensity *= Math.exp(-dt * 32);

    const id = this.current;
    if (!id) return;
    const node = this.nodes.get(id)!;
    const pose = POSE[id];
    const g = node.group;

    const speedNorm = Math.min(1, st.speed / 6.6);
    const motion = st.motion ? 1 : 0;
    if (st.onGround && st.speed > 0.4) this.bobT += dt * (5 + speedNorm * 7);
    const bobAmp = (st.onGround ? 0.0025 + speedNorm * 0.0045 : 0.001) * motion;

    let x = pose.rest.pos.x + Math.sin(this.bobT) * bobAmp;
    let y = pose.rest.pos.y + Math.abs(Math.cos(this.bobT)) * bobAmp * 0.9;
    let z = pose.rest.pos.z;
    let rxx = pose.rest.rot.x;
    let ryy = pose.rest.rot.y;
    let rzz = pose.rest.rot.z;

    // ADS blend for the rifle
    if (pose.aim && this.aimBlend > 0) {
      const a = this.aimBlend;
      x = THREE.MathUtils.lerp(x, pose.aim.pos.x, a);
      y = THREE.MathUtils.lerp(y, pose.aim.pos.y, a);
      z = THREE.MathUtils.lerp(z, pose.aim.pos.z, a);
      rxx = THREE.MathUtils.lerp(rxx, pose.aim.rot.x, a);
      ryy = THREE.MathUtils.lerp(ryy, pose.aim.rot.y, a);
      rzz = THREE.MathUtils.lerp(rzz, pose.aim.rot.z, a);
    }

    // equip raise from below
    y -= (1 - this.equipBlend) * 0.34;

    // recoil kick (back + muzzle up)
    z += this.kick * 0.05 * (pose.aim ? 1 - this.aimBlend * 0.4 : 1);
    rxx += this.kick * 0.055 * (pose.aim ? 1 - this.aimBlend * 0.5 : 1);

    // reload dip
    if (this.reload > 0 && id === 'm4a1') {
      const p = 1 - this.reload;
      const dip = Math.sin(Math.min(1, p * 1.04) * Math.PI);
      y -= dip * 0.24;
      x += dip * 0.04;
      rxx -= dip * 0.62;
      rzz += dip * 0.5;
      ryy += dip * 0.2;
    }

    // knife slash
    if (id === 'okc3s' && this.swing > 0) {
      sampleKnifeSlash(1 - this.swing, this.swingPos, this.swingRot);
      x += this.swingPos.x;
      y += this.swingPos.y;
      z += this.swingPos.z;
      rxx += this.swingRot.x;
      ryy += this.swingRot.y;
      rzz += this.swingRot.z;
    }

    g.position.set(x, y, z);
    g.rotation.set(rxx, ryy, rzz);
  }

  debugState(): { item: ItemId | null; aimBlend: number; kick: number; flash: boolean; lightOn: boolean; swing: number } {
    return {
      item: this.current,
      aimBlend: this.aimBlend,
      kick: this.kick,
      flash: this.flash.visible,
      lightOn: this.lightOn,
      swing: this.swing,
    };
  }
}
