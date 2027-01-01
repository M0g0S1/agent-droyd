// language: TypeScript, file: src/game/items.ts
// Item catalogue, 3-slot inventory logic, and model-backed item meshes shared by
// the world pickups and the first-person viewmodels: M4A1 carbine, OKC-3S knife,
// flashlight. Models: Quaternius (Assault Rifle, Torch) CC0, Pichuliru (Kabar) CC0.

import * as THREE from 'three';
import { instantiateModel, type GameModels } from './models';

export type ItemId = 'm4a1' | 'okc3s' | 'flashlight';
export type ItemKind = 'gun' | 'melee' | 'light';
export type PickupId = ItemId | 'ammo';

export interface ItemDef {
  id: PickupId;
  name: string;
  short: string;
  kind: ItemKind | 'ammo';
}

export const ITEM_DEFS: Record<ItemId, ItemDef> = {
  m4a1: { id: 'm4a1', name: 'M4A1 Carbine', short: 'M4A1', kind: 'gun' },
  okc3s: { id: 'okc3s', name: 'OKC-3S Knife', short: 'OKC-3S', kind: 'melee' },
  flashlight: { id: 'flashlight', name: 'Flashlight', short: 'Light', kind: 'light' },
};

export const AMMO_DEF: ItemDef = { id: 'ammo', name: '5.56 Ammo Box', short: 'Ammo', kind: 'ammo' };
export const AMMO_BOX_ROUNDS = 60;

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
   Model-backed item meshes (front points toward −Z; see models.ts for fitting)
   -------------------------------------------------------------------------- */

export interface ItemMesh {
  group: THREE.Group;
  lensMat?: THREE.MeshStandardMaterial;
}

export function buildItemMesh(id: ItemId, models: GameModels): ItemMesh {
  const group = instantiateModel(models[id]);
  if (id !== 'flashlight') return { group };

  // glowing front lens on the torch head, driven by the light toggle
  const box = new THREE.Box3().setFromObject(group);
  const lensMat = new THREE.MeshStandardMaterial({
    color: 0xfff0c8,
    roughness: 0.25,
    metalness: 0.0,
    emissive: 0xffe0a0,
    emissiveIntensity: 1.15,
  });
  const lens = new THREE.Mesh(new THREE.CircleGeometry(0.028, 20), lensMat);
  lens.rotation.y = Math.PI; // face −Z (forward)
  lens.position.set(0, 0, box.min.z - 0.0015);
  group.add(lens);
  return { group, lensMat };
}

export function buildAmmoMesh(models: GameModels): THREE.Group {
  return instantiateModel(models.ammo);
}
