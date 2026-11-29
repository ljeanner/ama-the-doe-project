import type { World } from './world';
import { attica, FIRST_CONTACT, RETRY_CONTACT, secondsSinceStart } from '../../../scenarios/attica';

export const FIRE_REQUEST_ID = attica.requestId;
export const IGNITION_SEC = 8 * 3600;
export const FIRE_MAX_KM = 18;
export const WINDOW_SEC = 4 * 3600;
export type ImageMode = 'optical' | 'thermal' | 'sar';
export type Suitability = 'suitable' | 'obstructed' | 'sar';
export type ConflictKind = 'available' | 'tasked' | 'overlap' | 'arbitration';
export interface Conflict {
  kind: ConflictKind;
  otherTitle?: string;
  otherUrgent?: boolean;
  otherSec?: number;
}
const FRONT: [number, number][] = [
  [0, 0.82],
  [8 * 3600 + secondsSinceStart(attica.first.acquisitionAt), 0.82],
  [8 * 3600 + secondsSinceStart(attica.retry.acquisitionAt), 0.08],
];
export function cloudCoverAt(sec: number): number {
  for (let i = 1; i < FRONT.length; i++) {
    if (sec <= FRONT[i][0]) {
      const [t0, c0] = FRONT[i - 1],
        [t1, c1] = FRONT[i];
      return c0 + ((c1 - c0) * (Math.max(0, sec) - t0)) / (t1 - t0);
    }
  }
  return FRONT.at(-1)![1];
}
export const CLOUD_BLOCKS = 0.5;
export interface Observation {
  id: string;
  satId: string;
  sensor: 'radar' | 'optical';
  startSec: number;
  endSec: number;
  atSec: number;
  cloudPct: number;
  suitability: Suitability;
  conflict: Conflict;
  stationOverlaps: number;
  stationAntennas: number;
  downlink: { stationId: string; startSec: number; endSec: number } | null;
  readySec: number;
  fireRadiusKm: number;
  burnedHa: number;
  resolutionM: number;
  swathKm: number;
  offNadirDeg: number;
  modes: ImageMode[];
}
export interface WildfireSim {
  lat: number;
  lng: number;
  title: string;
  requestSec: number;
  windowEndSec: number;
  deadlineSec: number;
  deliveredSec: number;
  observations: Observation[];
  selectedId: string | null;
}
export const isUsable = (observation: Observation) =>
  observation.sensor === 'optical' &&
  observation.suitability === 'suitable' &&
  observation.conflict.kind !== 'arbitration';
export function fireRadiusKm(dtSec: number): number {
  return dtSec <= 0 ? 0 : FIRE_MAX_KM * (1 - Math.exp(-dtSec / (4 * 3600)));
}
export const burnedHectares = (radiusKm: number) => Math.round(Math.PI * 1.08 * radiusKm * radiusKm * 100);

export function buildWildfire(world: World): WildfireSim {
  const request = world.requests.find((item) => item.id === FIRE_REQUEST_ID);
  if (!request) throw new Error('Shared Greek wildfire request is missing.');
  const offset = request.receivedAtSimHour * 3600;
  const observations: Observation[] = [attica.first, attica.retry].map((reference, index) => {
    const contact = index === 0 ? FIRST_CONTACT : RETRY_CONTACT;
    const atSec = offset + secondsSinceStart(reference.acquisitionAt);
    const radius = fireRadiusKm(atSec - IGNITION_SEC);
    const startSec = offset + contact.start,
      endSec = offset + contact.downlinkEnd;
    return {
      id: reference.opportunityId,
      satId: reference.satelliteId,
      sensor: 'optical',
      startSec: atSec,
      endSec: atSec + attica.collectionSeconds,
      atSec,
      cloudPct: reference.measuredCloudPct / 100,
      suitability: index === 0 ? 'obstructed' : 'suitable',
      conflict: { kind: 'available' },
      stationAntennas: world.stations.find((station) => station.id === attica.stationId)!.antennas ?? 1,
      stationOverlaps: world.downlink.segments.filter(
        (segment) =>
          segment.stationId === attica.stationId &&
          segment.satId !== reference.satelliteId &&
          segment.start < endSec &&
          segment.end > startSec,
      ).length,
      downlink: { stationId: attica.stationId, startSec, endSec },
      readySec: offset + secondsSinceStart(reference.reviewedAt),
      fireRadiusKm: radius,
      burnedHa: burnedHectares(radius),
      resolutionM: attica.resolutionM,
      swathKm: attica.swathKm,
      offNadirDeg: attica.offNadirDeg,
      modes: ['optical'],
    };
  });
  return {
    lat: request.lat,
    lng: request.lng,
    title: request.title,
    requestSec: offset,
    windowEndSec: offset + secondsSinceStart(attica.deliveredAt),
    deadlineSec: offset + WINDOW_SEC,
    deliveredSec: offset + secondsSinceStart(attica.deliveredAt),
    observations,
    selectedId: observations.find(isUsable)?.id ?? null,
  };
}
