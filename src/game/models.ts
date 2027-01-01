// language: TypeScript, file: src/game/models.ts
// Loads the sourced CC0 / CC-BY GLB props (Poly Pizza) once at boot and hands out
// scene-ready templates normalized to game space:
//   items:  front / muzzle / lens points toward −Z, centred on origin, real-world size
//   dummy:  faces +Z, base on y = 0, centred on x/z, life-size (2.1 m)
//   ammo:   upright, base on y = 0, centred on x/z, 0.5 m long side
// Credits: Quaternius (Assault Rifle, Torch) CC0 · Pichuliru (Kabar, Ammo Can) CC0 ·
//          Falibu (Target Dummy v1.0 Life Sized) CC BY 3.0 — all via poly.pizza

import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

export type ModelId = 'm4a1' | 'okc3s' | 'flashlight' | 'dummy' | 'ammo';
export type GameModels = Record<ModelId, THREE.Group>;

interface NormSpec {
  url: string;
  /** Euler rotation in degrees applied before fitting. */
  rot: [number, number, number];
  /** Scale so the longest bounding-box side becomes this length in metres. */
  longest: number;
  /** 'center' puts the bbox centre on the origin; 'bottom' stands it on y = 0, x/z centred. */
  anchor: 'center' | 'bottom';
}

const SPECS: Record<ModelId, NormSpec> = {
  m4a1: { url: 'models/m4a1.glb', rot: [0, 90, 0], longest: 0.9, anchor: 'center' },
  okc3s: { url: 'models/okc3s.glb', rot: [-90, 0, 0], longest: 0.32, anchor: 'center' },
  flashlight: { url: 'models/flashlight.glb', rot: [-90, 0, 0], longest: 0.25, anchor: 'center' },
  dummy: { url: 'models/dummy.glb', rot: [0, 90, 0], longest: 2.1, anchor: 'bottom' },
  ammo: { url: 'models/ammo.glb', rot: [0, 0, 0], longest: 0.6, anchor: 'bottom' },
};

function normalize(root: THREE.Object3D, spec: NormSpec): THREE.Group {
  const wrap = new THREE.Group();
  wrap.name = 'model-template';
  root.rotation.set(
    THREE.MathUtils.degToRad(spec.rot[0]),
    THREE.MathUtils.degToRad(spec.rot[1]),
    THREE.MathUtils.degToRad(spec.rot[2]),
  );
  wrap.add(root);
  wrap.updateMatrixWorld(true);

  const box = new THREE.Box3().setFromObject(root);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const scale = spec.longest / Math.max(size.x, size.y, size.z, 1e-6);
  root.position.sub(center);
  wrap.scale.setScalar(scale);
  wrap.updateMatrixWorld(true);
  const nb = new THREE.Box3().setFromObject(wrap);
  wrap.position.set(
    -(nb.min.x + nb.max.x) / 2,
    spec.anchor === 'bottom' ? -nb.min.y : -(nb.min.y + nb.max.y) / 2,
    -(nb.min.z + nb.max.z) / 2,
  );
  wrap.updateMatrixWorld(true);
  return wrap;
}

function placeholder(spec: NormSpec): THREE.Group {
  const g = new THREE.Group();
  const m = new THREE.Mesh(
    new THREE.BoxGeometry(0.4, 0.2, 0.8),
    new THREE.MeshStandardMaterial({ color: 0x3a3d40, roughness: 0.7, metalness: 0.3 }),
  );
  g.add(m);
  return normalize(g, spec);
}

/** Lift near-black source colours so the props read under the bright range sky. */
function tuneMaterials(id: ModelId, template: THREE.Group): void {
  template.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const mat of mats) {
      const m = mat as THREE.MeshStandardMaterial;
      if (!m.isMeshStandardMaterial) continue;
      if (id === 'm4a1') {
        if (m.name === 'Main') m.color.setHex(0x626d78);
        else if (m.name === 'MainDark') m.color.setHex(0x31373d);
        else if (m.name === 'MainLight') m.color.setHex(0x939fab);
        m.metalness = 0.24;
        m.roughness = 0.58;
      } else if (id === 'okc3s') {
        if (m.name === 'M_PCL_Flat_Black') m.color.setHex(0x23262b);
        else if (m.name === 'M_PCL_Flat_Grey_Darker') m.color.setHex(0x4b5057);
        else if (m.name === 'M_PCL_Flat_Brown.Wine') m.color.setHex(0x8a2f3a);
        m.metalness = 0.18;
        m.roughness = 0.72;
      } else if (id === 'flashlight') {
        m.metalness = 0.2;
        m.roughness = 0.62;
      } else if (id === 'ammo') {
        m.metalness = 0.15;
        m.roughness = 0.78;
      }
    }
  });
}

let cached: Promise<GameModels> | null = null;

/** Load + normalize every prop once. Individual failures fall back to a grey box. */
export function loadGameModels(): Promise<GameModels> {
  if (cached) return cached;
  const loader = new GLTFLoader();
  const ids = Object.keys(SPECS) as ModelId[];
  cached = Promise.all(
    ids.map(async (id) => {
      const spec = SPECS[id];
      try {
        const gltf = await loader.loadAsync(spec.url);
        const template = normalize(gltf.scene, spec);
        tuneMaterials(id, template);
        template.traverse((o) => {
          const mesh = o as THREE.Mesh;
          if (!mesh.isMesh) return;
          mesh.geometry.userData.shared = true;
          mesh.castShadow = true;
          mesh.receiveShadow = true;
        });
        return [id, template] as const;
      } catch (err) {
        console.warn(`Model ${id} failed to load — using placeholder.`, err);
        return [id, placeholder(spec)] as const;
      }
    }),
  ).then((entries) => Object.fromEntries(entries) as GameModels);
  return cached;
}

/**
 * Clone a template for use in the scene. Materials are cloned per instance so
 * hit flashes / lens states never bleed between copies; geometry stays shared.
 */
export function instantiateModel(template: THREE.Object3D): THREE.Group {
  const clone = template.clone(true);
  clone.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.geometry.userData.shared = true;
    if (Array.isArray(mesh.material)) mesh.material = mesh.material.map((m) => m.clone());
    else if (mesh.material) mesh.material = mesh.material.clone();
  });
  return clone as THREE.Group;
}

/** Dispose a cloned instance: cloned materials go, shared template geometry stays. */
export function disposeInstance(root: THREE.Object3D): void {
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    if (mesh.geometry && !mesh.geometry.userData.shared) mesh.geometry.dispose();
    const mat = mesh.material as THREE.Material | THREE.Material[] | undefined;
    if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
    else if (mat) mat.dispose();
  });
}
