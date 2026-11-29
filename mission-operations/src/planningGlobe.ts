import type { OperationsSnapshot } from '../server/service';
import constellation from '../../scenarios/constellation.json';
import stations from '../../scenarios/stations.json';
import { attica } from '../../scenarios/attica';
import { generateConstellation, propagate } from '../../eo-operator-explorer/src/sim/orbits';
import { DEFAULT_PLAN_CONFIG, downlinkMetrics } from '../../eo-operator-explorer/src/sim/dailyPlan';
import type { World } from '../../eo-operator-explorer/src/sim/world';
import { elevationDeg } from '../../eo-operator-explorer/src/sim/visibility';
import { geoToEcef, haversineKm, norm, sub } from '../../eo-operator-explorer/src/sim/math';

export const orbitFleet = generateConstellation({ ...constellation, sensorPattern: ['radar', 'optical'] });
export const globeSeconds = (at: string) => (Date.parse(at) - Date.parse(`${attica.start.slice(0, 10)}T00:00:00.000Z`)) / 1000;
export function globePosition(satelliteId: string, at: string) {
  const satellite = orbitFleet.find(satellite => satellite.id === satelliteId);
  if (!satellite) throw new Error(`Unknown spacecraft: ${satelliteId}`);
  return propagate(satellite, globeSeconds(at));
}
export function planningGlobeWorld(data: OperationsSnapshot): World {
  const downlink = { segments: [], items: [], done: new Map<string, { start: number; end: number }>() };
  return {
    sats: orbitFleet, hq: stations.find(station => station.type === 'hq')!,
    stations: stations.filter(station => station.type === 'station'),
    clouds: [], requests: [{
      id: data.state.request.id, title: data.state.request.title, segment: 'emergency',
      lat: data.reference.aoi.lat, lng: data.reference.aoi.lon, radiusKm: data.reference.aoi.radiusKm,
      urgency: 'urgent', receivedAtSimHour: globeSeconds(data.state.request.submittedAt ?? attica.start) / 3600,
    }],
    passes: [], accesses: {}, plan: [], downlink, missed: [], cfg: DEFAULT_PLAN_CONFIG, metrics: downlinkMetrics(downlink),
  };
}
export function satelliteActivities(data: OperationsSnapshot, satelliteId: string) {
  const candidates = data.evaluation.filter(option => option.satelliteId === satelliteId).map(option => {
    const attempt = data.business.attempts.find(attempt => attempt.acquisition?.opportunityId === option.id);
    const acquisition = attempt?.acquisition;
    return {
      id: option.id, requestId: data.state.request.id, title: data.state.request.title, area: data.reference.aoi.name,
      start: option.start, end: option.end,
      status: acquisition?.completedAt ? 'Acquired' : acquisition ? attempt.missionPlan?.status === 'Approved' ? 'Plan approved' : 'Assigned' : 'Candidate — not assigned',
      reasons: option.reasons,
      // Only the two shared incident orbits have validated target geometry in this reference model.
      targetGeometry: [attica.first.satelliteId, attica.retry.satelliteId].some(id => id === satelliteId),
      contacts: option.passes.map(pass => ({
        id: pass.id, stationId: pass.stationId, start: pass.start, end: pass.end,
        booking: attempt?.booking?.passId === pass.id ? attempt.booking : null,
      })),
    };
  });
  const reference = data.business.records.filter(record => record.id !== data.state.request.id && record.satelliteId === satelliteId).map(record => ({
    id: record.id, requestId: record.id, title: record.title, area: record.area,
    start: record.acquisitionAt!, end: null,
    status: record.status === 'Scheduled' ? 'Scheduled activity' : 'Recorded acquisition',
    reasons: [] as string[], targetGeometry: false,
    contacts: data.reference.passes.filter(pass => pass.id === record.passId).map(pass => ({
      id: pass.id, stationId: pass.stationId, start: pass.start, end: pass.end, booking: null,
    })),
  }));
  return [...candidates, ...reference].sort((a, b) => Date.parse(a.start) - Date.parse(b.start) || a.id.localeCompare(b.id));
}
export type GlobeActivity = ReturnType<typeof satelliteActivities>[number];

export function windowClock(at: string, start: string, end: string | null) {
  const now = Date.parse(at), from = Date.parse(start), to = Date.parse(end ?? start);
  if (now < from) return { phase: 'before' as const, seconds: Math.ceil((from - now) / 1000) };
  if (end && now < to) return { phase: 'open' as const, seconds: Math.ceil((to - now) / 1000) };
  return { phase: 'after' as const, seconds: Math.floor((now - to) / 1000) };
}
export function countdownLabel(seconds: number) {
  const value = Math.max(0, Math.floor(seconds));
  return [Math.floor(value / 3600), Math.floor(value % 3600 / 60), value % 60].map(part => String(part).padStart(2, '0')).join(':');
}
export function globeJourneyMetrics(data: OperationsSnapshot, satelliteId: string, activity: GlobeActivity | undefined, at: string) {
  if (!activity) return null;
  const position = globePosition(satelliteId, at);
  const contacts = [...activity.contacts].sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
  const contact = contacts.find(contact => Date.parse(contact.end) > Date.parse(at)) ?? contacts.at(-1);
  const station = contact && stations.find(station => station.id === contact.stationId);
  const elevation = station ? elevationDeg(station, position.ecef) : null;
  return {
    acquisition: windowClock(at, activity.start, activity.end),
    targetGroundSeparationKm: activity.requestId === data.state.request.id
      ? haversineKm(position.lat, position.lng, data.reference.aoi.lat, data.reference.aoi.lon) : null,
    contact: contact && station && elevation !== null ? {
      id: contact.id, stationId: station.id,
      stationName: data.reference.stations.find(item => item.id === station.id)?.name ?? station.name,
      start: contact.start, end: contact.end, clock: windowClock(at, contact.start, contact.end),
      slantRangeKm: norm(sub(position.ecef, geoToEcef(station.lat, station.lng))),
      elevationDeg: elevation, visible: elevation >= (station.elevationMaskDeg ?? 10),
      booked: !!contact.booking,
    } : null,
  };
}

export function globeActivityState(data: OperationsSnapshot, activity: GlobeActivity | undefined, at: string) {
  if (!activity) return { imaging: null, link: null };
  const t = Date.parse(at);
  const imaging = activity.targetGeometry && activity.end && t >= Date.parse(activity.start) && t <= Date.parse(activity.end)
    ? { satId: data.evaluation.find(option => option.id === activity.id)!.satelliteId, requestId: activity.requestId } : null;
  const contact = activity.contacts.find(contact => contact.booking && t >= Date.parse(contact.booking.start) && t <= Date.parse(contact.booking.end));
  const booking = contact?.booking;
  const station = booking && stations.find(station => station.id === booking.stationId);
  const visible = station && booking && elevationDeg(station, globePosition(booking.satelliteId, at).ecef) >= (station.elevationMaskDeg ?? 10);
  const link = visible && booking ? { satId: booking.satelliteId, stationId: booking.stationId, start: globeSeconds(booking.start), end: globeSeconds(booking.end) } : null;
  return { imaging, link };
}
