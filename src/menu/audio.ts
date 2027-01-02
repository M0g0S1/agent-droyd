// language: TypeScript, file: src/menu/audio.ts
// Game audio — sourced score + SFX (no synthesized primitives):
//   score: "The Weight of Air – Katabasis I" by Scott Buckley (scottbuckley.com.au), CC BY 4.0 — looped, crossfaded
//   menu sfx: Kenney Interface / RPG / Impact Sounds (kenney.nl), CC0 — trimmed, pitched, layered
//   mission sfx: Kenney Impact Sounds concrete footsteps + soft impacts, RPG Audio cloth (kenney.nl), CC0
//   weapon sfx:  OpenGameArt CC0 — "Gunshot Sounds" by Tabasco (SKS takes layered into rifle shots),
//                "Gun reload sounds" by SpringySpringo (assault rifle reload); Kenney knife/cloth/metal layers
// A tiny WebAudio synth fallback only fires if a menu cue asset fails to load.

interface SfxDef {
  url: string;
  gain: number;
  rateJitter: number;
}

const SFX = {
  hover: { url: 'audio/sfx-hover.mp3', gain: 0.55, rateJitter: 0.04 },
  select: { url: 'audio/sfx-select.mp3', gain: 0.85, rateJitter: 0 },
  back: { url: 'audio/sfx-back.mp3', gain: 0.7, rateJitter: 0 },
  deny: { url: 'audio/sfx-deny.mp3', gain: 0.8, rateJitter: 0 },
  step1: { url: 'audio/sfx-step-1.mp3', gain: 0.42, rateJitter: 0.05 },
  step2: { url: 'audio/sfx-step-2.mp3', gain: 0.42, rateJitter: 0.05 },
  step3: { url: 'audio/sfx-step-3.mp3', gain: 0.42, rateJitter: 0.05 },
  step4: { url: 'audio/sfx-step-4.mp3', gain: 0.42, rateJitter: 0.05 },
  step5: { url: 'audio/sfx-step-5.mp3', gain: 0.42, rateJitter: 0.05 },
  jump: { url: 'audio/sfx-jump.mp3', gain: 0.72, rateJitter: 0.03 },
  land: { url: 'audio/sfx-land.mp3', gain: 0.62, rateJitter: 0.06 },
  pickup: { url: 'audio/sfx-pickup.mp3', gain: 0.72, rateJitter: 0.03 },
  throw: { url: 'audio/sfx-throw.mp3', gain: 0.68, rateJitter: 0.05 },
  drop: { url: 'audio/sfx-drop.mp3', gain: 0.62, rateJitter: 0.08 },
  click: { url: 'audio/sfx-click.mp3', gain: 0.8, rateJitter: 0.02 },
  rifle1: { url: 'audio/sfx-rifle-1.mp3', gain: 0.56, rateJitter: 0.03 },
  rifle2: { url: 'audio/sfx-rifle-2.mp3', gain: 0.56, rateJitter: 0.03 },
  rifle3: { url: 'audio/sfx-rifle-3.mp3', gain: 0.56, rateJitter: 0.03 },
  dry: { url: 'audio/sfx-dry.mp3', gain: 0.75, rateJitter: 0.03 },
  reload: { url: 'audio/sfx-reload.mp3', gain: 0.78, rateJitter: 0 },
  knifeSwing: { url: 'audio/sfx-knife-swish.mp3', gain: 0.62, rateJitter: 0.06 },
  knifeHit: { url: 'audio/sfx-knife-hit.mp3', gain: 0.72, rateJitter: 0.04 },
  hit: { url: 'audio/sfx-hit.mp3', gain: 0.5, rateJitter: 0.06 },
  impact1: { url: 'audio/sfx-impact-1.mp3', gain: 0.5, rateJitter: 0.08 },
  impact2: { url: 'audio/sfx-impact-2.mp3', gain: 0.5, rateJitter: 0.08 },
} satisfies Record<string, SfxDef>;

const STEP_VARIANTS: SfxName[] = ['step1', 'step2', 'step3', 'step4', 'step5'];
const RIFLE_VARIANTS: SfxName[] = ['rifle1', 'rifle2', 'rifle3'];

export type StepKind = 'walk' | 'sprint' | 'crouch';

const MUSIC_URL = 'audio/bgm-katabasis-i.mp3';
const MUSIC_VOLUME = 0.62;
const MASTER_VOLUME = 0.9;

type SfxName = keyof typeof SFX;

interface PlayOptions {
  /** Multiplies the cue's base gain. */
  gainMul?: number;
  /** Multiplies playback rate (pitch + speed). */
  rate?: number;
}

export class MenuAudio {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private enabled = true;
  private gestureSeen = false;

  private music: HTMLAudioElement | null = null;
  private musicFade: number | null = null;

  private rawBuffers = new Map<SfxName, Promise<ArrayBuffer | null>>();
  private buffers = new Map<SfxName, AudioBuffer>();
  private lastHoverAt = 0;
  private inMission = false;

  constructor() {
    // Kick off asset downloads immediately; decoding waits for the first gesture.
    (Object.keys(SFX) as SfxName[]).forEach((name) => {
      this.rawBuffers.set(
        name,
        fetch(SFX[name].url)
          .then((r) => (r.ok ? r.arrayBuffer() : null))
          .catch(() => null),
      );
    });
    if (typeof Audio !== 'undefined') {
      const el = new Audio(MUSIC_URL);
      el.loop = true;
      el.preload = 'auto';
      el.volume = 0;
      this.music = el;
    }
  }

  /** Called on first user gesture so audio is allowed to start. */
  unlock(): void {
    this.gestureSeen = true;
    if (!this.enabled) return;
    this.ensure();
    this.startMusic();
  }

  setEnabled(on: boolean): void {
    if (on === this.enabled) return;
    this.enabled = on;
    if (on) {
      if (this.gestureSeen) {
        this.ensure();
        this.startMusic();
      }
      if (this.ctx && this.master) {
        const now = this.ctx.currentTime;
        this.master.gain.cancelScheduledValues(now);
        this.master.gain.setTargetAtTime(MASTER_VOLUME, now, 0.12);
      }
    } else if (this.ctx && this.master) {
      const now = this.ctx.currentTime;
      this.master.gain.cancelScheduledValues(now);
      this.master.gain.setTargetAtTime(0, now, 0.08);
      this.stopMusic(0.18);
    }
  }

  /** Training grounds: fade the menu score out while in mission, back in on return. */
  setInMission(on: boolean): void {
    if (on === this.inMission) return;
    this.inMission = on;
    if (on) this.stopMusic(0.3);
    else if (this.enabled && this.gestureSeen) this.startMusic();
  }

  private ensure(): boolean {
    if (!this.enabled) return false;
    if (!this.ctx) {
      if (typeof window.AudioContext === 'undefined') return false;
      const ctx = new AudioContext();
      const master = ctx.createGain();
      master.gain.value = MASTER_VOLUME;
      master.connect(ctx.destination);
      this.ctx = ctx;
      this.master = master;
      void this.decodeSfx(ctx);
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
    return true;
  }

  private async decodeSfx(ctx: AudioContext): Promise<void> {
    await Promise.all(
      (Object.keys(SFX) as SfxName[]).map(async (name) => {
        const raw = await this.rawBuffers.get(name);
        if (!raw) return;
        try {
          const buf = await ctx.decodeAudioData(raw.slice(0));
          this.buffers.set(name, buf);
        } catch {
          /* fallback synth handles it */
        }
      }),
    );
  }

  /* --- score ------------------------------------------------------------- */

  private fadeMusicTo(target: number, seconds: number, stopAfter = false): void {
    const el = this.music;
    if (!el) return;
    if (this.musicFade !== null) window.clearInterval(this.musicFade);
    const start = el.volume;
    const t0 = performance.now();
    const duration = Math.max(1, seconds * 1000);
    this.musicFade = window.setInterval(() => {
      const k = Math.min(1, (performance.now() - t0) / duration);
      el.volume = Math.max(0, Math.min(1, start + (target - start) * k));
      if (k >= 1) {
        if (this.musicFade !== null) window.clearInterval(this.musicFade);
        this.musicFade = null;
        if (stopAfter) el.pause();
      }
    }, 40);
  }

  private startMusic(): void {
    const el = this.music;
    if (!el || !this.enabled || this.inMission) return;
    if (el.paused) {
      const p = el.play();
      if (p && typeof p.catch === 'function') p.catch(() => undefined);
    }
    this.fadeMusicTo(MUSIC_VOLUME, 1.6);
  }

  private stopMusic(fadeSeconds: number): void {
    const el = this.music;
    if (!el) return;
    if (el.paused || el.volume <= 0.001) {
      el.pause();
      el.volume = 0;
      return;
    }
    this.fadeMusicTo(0, fadeSeconds, true);
  }

  /* --- interface cues ---------------------------------------------------- */

  private synthFallback(name: SfxName): void {
    if (!this.ctx || !this.master) return;
    const ctx = this.ctx;
    const t0 = ctx.currentTime;
    const specs: Partial<Record<SfxName, [OscillatorType, number, number, number, number]>> = {
      hover: ['sine', 880, 1120, 0.05, 0.035],
      select: ['triangle', 220, 160, 0.12, 0.1],
      back: ['triangle', 180, 130, 0.1, 0.08],
      deny: ['sawtooth', 150, 100, 0.18, 0.07],
    };
    const spec = specs[name];
    if (!spec) return; // mission cues are asset-only; a failed load just stays silent
    const [type, from, to, dur, gain] = spec;
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(from, t0);
    osc.frequency.exponentialRampToValueAtTime(to, t0 + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(gain, t0 + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g);
    g.connect(this.master);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  }

  private play(name: SfxName, opts2: PlayOptions = {}): void {
    if (!this.enabled) return;
    if (!this.ctx || !this.master) {
      // First gesture may not have unlocked us yet — try (it is usually inside a gesture).
      if (this.gestureSeen && this.ensure()) this.play(name, opts2);
      return;
    }
    const buf = this.buffers.get(name);
    if (!buf) {
      this.synthFallback(name);
      return;
    }
    const def = SFX[name];
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    if (def.rateJitter > 0) src.playbackRate.value = 1 + (Math.random() * 2 - 1) * def.rateJitter;
    src.playbackRate.value *= opts2.rate ?? 1;
    const g = this.ctx.createGain();
    g.gain.value = def.gain * (opts2.gainMul ?? 1);
    src.connect(g);
    g.connect(this.master);
    src.start();
  }

  hover(): void {
    const now = performance.now();
    if (now - this.lastHoverAt < 45) return;
    this.lastHoverAt = now;
    this.play('hover');
  }

  select(): void {
    this.play('select');
  }

  back(): void {
    this.play('back');
  }

  deny(): void {
    this.play('deny');
  }

  /* --- mission cues ------------------------------------------------------ */

  step(kind: StepKind): void {
    const name = STEP_VARIANTS[Math.floor(Math.random() * STEP_VARIANTS.length)];
    if (kind === 'sprint') this.play(name, { gainMul: 1.35, rate: 1.05 });
    else if (kind === 'crouch') this.play(name, { gainMul: 0.42, rate: 0.86 });
    else this.play(name, { gainMul: 0.95, rate: 1.0 });
  }

  jump(): void {
    this.play('jump');
  }

  /** Landing thud; impact is the downward speed in m/s. */
  land(impact: number): void {
    const k = Math.max(0.3, Math.min(1, impact / 9));
    this.play('land', { gainMul: k, rate: 1.08 - k * 0.14 });
  }

  /* --- item + weapon cues ------------------------------------------------ */

  pickup(): void {
    this.play('pickup');
  }

  throwItem(): void {
    this.play('throw');
  }

  drop(): void {
    this.play('drop');
  }

  click(): void {
    this.play('click');
  }

  rifle(): void {
    const name = RIFLE_VARIANTS[Math.floor(Math.random() * RIFLE_VARIANTS.length)];
    this.play(name, { rate: 0.96 + Math.random() * 0.06 });
  }

  /** Enemy rifle shot, attenuated by distance to the listener. */
  enemyRifle(dist: number): void {
    const name = RIFLE_VARIANTS[Math.floor(Math.random() * RIFLE_VARIANTS.length)];
    const k = Math.max(0.14, Math.min(1, 1 - dist / 48));
    this.play(name, { gainMul: 0.9 * k, rate: 0.9 + Math.random() * 0.07 });
  }

  enemyReload(): void {
    this.play('reload', { gainMul: 0.42, rate: 0.92 });
  }

  /** Enemy bullet hitting the player: dull body thud. */
  hurt(): void {
    this.play('impact2', { gainMul: 1.15, rate: 0.62 });
  }

  dryFire(): void {
    this.play('dry');
  }

  reload(): void {
    this.play('reload');
  }

  knifeSwing(): void {
    this.play('knifeSwing');
  }

  knifeHit(): void {
    this.play('knifeHit');
  }

  /** Hitmarker tick on a confirmed enemy hit. */
  hit(): void {
    this.play('hit');
  }

  /** Bullet hitting the world: metal/concrete vs wood. */
  impact(surface: 'metal' | 'wood'): void {
    this.play(surface === 'wood' ? 'impact2' : 'impact1');
  }
}
