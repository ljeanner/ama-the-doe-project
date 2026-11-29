import constellationData from '../../../scenarios/constellation.json';
import stationsData from '../../../scenarios/stations.json';
import { attica, FIRST_CONTACT, RETRY_CONTACT, secondsSinceStart } from '../../../scenarios/attica';
import weatherData from '../data/weather.json';
import requestsData from '../data/requests.json';
import {
  buildPlan,
  backgroundAcquisitions,
  downlinkMetrics,
  scheduleDownlink,
  DEFAULT_PLAN_CONFIG,
  type Acquisition,
  type DownlinkResult,
  type DownlinkSegment,
  type PlanConfig,
  type PlanEntry,
} from './dailyPlan';
import { findMissedPasses, type MissedPass } from './missedPasses';
import { generateConstellation, type ConstellationParams, type Satellite } from './orbits';
import { findAccesses, findPasses, isClouded, type Access, type CloudCell, type Pass } from './visibility';

export const SIM_WRAP_SEC = 72 * 3600;
const COMPUTE_HORIZON_SEC = 80 * 3600;

export interface Station {
  id: string;
  type: string;
  name: string;
  country: string;
  lat: number;
  lng: number;
  antennas?: number;
  elevationMaskDeg?: number;
  whyHere?: string;
}

export interface ImagingRequest {
  id: string;
  title: string;
  segment: 'emergency' | 'agriculture' | 'defence';
  lat: number;
  lng: number;
  radiusKm: number;
  urgency: 'urgent' | 'standard';
  neededWithinHours?: number;
  receivedAtSimHour: number;
}

export interface World {
  sats: Satellite[];
  hq: Station;
  stations: Station[];
  clouds: (CloudCell & { label?: string })[];
  requests: ImagingRequest[];
  passes: Pass[];
  accesses: Record<string, Access[]>;
  plan: PlanEntry[];
  downlink: DownlinkResult;
  missed: MissedPass[];
  cfg: PlanConfig;
  metrics: ReturnType<typeof downlinkMetrics>;
}

export function buildWorld(cfg: PlanConfig = DEFAULT_PLAN_CONFIG): World {
  const params = constellationData as unknown as ConstellationParams;
  const maxAccess = constellationData.maxAccessKm as Record<'radar' | 'optical', number>;
  const sats = generateConstellation(params);
  const all = stationsData as Station[];
  const hq = all.find((s) => s.type === 'hq')!;
  const stations = all.filter((s) => s.type === 'station');
  const clouds = weatherData as (CloudCell & { label?: string })[];
  const requests: ImagingRequest[] = [
    ...(requestsData as ImagingRequest[]).filter((request) => request.id !== attica.legacyRequestId),
    {
      id: attica.requestId,
      title: attica.title,
      segment: 'emergency',
      lat: attica.aoi.lat,
      lng: attica.aoi.lon,
      radiusKm: attica.aoi.radiusKm,
      urgency: 'urgent',
      neededWithinHours: 4,
      receivedAtSimHour: 8,
    },
  ];
  const scenarioWindows = [attica.first, attica.retry].map((reference, index) => ({
    reference,
    contact: index === 0 ? FIRST_CONTACT : RETRY_CONTACT,
    offset: 8 * 3600,
    acquisitionSec: 8 * 3600 + secondsSinceStart(reference.acquisitionAt),
  }));

  const passes: Pass[] = [];
  for (const sat of sats)
    for (const st of stations)
      passes.push(...findPasses(sat, st, cfg.backlogStartSec, COMPUTE_HORIZON_SEC - cfg.backlogStartSec));

  const accesses: Record<string, Access[]> = {};
  for (const r of requests) {
    const list: Access[] = [];
    for (const sat of sats) {
      list.push(
        ...findAccesses(sat, r, 0, COMPUTE_HORIZON_SEC, {
          maxAccessKm: maxAccess[sat.sensor],
          blocked: sat.sensor === 'optical' ? (t) => isClouded(r.lat, r.lng, clouds, t) : undefined,
        }),
      );
    }
    accesses[r.id] = list.sort((a, b) => a.closestSec - b.closestSec);
  }

  const planReqs = requests.map((r) => ({
    id: r.id,
    urgency: r.urgency,
    receivedAtSec: r.receivedAtSimHour * 3600,
  }));
  accesses[attica.requestId] = scenarioWindows.map((window) => ({
    satId: window.reference.satelliteId,
    aoiId: attica.requestId,
    start: window.acquisitionSec,
    end: window.acquisitionSec + attica.collectionSeconds,
    closestSec: window.acquisitionSec,
    minDistKm: 0,
  }));
  const plan = buildPlan(
    planReqs.filter((request) => request.id !== attica.requestId),
    accesses,
    passes,
    cfg,
  );
  plan.push(
    ...scenarioWindows.map((window) => ({
      requestId: attica.requestId,
      satId: window.reference.satelliteId,
      cutoffSec: 8 * 3600,
      readySec: 8 * 3600 + secondsSinceStart(window.reference.uploadStart) - 30,
      uploadSec: 8 * 3600 + secondsSinceStart(window.reference.uploadEnd),
      acquisitionSec: window.acquisitionSec,
    })),
  );

  const items: Acquisition[] = backgroundAcquisitions(
    sats.map((s) => s.id),
    COMPUTE_HORIZON_SEC,
    cfg,
  );
  for (const e of plan.filter((entry) => entry.requestId !== attica.requestId)) {
    const r = requests.find((x) => x.id === e.requestId)!;
    items.push({
      id: `acq-${e.requestId}`,
      satId: e.satId,
      requestId: e.requestId,
      urgent: r.urgency === 'urgent',
      timeSec: e.acquisitionSec,
      sizeGB: cfg.urgentImageGB,
    });
  }
  const antennas: Record<string, number> = {};
  for (const s of stations) antennas[s.id] = s.antennas ?? 1;
  const reservations = scenarioWindows.map((window) => ({
    satId: window.reference.satelliteId,
    stationId: attica.stationId,
    antenna: 0,
    start: window.offset + window.contact.start,
    end: window.offset + window.contact.downlinkEnd,
  }));
  const downlink = scheduleDownlink(
    passes,
    antennas,
    items,
    sats.map((s) => s.id),
    cfg,
    reservations,
  );
  scenarioWindows.forEach((window, index) => {
    const id = index === 0 ? 'ACQ-66291' : 'ACQ-66292';
    const start = window.offset + window.contact.start,
      end = window.offset + window.contact.downlinkEnd;
    downlink.items.push({
      id,
      satId: window.reference.satelliteId,
      requestId: attica.requestId,
      urgent: true,
      timeSec: window.acquisitionSec,
      sizeGB: attica.volumeGb,
    });
    downlink.done.set(id, { start, end });
    downlink.segments.push({
      satId: window.reference.satelliteId,
      stationId: attica.stationId,
      antenna: 0,
      start,
      end,
      slices: [{ itemId: id, urgent: true, start, end }],
    });
  });
  downlink.segments.sort((a, b) => a.start - b.start);

  const missed: MissedPass[] = [];
  for (const r of requests) {
    if (r.urgency !== 'urgent' || r.id === attica.requestId) continue;
    missed.push(
      ...findMissedPasses(
        { id: r.id, receivedAtSec: r.receivedAtSimHour * 3600, neededWithinHours: r.neededWithinHours ?? 4 },
        accesses[r.id],
        sats,
        plan,
      ),
    );
  }

  return {
    sats,
    hq,
    stations,
    clouds,
    requests,
    passes,
    accesses,
    plan,
    downlink,
    missed,
    cfg,
    metrics: downlinkMetrics(downlink),
  };
}

export interface BeamState {
  satId: string;
  stationId: string;
  urgent: boolean;
  /** standard data is being sent while urgent data waits on the same satellite */
  flagged: boolean;
}

export function urgentWaiting(world: World, satId: string, t: number): Acquisition[] {
  return world.downlink.items.filter((i) => {
    if (!i.urgent || i.satId !== satId || i.timeSec > t) return false;
    const d = world.downlink.done.get(i.id);
    return !d || d.end > t;
  });
}

export function activeBeams(world: World, t: number): BeamState[] {
  const out: BeamState[] = [];
  const hasUrgent = new Set(world.downlink.items.filter((i) => i.urgent).map((i) => i.satId));
  for (const seg of world.downlink.segments) {
    if (t < seg.start || t >= seg.end) continue;
    const slice = seg.slices.find((s) => t >= s.start && t < s.end);
    if (!slice) continue;
    const flagged =
      !slice.urgent && hasUrgent.has(seg.satId) && urgentWaiting(world, seg.satId, t).length > 0;
    out.push({ satId: seg.satId, stationId: seg.stationId, urgent: slice.urgent, flagged });
  }
  return out;
}

export function nextContact(world: World, satId: string, t: number): Pass | undefined {
  return world.passes.filter((p) => p.satId === satId && p.end > t).sort((a, b) => a.start - b.start)[0];
}

export function onboardQueue(
  world: World,
  satId: string,
  t: number,
): { count: number; gb: number; urgent: number } {
  let count = 0;
  let gb = 0;
  let urgent = 0;
  for (const i of world.downlink.items) {
    if (i.satId !== satId || i.timeSec > t) continue;
    const d = world.downlink.done.get(i.id);
    if (d && d.end <= t) continue;
    count++;
    gb += i.sizeGB;
    if (i.urgent) urgent++;
  }
  return { count, gb, urgent };
}

export function stationOrder(world: World, stationId: string, t: number): DownlinkSegment[] {
  return world.downlink.segments
    .filter((s) => s.stationId === stationId && s.end > t)
    .sort((a, b) => a.start - b.start)
    .slice(0, 6);
}
