import { t } from '../i18n';
import type { Ctx } from '../ctx';
import { allRefs, esc, highlightFor, ops, stakes } from '../content';
import { SIM_WRAP_SEC } from '../sim/world';
import { formatHM } from '../sim/math';
import { ScenarioMachine, type ScenarioStep } from '../sim/scenario';
import type { ObjRef } from '../store';

const CAP = SIM_WRAP_SEC - 60;
const DWELL_MS = 7000;

export interface TodayApi {
  tick(simT: number): void;
  activate(): void;
}

export function mountToday(ctx: Ctx, host: HTMLElement): TodayApi {
  const sc = new ScenarioMachine(ctx.scenario);
  const nReq = ctx.world.requests.length;
  const volume = ctx.world.sats.length * 15 * ctx.world.stations.length * nReq;

  host.innerHTML = `
    <section aria-labelledby="puzzle-h" id="puzzle">
      <h2 id="puzzle-h">${t('today.puzzleTitle')}</h2>
      <p class="lead">${esc(ops.facts)}</p>
      <div class="puzzle-grid">
        <ul class="inputs">${ops.inputs
          .map(
            (i, n) =>
              `<li><button type="button" class="card input" data-kind="puzzle" data-id="${i.id}"><span class="num">${n + 1}</span>${esc(i.title)}</button></li>`,
          )
          .join('')}</ul>
        <svg class="arrows" viewBox="0 0 60 200" preserveAspectRatio="none" aria-hidden="true">
          ${[25, 75, 125, 175].map((y) => `<path d="M0 ${y} C 30 ${y}, 30 100, 58 100" />`).join('')}
        </svg>
        <div class="plan-box" id="plan-box"><strong>${t('today.planBox')}</strong></div>
      </div>
      <p class="volume" aria-live="off">${ctx.world.sats.length} ${t('today.satellites')} × ~15 ${t('today.orbitsDay')} × ${ctx.world.stations.length} ${t('today.stationsWord')} × ${nReq} ${t('today.requestsWord')} = <strong id="volume-n">0</strong> ${t('today.combinations')}</p>
    </section>

    <section aria-labelledby="cycle-h" id="cycle">
      <h2 id="cycle-h">${t('today.cycleTitle')}</h2>
      <p class="note">${t('labels.illustratedTimings')}</p>
      <svg id="clock-svg" viewBox="-130 -130 260 260" role="img" aria-label="${t('today.cycleAlt')}">
        ${clockSvg(ctx)}
      </svg>
      <ul class="legend-cycle">
        <li><span class="sw collect"></span>${t('today.cycleCollect')}</li>
        <li><span class="sw plan"></span>${t('today.cyclePlan')}</li>
        <li><span class="sw exec"></span>${t('today.cycleExec')}</li>
        <li><span class="sw urgent"></span>${formatHM(urgentHour(ctx) * 3600)} — ${t('today.cycleUrgentShort')}</li>
      </ul>
    </section>

    <section aria-labelledby="flow-h" id="flow">
      <h2 id="flow-h">${t('today.flowTitle')}</h2>
      <ol class="flow">${ops.steps
        .map((s, i) => {
          const pains = ops.painPoints.filter((p) => p.steps.includes(s.id));
          return `<li>
            <button type="button" class="card step" data-kind="processStep" data-id="${s.id}">
              <span class="num">${i + 1}</span><strong>${esc(s.step)}</strong>
              <span class="when">${esc(s.timing)}</span>
              <span class="desc">${esc(s.description)}</span>
            </button>
            ${pains
              .map(
                (p) =>
                  `<button type="button" class="pain-callout" data-kind="painPoint" data-id="${p.id}"><span aria-hidden="true">⚠</span> ${esc(p.problem)}<small>${esc(p.consequence)}</small></button>`,
              )
              .join('')}
          </li>`;
        })
        .join('')}</ol>
    </section>

    <section aria-labelledby="scen-h" id="scenario">
      <h2 id="scen-h">${esc(ctx.scenario.title)}</h2>
      <div class="scen-controls" role="group" aria-label="${t('scenario.controls')}">
        <button type="button" class="primary" id="sc-play">${t('scenario.play')}</button>
        <button type="button" id="sc-pause">${t('scenario.pause')}</button>
        <button type="button" id="sc-next">${t('scenario.next')}</button>
        <button type="button" id="sc-restart">${t('scenario.restart')}</button>
      </div>
      <div class="progress" role="progressbar" aria-valuemin="0" aria-valuemax="${ctx.scenario.steps.length}" aria-valuenow="0" aria-label="${t('scenario.progress')}"><div id="sc-bar"></div></div>
      <div class="sla" aria-live="off">
        <div class="sla-track"><div id="sla-fill"></div><div id="sla-need" style="left:0"></div></div>
        <p><span>${t('scenario.need')}: <strong>${ctx.scenario.neededSec / 3600} h</strong></span> · <span>${t('scenario.elapsed')}: <strong id="sla-elapsed">—</strong></span> · <span>${t('scenario.missed')}: <strong id="sc-missed">0</strong></span></p>
      </div>
      <ol class="steps">${ctx.scenario.steps
        .map(
          (s) => `<li data-step="${s.id}" class="${s.computed ? 'computed' : ''}">
            <h3><span class="actor">${esc(s.actor)}</span> ${esc(s.title)}</h3>
            <p>${esc(s.narrative)}</p>
            ${s.label ? `<p class="label">${esc(s.label)}${s.computed ? ` <em>(${t('labels.computed')})</em>` : ''}</p>` : ''}
          </li>`,
        )
        .join('')}</ol>
      <div class="final-card" id="final-card" hidden></div>
      <p class="note">${esc(t('scenario.note'))}</p>
    </section>

    <section aria-labelledby="stakes-h" id="stakes">
      <h2 id="stakes-h">${t('today.stakesTitle')}</h2>
      <div class="big-cards">${stakes.baseline.map((s) => stakeCard(s.id, s.big, s.indicator)).join('')}</div>
      <h3>${t('today.drivers')} (${esc(stakes.driversPeriod)})</h3>
      <table><thead><tr><th scope="col">${t('today.driver')}</th><th scope="col">${t('today.impact')}</th></tr></thead><tbody>${stakes.drivers
        .map((d) => `<tr><td>${esc(d.driver)}</td><td>${esc(d.impact)}</td></tr>`)
        .join('')}</tbody></table>
      <h3>${t('today.valueAtStake')}</h3>
      <p>${esc(stakes.valueAtStake.text)}</p>
      <div class="big-cards">${stakes.valueAtStake.items.map((s) => stakeCard(s.id, s.big, s.label)).join('')}</div>
      <h3>${t('today.regDrivers')}</h3>
      <ul>${stakes.regulatoryDrivers.map((r) => `<li>${esc(r)}</li>`).join('')}</ul>
      <h3>${t('today.costOfInaction')}</h3>
      <table><thead><tr><th scope="col">${t('today.factor')}</th><th scope="col">${t('today.impact')}</th></tr></thead><tbody>${stakes.costOfInaction
        .map(
          (c) =>
            `<tr><td><button type="button" class="linkish" data-kind="painPoint" data-id="${c.pain}">${esc(c.factor)}</button></td><td>${esc(c.impact)}</td></tr>`,
        )
        .join('')}</tbody></table>
    </section>

    <section class="banner" id="banner" aria-labelledby="banner-h">
      <h2 id="banner-h" class="sr-only">${t('today.bannerTitle')}</h2>
      <p>${t('today.banner')}</p>
    </section>`;

  host.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-kind][data-id]');
    if (!b) return;
    const ref = { kind: b.dataset.kind, id: b.dataset.id } as ObjRef;
    ctx.select(ref, { emphasise: true });
  });

  // Scenario ---------------------------------------------------------------
  const bar = host.querySelector<HTMLElement>('#sc-bar')!;
  const progress = host.querySelector<HTMLElement>('.progress')!;
  const missedEl = host.querySelector<HTMLElement>('#sc-missed')!;
  const elapsedEl = host.querySelector<HTMLElement>('#sla-elapsed')!;
  const slaFill = host.querySelector<HTMLElement>('#sla-fill')!;
  const slaNeed = host.querySelector<HTMLElement>('#sla-need')!;
  const finalCard = host.querySelector<HTMLElement>('#final-card')!;
  const stepEls = [...host.querySelectorAll<HTMLElement>('li[data-step]')];
  const planBox = host.querySelector<HTMLElement>('#plan-box')!;
  let timer = 0;
  let stepStartedAtMs = 0;

  const slaMax =
    Math.max(ctx.scenario.deliveredSec - ctx.scenario.receivedSec, ctx.scenario.neededSec) * 1.02;
  slaNeed.style.left = `${(ctx.scenario.neededSec / slaMax) * 100}%`;

  const refsFor = (s: ScenarioStep): ObjRef[] => {
    const a = allRefs(ctx.world);
    const req = { kind: 'request', id: ctx.scenario.requestId } as ObjRef;
    switch (s.highlight) {
      case 'request':
        return [req, ...a.cloud];
      case 'missedPass':
        return [req, ...highlightFor(ctx.world, 'missedPasses').filter((r) => r.kind === 'missedPass')];
      case 'puzzle':
        return [];
      default:
        return [];
    }
  };

  const enter = (s: ScenarioStep) => {
    stepStartedAtMs = performance.now();
    const f = ctx.store.state.filters;
    ctx.store.set({ filters: { ...f, clouds: true, requests: true, missedPasses: true } });
    ctx.clock.pause();
    ctx.clock.seek(Math.min(CAP, Math.max(0, s.atSec)));
    const req = { kind: 'request', id: ctx.scenario.requestId } as ObjRef;
    ctx.globe?.setOverlay(
      s.id === 'sc-5' && s.satId && s.stationId
        ? { uplink: { satId: s.satId, stationId: s.stationId } }
        : s.id === 'sc-6' && s.satId
          ? { imaging: { satId: s.satId, requestId: req.id } }
          : null,
    );
    const hl = s.id === 'sc-7' ? highlightFor(ctx.world, 'beams') : refsFor(s);
    ctx.store.set({ highlight: hl.length ? hl : null, selected: ctx.store.state.selected });
    if (['sc-1', 'sc-2', 'sc-3', 'sc-6'].includes(s.id)) ctx.globe?.flyTo([req]);
    else if (s.stationId) ctx.globe?.flyTo([{ kind: 'station', id: s.stationId }]);
    else if (s.id === 'sc-4') ctx.globe?.preset('europe');
    planBox.classList.toggle('pulse', s.id === 'sc-4');
    if (s.id === 'sc-3' || s.id === 'sc-7') {
      const span = (Math.min(CAP, s.endSec ?? s.atSec) - s.atSec) / (DWELL_MS / 1000);
      const speed = ([10, 60, 300, 1000] as const).find((v) => v >= span) ?? 1000;
      ctx.clock.setSpeed(speed);
      ctx.clock.play();
    }
  };

  const render = () => {
    const st = ctx.store.state.scenario;
    const cur = sc.current;
    stepEls.forEach((li, i) => {
      li.classList.toggle('current', i === sc.stepIndex);
      li.classList.toggle('past', i < sc.stepIndex);
      li.hidden = false;
      if (i === sc.stepIndex) li.setAttribute('aria-current', 'step');
      else li.removeAttribute('aria-current');
    });
    const done = sc.stepIndex + 1;
    stepEls[sc.stepIndex]?.scrollIntoView({
      block: 'nearest',
      behavior: ctx.reducedMotion ? 'auto' : 'smooth',
    });
    bar.style.width = `${(done / ctx.scenario.steps.length) * 100}%`;
    progress.setAttribute('aria-valuenow', String(done));
    host.querySelector<HTMLButtonElement>('#sc-play')!.disabled = sc.status === 'running';
    host.querySelector<HTMLButtonElement>('#sc-pause')!.disabled = sc.status !== 'running';
    host.querySelector<HTMLButtonElement>('#sc-next')!.disabled =
      sc.stepIndex >= ctx.scenario.steps.length - 1;
    const last = sc.stepIndex >= ctx.scenario.steps.length - 1;
    finalCard.hidden = !(last && ctx.scenario.finalCard);
    finalCard.innerHTML = ctx.scenario.finalCard ? renderFinal(ctx.scenario.finalCard) : '';
    ctx.store.set({ scenario: { status: sc.status, stepIndex: sc.stepIndex } });
    void st;
    void cur;
  };

  const goNext = () => {
    if (sc.next()) {
      enter(sc.current!);
      if (sc.stepIndex >= ctx.scenario.steps.length - 1) sc.status = 'done';
    }
    render();
  };

  const schedule = () => {
    window.clearTimeout(timer);
    if (sc.status !== 'running') return;
    timer = window.setTimeout(() => {
      if (sc.status !== 'running') return;
      goNext();
      schedule();
    }, DWELL_MS);
  };

  host.querySelector('#sc-play')!.addEventListener('click', () => {
    if (sc.status === 'idle' || sc.status === 'done') {
      sc.start();
      enter(sc.current!);
    } else sc.start();
    render();
    schedule();
  });
  host.querySelector('#sc-pause')!.addEventListener('click', () => {
    sc.pause();
    ctx.clock.pause();
    window.clearTimeout(timer);
    render();
  });
  host.querySelector('#sc-next')!.addEventListener('click', () => {
    if (sc.status === 'idle') sc.start();
    goNext();
    if (sc.status === 'running') schedule();
  });
  host.querySelector('#sc-restart')!.addEventListener('click', () => {
    window.clearTimeout(timer);
    sc.restart();
    ctx.clock.pause();
    ctx.clock.reset();
    ctx.globe?.setOverlay(null);
    ctx.store.set({ highlight: null });
    planBox.classList.remove('pulse');
    render();
  });
  render();

  // Volume counter --------------------------------------------------------
  const volEl = host.querySelector<HTMLElement>('#volume-n')!;
  let counted = false;
  const countUp = () => {
    if (counted) return;
    counted = true;
    if (ctx.reducedMotion) {
      volEl.textContent = volume.toLocaleString('en');
      return;
    }
    const t0 = performance.now();
    const step = (now: number) => {
      const k = Math.min(1, (now - t0) / 1500);
      volEl.textContent = Math.round(volume * (1 - (1 - k) ** 3)).toLocaleString('en');
      if (k < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  };

  const hand = host.querySelector<SVGLineElement>('#clock-hand')!;
  let lastMissed = -1;

  return {
    activate: countUp,
    tick(simT) {
      const hours = (simT % 86400) / 3600;
      hand.setAttribute('transform', `rotate(${(hours / 24) * 360})`);
      if (sc.status === 'running' || sc.stepIndex >= 0) {
        const s = sc.current;
        const n = ctx.world.missed.filter(
          (m) => m.requestId === ctx.scenario.requestId && m.timeSec <= simT,
        ).length;
        if (n !== lastMissed) {
          missedEl.textContent = String(n);
          lastMissed = n;
        }
        const el = Math.max(0, simT - ctx.scenario.receivedSec);
        elapsedEl.textContent = formatHM(el);
        slaFill.style.width = `${Math.min(100, (el / slaMax) * 100)}%`;
        slaFill.classList.toggle('over', el > ctx.scenario.neededSec);
        if (
          s &&
          s.endSec !== undefined &&
          ctx.clock.playing &&
          sc.status !== 'idle' &&
          simT >= Math.min(CAP - 30, s.endSec)
        )
          ctx.clock.pause();
        if (s && s.id === 'sc-9') elapsedEl.textContent = `${ctx.scenario.deliveredAfterDays.toFixed(1)} d`;
        void stepStartedAtMs;
      }
    },
  };

  function renderFinal(text: string): string {
    return esc(text).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  }
}

const urgentHour = (ctx: Ctx): number =>
  ctx.world.requests.find((r) => r.id === ctx.scenario.requestId)?.receivedAtSimHour ?? 10;

function stakeCard(id: string, big: string, label: string): string {
  return `<button type="button" class="card stake" data-kind="stake" data-id="${id}"><span class="big">${esc(big)}</span><span>${esc(label)}</span></button>`;
}

/** 24-hour clock: collect all day, cut-off 16:00, plan 16:00-20:00, execution next day. */
function clockSvg(ctx: Ctx): string {
  const R = 100;
  const ang = (h: number) => ((h / 24) * 360 - 90) * (Math.PI / 180);
  const pt = (h: number, r: number) =>
    `${(Math.cos(ang(h)) * r).toFixed(2)} ${(Math.sin(ang(h)) * r).toFixed(2)}`;
  const arc = (h0: number, h1: number, r: number) =>
    `M ${pt(h0, r)} A ${r} ${r} 0 ${h1 - h0 > 12 ? 1 : 0} 1 ${pt(h1, r)}`;
  const ticks = [0, 6, 12, 18]
    .map(
      (h) =>
        `<text x="${(Math.cos(ang(h)) * 118).toFixed(1)}" y="${(Math.sin(ang(h)) * 118 + 4).toFixed(1)}" text-anchor="middle">${String(h).padStart(2, '0')}:00</text>`,
    )
    .join('');
  const cutoff = ctx.world.cfg.cutoffSec / 3600;
  const ready = ctx.world.cfg.planReadySec / 3600;
  const urgentH = ctx.world.requests.find((r) => r.id === ctx.scenario.requestId)?.receivedAtSimHour ?? 10;
  return `
    <circle r="${R}" class="face"/>
    <path d="${arc(0, cutoff, R)}" class="seg collect"/>
    <path d="${arc(cutoff, ready, R)}" class="seg plan"/>
    <path d="${arc(ready, 24, R)}" class="seg exec"/>
    <path d="${arc(0, 24 - 0.01, 78)}" class="seg exec2"/>
    ${ticks}
    <line x1="0" y1="0" x2="${pt(cutoff, R + 6).split(' ')[0]}" y2="${pt(cutoff, R + 6).split(' ')[1]}" class="cut"/>
    <text x="0" y="30" text-anchor="middle" class="mid">${t('today.cycleCentre')}</text>
    <text x="0" y="44" text-anchor="middle" class="mid small">${String(cutoff).padStart(2, '0')}:00 → ${String(ready).padStart(2, '0')}:00</text>
    <circle cx="${pt(urgentH, R).split(' ')[0]}" cy="${pt(urgentH, R).split(' ')[1]}" r="6" class="urgent-dot"/>
    <g id="clock-hand"><line x1="0" y1="0" x2="0" y2="-${R - 4}" class="hand"/><circle r="3" class="hub"/></g>
    `;
}
