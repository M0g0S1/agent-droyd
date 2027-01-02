// language: TypeScript, file: src/game/soldier.ts
// Visual rig for the 3D soldier enemies: clones the normalized Quaternius SWAT
// (SkinnedMesh + 24 animation clips, CC0 via Poly Pizza) with SkeletonUtils so
// every instance owns its skeleton, drives a clip mixer (Idle_Gun_Pointing,
// Run_Shoot, Idle_Gun_Shoot, HitRecieve, Death, Walk…), mounts an M4A1 to the
// right wrist bone each frame so the rifle follows the animated arm, and owns
// the muzzle-flash sprite, hit flash and dropped-rifle state. No AI here — see
// enemy.ts for the state machine that drives this rig.

import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { instantiateModel, type SoldierAssets } from './models';

export type ClipName =
  | 'Idle'
  | 'Idle_Gun'
  | 'Idle_Gun_Pointing'
  | 'Idle_Gun_Shoot'
  | 'Idle_Neutral'
  | 'Walk'
  | 'Run'
  | 'Run_Back'
  | 'Run_Left'
  | 'Run_Right'
  | 'Run_Shoot'
  | 'Death'
  | 'HitRecieve'
  | 'HitRecieve_2'
  | 'Gun_Shoot'
  | 'Interact';

export interface PlayOptions {
  /** Crossfade duration in seconds. */
  fade?: number;
  /** Restart the clip even if it is already the current action. */
  restart?: boolean;
  loop?: 'repeat' | 'once';
  timeScale?: number;
}

const HIT_FLASH_TIME = 0.15;

let sharedFlashTex: THREE.CanvasTexture | null = null;

function flashTexture(): THREE.CanvasTexture {
  if (sharedFlashTex) return sharedFlashTex;
  const s = 64;
  const cv = document.createElement('canvas');
  cv.width = cv.height = s;
  const ctx = cv.getContext('2d')!;
  const g = ctx.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  g.addColorStop(0, 'rgba(255,252,230,1)');
  g.addColorStop(0.28, 'rgba(255,214,120,0.95)');
  g.addColorStop(0.6, 'rgba(255,140,40,0.42)');
  g.addColorStop(1, 'rgba(255,90,20,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, s, s);
  // four-point star spikes
  ctx.globalCompositeOperation = 'lighter';
  ctx.fillStyle = 'rgba(255,236,180,0.85)';
  for (let i = 0; i < 4; i++) {
    ctx.save();
    ctx.translate(s / 2, s / 2);
    ctx.rotate((i * Math.PI) / 4 + (i % 2) * 0.22);
    ctx.beginPath();
    ctx.ellipse(0, 0, s * 0.47, s * 0.055, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  sharedFlashTex = new THREE.CanvasTexture(cv);
  sharedFlashTex.colorSpace = THREE.SRGBColorSpace;
  return sharedFlashTex;
}

export class SoldierRig {
  /** Yaw root: faces +Z in local space; AI sets position + rotation.y. */
  readonly group = new THREE.Group();
  readonly hasClips: boolean;
  /** Skinned meshes the hit raycasts test against; names start with Swat_Head for the head zone. */
  readonly hitMeshes: THREE.Mesh[] = [];

  private readonly model: THREE.Group;
  private readonly mixer: THREE.AnimationMixer | null = null;
  private readonly actions = new Map<string, THREE.AnimationAction>();
  private current: THREE.AnimationAction | null = null;
  private currentName: string | null = null;

  private readonly wrist: THREE.Object3D | null = null;
  private readonly rifleAnchor = new THREE.Group();
  private readonly droppedRifle = new THREE.Group();
  private readonly flashSprite: THREE.Sprite;
  private readonly flashMat: THREE.SpriteMaterial;
  private readonly mats: THREE.MeshStandardMaterial[] = [];

  private aimPitch = 0;
  private flashT = 0;
  private hitT = 0;
  private knockedOut = false;

  constructor(assets: SoldierAssets, rifleTemplate: THREE.Group, muzzleTex?: THREE.Texture) {
    this.group.name = 'soldier';
    this.model = cloneSkinned(assets.template) as THREE.Group;
    this.group.add(this.model);

    this.model.traverse((o) => {
      const sm = o as THREE.SkinnedMesh;
      if (sm.isSkinnedMesh) {
        sm.frustumCulled = false; // animated limbs leave the bind-pose bounds (death pose travels ~1.4 m)
      }
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.geometry.userData.shared = true;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.hitMeshes.push(mesh);
      const src = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      const cloned = src.map((m) => m.clone());
      if (cloned.length === 1) mesh.material = cloned[0];
      else mesh.material = cloned;
      for (const m of cloned) {
        if ((m as THREE.MeshStandardMaterial).isMeshStandardMaterial) {
          this.mats.push(m as THREE.MeshStandardMaterial);
        }
      }
    });

    this.wrist = this.model.getObjectByName('WristR') ?? null;
    this.hasClips = assets.animations.length > 0;
    if (this.hasClips) {
      this.mixer = new THREE.AnimationMixer(this.model);
      for (const clip of assets.animations) {
        const short = clip.name.includes('|') ? clip.name.slice(clip.name.lastIndexOf('|') + 1) : clip.name;
        const action = this.mixer.clipAction(clip);
        action.enabled = true;
        this.actions.set(short, action);
      }
    }

    // rifle in the right hand — follows the wrist bone, points along the aim pitch
    this.rifleAnchor.name = 'rifle-anchor';
    this.group.add(this.rifleAnchor);
    this.rifleAnchor.add(instantiateModel(rifleTemplate));

    // dropped rifle shown on death (lying next to the body)
    const dropped = instantiateModel(rifleTemplate);
    dropped.rotation.set(0, 0.7, Math.PI / 2 - 0.1);
    this.droppedRifle.add(dropped);
    this.droppedRifle.position.set(0.58, 0.09, 0.15);
    this.droppedRifle.visible = false;
    this.group.add(this.droppedRifle);

    this.flashMat = new THREE.SpriteMaterial({
      map: muzzleTex ?? flashTexture(),
      color: 0xffffff,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: true,
    });
    this.flashSprite = new THREE.Sprite(this.flashMat);
    this.flashSprite.position.set(0, 0.08, 0.56);
    this.flashSprite.scale.setScalar(0.5);
    this.flashSprite.visible = false;
    this.rifleAnchor.add(this.flashSprite);

    if (!this.wrist) {
      // placeholder fallback (no skeleton): park the rifle at chest height
      this.rifleAnchor.position.set(0.22, 1.32, 0.3);
    }
  }

  /** Play a clip by short name (e.g. 'Run_Shoot'); unknown clips are ignored. */
  play(name: ClipName, opts: PlayOptions = {}): void {
    const next = this.actions.get(name);
    if (!next) return;
    if (this.current === next && !opts.restart) return;
    const fade = opts.fade ?? 0.18;
    const once = opts.loop === 'once';
    next.enabled = true;
    next.setEffectiveTimeScale(opts.timeScale ?? 1);
    next.setEffectiveWeight(1);
    next.setLoop(once ? THREE.LoopOnce : THREE.LoopRepeat, once ? 1 : Infinity);
    next.clampWhenFinished = once;
    if (once || opts.restart || !this.current) next.reset();
    next.play();
    if (this.current && this.current !== next) {
      next.crossFadeFrom(this.current, fade, false);
    } else if (!this.current) {
      next.fadeIn(fade);
    }
    this.current = next;
    this.currentName = name;
  }

  get clip(): string | null {
    return this.currentName;
  }

  /** Aim pitch in radians (+ up) for the mounted rifle. */
  setAimPitch(p: number): void {
    this.aimPitch = THREE.MathUtils.clamp(p, -0.7, 0.7);
  }

  /** Muzzle flash for one frame of firing; duration ≈ 50 ms. */
  flash(duration = 0.055): void {
    this.flashT = duration;
  }

  /** Emissive flash on all kit materials when hit. */
  flashHit(): void {
    this.hitT = HIT_FLASH_TIME;
  }

  /** Collapse: death clip, hide the held rifle, drop it beside the body. */
  die(): void {
    if (this.knockedOut) return;
    this.knockedOut = true;
    this.flashT = 0;
    this.flashSprite.visible = false;
    this.rifleAnchor.visible = false;
    this.droppedRifle.visible = true;
    if (this.hasClips) this.play('Death', { fade: 0.1, loop: 'once', restart: true });
  }

  /** Back on duty: clear death/hit state, reset pose. */
  revive(): void {
    this.knockedOut = false;
    this.hitT = 0;
    this.flashT = 0;
    this.droppedRifle.visible = false;
    this.rifleAnchor.visible = true;
    this.flashSprite.visible = false;
    this.current = null;
    this.currentName = null;
    if (this.mixer) {
      this.mixer.stopAllAction();
      this.mixer.setTime(0);
    }
    this.play('Idle', { fade: 0.05, restart: true });
  }

  get dead(): boolean {
    return this.knockedOut;
  }

  /** World position of the muzzle tip (for tracers + shot origin). */
  muzzleWorld(out: THREE.Vector3): THREE.Vector3 {
    if (this.wrist) {
      this.flashSprite.getWorldPosition(out);
      return out;
    }
    return this.rifleAnchor.getWorldPosition(out);
  }

  update(dt: number): void {
    if (this.mixer && dt > 0) this.mixer.update(dt);

    if (this.flashT > 0) {
      this.flashT = Math.max(0, this.flashT - dt);
    }
    const flashOn = this.flashT > 0 && !this.knockedOut;
    this.flashSprite.visible = flashOn;
    if (flashOn) {
      const k = this.flashT / 0.055;
      const s = 0.34 + 0.3 * k;
      this.flashSprite.scale.set(s, s, 1);
      this.flashMat.rotation = Math.random() * Math.PI * 2;
      this.flashMat.opacity = Math.min(1, k * 1.6);
    }

    if (this.hitT > 0) this.hitT = Math.max(0, this.hitT - dt);
    const em = (this.hitT / HIT_FLASH_TIME) * 1.5;
    for (const m of this.mats) {
      m.emissive.setRGB(1, 0.38, 0.24);
      m.emissiveIntensity = em;
    }

    if (this.knockedOut || !this.wrist) return;

    // keep rifle glued to the animated right wrist, pointing where the AI aims
    this.group.updateWorldMatrix(true, true);
    this.wrist.getWorldPosition(tmpV);
    this.group.worldToLocal(tmpV);
    this.rifleAnchor.position.set(tmpV.x, tmpV.y - 0.03, tmpV.z + 0.06);
    this.rifleAnchor.rotation.set(-this.aimPitch, Math.PI, 0, 'YXZ');
  }
}

const tmpV = new THREE.Vector3();
