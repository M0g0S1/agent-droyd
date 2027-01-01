// language: TypeScript, file: src/menu/robot.ts
// Agent Droyd — built from primitives. BiggaTech Mk.1 chassis, white/graphite armor, cyan visor.

import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

export interface DroydRig {
  group: THREE.Group;
  head: THREE.Group;
  visorMat: THREE.MeshStandardMaterial;
  coreMat: THREE.MeshStandardMaterial;
  scanBar: THREE.Mesh;
}

const rbox = (w: number, h: number, d: number, r: number, seg = 3) =>
  new RoundedBoxGeometry(w, h, d, seg, Math.min(r, Math.min(w, h, d) * 0.48));

function add(
  parent: THREE.Object3D,
  geo: THREE.BufferGeometry,
  mat: THREE.Material,
  x = 0,
  y = 0,
  z = 0,
  rx = 0,
  ry = 0,
  rz = 0,
): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.rotation.set(rx, ry, rz);
  m.castShadow = true;
  m.receiveShadow = true;
  parent.add(m);
  return m;
}

export function createDroyd(silhouette = false): DroydRig {
  const group = new THREE.Group();
  group.name = 'AgentDroyd';

  // --- materials ---------------------------------------------------------
  // Silhouette variant: near-black chassis lit by backlight, pale warm visor.
  const armor = new THREE.MeshStandardMaterial({
    color: silhouette ? 0x1f1d1b : 0xa6a299,
    metalness: silhouette ? 0.55 : 0.45,
    roughness: silhouette ? 0.5 : 0.4,
  });
  const armorBright = new THREE.MeshStandardMaterial({
    color: silhouette ? 0x2b2825 : 0xc4c0b6,
    metalness: silhouette ? 0.5 : 0.35,
    roughness: silhouette ? 0.45 : 0.34,
  });
  const gunmetal = new THREE.MeshStandardMaterial({
    color: silhouette ? 0x0f0e0d : 0x1f1d1a,
    metalness: silhouette ? 0.7 : 0.78,
    roughness: silhouette ? 0.5 : 0.38,
  });
  const blackSteel = new THREE.MeshStandardMaterial({
    color: silhouette ? 0x0d0c0b : 0x100f0e,
    metalness: silhouette ? 0.65 : 0.86,
    roughness: silhouette ? 0.55 : 0.32,
  });
  const steel = new THREE.MeshStandardMaterial({
    color: silhouette ? 0x34312d : 0x7e7a73,
    metalness: 0.9,
    roughness: silhouette ? 0.42 : 0.3,
  });
  const cyanSoft = new THREE.MeshStandardMaterial({
    color: silhouette ? 0x1f1e1b : 0x0b262d,
    emissive: silhouette ? 0x000000 : 0x22cfee,
    emissiveIntensity: silhouette ? 0 : 0.8,
    metalness: 0.2,
    roughness: 0.4,
  });
  const coreMat = new THREE.MeshStandardMaterial({
    color: silhouette ? 0x171614 : 0x0c2a31,
    emissive: silhouette ? 0x000000 : 0x1fcdec,
    emissiveIntensity: silhouette ? 0 : 1.45,
    metalness: 0.2,
    roughness: 0.4,
  });
  const visorMat = new THREE.MeshStandardMaterial({
    color: silhouette ? 0x2a2723 : 0x0c2a31,
    emissive: silhouette ? 0xffedc9 : 0x16c4ee,
    emissiveIntensity: silhouette ? 1.35 : 2.0,
    metalness: 0.2,
    roughness: 0.3,
  });
  const redMat = new THREE.MeshStandardMaterial({
    color: silhouette ? 0x240a08 : 0x2a0b0b,
    emissive: silhouette ? 0xa8261a : 0xff3326,
    emissiveIntensity: silhouette ? 0.9 : 2.0,
    metalness: 0.2,
    roughness: 0.4,
  });

  // --- legs ---------------------------------------------------------------
  for (const side of [-1, 1]) {
    const x = side * 0.16;

    // boot
    add(group, rbox(0.21, 0.14, 0.36, 0.05), blackSteel, x, 0.07, 0.04);
    add(group, rbox(0.17, 0.055, 0.2, 0.02), armor, x, 0.145, 0.09);
    add(group, rbox(0.19, 0.07, 0.1, 0.025), steel, x, 0.06, 0.2);
    // ankle
    add(group, new THREE.CylinderGeometry(0.06, 0.06, 0.11, 16), blackSteel, x, 0.18, 0, 0, 0, Math.PI / 2);
    // shin
    add(group, rbox(0.17, 0.4, 0.2, 0.045), armor, x, 0.44, 0.01);
    add(group, rbox(0.125, 0.29, 0.05, 0.02), armorBright, x, 0.45, 0.115);
    // knee
    add(group, rbox(0.16, 0.14, 0.14, 0.04), gunmetal, x, 0.68, 0.05);
    add(group, rbox(0.12, 0.11, 0.05, 0.02), armorBright, x, 0.68, 0.13);
    // thigh
    add(group, rbox(0.19, 0.34, 0.22, 0.05), gunmetal, x, 0.88, 0.0);
    add(group, rbox(0.13, 0.23, 0.05, 0.02), armor, x, 0.9, 0.11);
    add(group, rbox(0.05, 0.24, 0.18, 0.02), armor, x + side * 0.095, 0.9, 0.0);
  }

  // --- hips ---------------------------------------------------------------
  add(group, rbox(0.46, 0.2, 0.28, 0.055), gunmetal, 0, 1.07, 0);
  add(group, rbox(0.16, 0.16, 0.06, 0.025), armor, 0, 1.045, 0.13);
  add(group, rbox(0.48, 0.075, 0.31, 0.03), blackSteel, 0, 1.135, 0);
  add(group, rbox(0.1, 0.085, 0.03, 0.012), steel, 0, 1.135, 0.16);
  add(group, rbox(0.04, 0.022, 0.02, 0.006), cyanSoft, 0, 1.135, 0.18);
  for (const side of [-1, 1]) {
    add(group, rbox(0.085, 0.13, 0.15, 0.03), gunmetal, side * 0.265, 1.06, 0.02);
  }

  // --- abdomen ------------------------------------------------------------
  add(group, rbox(0.34, 0.2, 0.24, 0.05), gunmetal, 0, 1.22, 0);
  add(group, rbox(0.25, 0.045, 0.04, 0.015), armor, 0, 1.185, 0.115);
  add(group, rbox(0.25, 0.045, 0.04, 0.015), armor, 0, 1.255, 0.112);

  // --- chest --------------------------------------------------------------
  add(group, rbox(0.58, 0.52, 0.36, 0.09), armor, 0, 1.52, 0);
  add(group, rbox(0.24, 0.24, 0.07, 0.03), armorBright, -0.14, 1.59, 0.17, -0.05, 0, -0.03);
  add(group, rbox(0.24, 0.24, 0.07, 0.03), armorBright, 0.14, 1.59, 0.17, -0.05, 0, 0.03);
  add(group, rbox(0.34, 0.09, 0.27, 0.03), gunmetal, 0, 1.775, -0.01);

  // arc core (left chest)
  add(group, new THREE.CylinderGeometry(0.062, 0.062, 0.03, 24), gunmetal, -0.15, 1.5, 0.197, Math.PI / 2, 0, 0);
  const core = add(
    group,
    new THREE.CylinderGeometry(0.042, 0.042, 0.034, 24),
    coreMat,
    -0.15,
    1.5,
    0.203,
    Math.PI / 2,
    0,
    0,
  );
  core.castShadow = false;

  // lower rib vents
  for (const side of [-1, 1]) {
    add(group, rbox(0.1, 0.024, 0.02, 0.008), cyanSoft, side * 0.17, 1.33, 0.172).castShadow = false;
    add(group, rbox(0.1, 0.024, 0.02, 0.008), cyanSoft, side * 0.17, 1.285, 0.165).castShadow = false;
  }

  // backpack
  add(group, rbox(0.36, 0.38, 0.16, 0.05), gunmetal, 0, 1.56, -0.24);
  add(group, rbox(0.09, 0.03, 0.03, 0.01), cyanSoft, -0.09, 1.715, -0.315).castShadow = false;
  add(group, rbox(0.09, 0.03, 0.03, 0.01), cyanSoft, 0.09, 1.715, -0.315).castShadow = false;
  for (const side of [-1, 1]) {
    add(group, new THREE.CylinderGeometry(0.042, 0.042, 0.26, 16), blackSteel, side * 0.125, 1.48, -0.33);
  }

  // --- arms ---------------------------------------------------------------
  for (const side of [-1, 1]) {
    const s = side;
    const arm = new THREE.Group();
    arm.position.set(s * 0.315, 1.68, 0);
    arm.rotation.z = s * 0.06;
    group.add(arm);

    // shoulder ball joint bridges chest and pauldron
    add(arm, new THREE.SphereGeometry(0.145, 24, 18), gunmetal, s * 0.0, -0.02, 0);

    // pauldron
    add(arm, rbox(0.26, 0.24, 0.33, 0.075), armor, s * 0.105, 0.01, 0, 0, 0, -s * 0.12);
    add(arm, rbox(0.22, 0.16, 0.28, 0.055), gunmetal, s * 0.09, -0.1, 0, 0, 0, -s * 0.08);
    add(arm, rbox(0.035, 0.02, 0.19, 0.008), cyanSoft, s * 0.15, 0.135, 0, 0, 0, -s * 0.12).castShadow = false;

    // upper arm
    add(arm, rbox(0.15, 0.3, 0.17, 0.045), gunmetal, s * 0.13, -0.26, 0, 0, 0, -s * 0.04);
    // elbow
    add(arm, new THREE.SphereGeometry(0.078, 20, 14), blackSteel, s * 0.145, -0.43, 0.0);
    // forearm (bent slightly forward)
    add(arm, rbox(0.165, 0.32, 0.185, 0.05), armor, s * 0.15, -0.6, 0.055);
    add(arm, rbox(0.13, 0.17, 0.05, 0.02), armorBright, s * 0.15, -0.56, 0.15);
    add(arm, rbox(0.03, 0.11, 0.03, 0.01), cyanSoft, s * 0.245, -0.6, 0.05).castShadow = false;
    // hand
    add(arm, rbox(0.135, 0.155, 0.15, 0.045), blackSteel, s * 0.15, -0.82, 0.12);
    add(arm, rbox(0.11, 0.05, 0.04, 0.015), armor, s * 0.15, -0.82, 0.195);
  }

  // --- neck ---------------------------------------------------------------
  add(group, new THREE.CylinderGeometry(0.085, 0.1, 0.16, 20), blackSteel, 0, 1.8, -0.01);
  add(group, new THREE.CylinderGeometry(0.105, 0.105, 0.03, 20), steel, 0, 1.79, -0.01);

  // --- head ---------------------------------------------------------------
  const head = new THREE.Group();
  head.position.set(0, 1.82, 0);
  group.add(head);

  add(head, rbox(0.31, 0.27, 0.31, 0.08), armor, 0, 0.15, 0);

  // visor assembly
  add(head, rbox(0.29, 0.2, 0.06, 0.03), blackSteel, 0, 0.14, 0.145);
  add(head, rbox(0.275, 0.105, 0.035, 0.02), gunmetal, 0, 0.155, 0.168);
  const visor = add(head, rbox(0.25, 0.068, 0.03, 0.016), visorMat, 0, 0.155, 0.181);
  visor.castShadow = false;

  // visor scanning bar
  const scanBar = new THREE.Mesh(
    new THREE.PlaneGeometry(0.034, 0.058),
    new THREE.MeshBasicMaterial({
      color: silhouette ? 0xfff1d8 : 0xd9fbff,
      toneMapped: false,
      transparent: true,
      opacity: silhouette ? 0.55 : 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  scanBar.position.set(0, 0.155, 0.1975);
  head.add(scanBar);

  // brow / chin
  add(head, rbox(0.3, 0.055, 0.1, 0.025), armorBright, 0, 0.248, 0.11);
  add(head, rbox(0.2, 0.075, 0.1, 0.03), gunmetal, 0, 0.05, 0.12);
  add(head, rbox(0.1, 0.03, 0.035, 0.012), steel, 0, 0.018, 0.155);

  // crest + back vent
  add(head, rbox(0.075, 0.055, 0.25, 0.02), gunmetal, 0, 0.3, -0.03);
  add(head, rbox(0.18, 0.03, 0.03, 0.012), cyanSoft, 0, 0.21, -0.157).castShadow = false;

  // ear modules
  for (const side of [-1, 1]) {
    add(head, new THREE.CylinderGeometry(0.06, 0.06, 0.055, 20), blackSteel, side * 0.17, 0.15, 0, 0, 0, Math.PI / 2);
    add(head, new THREE.CylinderGeometry(0.036, 0.036, 0.02, 20), steel, side * 0.202, 0.15, 0, 0, 0, Math.PI / 2);
    add(
      head,
      new THREE.TorusGeometry(0.042, 0.009, 10, 24),
      cyanSoft,
      side * 0.213,
      0.15,
      0,
      0,
      Math.PI / 2,
      0,
    ).castShadow = false;
  }

  // antenna (right side)
  add(head, new THREE.CylinderGeometry(0.01, 0.013, 0.28, 10), steel, 0.14, 0.36, -0.07);
  const tip = add(head, new THREE.SphereGeometry(0.02, 12, 10), redMat, 0.14, 0.51, -0.07);
  tip.castShadow = false;

  // small chest glow that follows the visor
  const visorGlow = new THREE.PointLight(silhouette ? 0xffe2b0 : 0x37e2f6, silhouette ? 0.16 : 0.3, 1.1, 2);
  visorGlow.position.set(0, 0.155, 0.32);
  head.add(visorGlow);

  return { group, head, visorMat, coreMat, scanBar };
}
