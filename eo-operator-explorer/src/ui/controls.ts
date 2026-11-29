import { t } from '../i18n';
import type { Ctx } from '../ctx';
import { allRefs, describeObject, esc } from '../content';
import { SPEEDS } from '../sim/clock';
import { SIM_WRAP_SEC } from '../sim/world';
import { formatSimTime } from '../sim/math';
import type { Filters, ObjRef } from '../store';

const FILTERS: (keyof Filters)[] = [
  'radar',
  'optical',
  'orbits',
  'footprints',
  'clouds',
  'wind',
  'labels',
  'requests',
  'missedPasses',
];
const PRESETS = ['global', 'europe', 'north', 'equator'] as const;

export function mountControls(ctx: Ctx, host: HTMLElement): void {
  const planeCount = new Set(ctx.world.sats.map((s) => s.plane)).size;
  host.innerHTML = `
    <div class="group time" role="group" aria-label="${t('time.label')}">
      <button type="button" id="play" class="icon" aria-label="${t('time.pause')}">❚❚</button>
      <button type="button" id="reset" class="icon" aria-label="${t('time.reset')}">↺</button>
      <label class="sr-only" for="speed">${t('time.speed')}</label>
      <select id="speed">${SPEEDS.map((s) => `<option value="${s}">${s}×</option>`).join('')}</select>
      <label class="sr-only" for="scrub">${t('time.scrub')}</label>
      <input id="scrub" type="range" min="0" max="${SIM_WRAP_SEC}" step="60" value="0">
      <output id="clock-label" aria-live="off"></output>
    </div>
    <div class="group filters" role="group" aria-label="${t('filters.label')}">
      ${FILTERS.map((f) => `<label><input type="checkbox" data-f="${f}"> ${t('filters.' + f)}</label>`).join('')}
      <label class="sel">${t('filters.constellation')}
        <select id="f-plane"><option value="all">${t('filters.all')}</option>${Array.from({ length: planeCount }, (_, i) => `<option value="${i}">${t('filters.plane')} ${i + 1}</option>`).join('')}</select>
      </label>
      <label class="sel">${t('filters.zone')}
        <select id="f-zone"><option value="all">${t('filters.all')}</option>${ctx.world.requests.map((r) => `<option value="${r.id}">${esc(r.title)}</option>`).join('')}</select>
      </label>
      <button type="button" id="f-reset">${t('filters.reset')}</button>
      <p id="wind-note" class="note" hidden>${t('filters.windNote')}</p>
    </div>
    <div class="group presets" role="group" aria-label="${t('presets.label')}">
      ${PRESETS.map((p) => `<button type="button" data-p="${p}">${t('presets.' + p)}</button>`).join('')}
      <button type="button" id="layers-btn" aria-expanded="false" aria-controls="layers">${t('filters.label')}</button>
    </div>`;
  const layersBtn = host.querySelector<HTMLButtonElement>('#layers-btn')!;
  host.querySelector('.filters')!.id = 'layers';
  layersBtn.addEventListener('click', () => {
    const on = host.classList.toggle('layers-open');
    layersBtn.setAttribute('aria-expanded', String(on));
  });
  const planeSel = host.querySelector<HTMLSelectElement>('#f-plane')!;
  const zoneSel = host.querySelector<HTMLSelectElement>('#f-zone')!;
  planeSel.addEventListener('change', () =>
    ctx.store.setSatFilter({ plane: planeSel.value === 'all' ? 'all' : Number(planeSel.value) }),
  );
  zoneSel.addEventListener('change', () => ctx.store.setSatFilter({ zone: zoneSel.value }));
  host.querySelector('#f-reset')!.addEventListener('click', () => {
    ctx.store.setSatFilter({ plane: 'all', zone: 'all' });
    ctx.store.set({ filters: { ...ctx.store.state.filters, radar: true, optical: true } });
  });
  const syncSat = () => {
    planeSel.value = String(ctx.store.state.satFilter.plane);
    zoneSel.value = ctx.store.state.satFilter.zone;
  };
  const play = host.querySelector<HTMLButtonElement>('#play')!;
  const speed = host.querySelector<HTMLSelectElement>('#speed')!;
  const scrub = host.querySelector<HTMLInputElement>('#scrub')!;
  const label = host.querySelector<HTMLOutputElement>('#clock-label')!;

  play.addEventListener('click', () => ctx.clock.toggle());
  host.querySelector('#reset')!.addEventListener('click', () => ctx.clock.reset());
  speed.addEventListener('change', () => ctx.clock.setSpeed(Number(speed.value) as never));
  scrub.addEventListener('input', () => ctx.clock.seek(Number(scrub.value)));
  host
    .querySelectorAll<HTMLInputElement>('input[data-f]')
    .forEach((c) =>
      c.addEventListener('change', () => ctx.store.setFilter(c.dataset.f as keyof Filters, c.checked)),
    );
  host
    .querySelectorAll<HTMLButtonElement>('button[data-p]')
    .forEach((b) =>
      b.addEventListener('click', () => ctx.globe?.preset(b.dataset.p as (typeof PRESETS)[number])),
    );

  const syncClock = () => {
    play.textContent = ctx.clock.playing ? '❚❚' : '▶';
    play.setAttribute('aria-label', ctx.clock.playing ? t('time.pause') : t('time.play'));
    speed.value = String(ctx.clock.speed);
  };
  ctx.clock.onChange(() => {
    syncClock();
    scrub.value = String(ctx.clock.tSec);
  });
  const syncFilters = () => {
    host.querySelectorAll<HTMLInputElement>('input[data-f]').forEach((c) => {
      c.checked = ctx.store.state.filters[c.dataset.f as keyof Filters];
    });
    host.querySelector<HTMLElement>('#wind-note')!.hidden = !ctx.store.state.filters.wind;
  };
  ctx.store.subscribe((s, p) => {
    if (s.filters !== p.filters) syncFilters();
    if (s.satFilter !== p.satFilter) syncSat();
  });
  syncClock();
  syncFilters();

  // Called every frame; keep DOM writes to a minimum.
  let lastLabel = '';
  let lastScrub = -1;
  host.dataset.ready = '1';
  (host as HTMLElement & { tick?: () => void }).tick = () => {
    const txt = formatSimTime(ctx.simT());
    if (txt !== lastLabel) {
      label.textContent = txt;
      lastLabel = txt;
    }
    const v = Math.round(ctx.clock.tSec / 60);
    if (v !== lastScrub && document.activeElement !== scrub) {
      scrub.value = String(ctx.clock.tSec);
      lastScrub = v;
    }
  };
}

export function tickControls(host: HTMLElement): void {
  (host as HTMLElement & { tick?: () => void }).tick?.();
}

export function mountLegend(host: HTMLElement): void {
  const items: [string, string][] = [
    ['radar', t('legend.radar')],
    ['optical', t('legend.optical')],
    ['station', t('legend.station')],
    ['hq', t('legend.hq')],
    ['urgent', t('legend.urgent')],
    ['cloud', t('legend.cloud')],
    ['beam', t('legend.beam')],
    ['missed', t('legend.missed')],
  ];
  host.innerHTML = `<h2 class="sr-only">${t('legend.title')}</h2><ul>${items
    .map(([c, l]) => `<li><span class="sw ${c}" aria-hidden="true"></span>${l}</li>`)
    .join('')}</ul>`;
}

export function mountTooltip(
  ctx: Ctx,
  host: HTMLElement,
  stage: HTMLElement,
): (ref: ObjRef | null, ev: PointerEvent | null) => void {
  host.setAttribute('role', 'tooltip');
  host.hidden = true;
  return (ref, ev) => {
    if (!ref || !ev) {
      host.hidden = true;
      return;
    }
    const card = describeObject(ctx.world, () => ctx.simT(), ref);
    if (!card) {
      host.hidden = true;
      return;
    }
    const r = stage.getBoundingClientRect();
    host.innerHTML = `<strong>${esc(card.title)}</strong><br><span>${esc(card.kindLabel)}</span>`;
    host.hidden = false;
    host.style.left = `${Math.min(ev.clientX - r.left + 14, r.width - 180)}px`;
    host.style.top = `${Math.max(ev.clientY - r.top + 14, 4)}px`;
  };
}

/** Keyboard- and screen-reader-accessible alternative to picking on the canvas. */
export function mountObjectList(ctx: Ctx, host: HTMLElement): void {
  const refs = allRefs(ctx.world);
  const groups: [string, ObjRef[]][] = [
    [t('kinds.station'), refs.station],
    [t('kinds.hq'), refs.hq],
    [t('kinds.satelliteRadar') + ' / ' + t('kinds.satelliteOptical'), refs.satellite],
    [t('kinds.request'), refs.request],
    [t('kinds.cloud'), refs.cloud],
  ];
  host.innerHTML = `<summary>${t('objects.title')}</summary>${groups
    .map(
      ([name, list]) =>
        `<h3>${esc(name)}</h3><ul>${list
          .map((r) => {
            const c = describeObject(ctx.world, () => ctx.simT(), r);
            return `<li><button type="button" data-k="${r.kind}" data-id="${esc(r.id)}">${esc(c?.title ?? r.id)}</button></li>`;
          })
          .join('')}</ul>`,
    )
    .join('')}`;
  host.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-id]');
    if (b) ctx.select({ kind: b.dataset.k as ObjRef['kind'], id: b.dataset.id! }, { fly: true });
  });
}

export function mountNav(ctx: Ctx, host: HTMLElement): void {
  const items: [string, string, string, () => void][] = [
    ['−', t('nav.zoomOut'), 'zoom-out', () => ctx.globe?.zoom(1.35)],
    ['+', t('nav.zoomIn'), 'zoom-in', () => ctx.globe?.zoom(1 / 1.35)],
    ['◀', t('nav.left'), 'rot-left', () => ctx.globe?.rotate(-20, 0)],
    ['▶', t('nav.right'), 'rot-right', () => ctx.globe?.rotate(20, 0)],
    ['▲', t('nav.up'), 'rot-up', () => ctx.globe?.rotate(0, 15)],
    ['▼', t('nav.down'), 'rot-down', () => ctx.globe?.rotate(0, -15)],
  ];
  host.innerHTML =
    items
      .map(([g, k, id]) => `<button type="button" class="icon" id="${id}" aria-label="${k}">${g}</button>`)
      .join('') +
    `<button type="button" class="icon" id="auto-rot" aria-pressed="false" aria-label="${t('nav.auto')}">⟳</button>`;
  items.forEach(([, , id, fn]) => host.querySelector(`#${id}`)!.addEventListener('click', fn));
  const auto = host.querySelector<HTMLButtonElement>('#auto-rot')!;
  auto.addEventListener('click', () => {
    const on = auto.getAttribute('aria-pressed') !== 'true';
    ctx.globe?.setAutoRotate(on);
    auto.setAttribute('aria-pressed', String(on));
  });
  // Keyboard navigation (arrows = rotate, + / − = zoom), ignored while typing or on a focused control
  window.addEventListener('keydown', (e) => {
    const el = e.target as HTMLElement | null;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (el && /^(INPUT|SELECT|TEXTAREA|BUTTON)$/.test(el.tagName)) return;
    const g = ctx.globe;
    if (!g) return;
    const step = e.shiftKey ? 3 : 8;
    const map: Record<string, () => void> = {
      ArrowLeft: () => g.rotate(-step, 0),
      ArrowRight: () => g.rotate(step, 0),
      ArrowUp: () => g.rotate(0, step),
      ArrowDown: () => g.rotate(0, -step),
      '+': () => g.zoom(1 / 1.2),
      '=': () => g.zoom(1 / 1.2),
      '-': () => g.zoom(1.2),
      _: () => g.zoom(1.2),
    };
    const fn = map[e.key];
    if (fn) {
      e.preventDefault();
      fn();
    }
  });
}
