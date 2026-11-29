import type { Capability, DemoState, ScenarioId, Seed } from './types.js';
import { verifySeed } from './consistency.js';
import { polygonAreaKm2 } from './geo.js';

const at = (time: string) => `2026-11-05T${time}:00.000Z`;

export const seed: Seed = {
  scenario: {
    id: 'italy-flood', name: 'Flood · Italy', country: 'Italy',
    areaLabel: 'Emilia-Romagna',
    description: 'Map flood extent despite cloud cover.',
  },
  referenceTime: at('10:00'),
  request: {
    id: 'REQ-EMR-001',
    title: 'Flooding in Emilia-Romagna',
    customer: 'Civil Protection Agency',
    area: 'emilia-romagna',
    product: 'flood-map',
    bbox: [11.6, 44.1, 12.4, 44.7],
    receivedAt: at('10:00'),
    deadline: at('14:00'),
    sensor: 'either',
    maxResolutionM: 10,
    maxCloudPct: 20,
    priority: 'emergency',
    screening: 'demo-cleared',
  },
  satellites: Array.from({ length: 30 }, (_, index) => {
    const n = index + 1;
    const radar = n <= 12;
    const id = n === 7 ? 'SAT-R07' : n === 12 ? 'SAT-O12' : n === 19 ? 'SAT-R19' : `SAT-${radar ? 'R' : 'O'}${String(n).padStart(2, '0')}`;
    return {
      id,
      sensor: (id.includes('-R') ? 'radar' : 'optical'),
      capabilities: (id.includes('-R') ? ['radar-imaging'] : ['optical-imaging']) as Capability[],
      batteryPct: n === 7 ? 84 : 62 + (n * 7) % 35,
      freeStorageGb: n === 7 ? 96 : 60 + (n * 11) % 100,
      resolutionM: 5,
      available: true,
      lat: n === 7 ? 43 : -55 + (n * 23) % 125,
      lng: n === 7 ? 2 : -165 + (n * 47) % 330,
    };
  }),
  stations: [
    { id: 'gs-norway', name: 'Tromsø', country: 'Norway', lat: 69.65, lng: 18.96 },
    { id: 'gs-spain', name: 'Maspalomas', country: 'Spain', lat: 27.76, lng: -15.63 },
    { id: 'gs-kenya', name: 'Malindi', country: 'Kenya', lat: -2.99, lng: 40.19 },
  ],
  acquisitions: [
    { id: 'ACQ-R07', satelliteId: 'SAT-R07', area: 'emilia-romagna', start: at('10:42'), end: at('10:44'), volumeGb: 24, batteryCostPct: 12, coversArea: true },
    { id: 'ACQ-O12', satelliteId: 'SAT-O12', area: 'emilia-romagna', start: at('10:25'), end: at('10:27'), volumeGb: 18, batteryCostPct: 8, coversArea: true },
    { id: 'ACQ-R19', satelliteId: 'SAT-R19', area: 'emilia-romagna', start: at('12:50'), end: at('12:52'), volumeGb: 24, batteryCostPct: 12, coversArea: true },
  ],
  contacts: [
    { id: 'DL-R07-N', satelliteId: 'SAT-R07', stationId: 'gs-norway', start: at('11:05'), end: at('11:15'), rateMbps: 400, reservedGb: 6 },
    { id: 'DL-R07-S', satelliteId: 'SAT-R07', stationId: 'gs-spain', start: at('12:25'), end: at('12:36'), rateMbps: 400, reservedGb: 6 },
    { id: 'DL-O12-N', satelliteId: 'SAT-O12', stationId: 'gs-norway', start: at('10:50'), end: at('11:00'), rateMbps: 400, reservedGb: 3 },
    { id: 'DL-R19-K', satelliteId: 'SAT-R19', stationId: 'gs-kenya', start: at('13:40'), end: at('13:52'), rateMbps: 400, reservedGb: 6 },
  ],
  weather: { area: 'emilia-romagna', issuedAt: at('09:55'), validFrom: at('10:00'), validTo: at('14:30'), cloudPct: 87 },
  processing: { queuedUntil: at('11:10'), durationMin: 17, deliveryMin: 5, product: 'Flood extent map' },
  provenance: [
    { source: 'Simulated planner · precomputed windows', observedAt: at('09:58'), validUntil: at('14:30'), simulated: true },
    { source: 'Simulated telemetry · fixed reference positions', observedAt: at('09:59'), validUntil: at('14:30'), simulated: true },
    { source: 'Synthetic weather forecast', observedAt: at('09:55'), validUntil: at('14:30'), simulated: true },
    { source: 'Simulated stations and processing capacity', observedAt: at('10:00'), validUntil: at('14:30'), simulated: true },
  ],
  emergency: {
    id: 'FL-ITA-001', kind: 'flood', area: 'emilia-romagna',
    title: 'Flooding · Emilia-Romagna', detectedAt: at('09:50'),
    observations: [{
      id: 'FL-OBS-01', at: at('10:00'), areaKm2: 12.4, confidence: 'illustrative',
      perimeter: [[11.85, 44.3], [12.1, 44.32], [12.16, 44.48], [11.87, 44.5], [11.85, 44.3]],
    }],
    conditions: { observedAt: at('09:55'), windSpeedKph: 15, windFromDeg: 180, temperatureC: 16, humidityPct: 90, smokePct: 0 },
    assets: [{ id: 'IT-ASSET-01', name: 'Emergency response centre', kind: 'coordination', lat: 44.2, lng: 12.2 }],
  },
};

const greece: Seed = structuredClone(seed);
greece.scenario = {
  id: 'greece-fire', name: 'Wildfire · Greece', country: 'Greece', areaLabel: 'Attica',
  description: 'Prepare an optical fire-impact map for civil protection.',
};
greece.request = {
  ...greece.request, id: 'req-fire-attica', title: 'Wildfire in Attica',
  customer: 'Greek Civil Protection', area: 'greece-attica',
  product: 'fire-impact', bbox: [23.55, 37.95, 23.95, 38.23], maxResolutionM: 10,
};
greece.acquisitions = [
  { ...seed.acquisitions[1], area: 'greece-attica' },
  { ...seed.acquisitions[0], area: 'greece-attica' },
  { id: 'ACQ-O23', satelliteId: 'SAT-O23', area: 'greece-attica', start: at('12:50'), end: at('12:52'), volumeGb: 18, batteryCostPct: 10, coversArea: true },
];
greece.contacts = [
  seed.contacts[2],
  { id: 'DL-O12-S', satelliteId: 'SAT-O12', stationId: 'gs-spain', start: at('12:05'), end: at('12:16'), rateMbps: 400, reservedGb: 3 },
  seed.contacts[0],
  { id: 'DL-O23-K', satelliteId: 'SAT-O23', stationId: 'gs-kenya', start: at('13:40'), end: at('13:52'), rateMbps: 400, reservedGb: 6 },
];
greece.weather = { ...seed.weather, area: 'greece-attica', cloudPct: 12 };
greece.processing = { ...seed.processing, product: 'Optical fire-impact map' };
greece.emergency = {
  id: 'WF-GRC-001', kind: 'wildfire', area: 'greece-attica',
  title: 'Wildfire · Attica', detectedAt: at('09:58'),
  observations: [
    { id: 'WF-OBS-01', at: at('10:00'), areaKm2: 0, confidence: 'illustrative', perimeter: [[23.68, 38.05], [23.74, 38.05], [23.76, 38.09], [23.7, 38.1], [23.68, 38.05]] },
    { id: 'WF-OBS-02', at: at('10:30'), areaKm2: 0, confidence: 'illustrative', perimeter: [[23.68, 38.05], [23.76, 38.05], [23.79, 38.11], [23.7, 38.11], [23.68, 38.05]] },
    { id: 'WF-OBS-03', at: at('11:00'), areaKm2: 0, confidence: 'illustrative', perimeter: [[23.67, 38.04], [23.76, 38.04], [23.81, 38.13], [23.7, 38.13], [23.67, 38.04]] },
  ],
  conditions: { observedAt: at('09:55'), windSpeedKph: 38, windFromDeg: 240, temperatureC: 34, humidityPct: 24, smokePct: 8 },
  assets: [
    { id: 'GR-ASSET-01', name: 'Residential area', kind: 'habitations', lat: 38.15, lng: 23.83 },
    { id: 'GR-ASSET-02', name: 'Emergency response centre', kind: 'coordination', lat: 37.99, lng: 23.64 },
    { id: 'GR-ASSET-03', name: 'Road corridor', kind: 'infrastructure', lat: 38.13, lng: 23.87 },
  ],
};
greece.provenance.push({ source: 'Synthetic wildfire alert, perimeters and assets', observedAt: at('10:00'), validUntil: at('14:30'), simulated: true });

const seeds: Record<ScenarioId, Seed> = { 'greece-fire': greece, 'italy-flood': seed };
for (const value of Object.values(seeds)) {
  for (const observation of value.emergency.observations) observation.areaKm2 = polygonAreaKm2(observation.perimeter);
}
export const scenarios = Object.values(seeds).map(value => value.scenario);

export function getSeed(id: ScenarioId): Seed {
  const selected = seeds[id];
  if (!selected) throw new Error(`Unknown scenario: ${id}`);
  const consistency = verifySeed(selected);
  if (!consistency.ok) throw new Error(`Inconsistent scenario ${id}: ${consistency.checks.filter(c => !c.ok).map(c => c.name).join(', ')}`);
  return selected;
}

export function initialState(revision = 1, scenarioId: ScenarioId = 'greece-fire'): DemoState {
  const selected = getSeed(scenarioId);
  return {
    schemaVersion: 1,
    scenarioId,
    revision,
    scenarioVersion: revision,
    clock: selected.referenceTime,
    request: structuredClone(selected.request),
    stationOutage: false,
    phase: 'review',
    approved: null,
    audit: [{
      id: 1, at: selected.referenceTime, action: 'Request received',
      detail: `${selected.request.id} · ${selected.scenario.areaLabel} · deadline ${selected.request.deadline}.`,
    }],
  };
}
