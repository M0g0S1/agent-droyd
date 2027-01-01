// language: TypeScript, file: src/game/items.ts
// Item catalogue, 3-slot inventory logic, and procedural item meshes shared by the
// world pickups and the first-person viewmodels: M4A1 carbine, OKC-3S knife, flashlight.

import * as THREE from 'three';

export type ItemId = 'm4a1' | 'okc3s' | 'flashlight';
export type ItemKind = 'gun' | 'melee' | 'light';

export interface ItemDef {
  id: ItemId;
  name: string;
  short: string;
  kind: ItemKind;
}

export const ITEM_DEFS: Record<ItemId, ItemDef> = {
  m4a1: { id: 'm4a1', name: 'M4A1 Carbine', short: 'M4A1', kind: 'gun' },
  okc3s: { id: 'okc3s', name: 'OKC-3S Knife', short: 'OKC-3S', kind: 'melee' },
  flashlight: { id: 'flashlight', name: 'Flashlight', short: 'Light', kind: 'light' },
};

export const SLOT_COUNT = 3;

export const GUN = {
  magSize: 30,
  reserveMax: 120,
  damage: 26,
  headMul: 1.6,
  rpm: 720,
  reloadTime: 1.55,
  spreadHip: 0.024,
  spreadAim: 0.005,
  aimFov: 58,
  recoilUp: 0.0105,
  recoilSide: 0.005,
} as const;

export const KNIFE = {
  damage: 65,
  range: 2.25,
  cooldown: 0.52,
  hitDelay: 0.11,
  swingTime: 0.42,
} as const;

/* --------------------------------------------------------------------------
   Inventory
   -------------------------------------------------------------------------- */

export class Inventory {
  slots: (ItemId | null)[] = [null, null, null];
  selected = 0;
  equipped = false;

  get active(): ItemId | null {
    return this.equipped ? this.slots[this.selected] : null;
  }

  get full(): boolean {
    return this.slots.every((s) => s !== null);
  }

  firstEmpty(): number {
    return this.slots.indexOf(null);
  }

  /** Number key: select slot; pressing the equipped slot again holsters it. */
  pressSlot(i: number): void {
    if (i < 0 || i >= SLOT_COUNT) return;
    if (this.selected === i && this.equipped) {
      this.equipped = false;
      return;
    }
    this.selected = i;
    this.equipped = this.slots[i] !== null;
  }

  /** Mouse wheel: cycle through filled slots and equip. */
  scroll(dir: number): void {
    if (!this.slots.some((s) => s !== null)) return;
    if (!this.equipped && this.slots[this.selected] !== null) {
      this.equipped = true;
      return;
    }
    let i = this.selected;
    for (let n = 0; n < SLOT_COUNT; n++) {
      i = (i + dir + SLOT_COUNT) % SLOT_COUNT;
      if (this.slots[i] !== null) {
        this.selected = i;
        this.equipped = true;
        return;
      }
    }
    this.equipped = true;
  }

  add(id: ItemId): number {
    const idx = this.firstEmpty();
    if (idx < 0) return -1;
    this.slots[idx] = id;
    this.selected = idx;
    this.equipped = true;
    return idx;
  }

  /** Put `id` in the selected slot; returns the item that was there. */
  swapActive(id: ItemId): ItemId | null {
    const old = this.slots[this.selected];
    this.slots[this.selected] = id;
    this.equipped = true;
    return old;
  }

  /** Remove + unequip the active item (thrown). */
  takeActive(): ItemId | null {
    if (!this.equipped) return null;
    const id = this.slots[this.selected];
    if (!id) return null;
    this.slots[this.selected] = null;
    this.equipped = false;
    return id;
  }

  unequip(): void {
    this.equipped = false;
  }

  clear(): void {
    this.slots = [null, null, null];
    this.selected = 0;
    this.equipped = false;
  }
}

/* --------------------------------------------------------------------------
   Procedural item meshes (muzzle / front points toward −Z)
   -------------------------------------------------------------------------- */

export interface ItemMesh {
  group: THREE.Group;
  lensMat?: THREE.MeshStandardMaterial;
}

function part(
  geo: THREE.BufferGeometry,
  mat: THREE.Material,
  x: number,
  y: number,
  z: number,
  rx = 0,
  ry = 0,
  rz = 0,
): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.rotation.set(rx, ry, rz);
  return m;
}

function buildRifle(): ItemMesh {
  const g = new THREE.Group();
  const matGun = new THREE.MeshStandardMaterial({ color: 0x262a2e, roughness: 0.5, metalness: 0.6 });
  const matPoly = new THREE.MeshStandardMaterial({ color: 0x181a1c, roughness: 0.86, metalness: 0.1 });
  const matSteel = new THREE.MeshStandardMaterial({ color: 0x7a8086, roughness: 0.36, metalness: 0.75 });
  const matRed = new THREE.MeshStandardMaterial({ color: 0xbb3a2c, roughness: 0.6, metalness: 0.2, emissive: 0x3a0d08, emissiveIntensity: 0.5 });

  // receiver + top rail
  g.add(part(new THREE.BoxGeometry(0.052, 0.075, 0.26), matGun, 0, 0.045, 0.02));
  g.add(part(new THREE.BoxGeometry(0.03, 0.016, 0.5), matGun, 0, 0.092, -0.14));
  // handguard + foregrip
  g.add(part(new THREE.BoxGeometry(0.05, 0.062, 0.27), matPoly, 0, 0.043, -0.235));
  g.add(part(new THREE.BoxGeometry(0.056, 0.07, 0.1), matPoly, 0, 0.02, -0.22));
  // barrel + muzzle device
  g.add(part(new THREE.CylinderGeometry(0.011, 0.011, 0.2, 10), matSteel, 0, 0.048, -0.46, Math.PI / 2));
  g.add(part(new THREE.CylinderGeometry(0.017, 0.017, 0.07, 10), matGun, 0, 0.048, -0.575, Math.PI / 2));
  // stock
  g.add(part(new THREE.CylinderGeometry(0.014, 0.014, 0.16, 8), matGun, 0, 0.035, 0.2, Math.PI / 2));
  g.add(part(new THREE.BoxGeometry(0.046, 0.09, 0.16), matPoly, 0, 0.02, 0.32));
  g.add(part(new THREE.BoxGeometry(0.052, 0.115, 0.02), matPoly, 0, 0.012, 0.405));
  // grip + trigger guard
  g.add(part(new THREE.BoxGeometry(0.034, 0.11, 0.042), matPoly, 0, -0.04, 0.105, -0.32));
  g.add(part(new THREE.BoxGeometry(0.018, 0.008, 0.07), matGun, 0, -0.032, 0.04));
  // magazine
  g.add(part(new THREE.BoxGeometry(0.036, 0.17, 0.065), matPoly, 0, -0.065, -0.055, 0.22));
  // rear sight + aperture, front sight post
  g.add(part(new THREE.BoxGeometry(0.034, 0.05, 0.035), matGun, 0, 0.125, 0.06));
  g.add(part(new THREE.BoxGeometry(0.014, 0.02, 0.012), matPoly, 0, 0.132, 0.06));
  g.add(part(new THREE.BoxGeometry(0.014, 0.06, 0.02), matGun, 0, 0.125, -0.43));
  g.add(part(new THREE.BoxGeometry(0.005, 0.032, 0.006), matRed, 0, 0.135, -0.43));
  // charging handle
  g.add(part(new THREE.BoxGeometry(0.06, 0.014, 0.03), matGun, 0, 0.075, 0.14));
  return { group: g };
}

function buildKnife(): ItemMesh {
  const g = new THREE.Group();
  const matBlade = new THREE.MeshStandardMaterial({ color: 0xc3c8cc, roughness: 0.24, metalness: 0.85 });
  const matHandle = new THREE.MeshStandardMaterial({ color: 0x34372d, roughness: 0.9, metalness: 0.05 });
  const matSteel = new THREE.MeshStandardMaterial({ color: 0x5c6066, roughness: 0.4, metalness: 0.7 });

  g.add(part(new THREE.BoxGeometry(0.03, 0.038, 0.125), matHandle, 0, 0, 0.075));
  // grip ribs
  for (let i = 0; i < 3; i++) {
    g.add(part(new THREE.BoxGeometry(0.034, 0.044, 0.012), matSteel, 0, 0, 0.04 + i * 0.034));
  }
  g.add(part(new THREE.BoxGeometry(0.076, 0.016, 0.018), matSteel, 0, 0, 0.006));
  g.add(part(new THREE.BoxGeometry(0.035, 0.044, 0.016), matSteel, 0, 0, 0.146));
  g.add(part(new THREE.BoxGeometry(0.008, 0.042, 0.19), matBlade, 0, 0.002, -0.102));
  // clip point
  const tip = part(new THREE.ConeGeometry(0.03, 0.08, 4), matBlade, 0, 0.003, -0.232, -Math.PI / 2);
  tip.scale.set(0.14, 1, 0.92);
  tip.rotation.z = Math.PI / 4;
  g.add(tip);
  return { group: g };
}

function buildFlashlight(): ItemMesh {
  const g = new THREE.Group();
  const matAnod = new THREE.MeshStandardMaterial({ color: 0x24272a, roughness: 0.48, metalness: 0.6 });
  const matPoly = new THREE.MeshStandardMaterial({ color: 0x151719, roughness: 0.88, metalness: 0.08 });
  const matRed = new THREE.MeshStandardMaterial({ color: 0xbb3a2c, roughness: 0.55, metalness: 0.15 });
  const lensMat = new THREE.MeshStandardMaterial({
    color: 0xfff0c8,
    roughness: 0.25,
    metalness: 0.0,
    emissive: 0xffe0a0,
    emissiveIntensity: 2.4,
  });

  g.add(part(new THREE.CylinderGeometry(0.021, 0.021, 0.17, 14), matAnod, 0, 0, 0, Math.PI / 2));
  g.add(part(new THREE.CylinderGeometry(0.024, 0.024, 0.012, 14), matPoly, 0, 0, 0.045, Math.PI / 2));
  g.add(part(new THREE.CylinderGeometry(0.024, 0.024, 0.012, 14), matPoly, 0, 0, -0.04, Math.PI / 2));
  g.add(part(new THREE.CylinderGeometry(0.024, 0.034, 0.06, 14), matAnod, 0, 0, -0.113, Math.PI / 2));
  g.add(part(new THREE.CylinderGeometry(0.037, 0.037, 0.014, 14), matPoly, 0, 0, -0.147, Math.PI / 2));
  g.add(part(new THREE.BoxGeometry(0.013, 0.011, 0.03), matRed, 0, 0.026, 0.018));
  const lens = part(new THREE.CircleGeometry(0.031, 16), lensMat, 0, 0, -0.1545, 0, Math.PI);
  g.add(lens);
  return { group: g, lensMat };
}

/** Build a fresh item mesh. Caller owns the group (dispose via scene traversal). */
export function buildItemMesh(id: ItemId): ItemMesh {
  if (id === 'm4a1') return buildRifle();
  if (id === 'okc3s') return buildKnife();
  return buildFlashlight();
}

/** World-pickup display scale per item. */
export const WORLD_SCALE: Record<ItemId, number> = {
  m4a1: 0.95,
  okc3s: 1.55,
  flashlight: 1.4,
};
