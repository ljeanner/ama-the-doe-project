import glossaryData from './data/glossary.json';
import companyData from './data/company.json';
import opsData from './data/operations-today.json';
import constraintsData from './data/constraints.json';
import stakesData from './data/stakes.json';
import constellationData from '../../scenarios/constellation.json';
import { t } from './i18n';
import type { ObjRef, ObjectKind } from './store';
import { activeBeams, nextContact, onboardQueue, stationOrder, urgentWaiting, type World } from './sim/world';
import { orbitalPeriodSec } from './sim/orbits';
import { footprintRadiusKm } from './sim/visibility';
import { formatHM, formatSimTime } from './sim/math';

export interface GlossaryTerm {
  id: string;
  term: string;
  short: string;
  definition: string;
  forThisOperator: string;
  linkedObjects: ObjRef[];
  keyTerm: boolean;
  related?: string[];
}

export const glossary = glossaryData as GlossaryTerm[];
export const termById = (id: string): GlossaryTerm | undefined => glossary.find((g) => g.id === id);
export const company = companyData;
export const ops = opsData;
export const constraints = constraintsData;
export const stakes = stakesData;
export const planeColors = constellationData.planeColors;

export const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export interface Card {
  kindLabel: string;
  title: string;
  badge?: string;
  /** term whose definition + "for this operator" is shown */
  termIds: string[];
  bodyHtml?: string;
  live?: () => string;
  related: string[];
  show: ObjRef[];
}

/** All globe objects, used to expand wildcard ("*") links and for the accessible list. */
export function allRefs(world: World): Record<ObjectKind, ObjRef[]> {
  const r = (kind: ObjectKind, ids: string[]): ObjRef[] => ids.map((id) => ({ kind, id }));
  return {
    earth: r('earth', ['earth']),
    hq: r('hq', [world.hq.id]),
    station: r(
      'station',
      world.stations.map((s) => s.id),
    ),
    satellite: r(
      'satellite',
      world.sats.map((s) => s.id),
    ),
    orbit: r(
      'orbit',
      [0, 1, 2, 3, 4].map((p) => `plane-${p}`),
    ),
    footprint: r(
      'footprint',
      world.stations.map((s) => s.id),
    ),
    beam: [],
    cloud: r(
      'cloud',
      world.clouds.map((c) => c.id),
    ),
    request: r(
      'request',
      world.requests.map((q) => q.id),
    ),
    missedPass: r(
      'missedPass',
      world.missed.map((m) => m.id),
    ),
    processStep: r(
      'processStep',
      ops.steps.map((s) => s.id),
    ),
    painPoint: r(
      'painPoint',
      ops.painPoints.map((s) => s.id),
    ),
    regulation: r(
      'regulation',
      constraints.map((c) => c.id),
    ),
    stake: r('stake', [...stakes.baseline.map((b) => b.id), ...stakes.valueAtStake.items.map((b) => b.id)]),
    term: r(
      'term',
      glossary.map((g) => g.id),
    ),
    puzzle: r(
      'puzzle',
      ops.inputs.map((i) => i.id),
    ),
  };
}

export function expandRefs(world: World, refs: ObjRef[]): ObjRef[] {
  const all = allRefs(world);
  const out: ObjRef[] = [];
  for (const ref of refs) {
    if (ref.id === '*') out.push(...all[ref.kind]);
    else out.push(ref);
  }
  return out;
}

const li = (items: string[]) => `<ul>${items.map((i) => `<li>${i}</li>`).join('')}</ul>`;
const kv = (rows: [string, string][]) =>
  `<dl class="kv">${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${v}</dd>`).join('')}</dl>`;

export function describeObject(world: World, simT: () => number, ref: ObjRef): Card | null {
  const now = () => simT();
  switch (ref.kind) {
    case 'earth':
      return {
        kindLabel: t('kinds.earth'),
        title: t('kinds.earth'),
        termIds: ['aerospace'],
        bodyHtml: companyProfileHtml(),
        related: ['constellation', 'change-detection'],
        show: [{ kind: 'earth', id: 'earth' }],
      };
    case 'hq':
      return {
        kindLabel: t('kinds.hq'),
        title: world.hq.name,
        termIds: ['mission-control', 'esa-copernicus-interfaces'],
        bodyHtml: companyProfileHtml(),
        related: ['dual-use', 'nis2', 'planning-cycle'],
        show: [ref],
      };
    case 'station': {
      const st = world.stations.find((s) => s.id === ref.id);
      if (!st) return null;
      return {
        kindLabel: t('kinds.station'),
        title: st.name,
        termIds: ['ground-stations', 'station-network'],
        bodyHtml: `<p class="note">${esc(t('detail.indicative'))}</p><p><strong>${esc(t('detail.whyHere'))}:</strong> ${esc(st.whyHere ?? '')}</p>`,
        live: () => {
          const beams = activeBeams(world, now()).filter((b) => b.stationId === st.id);
          const order = stationOrder(world, st.id, now());
          return (
            kv([
              [
                t('detail.inContact'),
                beams.length ? beams.map((b) => esc(b.satId)).join(', ') : esc(t('detail.none')),
              ],
              [t('detail.antennas'), String(st.antennas ?? 1)],
              [t('detail.elevMask'), `${st.elevationMaskDeg ?? 10}°`],
              [
                t('detail.footprintRadius'),
                `≈ ${Math.round(footprintRadiusKm(550, st.elevationMaskDeg ?? 10)).toLocaleString('en')} km`,
              ],
            ]) +
            `<h4>${esc(t('detail.fixedOrder'))}</h4>` +
            li(
              order.map((s) => `${esc(formatSimTime(s.start))} — ${esc(s.satId)} (antenna ${s.antenna + 1})`),
            )
          );
        },
        related: ['elevation-mask', 'footprint-term', 'nis2', 'downlink'],
        show: [ref, { kind: 'footprint', id: st.id }],
      };
    }
    case 'footprint': {
      const st = world.stations.find((s) => s.id === ref.id);
      return {
        kindLabel: t('kinds.footprint'),
        title: `${t('kinds.footprint')} — ${st?.name ?? ''}`,
        termIds: ['footprint-term', 'ground-stations', 'elevation-mask'],
        related: ['downlink'],
        show: [ref, { kind: 'station', id: ref.id }],
      };
    }
    case 'satellite': {
      const sat = world.sats.find((s) => s.id === ref.id);
      if (!sat) return null;
      return {
        kindLabel: sat.sensor === 'radar' ? t('kinds.satelliteRadar') : t('kinds.satelliteOptical'),
        title: sat.id,
        termIds: sat.sensor === 'radar' ? ['radar-optical', 'sar'] : ['radar-optical'],
        bodyHtml: kv([
          [t('detail.sensor'), esc(sat.sensor)],
          [t('detail.plane'), String(sat.plane + 1)],
          [t('detail.altitude'), `${sat.altitudeKm} km`],
          [t('detail.period'), `${(orbitalPeriodSec(sat.altitudeKm) / 60).toFixed(1)} min`],
        ]),
        live: () => {
          const nc = nextContact(world, sat.id, now());
          const q = onboardQueue(world, sat.id, now());
          const uw = urgentWaiting(world, sat.id, now());
          return kv([
            [t('detail.nextContact'), nc ? `${esc(nc.stationId)} at ${esc(formatSimTime(nc.start))}` : '—'],
            [t('detail.onboard'), `${q.count} images (${Math.round(q.gb)} GB)`],
            [t('detail.urgentOnboard'), uw.length ? `<strong class="urgent">${uw.length}</strong>` : '0'],
          ]);
        },
        related: ['orbital-constraints', 'pass-access-window', 'sun-synchronous'],
        show: [ref, { kind: 'orbit', id: `plane-${sat.plane}` }],
      };
    }
    case 'orbit': {
      const plane = Number(ref.id.split('-')[1]);
      return {
        kindLabel: t('kinds.orbit'),
        title: t('detail.planeTitle', { n: plane + 1 }),
        termIds: ['orbital-constraints'],
        bodyHtml: `<p>${esc(t('detail.orbitBody'))}</p>`,
        related: ['sun-synchronous', 'constellation'],
        show: [
          ref,
          ...world.sats
            .filter((s) => s.plane === plane)
            .map((s) => ({ kind: 'satellite' as const, id: s.id })),
        ],
      };
    }
    case 'beam': {
      const [satId, stId] = ref.id.split('>');
      return {
        kindLabel: t('kinds.beam'),
        title: `${satId} → ${stId}`,
        termIds: ['downlink'],
        live: () => {
          const b = activeBeams(world, now()).find((x) => x.satId === satId && x.stationId === stId);
          if (!b) return esc(t('detail.beamEnded'));
          return b.urgent
            ? esc(t('detail.beamUrgent'))
            : b.flagged
              ? `<strong class="urgent">${esc(t('detail.beamFlagged', { sat: satId }))}</strong>`
              : esc(t('detail.beamStandard'));
        },
        related: ['ground-stations', 'processing-backlog'],
        show: [ref],
      };
    }
    case 'cloud': {
      const c = world.clouds.find((x) => x.id === ref.id);
      return {
        kindLabel: t('kinds.cloud'),
        title: `${t('kinds.cloud')} — ${c?.label ?? ref.id}`,
        termIds: ['radar-optical'],
        bodyHtml: `<p>${esc(t('detail.cloudBody'))}</p>`,
        related: ['sar'],
        show: [ref],
      };
    }
    case 'request': {
      const q = world.requests.find((x) => x.id === ref.id);
      if (!q) return null;
      return {
        kindLabel: t('kinds.request'),
        title: q.title,
        termIds: ['tasking'],
        bodyHtml: kv([
          [t('detail.segment'), esc(q.segment)],
          [
            t('detail.urgency'),
            q.urgency === 'urgent' ? `<strong class="urgent">urgent</strong>` : 'standard',
          ],
          [t('detail.receivedAt'), esc(formatHM(q.receivedAtSimHour * 3600))],
          [t('detail.neededWithin'), q.neededWithinHours ? `${q.neededWithinHours} h` : '—'],
        ]),
        live: () => {
          const plan = world.plan.find((p) => p.requestId === q.id);
          const missed = world.missed.filter((m) => m.requestId === q.id && m.timeSec <= now()).length;
          const status =
            plan && now() >= plan.uploadSec
              ? t('detail.statusPlanned')
              : now() < q.receivedAtSimHour * 3600
                ? t('detail.statusNotYet')
                : t('detail.statusWaiting');
          return kv([
            [t('detail.status'), esc(status)],
            ...(q.urgency === 'urgent'
              ? ([[t('detail.missedSoFar'), String(missed)]] as [string, string][])
              : []),
          ]);
        },
        related: ['planning-cycle', 'orbital-constraints'],
        show: [ref],
      };
    }
    case 'missedPass': {
      const m = world.missed.find((x) => x.id === ref.id);
      if (!m) return null;
      return {
        kindLabel: t('kinds.missedPass'),
        title: t('kinds.missedPass'),
        termIds: ['orbital-constraints', 'pass-access-window'],
        bodyHtml: `<p class="urgent">${esc(m.message)}</p>`,
        related: ['planning-cycle'],
        show: [ref, { kind: 'satellite', id: m.satId }, { kind: 'request', id: m.requestId }],
      };
    }
    case 'processStep': {
      const s = ops.steps.find((x) => x.id === ref.id);
      if (!s) return null;
      const pains = ops.painPoints.filter((p) => p.steps.includes(s.id));
      return {
        kindLabel: t('kinds.processStep'),
        title: s.step,
        badge: undefined,
        termIds: [],
        bodyHtml:
          `<p>${esc(s.description)}</p>` +
          kv([[t('detail.timing'), `${esc(s.timing)} <em>(${esc(t('labels.illustrative'))})</em>`]]) +
          pains
            .map((p) => `<p class="pain"><strong>${esc(p.problem)}</strong><br>${esc(p.consequence)}</p>`)
            .join(''),
        related: pains.map((p) => p.term),
        show: highlightFor(world, s.highlight),
      };
    }
    case 'painPoint': {
      const p = ops.painPoints.find((x) => x.id === ref.id);
      if (!p) return null;
      return {
        kindLabel: t('kinds.painPoint'),
        title: p.problem,
        termIds: [],
        bodyHtml: `<p class="pain"><strong>${esc(t('detail.consequence'))}:</strong> ${esc(p.consequence)}</p>`,
        related: [p.term],
        show: highlightFor(world, p.highlight),
      };
    }
    case 'puzzle': {
      const i = ops.inputs.find((x) => x.id === ref.id);
      if (!i) return null;
      return {
        kindLabel: t('kinds.puzzle'),
        title: i.title,
        termIds: [i.term],
        related: [],
        show: highlightFor(world, i.highlight),
      };
    }
    case 'regulation': {
      const c = constraints.find((x) => x.id === ref.id);
      if (!c) return null;
      return {
        kindLabel: t('kinds.regulation'),
        title: c.regulation,
        termIds: [c.term],
        bodyHtml: `<p><strong>${esc(t('detail.mustEnsure'))}:</strong> ${esc(c.ensure)}</p>`,
        related: [],
        show: [],
      };
    }
    case 'stake': {
      const all = [...stakes.baseline, ...stakes.valueAtStake.items] as {
        id: string;
        big: string;
        pain: string;
        indicator?: string;
        label?: string;
        value?: string;
      }[];
      const s = all.find((x) => x.id === ref.id);
      if (!s) return null;
      const pain = ops.painPoints.find((p) => p.id === s.pain);
      return {
        kindLabel: t('kinds.stake'),
        title: `${s.big} — ${s.indicator ?? s.label ?? ''}`,
        termIds: ref.id === 'stake-offering' ? ['sla'] : [],
        bodyHtml: pain
          ? `<p class="pain"><strong>${esc(pain.problem)}</strong><br>${esc(pain.consequence)}</p>`
          : '',
        related: pain ? [pain.term] : [],
        show: pain ? highlightFor(world, pain.highlight) : [],
      };
    }
    case 'term': {
      const g = termById(ref.id);
      if (!g) return null;
      return {
        kindLabel: g.keyTerm ? t('labels.keyTerm') : t('labels.term'),
        title: g.term,
        badge: g.keyTerm ? t('labels.keyTerm') : undefined,
        termIds: [g.id],
        related: g.related ?? [],
        show: g.linkedObjects,
      };
    }
  }
}

export function highlightFor(world: World, key: string): ObjRef[] {
  const a = allRefs(world);
  switch (key) {
    case 'requests':
      return a.request;
    case 'orbits':
      return a.orbit;
    case 'stations':
      return [...a.station, ...a.footprint];
    case 'clouds':
      return a.cloud;
    case 'missedPasses':
      return [
        ...a.missedPass,
        ...a.request.filter((r) => world.requests.find((q) => q.id === r.id)?.urgency === 'urgent'),
      ];
    case 'beams':
      return [...a.station, { kind: 'beam', id: '*' }];
    case 'hq':
      return a.hq;
    default:
      return [];
  }
}

export function companyProfileHtml(): string {
  return kv([
    [t('company.industry'), esc(company.industry)],
    [t('company.hq'), esc(company.headquarters)],
    [t('company.region'), esc(company.operatingRegion)],
    [t('company.fleet'), esc(company.fleet)],
    [t('company.customers'), esc(company.customers)],
    [t('company.ecosystem'), esc(company.ecosystem)],
    [t('company.regulatory'), esc(company.regulatoryContext)],
  ]);
}
