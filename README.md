# AGENT DROYD

A satirical browser FPS. Current build: **main menu** (v0.5.5).

**Live:** https://m0g0s1.github.io/agent-droyd/ — hosted free on GitHub Pages (`main` auto-deploys via `.github/workflows/deploy.yml`).

## Run

```bash
npm install
npm run dev      # http://localhost:5173
npm run build    # typecheck + production build to dist/
npm run preview  # serve the production build
```

## What's in the menu

World at War main-menu treatment: a full-bleed, fog-blanketed monochrome ridge. Silhouetted rifle-stakes topped with helmets recede into the mist either side of the crest; Agent Droyd stands on the mound crest as a full-colour 2D sprite billboard (`assets/images/droyd.webp`, preloaded and decoded behind the boot card) that always faces the camera and breathes gently. Drifting cloud backdrop, mist banks, dust, film grain, scratches, gate weave. No story, characters, or mission names on the surface.

- **Logo** — worn slab wordmark (Ultra + turbulence mask) lower-left; `A BIGGATECH DEFENSE INITIATIVE PRODUCTION // BAY 01`.
- **Bottom strip** — DEPLOY / SETTINGS / CREDITS in Barlow Condensed, active item in red with a red underline; typewriter key-hint row and legal line beneath.
- **DEPLOY** — operations panel: five redacted entries (`OP 01..05 // CLASSIFIED`). OP-01 is `AWAITING BUILD`, the rest `LOCKED`.
- **SETTINGS** — film grain, film wear, camera drift, bloom, sound (persisted in localStorage under `droyd.menu.settings.v2`).
- **CREDITS** — non-spoiler credits + build stamp.
- Mouse or keyboard (`← →` / `A D` to move, `Enter` to select, `Esc` or backdrop click to close; lists inside panels use `↑ ↓`).
- Layouts: desktop (≥1.5 aspect), mid-aspect, and portrait/phone cameras; portrait + narrow widths stack the logo above the bar. `webgl` fallback paints a static radial backdrop.

## Layout

```
src/
  main.ts            boot: fonts, settings, audio, scene, UI
  styles.css         WaW logo, bottom strip, film FX, panels, responsive
  menu/
    scene.ts         battlefield scene: sky, terrain, lights, Droyd sprite billboard, stakes, mists, post
    audio.ts         score + interface SFX playback (WebAudio buffers + HTML audio loop)
    ui.ts            menu navigation, redacted operations, settings, credits
public/audio/
  bgm-katabasis-i.mp3   menu loop (crossfaded seam)
  sfx-hover.mp3  sfx-select.mp3  sfx-back.mp3  sfx-deny.mp3
assets/images/
  droyd.png         Agent Droyd character source art (1086×1448 RGBA)
  droyd.webp        Delivery copy of the sprite (q92, ~240 KB, preloaded before boot lifts)
```

## Audio credits

- **Score** — "The Weight of Air – Katabasis I" by Scott Buckley (scottbuckley.com.au), licensed under CC BY 4.0. Slow, dark string-orchestra piece with low strings as the spine; looped for the menu with a 3 s crossfade and mastered to about −20 LUFS.
- **Interface audio** — Kenney packs (kenney.nl), CC0: hover tick from Interface Sounds; select metal latch + faint wood body from RPG Audio / Impact Sounds; back book-close from RPG Audio; deny damped plate hit from Impact Sounds. Trimmed, pitched, layered with ffmpeg.
- Playback starts on the first user gesture (browser autoplay rules). The SOUND toggle in SETTINGS fades and pauses the score; a tiny synth fallback covers a failed asset load.

## Campaign outline (for later missions)

1. **WAKE UP, DROYD** — tutorial in the BiggaTech lab
2. **THE REAL MADURO** — capture in the Venezuelan Amazon, Don Coolio's wave defense
3. **THE REBOOT CARD** — interrogation → Coconut Compound in India → Cat in the Hat compliance → revive Charlie Kirk at the hub
4. **RED WAVE** — drug invasion hits an American port city; the Kirk Brigade answers
5. **ROBOT STALIN** — deep under the Kremlin

## Design notes

- UI polish pass: [unslop](https://github.com/heydamir/unslop) by Damir Sokolovsky ([@heydamir](https://x.com/heydamir)), CC BY 4.0 — installed in `~/.config/opencode/skills/unslop`.
