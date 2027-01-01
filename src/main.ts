// language: TypeScript, file: src/main.ts
// AGENT DROYD — boot the main menu: fonts, 3D bay scene, UI, audio.

import './styles.css';
import { createMenuScene, loadDroydSprite, type MenuSceneApi } from './menu/scene';
import { MenuAudio } from './menu/audio';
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

  // Sky and logo type use Ultra / Barlow Condensed — wait for webfonts (capped).
  try {
    await Promise.race([document.fonts.ready, new Promise<void>((resolve) => window.setTimeout(resolve, 1600))]);
  } catch {
    /* fonts unavailable — fallbacks are fine */
  }

  // Hold the boot card until the sprite is ready — no empty crest flash.
  const spriteImg = await droydSprite;

  let scene: MenuSceneApi | null = null;
  try {
    scene = createMenuScene(canvas, spriteImg);
    scene.setMotionEnabled(settings.motion);
    scene.setBloomEnabled(settings.bloom);
  } catch (err) {
    console.error('WebGL unavailable — running the menu in 2D fallback.', err);
    app.classList.add('no-webgl');
  }

  window.addEventListener(
    'pointermove',
    (e) => {
      const x = (e.clientX / window.innerWidth) * 2 - 1;
      const y = (e.clientY / window.innerHeight) * 2 - 1;
      scene?.setPointer(x, y);
    },
    { passive: true },
  );

  initUi({
    audio,
    getSettings: () => settings,
    onSettingChange: (key, value) => {
      settings[key] = value;
      saveSettings(settings);
      applyCssSettings(app, settings);
      if (key === 'motion') scene?.setMotionEnabled(value);
      if (key === 'bloom') scene?.setBloomEnabled(value);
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
