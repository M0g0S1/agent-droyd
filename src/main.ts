// language: TypeScript, file: src/main.ts
// AGENT DROYD — boot the app: fonts, shared WebGL renderer, main menu, and the
// Operation 01 test range. One renderer on one canvas; scenes are swapped in place.

import * as THREE from 'three';
import './styles.css';
import { createMission, type MissionHandle } from './game/mission';
import { createTestRangeMission } from './game/missions/testRange';
import { loadGameModels, loadSoldierAssets } from './game/models';
import { MenuAudio } from './menu/audio';
import { createMenuScene, loadDroydSprite, type MenuSceneApi } from './menu/scene';
import { applyCssSettings, initUi, loadSettings, saveSettings, type UiSettings } from './menu/ui';

async function boot(): Promise<void> {
  const app = document.getElementById('app')!;
  const canvas = document.getElementById('scene') as HTMLCanvasElement;
  const bootEl = document.getElementById('boot');

  const settings: UiSettings = loadSettings();
  applyCssSettings(app, settings);

  const audio = new MenuAudio();
  audio.setEnabled(settings.sound);

  const unlock = (): void => audio.unlock();
  window.addEventListener('pointerdown', unlock, { passive: true });
  window.addEventListener('keydown', unlock);

  // Kick off the Droyd sprite fetch first so it downloads and decodes in parallel with fonts.
  const droydSprite = loadDroydSprite().catch((err: unknown) => {
    console.warn('Droyd sprite preload failed — scene will retry.', err);
    return null;
  });
  // Game props (weapons, knife, flashlight, dummy, ammo box) and the rigged soldier load in parallel too.
  const gameModelsPromise = loadGameModels();
  const soldierPromise = loadSoldierAssets();

  // Sky and logo type use Ultra / Barlow Condensed — wait for webfonts (capped).
  try {
    await Promise.race([document.fonts.ready, new Promise<void>((resolve) => window.setTimeout(resolve, 1600))]);
  } catch {
    /* fonts unavailable — fallbacks are fine */
  }

  // Hold the boot card until the sprite and the 3D props are ready — no empty crest flash.
  const [spriteImg, gameModels, soldierAssets] = await Promise.all([droydSprite, gameModelsPromise, soldierPromise]);

  let renderer: THREE.WebGLRenderer | null = null;
  let menuScene: MenuSceneApi | null = null;
  let mission: MissionHandle | null = null;
  let inMission = false;

  function mountMenu(): void {
    if (!renderer) return;
    menuScene = createMenuScene(renderer, spriteImg);
    menuScene.setMotionEnabled(settings.motion);
    menuScene.setBloomEnabled(settings.bloom);
  }

  function enterMission(): void {
    if (!renderer || inMission) return;
    inMission = true;
    if (menuScene) {
      menuScene.dispose();
      menuScene = null;
    }
    app.classList.add('is-mission');
    audio.setInMission(true);
    mission = createMission(
      {
        renderer,
        canvas,
        audio,
        models: gameModels,
        soldier: soldierAssets,
        motionEnabled: settings.motion,
        onExit: exitMission,
      },
      createTestRangeMission(),
    );
    // We are inside the launch gesture — ask for pointer lock now.
    mission.requestStart();
  }

  function exitMission(): void {
    if (!inMission) return;
    inMission = false;
    if (mission) {
      mission.dispose();
      mission = null;
    }
    app.classList.remove('is-mission');
    audio.setInMission(false);
    mountMenu();
    document.querySelector<HTMLButtonElement>('.menu-item[data-action="deploy"]')?.focus({ preventScroll: true });
  }

  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(window.innerWidth, window.innerHeight, false);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.0;
    mountMenu();
  } catch (err) {
    console.error('WebGL unavailable — running the menu in 2D fallback.', err);
    app.classList.add('no-webgl');
  }

  window.addEventListener(
    'pointermove',
    (e) => {
      if (inMission) return;
      const x = (e.clientX / window.innerWidth) * 2 - 1;
      const y = (e.clientY / window.innerHeight) * 2 - 1;
      menuScene?.setPointer(x, y);
    },
    { passive: true },
  );

  initUi({
    audio,
    getSettings: () => settings,
    onLaunch: enterMission,
    isMissionActive: () => inMission,
    onSettingChange: (key, value) => {
      settings[key] = value;
      saveSettings(settings);
      applyCssSettings(app, settings);
      if (key === 'motion') menuScene?.setMotionEnabled(value);
      if (key === 'bloom') menuScene?.setBloomEnabled(value);
      if (key === 'sound') audio.setEnabled(value);
    },
  });

  // lift the boot screen once the first frames are on the glass
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      window.setTimeout(() => {
        if (!bootEl) return;
        bootEl.classList.add('is-done');
        window.setTimeout(() => bootEl.remove(), 700);
      }, 700);
    });
  });
}

void boot();
