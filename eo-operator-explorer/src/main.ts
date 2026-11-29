import './styles/main.css';
import { t } from './i18n';
import { Store, initialState, type ObjRef } from './store';
import { buildWorld, SIM_WRAP_SEC } from './sim/world';
import { buildScenario } from './sim/scenario';
import { SimClock } from './sim/clock';
import { createGlobe, webglAvailable, type GlobeApi } from './globe/globe';
import { describeObject } from './content';
import { $, type Ctx } from './ctx';
import { mountAbout, mountTopbar } from './ui/topbar';
import { mountGlossary } from './ui/glossaryPanel';
import { mountDetail } from './ui/detailPanel';
import {
  mountControls,
  mountNav,
  mountLegend,
  mountObjectList,
  mountTooltip,
  tickControls,
} from './ui/controls';
import { mountCompany, mountRegulation } from './ui/businessView';
import { mountToday } from './ui/viewToday';
import { mountWildfire } from './ui/simWildfire';

const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const world = buildWorld();
const scenario = buildScenario(world);
const clock = new SimClock(SIM_WRAP_SEC);
const store = new Store(structuredClone(initialState));

const ctx: Ctx = {
  world,
  clock,
  store,
  scenario,
  globe: null,
  reducedMotion,
  simT: () => clock.tSec % SIM_WRAP_SEC,
  select(ref, opts = {}) {
    let show: ObjRef[] = [];
    if (ref && (opts.emphasise || opts.fly)) show = describeObject(world, ctx.simT, ref)?.show ?? [];
    store.set({ selected: ref, highlight: ref && opts.emphasise && show.length ? show : null });
    if (ref && show.length) ctx.globe?.flyTo(show);
    else if (ref && opts.fly) ctx.globe?.flyTo([ref]);
  },
};

mountTopbar(ctx, $('#topbar'));
mountGlossary(ctx, $('#glossary'));
mountDetail(ctx, $('#detail'));
mountCompany(ctx, $('#company'));
mountRegulation(ctx, $('#regulation'));
mountLegend($('#legend'));
mountObjectList(ctx, $('#objects'));
mountAbout(ctx, $('#dialogs'));
$('#footer').innerHTML = `<p>${t('app.disclaimer')}</p>`;
const today = mountToday(ctx, $('#today'));
const controlsHost = $('#controls');
mountControls(ctx, controlsHost);
mountNav(ctx, $('#nav'));
const wildfire = mountWildfire(ctx, $('#sims'), $('#obs'));
const showTip = mountTooltip(ctx, $('#tooltip'), $('#stage'));

if (webglAvailable()) {
  ctx.globe = createGlobe($('#globe'), world, {
    reducedMotion,
    onPick: (ref) => ctx.select(ref),
    onFirePick: () => wildfire.open(),
    onHover: showTip,
  });
} else {
  const fb = $('#fallback');
  fb.hidden = false;
  fb.innerHTML = `<p><strong>${t('fallback.title')}</strong></p><p>${t('fallback.body')}</p>`;
  $('#globe').hidden = true;
  $('#controls').hidden = true;
}
const globe: GlobeApi | null = ctx.globe;

// Store → globe / DOM
store.subscribe((s, p) => {
  if (s.selected !== p.selected) globe?.setSelected(s.selected);
  if (s.highlight !== p.highlight) globe?.applyHighlight(s.highlight);
  if (s.filters !== p.filters) globe?.applyFilters(s.filters);
  if (s.satFilter !== p.satFilter) globe?.applySatFilter(s.satFilter);
  if (s.view !== p.view) applyView();
});
globe?.applyFilters(store.state.filters);
globe?.applySatFilter(store.state.satFilter);

function applyView(): void {
  const v = store.state.view;
  document.body.className = `view-${v}`;
  $('#today').hidden = v !== 'today';
  $('#glossary').hidden = v !== 'business';
  if (v === 'today') today.activate();
  store.set({ selected: null, highlight: null });
  globe?.setOverlay(null);
  requestAnimationFrame(() => globe?.resize());
}

new ResizeObserver(() => globe?.resize()).observe($('#stage'));
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && store.state.selected && !store.state.aboutOpen) ctx.select(null);
});

let last = performance.now();
let frames = 0;
let sized = '';
function frame(now: number): void {
  const dt = Math.min(0.25, (now - last) / 1000);
  last = now;
  if (++frames % 20 === 0) {
    const g = $('#globe');
    const key = `${g.clientWidth}x${g.clientHeight}`;
    if (key !== sized) {
      sized = key;
      globe?.resize();
    }
  }
  clock.frame(now);
  const simT = ctx.simT();
  globe?.update(simT, dt);
  tickControls(controlsHost);
  if (store.state.view === 'today') today.tick(simT);
  wildfire.tick(simT);
  requestAnimationFrame(frame);
}
applyView();
if (new URLSearchParams(location.search).get('view') === 'today') store.set({ view: 'today' });
requestAnimationFrame(frame);

// Test hook for headless checks.
(window as unknown as { __eo: unknown }).__eo = { ctx };
