import { getSeed, scenarios } from './seed.js';
import { verifyMission } from './consistency.js';
import { evaluate } from './planner.js';
import { Store } from './reference-store.js';
import type { Snapshot } from './types.js';
import { businessData, verifyBusiness } from './business.js';

export const toolNames = [
  'get_mission_snapshot',
  'list_satellites',
  'get_tasking_request',
  'list_ground_contacts',
  'get_weather_and_processing',
  'evaluate_mission_options',
  'get_mission_audit',
  'get_emergency_context',
  'list_scenarios',
  'get_data_consistency',
  'get_business_system',
];
export const resourceUris = [
  'mission://scenario/snapshot',
  'mission://scenario/catalog',
  'mission://scenario/systems',
  'mission://scenario/business-systems',
];

export function snapshot(store: Store): Snapshot {
  const state = store.read();
  const seed = getSeed(state.scenarioId);
  const evaluation = evaluate(state, seed);
  const consistency = verifyMission(state, seed, evaluation);
  const business = businessData(state, seed, evaluation);
  const businessChecks = verifyBusiness(business, state, seed);
  consistency.checks.push(...businessChecks.checks);
  consistency.ok = consistency.ok && businessChecks.ok;
  if (!consistency.ok) {
    throw new Error(`Publication of inconsistent mock data blocked: ${consistency.checks.filter(c => !c.ok).map(c => c.name).join(', ')}`);
  }
  const observations = seed.emergency.observations.filter(o => Date.parse(o.at) <= Date.parse(state.clock));
  const records = {
    intake: state.request,
    planner: { acquisitions: seed.acquisitions, planVersion: state.scenarioVersion },
    telemetry: seed.satellites,
    weather: seed.weather,
    groundStations: { stations: seed.stations, contacts: seed.contacts, stationOutage: state.stationOutage },
    processing: seed.processing,
    emergency: { ...seed.emergency, observations },
  };
  const systems = Object.fromEntries(Object.entries(records).map(([system, records]) =>
    [system, { scenarioId: state.scenarioId, revision: state.revision, simulated: true as const, records }]));
  return {
    simulated: true,
    fabricConnected: false,
    seed,
    state,
    evaluation,
    scenarios,
    consistency,
    systems,
    business,
    mcp: { endpoint: 'http://127.0.0.1:5196/mcp', readOnly: true, tools: toolNames, resources: resourceUris },
  };
}

export const catalog = {
  simulated: true,
  fabricConnected: false,
  scenarioDate: '2026-11-05',
  units: { timestamps: 'UTC ISO-8601', storage: 'decimal GB', rate: 'effective Mbps', resolution: 'metres', coordinates: 'longitude, latitude, WGS84 (illustrative)' },
  datasets: [
    { name: 'satellites', key: 'id', fabricTarget: 'Lakehouse reference + Eventhouse telemetry', note: '30 fictional satellites; fixed positions, no orbital propagation.' },
    { name: 'request', key: 'id', fabricTarget: 'Lakehouse + tasking events', note: 'One editable request per scenario; fixed area in Attica or Emilia-Romagna.' },
    { name: 'acquisitions', key: 'id', fabricTarget: 'Lakehouse', note: '3 synthetic windows supplied by the mock planner.' },
    { name: 'contacts', key: 'id', fabricTarget: 'Lakehouse + station events', note: 'Synthetic capacity and existing reservations.' },
    { name: 'weather', key: 'area', fabricTarget: 'Lakehouse', note: 'Synthetic forecast with a validity period.' },
    { name: 'processing', key: 'single demo queue', fabricTarget: 'Eventhouse events + Lakehouse history', note: 'Fixed processing durations for the demo.' },
    { name: 'audit', key: 'id', fabricTarget: 'Eventhouse', note: 'Persisted local events; not a certified regulatory audit log.' },
    { name: 'emergency', key: 'id / observations.id', fabricTarget: 'Lakehouse geospatial + Eventhouse alerts', note: 'Synthetic perimeters, wind, smoke and assets. Future observations are scripted, not observed facts.' },
  ],
  boundary: 'Fabric targets are proposed. No real connection, spacecraft command, external reservation or regulatory validation.',
  lineage: {
    geography: 'Attica, Greece, the same region as the film and the explorer’s req-fire-attica request.',
    differences: 'Independent target replay dated 05 Nov 2026. The film illustrates current operations on 14 Jul 2026 with OPT-02/OPT-04 and Svalbard. This prototype uses different mocked windows, satellites and stations, not the film’s orbital calculation.',
    opticalProduct: 'Optical fire-impact mapping; no direct thermal detection or guarantee of fire extinction.',
  },
};
