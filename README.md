# AGENT DROYD

A satirical browser FPS. Current build: **main menu + Operation 01 test range with 3D soldier enemies** (v0.9.1).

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

The first playable space — a walled 48×48 m concrete yard on a flat plane, built to exercise the movement, health, item and combat systems before the campaign gets layered on. Four 3D soldiers patrol the range and shoot back.

- **Arena** — flat concrete deck (4 m expansion-joint grid, stencilled `BAY 01 · TEST RANGE`), 6 m perimeter walls, two 0.9 m low cover walls with red caps, mid-height walls with a 10 m gap and a 3.6 m corridor, back-yard and east walls, steel pillars, and crate stacks (0.9 m bases, 1.6 m tops) to test jumping and landing. Sun + hemisphere lighting with PCF shadows, hazy gradient sky and fog.
- **Controls** — `W A S D` move, mouse look (pointer lock), `Space` jump, `Shift` sprint (forward only), `Ctrl` toggle crouch, `Q` / `E` toggle lean left / right, `1`/`2`/`3` or mouse wheel select inventory slots (same key again holsters), `F` pick up / throw, `LMB` fire / slash / toggle light, `RMB` aim (rifle), `R` reload, `Esc` releases the cursor and opens the pause veil (Resume / Abort to menu). Clicking Deploy requests pointer lock inside the same gesture.
- **Movement (`src/game/movement.ts`)** — CoD-style controller: walk 4.4 m/s, sprint 6.6 m/s, crouch 2.42 m/s (eye 1.68 → 1.04 m, body 1.82 → 1.2 m, can't stand under low cover, a fresh sprint or jump input uncrouches when there's headroom), 64 m/s² ground accel and 52 m/s² friction, gravity 21 m/s², jump 6.6 m/s (≈1.04 m apex, exact constant-acceleration step so height is frame-rate independent), 0.1 s coyote time, 0.12 s jump buffer, Quake-style air control that keeps sprint-jump momentum, 0.28 m step-up, circle-vs-AABB collision with slide, landing dip, head bob, strafe lean and sprint FOV kick (all camera bob honours the Camera drift setting).
- **Lean** — `Q`/`E` toggle a 0.42 m sideways head shift with a 0.16 rad roll; pressing the same key again (or the other one) centres or flips it. Grounded only; eases back to centre in the air. Peeking into a wall is clamped by sampling the eye position against colliders (stops 0.16 m off the face).
- **Mission audio** — concrete footsteps (five variants, quieter/slower while crouched, louder/faster while sprinting), a cloth-and-push-off jump cue, and a landing thud scaled by impact speed. The menu score fades out in 0.3 s on entry and pauses; returning to the menu fades it back in. The SOUND toggle gates everything.
- **Health** — regenerating vitals (100 HP): `Player.health`, `damage()`; regen 24 HP/s after a 4 s delay. Bottom-left Vitals bar in the HUD (turns bright red below 35). Enemy fire flashes a red hit vignette (`#g-damage`) and plays a body-thud cue. At 0 HP you go down — pointer lock releases, the veil reads **Killed in Action**, and **Redeploy** respawns you at the spawn point with the hostiles reset. Fall/impact damage isn't wired yet.
- **Inventory** — three slots. `1`/`2`/`3` selects a slot and equips its item; pressing the same key while equipped holsters it; mouse wheel cycles filled slots and equips. `F` picks up the item you're looking at (within ~3.6 m; auto-equips; fills the first empty slot, or swaps with the selected slot when full) and otherwise throws the equipped item as a physics object (gravity, wall/floor bounces, becomes a pickup again where it lands). Looking at a pickup always wins over throwing. HUD bottom-center shows the three slots with the active one highlighted.
- **Items on the range** — M4A1 carbine, OKC-3S knife, flashlight (pickups hover/spin near spawn), all built from sourced GLB models (see model credits below).
  - **M4A1 Carbine** — full-auto, 720 rpm, 30-round mag / 120 reserve, 26 dmg body (×1.6 head), hitscan with recoil kick, spread tightening in ADS, muzzle flash + gunshot SFX. `RMB` aims down sights (FOV 80→58, speed ×0.62, crosshair hidden). `R` reloads (1.55 s, reload dip SFX/anim); dry-fire click + auto reload on empty. Ammo HUD bottom-right.
  - **OKC-3S Knife** — `LMB` slashes (0.52 s cooldown, 65 dmg, 2.25 m reach, hit at 0.11 s) with a keyframed slash (windup → horizontal strike through screen centre at hit time → follow-through → eased recover, 0.42 s) and swish/hit SFX.
  - **Flashlight** — a warm spotlight beam mounted to the camera plus a lit lens on the viewmodel; `LMB` toggles the light on/off.
  - Each has a first-person viewmodel (equip raise, sway, recoil, ADS/knife/reload animation), held in the right hand.
- **Ammo boxes** — four 5.56 ammo cans around the yard (on the spawn step, by the left crates, in the right yard near the east wall, and down the corridor in the back yard). `F` on one adds +60 rounds to the rifle reserve (capped at 120) and consumes the box; at full reserve the prompt reads `Ammo Full` and the box stays put.
- **Training dummy** — sourced bullseye target dummy at (1.2, 6.4): 120 HP with separate head target (y > 1.66 m), headshots ×1.6, hit flash, floating damage numbers, in-world health bar, knockdown at 0 HP and auto-respawn after 3 s. Bullets leave marks on walls/crates.
- **Hostiles (v0.9.0)** — four rigged 3D SWAT soldiers (Quaternius, CC0) patrol the yard on fixed routes: `alpha` midfield gap, `bravo` east lane, `charlie` back-yard corridor, `delta` west pocket. 100 HP, 24-round mag. States: **patrol → suspicious → combat ⇄ cover → dead → respawn**.
  - **Senses** — vision cone + line-of-sight against world colliders: 30 m standing, **9.5 m while you crouch**, narrow forward cone (~35°) while patrolling that widens once suspicious. Far-away figures register slower while a guard is on routine patrol. Outside the cone you are invisible; standing footsteps within ~5.5 m, sprints within 11 m, rifle fire (38 m), knife work and thrown-item landings are heard and raise awareness (`?` floating marker → `!` on alert). Crouched footsteps are nearly silent (0.85 m).
  - **Navigation (v0.9.1)** — `src/game/nav.ts`: a 0.5 m walkability grid rasterized from the world colliders, 8-direction A* with no corner cutting, string-pulled into straight legs (`NavGrid.findPath`). Every long walk — patrol legs, investigating a noise, hunting a lost target, running to cover, peeking and returning — follows those routes around walls, crates and pillars, replans when stuck, and stops to scan (3.2 s) when a target is unreachable. Guards about-face quickly through the back of their post so their rifle never sweeps the yard behind them. Close-range combat strafing probes ahead and swings aside (±40°, ±80°) instead of grinding into obstacles.
  - **Combat** — reaction delay 0.4–0.65 s, aimed 3–5 round bursts at ~600 rpm with Gaussian spread (worse when either of you is moving), 8–11 damage per hit, tracers + muzzle flash + distance-attenuated rifle audio. They keep a fighting distance (advance beyond 18 m, back off inside 6.5 m, strafe in between) and reload when the mag is empty or low on rounds (2.35 s, backing away while reloading).
  - **Cover** — once hurt to ≤ 44 HP they run for the nearest authored cover spot (~40 hide/peek pairs behind walls, crates and pillars) that blocks your line of sight, choosing by route length around obstacles, reload there, hide, then pop out to a peek spot to fire before returning. If you flank their hiding spot they break cover and re-engage.
  - **Stealth backstab** — crouch (Ctrl) and approach from behind while they are still patrolling or merely suspicious (`dot < −0.2` from their facing): one knife slash is an instant kill. A knife hit from the front only deals 65.
  - **Death & respawn** — `Death` clip, rifle drops beside the body; 12 s later they respawn at their post at full health. Being shot alerts them to your position. Redeploy after KIA resets the whole squad.
  - Rendered by `SoldierRig` (`src/game/soldier.ts`): skeleton-safe clone per soldier, own `AnimationMixer` (Idle, Idle_Gun_Pointing, Idle_Gun_Shoot, Walk, Run, Run_Back, Run_Shoot, HitRecieve, Death…), M4A1 mounted to the animated right wrist, additive muzzle flash, emissive hit flash.
  - Pause the game (Esc) and patrols, combat and respawn timers all freeze with the frame loop.
- **HUD** — crosshair (hides in ADS, dims for knife), floating hitmarker, interaction prompt (pickups only — no control hints while holding an item), Vitals bar, inventory slots, ammo counter, red damage vignette, `OPERATION 01 / TRAINING GROUNDS` tag (`Test range · live hostiles`; slides off-screen left after 5 s and disappears), pause / ready / KIA veil in the same unslopped chrome as the menu (full controls listed there).
- Read-only `window.__droydMission.getState()` hook exists for automated movement tests; `damagePlayer(n)`, `healPlayer(n)`, `teleportPlayer(x, z, yaw?, pitch?)` and `damageEnemy(tagOrIndex, amount)` are test helpers.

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
    movement.ts      FPS controller: WASD, sprint, jump, crouch, lean, health, ADS, recoil, collision
    models.ts        loads the sourced GLB props + rigged soldier template at boot, normalizes scale/orientation, clones per instance
    items.ts         item defs + inventory logic + model-backed item meshes (M4A1, OKC-3S, flashlight, ammo)
    viewmodel.ts     first-person viewmodels: equip, ADS, recoil, muzzle flash, reload, keyframed knife slash
    dummy.ts         training dummy: bullseye target model, zones, HP, damage numbers, health bar, respawn
    soldier.ts       SoldierRig: skeleton-safe clone, clip mixer, wrist-mounted rifle, muzzle flash, hit flash, death drop
    enemy.ts         SoldierEnemy state machine (patrol/suspicious/combat/cover/dead), sight + hearing, bursts, cover, EnemySquad, tracers
    nav.ts           NavGrid + geometry helpers: 0.5 m walkability grid, 8-way A* (no corner cutting), string-pulled routes, LOS/ray/slab tests
    mission.ts       shared mission shell: player, inventory, weapons, viewmodel, pickups, noises, HUD, lock, KIA/redeploy, loop
    missions/
      testRange.ts   Operation 01 content: arena + colliders, environment, dummy, enemy spawns + cover slots, pickups, spawn, HUD tag
public/models/
  m4a1.glb  okc3s.glb  flashlight.glb  dummy.glb  ammo.glb     sourced CC0 / CC BY 3.0 props
  soldier.glb                                                 rigged enemy soldier template (CC0, 24 clips)
  CREDITS.md                                                  model sources + licenses
public/audio/
  bgm-katabasis-i.mp3   menu loop (crossfaded seam)
  sfx-hover.mp3  sfx-select.mp3  sfx-back.mp3  sfx-deny.mp3
  sfx-step-1..5.mp3  sfx-jump.mp3  sfx-land.mp3   mission cues
  sfx-rifle-1..3.mp3  sfx-reload.mp3  sfx-dry.mp3  sfx-hit.mp3  weapon cues
  sfx-knife-swish.mp3  sfx-knife-hit.mp3  sfx-pickup.mp3  sfx-throw.mp3  sfx-drop.mp3  sfx-click.mp3
  sfx-impact-1..2.mp3  world impact cues
assets/images/
  droyd.png         Agent Droyd character source art (1086×1448 RGBA)
  droyd.webp        Delivery copy of the sprite (q92, ~240 KB, preloaded before boot lifts)
```

## Audio credits

- **Score** — "The Weight of Air – Katabasis I" by Scott Buckley (scottbuckley.com.au), licensed under CC BY 4.0. Slow, dark string-orchestra piece with low strings as the spine; looped for the menu with a 3 s crossfade and mastered to about −20 LUFS.
- **Interface audio** — Kenney packs (kenney.nl), CC0: hover tick from Interface Sounds; select metal latch + faint wood body from RPG Audio / Impact Sounds; back book-close from RPG Audio; deny damped plate hit from Impact Sounds. Trimmed, pitched, layered with ffmpeg.
- **Mission audio** — Kenney Impact Sounds (CC0): `footstep_concrete_000..004` as the five footsteps; `impactSoft_medium_001` + `footstep_concrete_004` layered and pitched down as the landing thud. Kenney RPG Audio (CC0): `cloth2` + pitched `footstep_concrete_001` as the jump cue. All trimmed, layered and encoded to 48 kHz stereo MP3 with ffmpeg.
- **Weapon audio** — OpenGameArt CC0: "Gunshot Sounds" by Tabasco (SKS takes trimmed into three rifle shots), "Gun reload sounds" by SpringySpringo (assault rifle reload). Kenney layers: knife swish (`knifeSlice`), knife hit (`knifeSlice2` + `impactPunch_medium`), pickup (`clothBelt` + `metalClick`), throw (`cloth3`), drop (`impactWood_light` + `impactSoft_medium`), click/dry-fire (`metalClick`), hitmarker (`impactPunch_medium`), wall impacts (`impactMetal_light`, `impactWood_light`).
- Playback starts on the first user gesture (browser autoplay rules). The SOUND toggle in SETTINGS fades and pauses the score; a tiny synth fallback covers a failed asset load.

## 3D model credits

Sourced free models via [Poly Pizza](https://poly.pizza), normalized in `src/game/models.ts`:

- **M4A1 Carbine** — "Assault Rifle" by Quaternius, CC0 1.0
- **OKC-3S Knife** — "Kabar" by Pichuliru, CC0 1.0
- **Flashlight** — "Torch" by Quaternius, CC0 1.0
- **Training dummy** — "Target Dummy v1.0 - Life Sized" by Falibu, CC BY 3.0
- **Ammo box** — "Ammo Can" by Pichuliru, CC0 1.0
- **Enemy soldier** — "SWAT" by Quaternius, CC0 1.0 (rigged, 24 animation clips)

Main-character NPCs (Droyd, Bill, Trump, Kirk, Stalin) stay 2D sprite billboards; everything else in-world is 3D.

## Campaign outline (for later missions)

1. **WAKE UP, DROYD** — tutorial in the BiggaTech lab
2. **THE REAL MADURO** — capture in the Venezuelan Amazon, Don Coolio's wave defense
3. **THE REBOOT CARD** — interrogation → Coconut Compound in India → Cat in the Hat compliance → revive Charlie Kirk at the hub
4. **RED WAVE** — drug invasion hits an American port city; the Kirk Brigade answers
5. **ROBOT STALIN** — deep under the Kremlin

## Design notes

- UI polish pass: [unslop](https://github.com/heydamir/unslop) by Damir Sokolovsky ([@heydamir](https://x.com/heydamir)), CC BY 4.0 — installed in `~/.config/opencode/skills/unslop`.
