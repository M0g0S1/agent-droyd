// language: TypeScript, file: src/menu/ui.ts
// Main menu UI: keyboard/mouse navigation + typewritten panels (operations, settings, credits).

import type { MenuAudio } from './audio';

export interface UiSettings {
  grain: boolean;
  scratches: boolean;
  motion: boolean;
  bloom: boolean;
  sound: boolean;
}

export type SettingKey = keyof UiSettings;

export const DEFAULT_SETTINGS: UiSettings = {
  grain: true,
  scratches: true,
  motion: true,
  bloom: true,
  sound: true,
};

const STORAGE_KEY = 'droyd.menu.settings.v2';

export function loadSettings(): UiSettings {
  const base: UiSettings = { ...DEFAULT_SETTINGS };
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return base;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    for (const key of Object.keys(base) as SettingKey[]) {
      if (typeof parsed[key] === 'boolean') base[key] = parsed[key] as boolean;
    }
  } catch {
    /* private mode or bad json — fall back to defaults */
  }
  return base;
}

export function saveSettings(settings: UiSettings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    /* ignore */
  }
}

export function applyCssSettings(app: HTMLElement, settings: UiSettings): void {
  app.classList.toggle('no-grain', !settings.grain);
  app.classList.toggle('no-scratches', !settings.scratches);
}

export interface UiOptions {
  audio: MenuAudio;
  getSettings: () => UiSettings;
  onSettingChange: (key: SettingKey, value: boolean) => void;
  /* Launch Operation 01 (training grounds). */
  onLaunch: () => void;
  isMissionActive: () => boolean;
}

type PanelName = 'operations' | 'settings' | 'credits';

interface Operation {
  code: string;
  width: number;
  status: string;
  standby: boolean;
  launchable?: boolean;
  note: string;
}

// Nothing beyond "there are five files" is revealed here — no titles, no locations, no names.
const OPERATIONS: Operation[] = [
  {
    code: '01',
    width: 176,
    status: 'Ready',
    standby: true,
    launchable: true,
    note: 'Training grounds are open. Test range only — live hostiles on the range.',
  },
  {
    code: '02',
    width: 132,
    status: 'Locked',
    standby: false,
    note: 'Locked. Clear the preceding operation first.',
  },
  {
    code: '03',
    width: 204,
    status: 'Locked',
    standby: false,
    note: 'Locked. Clear the preceding operation first.',
  },
  {
    code: '04',
    width: 156,
    status: 'Locked',
    standby: false,
    note: 'Locked. Clear the preceding operation first.',
  },
  {
    code: '05',
    width: 188,
    status: 'Locked',
    standby: false,
    note: 'Locked. Clear the preceding operation first.',
  },
];

const SETTINGS_DEFS: Array<{ key: SettingKey; label: string; desc: string }> = [
  { key: 'grain', label: 'Film grain', desc: '35 mm grain over the scene' },
  { key: 'scratches', label: 'Film wear', desc: 'Scratches and dust' },
  { key: 'motion', label: 'Camera drift', desc: 'Slow push and mouse parallax' },
  { key: 'bloom', label: 'Bloom', desc: 'Visor glow pass; turn off on slow GPUs' },
  { key: 'sound', label: 'Sound', desc: 'Main theme and interface audio' },
];

export function initUi(opts: UiOptions): void {
  const { audio } = opts;

  /* --- panels ----------------------------------------------------------- */
  const layer = document.getElementById('panel-layer') as HTMLElement;
  const panel = layer.querySelector('.panel') as HTMLElement;
  const panelKicker = document.getElementById('panel-kicker') as HTMLElement;
  const panelTitle = document.getElementById('panel-title') as HTMLElement;
  const panelBody = document.getElementById('panel-body') as HTMLElement;

  let openPanelName: PanelName | null = null;
  let lastTrigger: HTMLElement | null = null;

  function renderOperations(): void {
    panelKicker.textContent = 'War archive';
    panelTitle.textContent = 'OPERATIONS';
    panelBody.innerHTML = `
      <p class="panel-note">Five classified files. Locations withheld; level 5 clearance required.</p>
      <div class="op-list" role="listbox" aria-label="Operations">
        ${OPERATIONS.map(
          (op, i) => `
          <button class="op${op.standby ? '' : ' is-locked'}" type="button" role="option" aria-selected="false" data-op="${i}">
            <span class="op-code">${op.code}</span>
            <span class="op-text">
              <span class="op-name redacted"><span class="sr-only">Classified</span><i style="--w: ${op.width}px"></i></span>
            </span>
            <span class="op-status${op.standby ? ' standby' : ''}">${op.status}</span>
          </button>`,
        ).join('')}
      </div>
      <div class="panel-status" id="op-status" aria-live="polite">Select a file to read its status.</div>
    `;
    const statusEl = panelBody.querySelector<HTMLElement>('#op-status')!;
    const buttons = Array.from(panelBody.querySelectorAll<HTMLButtonElement>('.op'));
    let selected = -1;

    function launch(): void {
      audio.select();
      closePanel();
      opts.onLaunch();
    }

    function select(i: number): void {
      const op = OPERATIONS[i];
      selected = i;
      buttons.forEach((b, idx) => {
        b.classList.toggle('is-selected', idx === i);
        b.setAttribute('aria-selected', String(idx === i));
      });
      statusEl.classList.toggle('is-warn', !op.standby);
      statusEl.textContent = '';
      const line = document.createElement('span');
      line.className = 'panel-status-text';
      line.textContent = `Operation ${op.code} — ${op.note}`;
      statusEl.appendChild(line);
      if (op.launchable) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'op-launch';
        btn.innerHTML = 'Deploy <span aria-hidden="true">→</span>';
        btn.addEventListener('pointerenter', () => audio.hover());
        btn.addEventListener('click', launch);
        statusEl.appendChild(btn);
      }
    }

    buttons.forEach((btn, i) => {
      const op = OPERATIONS[i];
      btn.addEventListener('pointerenter', () => audio.hover());
      btn.addEventListener('click', () => {
        if (selected === i && op.launchable) {
          launch();
          return;
        }
        select(i);
        if (op.standby) audio.select();
        else audio.deny();
      });
    });
  }

  function renderSettings(): void {
    panelKicker.textContent = 'Operator station';
    panelTitle.textContent = 'SETTINGS';
    const settings = opts.getSettings();
    panelBody.innerHTML = SETTINGS_DEFS.map((def) => {
      const on = settings[def.key];
      return `
        <button class="set-row" type="button" role="switch" aria-checked="${on}" data-key="${def.key}">
          <span class="set-text">
            <span class="set-label">${def.label}</span>
            <span class="set-desc">${def.desc}</span>
          </span>
          <span class="toggle${on ? ' is-on' : ''}" aria-hidden="true"></span>
        </button>`;
    }).join('');
    const rows = Array.from(panelBody.querySelectorAll<HTMLButtonElement>('.set-row'));
    rows.forEach((row) => {
      const key = row.dataset.key as SettingKey;
      row.addEventListener('pointerenter', () => audio.hover());
      row.addEventListener('click', () => {
        const next = !opts.getSettings()[key];
        opts.onSettingChange(key, next);
        row.setAttribute('aria-checked', String(next));
        const box = row.querySelector<HTMLElement>('.toggle')!;
        box.classList.toggle('is-on', next);
        if (next) audio.select();
      });
    });
  }

  function renderCredits(): void {
    panelKicker.textContent = 'Production file';
    panelTitle.textContent = 'CREDITS';
    const credits: Array<[string, string]> = [
      ['Original concept', 'Kai'],
      ['A production of', 'BiggaTech Defense Initiative'],
      ['Chief architect', 'BiggaTech Defense R&D'],
      ['Field operative', 'Agent Droyd (silent)'],
      ['Funding', 'The American taxpayer'],
      ['Legal', 'Nobody'],
    ];
    panelBody.innerHTML = `
      ${credits.map(([role, who]) => `<div class="credit"><span class="role">${role}</span><span class="who">${who}</span></div>`).join('')}
      <div class="credits-foot">
        Score — “The Weight of Air – Katabasis I” by Scott Buckley (scottbuckley.com.au), CC BY 4.0<br />
        Sound effects — Kenney RPG, Impact &amp; Interface Sounds, CC0 · OpenGameArt Gunshot Sounds (Tabasco) &amp; Gun Reload Sounds (SpringySpringo), CC0<br />
        3D models — Quaternius (SWAT, Assault Rifle, Torch), Pichuliru (Kabar, Ammo Can), CC0 · Falibu (Target Dummy), CC BY 3.0 — via Poly Pizza<br />
        Build v0.9.0 — main menu + Operation 01 test range
      </div>
    `;
  }

  function openPanel(name: PanelName, trigger: HTMLElement | null): void {
    openPanelName = name;
    lastTrigger = trigger;
    if (name === 'operations') renderOperations();
    else if (name === 'settings') renderSettings();
    else renderCredits();

    layer.hidden = false;

    const first = panelBody.querySelector<HTMLElement>('.op, .set-row');
    if (first) first.focus({ preventScroll: true });
    else panel.focus({ preventScroll: true });
  }

  function closePanel(): void {
    if (!openPanelName) return;
    layer.hidden = true;
    openPanelName = null;
    panelBody.innerHTML = '';
    if (lastTrigger && document.contains(lastTrigger)) {
      lastTrigger.focus({ preventScroll: true });
    }
    lastTrigger = null;
  }

  layer.addEventListener('click', (e) => {
    const target = e.target as HTMLElement;
    if (target.closest('[data-close]')) {
      audio.back();
      closePanel();
    }
  });

  function moveFocus(list: HTMLElement[], dir: number): void {
    if (list.length === 0) return;
    const idx = list.indexOf(document.activeElement as HTMLElement);
    const next = idx === -1 ? 0 : (idx + dir + list.length) % list.length;
    list[next].focus({ preventScroll: true });
    audio.hover();
  }

  layer.addEventListener('keydown', (e) => {
    if (!openPanelName) return;
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const dir = e.key === 'ArrowDown' ? 1 : -1;
    if (openPanelName === 'operations') {
      e.preventDefault();
      moveFocus(Array.from(panelBody.querySelectorAll<HTMLElement>('.op')), dir);
    } else if (openPanelName === 'settings') {
      e.preventDefault();
      moveFocus(Array.from(panelBody.querySelectorAll<HTMLElement>('.set-row')), dir);
    }
  });

  /* --- main menu --------------------------------------------------------- */
  const menuButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('.menu-item'));
  let activeIndex = 0;

  function setActive(i: number, focus: boolean, sound: boolean): void {
    activeIndex = i;
    menuButtons.forEach((btn, idx) => btn.classList.toggle('is-active', idx === i));
    if (focus) menuButtons[i].focus({ preventScroll: true });
    if (sound) audio.hover();
  }

  menuButtons.forEach((btn, i) => {
    btn.addEventListener('pointerenter', () => {
      if (activeIndex !== i) setActive(i, false, true);
    });
    btn.addEventListener('focus', () => {
      if (activeIndex !== i) setActive(i, false, false);
    });
    btn.addEventListener('click', () => {
      if (activeIndex !== i) setActive(i, false, false);
      audio.select();
      const action = btn.dataset.action;
      openPanel(action === 'deploy' ? 'operations' : (action as PanelName), btn);
    });
  });

  if (menuButtons.length > 0) {
    setActive(0, false, false);
    menuButtons[0].focus({ preventScroll: true });
  }

  window.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (opts.isMissionActive()) return;
    if (openPanelName) {
      if (e.key === 'Escape') {
        e.preventDefault();
        audio.back();
        closePanel();
      }
      return;
    }
    if (menuButtons.length === 0) return;
    if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') {
      e.preventDefault();
      setActive((activeIndex + 1) % menuButtons.length, true, true);
    } else if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') {
      e.preventDefault();
      setActive((activeIndex - 1 + menuButtons.length) % menuButtons.length, true, true);
    }
  });
}
