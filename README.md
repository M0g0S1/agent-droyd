# AGENT DROYD

A satirical browser FPS. Current build: **main menu + Operation 01 test range** (v0.6.3).

**Live:** https://m0g0s1.github.io/agent-droyd/ — hosted free on GitHub Pages (`main` auto-deploys via `.github/workflows/deploy.yml`).

## Run

```bash
npm install
npm run dev      # http://localhost:5173
npm run build    # typecheck + production build to dist/
npm run preview  # serve the production build
```

**Vision / campaign bible (spoilers):** [`VISION.md`](./VISION.md) — pitch, tone, cast, M1–M5, locked mechanics, production state.

## What's in the menu

World at War main-menu treatment: a full-bleed, fog-blanketed monochrome ridge. Silhouetted rifle-stakes topped with helmets recede into the mist either side of the crest; Agent Droyd stands on the mound crest as a full-colour 2D sprite billboard (`assets/images/droyd.webp`, preloaded and decoded behind the boot card) that always faces the camera and breathes gently. Drifting cloud backdrop, mist banks, dust, film grain, scratches, gate weave. No story, characters, or mission names on the surface.

- **Logo** — worn slab wordmark (Ultra + turbulence mask) lower-left; `A BIGGATECH DEFENSE INITIATIVE PRODUCTION // BAY 01`.
- **Bottom strip** — DEPLOY / SETTINGS / CREDITS in Barlow Condensed, active item in red with a red underline; typewriter key-hint row and legal line beneath.
- **DEPLOY** — operations panel: five redacted entries (`OP 01..05 // CLASSIFIED`). OP-01 is `READY` — select it and hit **Deploy** (or click the row again) to enter the training grounds. OP-02..05 remain `LOCKED`.
- **SETTINGS** — film grain, film wear, camera drift, bloom, sound (persisted in localStorage under `droyd.menu.settings.v2`).
- **CREDITS** — non-spoiler credits + build stamp.
- Mouse or keyboard (`← →` / `A D` to move, `Enter` to select, `Esc` or backdrop click to close; lists inside panels use `↑ ↓`).
- Layouts: desktop (≥1.5 aspect), mid-aspect, and portrait/phone cameras; portrait + narrow widths stack the logo above the bar. `webgl` fallback paints a static radial backdrop.

## Operation 01 — Training Grounds (test range)

The first playable space — a walled 48×48 m concrete yard on a flat plane, built to exercise the movement engine before the campaign gets layered on. No hostiles, no objectives yet.

- **Arena** — flat concrete deck (4 m expansion-joint grid, stencilled `BAY 01 · TEST RANGE`), 6 m perimeter walls, two 0.9 m low cover walls with red caps, mid-height walls with a 10 m gap and a 3.6 m corridor, back-yard and east walls, steel pillars, and crate stacks (0.9 m bases, 1.6 m tops) to test jumping and landing. Sun + hemisphere lighting with PCF shadows, hazy gradient sky and fog.
- **Controls** — `W A S D` move, mouse look (pointer lock), `Space` jump, `Shift` sprint (forward only), `Ctrl` toggle crouch, `Q` / `E` toggle lean left / right, `Esc` releases the cursor and opens the pause veil (Resume / Abort to menu). Clicking Deploy requests pointer lock inside the same gesture.
- **Movement (`src/game/movement.ts`)** — CoD-style controller: walk 4.4 m/s, sprint 6.6 m/s, crouch 2.42 m/s (eye 1.68 → 1.04 m, body 1.82 → 1.2 m, can't stand under low cover, a fresh sprint or jump input uncrouches when there's headroom), 64 m/s² ground accel and 52 m/s² friction, gravity 21 m/s², jump 6.6 m/s (≈1.04 m apex, exact constant-acceleration step so height is frame-rate independent), 0.1 s coyote time, 0.12 s jump buffer, Quake-style air control that keeps sprint-jump momentum, 0.28 m step-up, circle-vs-AABB collision with slide, landing dip, head bob, strafe lean and sprint FOV kick (all camera bob honours the Camera drift setting).
- **Lean** — `Q`/`E` toggle a 0.42 m sideways head shift with a 0.16 rad roll; pressing the same key again (or the other one) centres or flips it. Grounded only; eases back to centre in the air. Peeking into a wall is clamped by sampling the eye position against colliders (stops 0.16 m off the face).
- **Mission audio** — concrete footsteps (five variants, quieter/slower while crouched, louder/faster while sprinting), a cloth-and-push-off jump cue, and a landing thud scaled by impact speed. The menu score fades out in 0.3 s on entry and pauses; returning to the menu fades it back in. The SOUND toggle gates everything.
- **HUD** — crosshair, `OPERATION 01 / TRAINING GROUNDS` tag (slides off-screen left after 5 s and disappears), pause veil in the same unslopped chrome as the menu (controls listed there).
- Read-only `window.__droydMission.getState()` hook exists for automated movement tests.

## Layout

```
src/
  main.ts            boot: fonts, settings, audio, shared renderer, menu ↔ mission switching
  styles.css         WaW logo, bottom strip, film FX, panels, responsive
  menu/
    scene.ts         battlefield scene: sky, terrain, lights, Droyd sprite billboard, stakes, mists, post
    audio.ts         score + interface + mission SFX playback (WebAudio buffers + HTML audio loop)
    ui.ts            menu navigation, redacted operations, settings, credits
  game/
    movement.ts      FPS controller: WASD, sprint, jump, gravity, collision, view effects
    mission1.ts      Operation 01 test range: arena, lighting, pointer lock, HUD, pause veil
public/audio/
  bgm-katabasis-i.mp3   menu loop (crossfaded seam)
  sfx-hover.mp3  sfx-select.mp3  sfx-back.mp3  sfx-deny.mp3
  sfx-step-1..5.mp3  sfx-jump.mp3  sfx-land.mp3   mission cues
assets/images/
  droyd.png         Agent Droyd character source art (1086×1448 RGBA)
  droyd.webp        Delivery copy of the sprite (q92, ~240 KB, preloaded before boot lifts)
```

## Audio credits

- **Score** — "The Weight of Air – Katabasis I" by Scott Buckley (scottbuckley.com.au), licensed under CC BY 4.0. Slow, dark string-orchestra piece with low strings as the spine; looped for the menu with a 3 s crossfade and mastered to about −20 LUFS.
- **Interface audio** — Kenney packs (kenney.nl), CC0: hover tick from Interface Sounds; select metal latch + faint wood body from RPG Audio / Impact Sounds; back book-close from RPG Audio; deny damped plate hit from Impact Sounds. Trimmed, pitched, layered with ffmpeg.
- **Mission audio** — Kenney Impact Sounds (CC0): `footstep_concrete_000..004` as the five footsteps; `impactSoft_medium_001` + `footstep_concrete_004` layered and pitched down as the landing thud. Kenney RPG Audio (CC0): `cloth2` + pitched `footstep_concrete_001` as the jump cue. All trimmed, layered and encoded to 48 kHz stereo MP3 with ffmpeg.
- Playback starts on the first user gesture (browser autoplay rules). The SOUND toggle in SETTINGS fades and pauses the score; a tiny synth fallback covers a failed asset load.

## Campaign outline (for later missions)

1. **WAKE UP, DROYD** — tutorial in the BiggaTech lab
2. **THE REAL MADURO** — capture in the Venezuelan Amazon, Don Coolio's wave defense
3. **THE REBOOT CARD** — interrogation → Coconut Compound in India → Cat in the Hat compliance → revive Charlie Kirk at the hub
4. **RED WAVE** — drug invasion hits an American port city; the Kirk Brigade answers
5. **ROBOT STALIN** — deep under the Kremlin

## Design notes

- UI polish pass: [unslop](https://github.com/heydamir/unslop) by Damir Sokolovsky ([@heydamir](https://x.com/heydamir)), CC BY 4.0 — installed in `~/.config/opencode/skills/unslop`.
