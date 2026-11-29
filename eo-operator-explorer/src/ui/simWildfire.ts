import { t } from '../i18n';
import type { Ctx } from '../ctx';
import type { ObjRef } from '../store';
import { esc } from '../content';
import {
  buildWildfire,
  burnedHectares,
  cloudCoverAt,
  fireRadiusKm,
  IGNITION_SEC,
  FIRE_REQUEST_ID,
  type ImageMode,
  type Observation,
} from '../sim/wildfire';
import { drawObservation, MODE_LABEL } from './fireImagery';
import { attica } from '../../../scenarios/attica';
import { callOnce, isOffline, journal, onJournal, warmUp } from '../api/meridianApi';

const hm = (sec: number): string => {
  const s = Math.max(0, Math.round(sec / 60));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
};
const clock = (sec: number): string => {
  const date = new Date(Date.parse(`${attica.start.slice(0, 10)}T00:00:00.000Z`) + sec * 1000);
  return `${date.getUTCDate()} Jul ${date.toISOString().slice(11, 19)}`;
};
const rel = (sec: number): string => `T+${hm(sec - IGNITION_SEC)}`;
const ha = (n: number): string => n.toLocaleString('en-US');

export interface WildfireUi {
  tick(simT: number): void;
  stop(): void;
  open(): void;
}

export function mountWildfire(ctx: Ctx, simsHost: HTMLElement, obsHost: HTMLElement): WildfireUi {
  const sim = buildWildfire(ctx.world);
  const planeOf = (satId: string) => (ctx.world.sats.find((s) => s.id === satId)?.plane ?? 0) + 1;
  const last = sim.observations[sim.observations.length - 1];
  const canvases = new Map<string, HTMLCanvasElement>();
  let running = false;
  let panelOpen = false;
  let curObs: string | null = null;
  let curMode: ImageMode | null = null;
  let readyCount = -1;

  const full = (o: Observation, m: ImageMode): HTMLCanvasElement => {
    const key = `${o.id}|${m}`;
    let c = canvases.get(key);
    if (!c) {
      c = document.createElement('canvas');
      drawObservation(c, o, m);
      canvases.set(key, c);
    }
    return c;
  };

  const renderSims = () => {
    if (!running) {
      simsHost.innerHTML = `<button type="button" id="sim-start" class="sim-cta"><span aria-hidden="true">▶</span> ${t('sim.start')}</button>`;
      simsHost.querySelector('#sim-start')!.addEventListener('click', start);
      return;
    }
    simsHost.innerHTML = `
      <div class="sim-hud" role="status">
        <p class="kind">${t('sim.running')}</p>
        <h2>${esc(sim.title)}</h2>
        <ol class="guide" id="sim-guide">${GUIDE.map((k, i) => `<li><button type="button" data-g="${i + 1}" class="${i + 1 === step ? 'on' : ''}">${String(i + 1).padStart(2, '0')} ${t(k)}</button></li>`).join('')}</ol>
        <div id="sim-step" class="step-body"></div>
        <div id="sim-api" class="api-log"></div>
        <h3>${t('g.timeline')}</h3>
        <ol class="events" id="sim-events">${events()
          .map(
            (e, i) =>
              `<li><button type="button" data-e="${i}" data-sec="${e.sec}"><i></i><b>${rel(e.sec)}</b> ${esc(e.label)}</button></li>`,
          )
          .join('')}</ol>
        <dl class="kv">
          <dt>${t('sim.elapsed')}</dt><dd id="sim-t">–</dd>
          <dt>${t('sim.burned')}</dt><dd id="sim-ha">–</dd>
          <dt>${t('sim.images')}</dt><dd id="sim-img">–</dd>
        </dl>
        <h3>${t('sim.tasking')}</h3>
        <ul class="tasks" id="sim-tasks">
          ${sim.observations
            .map(
              (o) =>
                `<li class="task ${o.sensor}" data-o="${o.id}" role="button" tabindex="0" title="${t('sim.followHint')}"><i class="dot"></i><b>${esc(o.satId)}</b><span>${o.sensor === 'radar' ? t('sim.radar') : t('sim.optical')}</span><span>${rel(o.atSec)}</span><em>${t('sim.planned')}</em></li>`,
            )
            .join('')}
        </ul>
        <p class="note">${t('sim.followHint')}</p>
        <div id="sim-focus" class="focus" hidden></div>
        <p class="note">${t('sim.taskNote')}</p>
        <p class="note" id="sim-hint">${t('sim.hint')}</p>
        <button type="button" id="sim-stop">${t('sim.stop')}</button>
      </div>`;
    simsHost.querySelector('#sim-stop')!.addEventListener('click', stop);
    simsHost
      .querySelectorAll<HTMLButtonElement>('[data-g]')
      .forEach((b) => b.addEventListener('click', () => goStep(Number(b.dataset.g))));
    renderStep();
    simsHost.querySelectorAll<HTMLButtonElement>('[data-e]').forEach((b) =>
      b.addEventListener('click', () => {
        const e = events()[Number(b.dataset.e)];
        ctx.clock.seek(e.sec);
        goStep(e.step, true);
      }),
    );
    simsHost.querySelectorAll<HTMLElement>('li[data-o]').forEach((li) => {
      const go = () => {
        const o = sim.observations.find((x) => x.id === li.dataset.o);
        if (o) startFocus(o);
      };
      li.addEventListener('click', go);
      li.addEventListener(
        'keydown',
        (e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), go()),
      );
    });
    renderFocus();
  };

  // ---- guided scenario: 01 Wildfire … 06 Delivery (never resets the simulation) ----
  const events = (): { sec: number; label: string; step: number }[] => {
    const ev = [
      { sec: IGNITION_SEC, label: t('g.eFire'), step: 1 },
      { sec: sim.requestSec, label: t('g.eRequest'), step: 1 },
      ...sim.observations.flatMap((observation) => [
        { sec: observation.atSec, label: `${t('g.eAcq')} ${observation.satId}`, step: 3 },
        ...(observation.downlink
          ? [
              {
                sec: observation.downlink.startSec,
                label: `${observation.satId} · ${t('g.eContact')}`,
                step: 4,
              },
              {
                sec: observation.downlink.endSec,
                label: `${observation.satId} · ${t('g.eDownlink')}`,
                step: 4,
              },
            ]
          : []),
        { sec: observation.readySec, label: `${observation.satId} · ${suitLabel(observation)}`, step: 5 },
      ]),
      { sec: sim.deliveredSec, label: t('g.eDelivery'), step: 6 },
    ];
    return ev.sort((a, b) => a.sec - b.sec);
  };
  const imgKey = (simT: number) =>
    sim.observations.map((o) => (simT >= o.readySec ? 2 : simT >= o.atSec ? 1 : 0)).join('');
  const GUIDE = ['g.s1', 'g.s2', 'g.s4', 'g.s5', 'g.s3', 'g.s6'] as const;
  let step = 1;
  let stepCount = '';
  const sel = sim.observations.find((o) => o.id === sim.selectedId) ?? null;
  const stationName = (id: string) => ctx.world.stations.find((s) => s.id === id)?.name ?? id;
  const suitLabel = (o: Observation) =>
    o.suitability === 'obstructed'
      ? t('g.obstructed')
      : o.suitability === 'sar'
        ? t('g.sarAvail')
        : t('g.suitable');
  const conflictLabel = (o: Observation) =>
    t(
      o.conflict.kind === 'available'
        ? 'g.cAvailable'
        : o.conflict.kind === 'tasked'
          ? 'g.cTasked'
          : o.conflict.kind === 'overlap'
            ? 'g.cOverlap'
            : 'g.cArbitration',
    );
  const lastAcq = Math.max(...sim.observations.map((o) => o.atSec));
  const stepRange = (n: number): [number, number, number] => {
    switch (n) {
      case 1:
        return [IGNITION_SEC, sim.requestSec + 1800, IGNITION_SEC + 1800];
      case 2:
        return [sim.requestSec, sim.windowEndSec, sim.requestSec + 60];
      case 3:
        return [sim.requestSec, sim.windowEndSec, sim.requestSec + 60];
      case 4: {
        const d = sel?.downlink;
        return d
          ? [d.startSec - 600, d.endSec + 300, d.startSec - 240]
          : [sim.requestSec, sim.windowEndSec, sim.requestSec];
      }
      case 5: {
        const rdy = Math.max(...sim.observations.map((o) => o.readySec));
        return [lastAcq, rdy + 7200, rdy + 60];
      }
      default:
        return sel
          ? [sim.deliveredSec, sim.deliveredSec + 3600, sim.deliveredSec + 60]
          : [sim.requestSec, sim.windowEndSec, sim.requestSec];
    }
  };

  const applyStepScene = () => {
    const g = ctx.globe;
    if (!g || !running) return;
    g.follow(null);
    g.setLink(null);
    const cands = sim.observations;
    g.setCandidates(
      step === 2 || step === 3 || step === 5
        ? cands.map((o) => ({
            satId: o.satId,
            lat: sim.lat,
            lng: sim.lng,
            swathKm: o.swathKm,
            startSec: o.startSec,
            endSec: o.endSec,
            atSec: o.atSec,
          }))
        : null,
      sel?.satId ?? null,
    );
    g.setEligible(step === 2 ? cands.map((o) => o.satId) : null);
    if (step === 1) {
      ctx.store.set({ highlight: null });
      g.flyToPoint({ lat: sim.lat, lng: sim.lng, altitude: 0.32 });
    } else if (step === 2 || step === 3 || step === 5) {
      const refs: ObjRef[] = cands.map((o) => ({ kind: 'satellite', id: o.satId }));
      ctx.store.set({ highlight: refs });
      g.flyToPoint({ lat: sim.lat, lng: sim.lng, altitude: step === 2 ? 0.7 : 0.45 });
    } else if (step === 4 && sel?.downlink) {
      const st = ctx.world.stations.find((s) => s.id === sel.downlink!.stationId);
      ctx.store.set({
        highlight: [
          { kind: 'satellite', id: sel.satId },
          ...(st ? [{ kind: 'station', id: st.id } as ObjRef] : []),
        ],
      });
      g.setLink({
        satId: sel.satId,
        stationId: sel.downlink.stationId,
        start: sel.downlink.startSec,
        end: sel.downlink.endSec,
      });
      if (st) g.flyToPoint({ lat: st.lat, lng: st.lng, altitude: 0.9 });
    } else if (step === 6) {
      ctx.store.set({ highlight: [{ kind: 'hq', id: ctx.world.hq.id }] });
      g.flyToPoint({ lat: ctx.world.hq.lat, lng: ctx.world.hq.lng, altitude: 0.7 });
    }
  };

  // What Azure actually returned, shown verbatim (ids, stations, record payloads).
  function azureDetail(e: { state: string; data?: unknown }): string {
    if (e.state !== 'ok' || !e.data) return '';
    const d = e.data as {
      opportunities?: { satelliteId?: string; stationId?: string }[];
      stations?: { id?: string; name?: string; antennas?: number }[];
      record?: { id?: string; entity?: string; created_at?: string; payload?: { status?: string } };
    };
    let lines: string[] = [];
    if (d.opportunities)
      lines = d.opportunities.map((o) => `${o.satelliteId ?? '?'} → ${o.stationId ?? '?'}`);
    else if (d.stations)
      lines = d.stations.map((s) => `${s.id ?? '?'} · ${s.name ?? ''}${s.antennas ? ` · ${s.antennas} ant.` : ''}`);
    else if (d.record)
      lines = [
        `${d.record.entity ?? 'record'} · ${d.record.payload?.status ?? ''} · ${d.record.id ?? ''} · ${d.record.created_at ?? ''}`,
      ];
    return lines.length ? `<div class="az">${lines.map((l) => `<code>${esc(l)}</code>`).join('')}</div>` : '';
  }

  function renderApi(): void {
    const host = simsHost.querySelector<HTMLElement>('#sim-api');
    if (!host) return;
    // Presenter-only: hidden unless enabled with ?demo=1 (remembered) or turned off with ?demo=0.
    const q = new URLSearchParams(location.search).get('demo');
    if (q === '1') localStorage.setItem('eo.demoSettings', '1');
    if (q === '0') localStorage.removeItem('eo.demoSettings');
    if (localStorage.getItem('eo.demoSettings') !== '1') {
      host.innerHTML = '';
      return;
    }
    const rows = journal().filter((e) => e.step === step);
    if (!rows.length) {
      host.innerHTML = '';
      return;
    }
    const stateText = (e: (typeof rows)[number]) =>
      e.state === 'pending'
        ? t('api.pending')
        : e.state === 'rate-limited'
          ? t('api.rate')
          : e.state === 'ok'
            ? `${e.status} · ${((e.ms ?? 0) / 1000).toFixed(1)} s`
            : `${t('api.error')}${e.status ? ` ${e.status}` : ''}`;
    host.innerHTML =
      `<h3>${t('api.title')} <small>${isOffline() ? t('api.local') : t('api.live')}</small></h3><p class="note">${t('api.note')}</p><ul>` +
      rows
        .map(
          (e) =>
            `<li class="${e.state}"><b>${e.method}</b> <span>${esc(e.path)}</span><em>${esc(stateText(e))}</em>${e.recordId ? `<code>${esc(e.recordId.slice(0, 8))}</code>` : ''}${azureDetail(e)}</li>`,
        )
        .join('') +
      '</ul>';
  }
  onJournal(renderApi);

  function callStep(n: number): void {
    const rid = FIRE_REQUEST_ID;
    if (n === 2) {
      callOnce('opps', 2, 'GET', '/simulator/opportunities');
      callOnce('sim', 2, 'POST', '/orbitplanner/simulate', { requestId: rid });
    } else if (n === 3 && sel) {
      callOnce('plan', 3, 'POST', '/orbitplanner/records', { requestId: rid, satelliteId: sel.satId });
    } else if (n === 4 && sel?.downlink) {
      callOnce('stations', 4, 'GET', '/simulator/stations');
      callOnce('dl', 4, 'POST', '/groundlink/records', {
        requestId: rid,
        stationId: sel.downlink.stationId,
      });
    } else if (n === 6) {
      callOnce('geo', 6, 'POST', '/geofactory/records', { requestId: rid, manifestId: `MAN-${rid}-01` });
      callOnce('mc', 6, 'POST', '/missioncontrol/records', { requestId: rid, planId: `PLAN-${rid}-01` });
    }
  }

  function goStep(n: number, noSeek = false): void {
    step = n;
    callStep(n);
    renderApi();
    focus = null;
    closePanel();
    const [lo, hi, target] = stepRange(n);
    const now = ctx.simT();
    if (!noSeek && (now < lo || now > hi)) ctx.clock.seek(target);
    ctx.clock.setSpeed(n === 1 ? 300 : 60);
    ctx.clock.play();
    ctx.globe?.setAutoRotate(false);
    simsHost
      .querySelectorAll<HTMLElement>('[data-g]')
      .forEach((b) => b.classList.toggle('on', Number(b.dataset.g) === n));
    applyStepScene();
    stepCount = '';
    renderStep();
  }

  function renderStep(): void {
    const host = simsHost.querySelector<HTMLElement>('#sim-step');
    if (!host) return;
    const simT = ctx.simT();
    stepCount = imgKey(simT);
    let html = '';
    if (step === 1) {
      html = `<p class="note urgent">${t('g.s1body')}</p>
        <dl class="kv"><dt>${t('g.request')}</dt><dd>${rel(sim.requestSec)} (${clock(sim.requestSec)} UTC)</dd>
        <dt>${t('g.deadline')}</dt><dd>${rel(sim.deadlineSec)}</dd></dl>`;
    } else if (step === 2) {
      const planes = [...new Set(sim.observations.map((o) => planeOf(o.satId)))].sort((a, b) => a - b);
      html = `<p class="note">${t('g.s2body')}</p><ul class="cands">${sim.observations
        .map(
          (o) =>
            `<li class="${o.sensor}${o.id === sim.selectedId ? ' sel' : ''}"><b>${esc(o.satId)}</b><span>${o.sensor === 'radar' ? 'SAR' : 'Opt'} · ${t('filters.plane')} ${planeOf(o.satId)}</span><span>${clock(o.startSec)}–${clock(o.endSec)}</span></li>`,
        )
        .join('')}</ul><p class="note">${t('g.planesNote')} ${planes.join(', ')}</p>`;
    } else if (step === 3) {
      html = `<p class="note">${t('g.s4body')}</p><ul class="plan">${sim.observations
        .map(
          (o) =>
            `<li class="${o.conflict.kind}${o.id === sim.selectedId ? ' sel' : ''}"><b>${esc(o.satId)}</b><span>${esc(conflictLabel(o))}${o.conflict.otherTitle ? ` · ${esc(o.conflict.otherTitle)}${o.conflict.otherUrgent ? ' (urgent)' : ''}` : ''}</span><em>${o.id === sim.selectedId ? t('g.chosen') : suitLabel(o)}</em></li>`,
        )
        .join('')}</ul>`;
    } else if (step === 4) {
      const d = sel?.downlink;
      html = d
        ? `<p class="note">${t('g.s5body')}</p><dl class="kv">
          <dt>${t('g.station')}</dt><dd>${esc(stationName(d.stationId))}</dd>
          <dt>${t('g.window')}</dt><dd>${clock(d.startSec)}–${clock(d.endSec)} UTC</dd>
          <dt>${t('g.antennas')}</dt><dd>${sel!.stationOverlaps} ${t('g.overlaps')} / ${sel!.stationAntennas}</dd></dl>
          <p class="note">${sel!.stationOverlaps >= sel!.stationAntennas ? t('g.resConflict') : t('g.resOk')}</p>`
        : `<p class="note">${t('g.noDownlink')}</p>`;
    } else if (step === 5) {
      html = `<p class="note">${t('g.s3body')}</p><div class="cmp">${sim.observations
        .map((o) => {
          const meta = `${esc(o.satId)} · ${o.sensor === 'radar' ? 'SAR' : 'Opt'} · ${t('filters.plane')} ${planeOf(o.satId)}`;
          if (simT >= o.readySec)
            return `<button type="button" class="cmp-c ${o.suitability}" data-c="${o.id}"><span data-t="${o.id}"></span><small>${meta} · ${Math.round(o.cloudPct * 100)}% cloud</small><em>${esc(suitLabel(o))}</em></button>`;
          const state = simT >= o.atSec ? t('g.onBoard') : `${t('g.plannedImg')} ${clock(o.atSec)} UTC`;
          return `<div class="cmp-c pending"><span></span><small>${meta}</small><em>${state}</em></div>`;
        })
        .join('')}</div><p class="note">${t('g.review')}</p><p class="note">${t('sim.illustrative')}</p>`;
    } else {
      html = sel
        ? `<p class="note">${t('g.s6body')}</p><dl class="kv">
          <dt>${t('g.latency')}</dt><dd>${hm(sim.deliveredSec - sim.requestSec)} h · ${clock(sim.deliveredSec)} UTC</dd>
          <dt>${t('g.deadline')}</dt><dd>${hm(sim.deadlineSec - sim.requestSec)} h · ${sim.deliveredSec <= sim.deadlineSec ? t('g.met') : t('g.missed')}</dd>
          <dt>${t('sim.sat')}</dt><dd>${esc(sel.satId)} · ${esc(MODE_LABEL[sel.modes[0]])}</dd></dl>
          <button type="button" id="g-open">${t('g.openImage')}</button>`
        : '';
    }
    host.innerHTML = html;
    host.querySelectorAll<HTMLElement>('[data-t]').forEach((slot) => {
      const o = sim.observations.find((x) => x.id === slot.dataset.t)!;
      const th = document.createElement('canvas');
      th.width = 160;
      th.height = 100;
      th.getContext('2d')!.drawImage(full(o, o.modes[0]), 0, 0, 160, 100);
      slot.appendChild(th);
    });
    host.querySelectorAll<HTMLElement>('[data-c]').forEach((b) =>
      b.addEventListener('click', () => {
        curObs = b.dataset.c!;
        curMode = null;
        ctx.select(null);
        panelOpen = true;
        renderPanel(ctx.simT());
      }),
    );
    host.querySelector('#g-open')?.addEventListener('click', () => {
      if (!sel) return;
      curObs = sel.id;
      curMode = null;
      ctx.select(null);
      panelOpen = true;
      renderPanel(ctx.simT());
    });
  }

  const closePanel = () => {
    panelOpen = false;
    obsHost.hidden = true;
    obsHost.innerHTML = '';
  };

  // ---- focus mode: follow one satellite through imaging → downlink → delivery ----
  interface Focus {
    obs: Observation;
    phase: 0 | 1 | 2;
  }
  let focus: Focus | null = null;
  const STEPS = ['sim.f0Title', 'sim.f1Title', 'sim.f2Title'] as const;

  const satPos = (id: string) => ctx.globe?.posOf({ kind: 'satellite', id }) ?? null;
  const midLng = (a: number, b: number) => a + (((b - a + 540) % 360) - 180) / 2;

  const renderFocus = () => {
    const host = simsHost.querySelector<HTMLElement>('#sim-focus');
    if (!host) return;
    if (!focus) {
      host.hidden = true;
      host.innerHTML = '';
      return;
    }
    const { obs, phase } = focus;
    const st = obs.downlink && ctx.world.stations.find((s) => s.id === obs.downlink!.stationId);
    const body =
      phase === 0 ? t('sim.f0') : phase === 1 ? `${t('sim.f1')} ${st ? esc(st.name) : ''}` : t('sim.f2');
    host.hidden = false;
    host.innerHTML = `
      <p class="kind">${t('sim.focus')} · ${esc(obs.satId)} · ${obs.sensor === 'radar' ? t('sim.radar') : t('sim.optical')}</p>
      <ol class="steps">${STEPS.map((k, i) => `<li class="${i === phase ? 'on' : i < phase ? 'past' : ''}"><button type="button" data-step="${i}">${i + 1}. ${t(k)}</button></li>`).join('')}</ol>
      <p class="note">${body}</p>
      <button type="button" id="focus-exit">${t('sim.focusExit')}</button>`;
    host
      .querySelectorAll<HTMLButtonElement>('[data-step]')
      .forEach((b) => b.addEventListener('click', () => setPhase(Number(b.dataset.step) as 0 | 1 | 2)));
    host.querySelector('#focus-exit')!.addEventListener('click', endFocus);
  };

  function setPhase(phase: 0 | 1 | 2): void {
    if (!focus) return;
    const o = focus.obs;
    if (phase === 1 && !o.downlink) phase = 2;
    focus.phase = phase;
    const g = ctx.globe;
    const st = o.downlink && ctx.world.stations.find((s) => s.id === o.downlink!.stationId);
    ctx.select(null);
    closePanel();
    const refs: ObjRef[] = [{ kind: 'satellite', id: o.satId }];
    if (st) refs.push({ kind: 'station', id: st.id });
    if (phase === 2) refs.push({ kind: 'hq', id: ctx.world.hq.id });
    ctx.store.set({ highlight: refs });
    ctx.clock.setSpeed(60);
    ctx.clock.play();
    if (phase === 0) {
      ctx.clock.seek(o.atSec - 300);
      g?.follow(() => {
        const p = satPos(o.satId);
        return p && { lat: p.lat, lng: p.lng, altitude: 0.55 };
      });
    } else if (phase === 1) {
      ctx.clock.seek(o.downlink!.startSec - 360);
      g?.follow(() => {
        const p = satPos(o.satId);
        if (!p || !st) return null;
        return { lat: (p.lat + st.lat) / 2, lng: midLng(p.lng, st.lng), altitude: 0.9 };
      });
    } else {
      ctx.clock.seek(o.readySec - 120);
      g?.follow(null);
      g?.flyToPoint({ lat: ctx.world.hq.lat, lng: ctx.world.hq.lng, altitude: 0.7 });
      curObs = o.id;
      curMode = null;
      panelOpen = true;
      renderPanel(ctx.simT());
    }
    renderFocus();
  }

  function startFocus(o: Observation): void {
    ctx.store.setSatFilter({ plane: 'all', zone: 'all' });
    ctx.store.set({ filters: { ...ctx.store.state.filters, radar: true, optical: true } });
    focus = { obs: o, phase: 0 };
    ctx.globe?.setCandidates(null);
    ctx.globe?.setEligible(null);
    ctx.globe?.setAutoRotate(false);
    ctx.globe?.setLink(
      o.downlink
        ? {
            satId: o.satId,
            stationId: o.downlink.stationId,
            start: o.downlink.startSec,
            end: o.downlink.endSec,
          }
        : null,
    );
    setPhase(0);
  }

  function endFocus(): void {
    focus = null;
    ctx.globe?.follow(null);
    ctx.globe?.setLink(null);
    ctx.store.set({ highlight: null });
    ctx.globe?.flyToPoint({ lat: sim.lat, lng: sim.lng, altitude: 0.5 });
    renderFocus();
  }

  const renderPanel = (simT: number) => {
    const ready = sim.observations.filter((o) => o.readySec <= simT);
    readyCount = ready.length;
    obsHost.hidden = false;
    if (!ready.length) {
      const next = sim.observations[0];
      obsHost.innerHTML = `
        <div class="detail-head"><div><p class="kind">${t('sim.obsKind')}</p><h2>${esc(sim.title)}</h2></div>
        <button type="button" class="icon" id="obs-close" aria-label="${t('actions.close')}">✕</button></div>
        <p>${t('sim.none')}</p>
        ${next ? `<p class="note">${t('sim.nextPass')} ${esc(next.satId)} · ${clock(next.atSec)} UTC</p>` : ''}`;
      obsHost.querySelector('#obs-close')!.addEventListener('click', closePanel);
      return;
    }
    const cur = ready.find((o) => o.id === curObs) ?? ready[ready.length - 1];
    curObs = cur.id;
    if (!curMode || !cur.modes.includes(curMode)) curMode = cur.modes[0];
    const mode = curMode;
    const insight =
      mode === 'sar'
        ? t('sim.insightSar')
        : mode === 'thermal'
          ? t('sim.insightThermal')
          : t('sim.insightOptical');
    obsHost.innerHTML = `
      <div class="detail-head"><div><p class="kind">${t('sim.obsKind')}</p><h2>${esc(sim.title)}</h2></div>
      <button type="button" class="icon" id="obs-close" aria-label="${t('actions.close')}">✕</button></div>
      <div class="obs-view"><div id="obs-main"></div><span class="obs-tag">${esc(MODE_LABEL[mode])} · ${esc(cur.satId)} · ${rel(cur.atSec)}</span></div>
      <div class="chips" role="group" aria-label="${t('sim.modes')}">
        ${cur.modes.map((m) => `<button type="button" class="chip${m === mode ? ' on' : ''}" data-mode="${m}">${esc(MODE_LABEL[m])}</button>`).join('')}
      </div>
      <p class="insight">${esc(insight)}</p>
      <dl class="kv">
        <dt>${t('sim.sat')}</dt><dd>${esc(cur.satId)} · ${cur.sensor === 'radar' ? t('sim.radar') : t('sim.optical')}</dd>
        <dt>${t('sim.why')}</dt><dd>${cur.sensor === 'radar' ? t('sim.whyRadar') : t('sim.whyOptical')}</dd>
        <dt>${t('sim.acquired')}</dt><dd>${rel(cur.atSec)} (${clock(cur.atSec)} UTC)</dd>
        <dt>${t('sim.available')}</dt><dd>${rel(cur.readySec)}</dd>
        <dt>${t('sim.resolution')}</dt><dd>${cur.resolutionM} m</dd>
        <dt>${t('sim.swath')}</dt><dd>${cur.swathKm} km</dd>
        <dt>${t('sim.offNadir')}</dt><dd>${cur.offNadirDeg}°</dd>
        <dt>${t('sim.fireRadius')}</dt><dd>${cur.fireRadiusKm.toFixed(1)} km</dd>
        <dt>${t('sim.burned')}</dt><dd>${ha(cur.burnedHa)} ha</dd>
      </dl>
      <h3>${t('sim.timeline')}</h3>
      <div class="thumbs">
        ${ready.map((o) => `<button type="button" class="thumb${o.id === cur.id ? ' on' : ''}" data-obs="${o.id}" aria-label="${esc(o.satId)} ${rel(o.atSec)}"><span class="thumb-c" data-t="${o.id}"></span><small>${rel(o.atSec)} · ${o.sensor === 'radar' ? 'SAR' : 'Opt'}</small></button>`).join('')}
      </div>
      <p class="note">${t('sim.illustrative')}</p>`;
    obsHost.querySelector('#obs-close')!.addEventListener('click', closePanel);
    obsHost.querySelector('#obs-main')!.appendChild(full(cur, mode));
    for (const o of ready) {
      const th = document.createElement('canvas');
      th.width = 128;
      th.height = 80;
      th.getContext('2d')!.drawImage(full(o, o.modes[0]), 0, 0, 128, 80);
      obsHost.querySelector(`[data-t="${o.id}"]`)!.appendChild(th);
    }
    obsHost.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach((b) =>
      b.addEventListener('click', () => {
        curMode = b.dataset.mode as ImageMode;
        renderPanel(ctx.simT());
      }),
    );
    obsHost.querySelectorAll<HTMLButtonElement>('[data-obs]').forEach((b) =>
      b.addEventListener('click', () => {
        curObs = b.dataset.obs!;
        curMode = null;
        renderPanel(ctx.simT());
      }),
    );
  };

  function start(): void {
    running = true;
    readyCount = -1;
    step = 1;
    ctx.select(null);
    ctx.clock.seek(IGNITION_SEC - 1800);
    ctx.clock.setSpeed(300);
    ctx.clock.play();
    ctx.globe?.setAutoRotate(false);
    renderSims();
    applyStepScene();
    warmUp();
  }
  function stop(): void {
    running = false;
    focus = null;
    ctx.globe?.follow(null);
    ctx.globe?.setLink(null);
    ctx.globe?.setCandidates(null);
    ctx.globe?.setEligible(null);
    ctx.store.set({ highlight: null });
    ctx.globe?.setFire(null);
    closePanel();
    renderSims();
  }

  ctx.store.subscribe((s, p) => {
    if (s.selected !== p.selected && s.selected && panelOpen) {
      panelOpen = false;
      closePanel();
    }
    if (s.view !== p.view && s.view === 'today' && running) stop();
  });
  renderSims();

  return {
    stop,
    open() {
      if (!running) return;
      ctx.select(null);
      panelOpen = true;
      renderPanel(ctx.simT());
    },
    tick(simT) {
      if (!running) return;
      const dt = simT - IGNITION_SEC;
      if (dt < 0) {
        ctx.globe?.setFire(null);
      } else {
        const r = fireRadiusKm(dt);
        const shots = sim.observations
          .filter((o) => o.atSec <= simT)
          .map((o) => ({ id: o.id, lat: sim.lat, lng: sim.lng, sizeKm: o.swathKm }));
        ctx.globe?.setFire({ lat: sim.lat, lng: sim.lng, radiusKm: r, cloudPct: cloudCoverAt(simT), shots });
        if (step === 5 && imgKey(simT) !== stepCount) renderStep();
        simsHost
          .querySelectorAll<HTMLElement>('[data-sec]')
          .forEach((b) => b.classList.toggle('past', Number(b.dataset.sec) <= simT));
        const set = (id: string, v: string) => {
          const e = simsHost.querySelector(id);
          if (e) e.textContent = v;
        };
        const ready = sim.observations.filter((o) => o.readySec <= simT).length;
        set('#sim-t', rel(simT));
        set('#sim-ha', `${ha(burnedHectares(r))} ha`);
        set('#sim-img', `${ready} / ${sim.observations.length}`);
        for (const o of sim.observations) {
          const li = simsHost.querySelector<HTMLElement>(`[data-o="${o.id}"]`);
          if (!li) continue;
          const state = simT >= o.readySec ? 'done' : simT >= o.atSec ? 'acq' : 'plan';
          if (li.dataset.s !== state) {
            li.dataset.s = state;
            li.querySelector('em')!.textContent = t(
              state === 'done' ? 'sim.delivered' : state === 'acq' ? 'sim.acquiredS' : 'sim.planned',
            );
          }
        }
        if (panelOpen && ready !== readyCount) renderPanel(simT);
      }
      if (last && simT > last.readySec + 1800 && ctx.clock.playing && !focus) ctx.clock.pause();
      if (focus) {
        const o = focus.obs;
        if (focus.phase === 0 && simT > o.atSec + 300) setPhase(o.downlink ? 1 : 2);
        else if (focus.phase === 1 && o.downlink && simT > o.downlink.endSec + 120) setPhase(2);
      }
    },
  };
}
