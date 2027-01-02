// language: TypeScript, file: src/game/missions/testRange.ts
// Operation 01 — Training Grounds. Content for the test range: environment
// (sky, fog, sun), procedural concrete / crate / stencil textures, the walled
// 48×48 m arena with its colliders, the training dummy at (1.2, 6.4), starting
// pickups and the initial spawn. Everything else — player, weapons, inventory,
// pickups, HUD, pointer lock, loop — comes from the shared mission shell.

import * as THREE from 'three';
import { TrainingDummy } from '../dummy';
import type { MissionContext, MissionDef } from '../mission';

/* --------------------------------------------------------------------------
   Procedural test-range textures
   -------------------------------------------------------------------------- */

function makeConcreteTexture(): THREE.CanvasTexture {
  const s = 256;
  const cv = document.createElement('canvas');
  cv.width = cv.height = s;
  const ctx = cv.getContext('2d')!;
  ctx.fillStyle = '#d6d3cc';
  ctx.fillRect(0, 0, s, s);
  const img = ctx.getImageData(0, 0, s, s);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (Math.random() - 0.5) * 34;
    d[i] += n;
    d[i + 1] += n;
    d[i + 2] += n;
  }
  ctx.putImageData(img, 0, 0);
  for (let i = 0; i < 22; i++) {
    const x = Math.random() * s;
    const y = Math.random() * s;
    const r = 14 + Math.random() * 46;
    const dark = Math.random() < 0.55;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, dark ? 'rgba(46,43,38,0.16)' : 'rgba(255,252,244,0.10)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  return tex;
}

function makeFloorTexture(): THREE.CanvasTexture {
  const s = 512;
  const cv = document.createElement('canvas');
  cv.width = cv.height = s;
  const ctx = cv.getContext('2d')!;
  ctx.fillStyle = '#cfccc5';
  ctx.fillRect(0, 0, s, s);
  const img = ctx.getImageData(0, 0, s, s);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (Math.random() - 0.5) * 30;
    d[i] += n;
    d[i + 1] += n;
    d[i + 2] += n;
  }
  ctx.putImageData(img, 0, 0);
  // stains and scuffs
  for (let i = 0; i < 34; i++) {
    const x = Math.random() * s;
    const y = Math.random() * s;
    const r = 16 + Math.random() * 70;
    const dark = Math.random() < 0.6;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, dark ? 'rgba(52,48,42,0.16)' : 'rgba(255,252,246,0.10)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  // expansion joints: one tile = 8 m, inner seam = 4 m
  const seam = (pos: number, thick: number, alpha: number): void => {
    ctx.fillStyle = `rgba(38,35,31,${alpha})`;
    ctx.fillRect(0, pos - thick / 2, s, thick);
    ctx.fillRect(pos - thick / 2, 0, thick, s);
  };
  seam(0, 4, 0.5);
  seam(256, 3, 0.34);
  seam(s, 0, 0); // edge handled by wrap seam at 0
  const hl = (pos: number): void => {
    ctx.fillStyle = 'rgba(255,253,248,0.12)';
    ctx.fillRect(0, pos + 2, s, 2);
    ctx.fillRect(pos + 2, 0, 2, s);
  };
  hl(2);
  hl(258);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(8, 8);
  tex.anisotropy = 8;
  return tex;
}

function makeStencilTexture(): THREE.CanvasTexture {
  const w = 1024;
  const h = 256;
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  const ctx = cv.getContext('2d')!;
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = 'rgba(236,231,219,0.82)';
  ctx.textBaseline = 'alphabetic';
  ctx.font = '900 132px "Arial Black", Impact, Arial, sans-serif';
  ctx.fillText('BAY 01', 24, 140);
  ctx.fillRect(24, 166, 976, 6);
  ctx.font = '700 36px "Arial Narrow", Arial, sans-serif';
  ctx.fillText('BIGGATECH DEFENSE INITIATIVE  ·  TEST RANGE  ·  KEEP CLEAR', 24, 218);
  // worn paint — knock speckles out of the stencil
  ctx.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < 2600; i++) {
    const x = Math.random() * w;
    const y = Math.random() * h;
    const r = 0.6 + Math.random() * 2.2;
    ctx.fillStyle = `rgba(0,0,0,${0.25 + Math.random() * 0.65})`;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalCompositeOperation = 'source-over';
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function makeCrateTexture(): THREE.CanvasTexture {
  const s = 256;
  const cv = document.createElement('canvas');
  cv.width = cv.height = s;
  const ctx = cv.getContext('2d')!;
  ctx.fillStyle = '#9aa082';
  ctx.fillRect(0, 0, s, s);
  const img = ctx.getImageData(0, 0, s, s);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (Math.random() - 0.5) * 26;
    d[i] += n;
    d[i + 1] += n;
    d[i + 2] += n;
  }
  ctx.putImageData(img, 0, 0);
  // dark steel frame
  ctx.strokeStyle = 'rgba(38,40,32,0.6)';
  ctx.lineWidth = 18;
  ctx.strokeRect(9, 9, s - 18, s - 18);
  ctx.strokeStyle = 'rgba(30,32,26,0.3)';
  ctx.lineWidth = 4;
  ctx.strokeRect(64, 64, s - 128, s - 128);
  // stencil mark
  ctx.fillStyle = 'rgba(236,231,219,0.72)';
  ctx.font = '900 58px "Arial Black", Impact, Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('BT-01', s / 2, s / 2 + 20);
  ctx.fillStyle = 'rgba(187,58,44,0.75)';
  ctx.fillRect(48, 176, 160, 10);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function makeSkyTexture(): THREE.CanvasTexture {
  const cv = document.createElement('canvas');
  cv.width = 8;
  cv.height = 256;
  const ctx = cv.getContext('2d')!;
  const g = ctx.createLinearGradient(0, 0, 0, 256);
  g.addColorStop(0, '#6f8096');
  g.addColorStop(0.45, '#97a4b2');
  g.addColorStop(0.72, '#c2c8cb');
  g.addColorStop(1, '#d3d4cf');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 8, 256);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/* --------------------------------------------------------------------------
   Operation 01 — Training Grounds
   -------------------------------------------------------------------------- */

export function createTestRangeMission(): MissionDef {
  let dummy: TrainingDummy | null = null;

  return {
    id: 'testRange',
    hudTag: { kicker: 'Operation 01', title: 'Training Grounds', sub: 'Test range · no hostiles' },
    veil: {
      ready: {
        title: 'Test Range',
        text: 'Click to capture the mouse and take control of the yard. Nothing here shoots back — yet.',
        action: 'Capture mouse',
      },
    },
    pickups: [
      // starting item pickups scattered across the spawn yard
      { id: 'm4a1', x: -1.7, y: 0, z: 14.3 },
      { id: 'okc3s', x: 1.7, y: 0, z: 14.0 },
      { id: 'flashlight', x: 0.0, y: 0, z: 12.6 },
      // ammo boxes around the yard — F tops up the rifle reserve (+60, capped at 120)
      { id: 'ammo', x: 2.8, y: 0.25, z: 15.5 }, // on the low step by spawn
      { id: 'ammo', x: -8.0, y: 0, z: 13.5 }, // in front of the left crate stack
      { id: 'ammo', x: 14.8, y: 0, z: 12.8 }, // right yard, by the east wall
      { id: 'ammo', x: 0.2, y: 0, z: -7.0 }, // down the corridor in the back yard
    ],

    build(ctx: MissionContext): { spawn: THREE.Vector3; yaw: number } {
      const { scene, renderer, models, textures, colliders } = ctx;
      renderer.toneMappingExposure = 1.06;

      /* --- sky / fog ------------------------------------------------------- */
      const skyTex = makeSkyTexture();
      textures.push(skyTex);
      scene.background = skyTex;
      scene.fog = new THREE.FogExp2(0xc3c7c6, 0.0075);

      /* --- lights ---------------------------------------------------------- */
      const hemi = new THREE.HemisphereLight(0xdfe7f0, 0x4c463d, 0.95);
      scene.add(hemi);

      const sun = new THREE.DirectionalLight(0xfff0d6, 2.5);
      sun.position.set(22, 34, 14);
      sun.castShadow = true;
      sun.shadow.mapSize.set(2048, 2048);
      sun.shadow.camera.left = -34;
      sun.shadow.camera.right = 34;
      sun.shadow.camera.top = 34;
      sun.shadow.camera.bottom = -34;
      sun.shadow.camera.near = 2;
      sun.shadow.camera.far = 95;
      sun.shadow.bias = -0.0006;
      sun.shadow.normalBias = 0.035;
      scene.add(sun);

      const fill = new THREE.DirectionalLight(0xaebdd0, 0.4);
      fill.position.set(-16, 12, -20);
      scene.add(fill);

      /* --- materials ------------------------------------------------------- */
      const concreteTex = makeConcreteTexture();
      const floorTex = makeFloorTexture();
      const stencilTex = makeStencilTexture();
      const crateTex = makeCrateTexture();
      textures.push(concreteTex, floorTex, stencilTex, crateTex);

      const matFloor = new THREE.MeshStandardMaterial({ map: floorTex, color: 0xdcd9d2, roughness: 0.95, metalness: 0.0 });
      const matWall = new THREE.MeshStandardMaterial({ map: concreteTex, color: 0xbdbab2, roughness: 0.93, metalness: 0.02 });
      const matWallDark = new THREE.MeshStandardMaterial({ map: concreteTex, color: 0xa3a09a, roughness: 0.93, metalness: 0.02 });
      const matCrate = new THREE.MeshStandardMaterial({ map: crateTex, roughness: 0.82, metalness: 0.08 });
      const matSteel = new THREE.MeshStandardMaterial({ color: 0x565b62, roughness: 0.55, metalness: 0.4 });
      const matRed = new THREE.MeshStandardMaterial({ color: 0xbb3a2c, roughness: 0.7, metalness: 0.05 });

      /* --- floor + stencil ------------------------------------------------- */
      const floor = new THREE.Mesh(new THREE.PlaneGeometry(64, 64), matFloor);
      floor.rotation.x = -Math.PI / 2;
      floor.receiveShadow = true;
      scene.add(floor);

      const stencil = new THREE.Mesh(
        new THREE.PlaneGeometry(8.4, 2.1),
        new THREE.MeshBasicMaterial({ map: stencilTex, transparent: true, depthWrite: false, toneMapped: true }),
      );
      stencil.rotation.x = -Math.PI / 2;
      stencil.position.set(0, 0.012, 12.2);
      scene.add(stencil);

      /* --- colliders + boxes ----------------------------------------------- */
      const shootTargets = ctx.shootables;
      shootTargets.push(floor);

      function addBox(
        x: number,
        z: number,
        w: number,
        d: number,
        h: number,
        mat: THREE.Material,
        opts2: { y?: number; collide?: boolean; cast?: boolean; receive?: boolean } = {},
      ): THREE.Mesh {
        const y = opts2.y ?? 0;
        const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
        mesh.position.set(x, y + h / 2, z);
        mesh.castShadow = opts2.cast ?? true;
        mesh.receiveShadow = opts2.receive ?? true;
        scene.add(mesh);
        mesh.userData.surface = mat === matCrate ? 'wood' : 'concrete';
        shootTargets.push(mesh);
        if (opts2.collide ?? true) {
          colliders.push({
            minX: x - w / 2,
            maxX: x + w / 2,
            minZ: z - d / 2,
            maxZ: z + d / 2,
            minY: y,
            maxY: y + h,
          });
        }
        return mesh;
      }

      // perimeter — inner faces at ±24, 6 m tall
      addBox(0, -24.5, 50, 1, 6, matWallDark);
      addBox(0, 24.5, 50, 1, 6, matWallDark);
      addBox(-24.5, 0, 1, 48, 6, matWallDark);
      addBox(24.5, 0, 1, 48, 6, matWallDark);

      // low cover walls (0.9 m — jumpable; red cap marks the edge)
      const lowWalls: Array<[number, number, number, number]> = [
        [-5, 11, 7, 0.55],
        [5.5, 7.5, 0.55, 6],
      ];
      for (const [x, z, w, d] of lowWalls) {
        addBox(x, z, w, d, 0.9, matWall);
        addBox(x, z, w + 0.02, d + 0.02, 0.07, matRed, { y: 0.9, collide: false, cast: false });
      }

      // mid-height walls — gap at x −5..5, then the corridor walls
      addBox(-9.5, -1, 9, 0.6, 2.6, matWall);
      addBox(9.5, -1, 9, 0.6, 2.6, matWall);
      addBox(-1.9, -9, 0.6, 10, 2.6, matWall);
      addBox(2.3, -9, 0.6, 10, 2.6, matWall);

      // back yard walls + tall east wall
      addBox(-13, -15, 12, 0.6, 3.0, matWall);
      addBox(12, -16, 0.6, 10, 3.2, matWall);
      addBox(17, 4, 0.6, 18, 3.4, matWall);

      // crates — 0.9 m bases are a jump; the second tier is a short hop on top
      addBox(8.2, 13, 1.5, 1.5, 0.9, matCrate);
      addBox(8.2, 14.65, 1.5, 1.5, 0.9, matCrate);
      addBox(8.2, 13, 1.2, 1.2, 0.7, matCrate, { y: 0.9 });
      addBox(-8, 15, 1.6, 1.6, 0.9, matCrate);
      addBox(-6.25, 15, 1.3, 1.3, 0.9, matCrate);
      addBox(-8, 15, 1.1, 1.1, 0.75, matCrate, { y: 0.9 });

      // low step near spawn — auto step-up
      addBox(2.8, 15.5, 1.6, 1.2, 0.25, matWall);

      // steel pillars
      const pillars: Array<[number, number]> = [
        [6, -15],
        [-6, -15],
        [-17, 7],
        [13, 10],
        [4, 16.5],
      ];
      for (const [x, z] of pillars) addBox(x, z, 0.9, 0.9, 3.2, matSteel);

      /* --- training dummy -------------------------------------------------- */
      dummy = new TrainingDummy(scene, colliders, models.dummy, textures, 1.2, 6.4);
      ctx.addDamageable(dummy);

      return { spawn: new THREE.Vector3(0, 0, 17), yaw: 0 };
    },

    update(dt: number): void {
      dummy?.update(dt);
    },

    debug(): Record<string, unknown> {
      if (!dummy) return {};
      return {
        dummy: { hp: dummy.hp, maxHp: dummy.maxHp, alive: dummy.alive, x: dummy.position.x, z: dummy.position.z },
      };
    },

    dispose(): void {
      dummy = null;
    },
  };
}
