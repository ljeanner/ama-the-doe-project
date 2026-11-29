export type Sensor = 'radar' | 'optical';
export type ScenarioId = 'greece-fire' | 'italy-flood';
export type Capability = 'radar-imaging' | 'optical-imaging';
export type Phase = 'review' | 'approved' | 'acquired' | 'downlinked' | 'processed' | 'delivered';

export interface Satellite {
  id: string;
  sensor: Sensor;
  capabilities: Capability[];
  batteryPct: number;
  freeStorageGb: number;
  resolutionM: number;
  available: boolean;
  lat: number;
  lng: number;
}

export interface Station {
  id: string;
  name: string;
  country: string;
  lat: number;
  lng: number;
}

export interface MissionRequest {
  id: string;
  title: string;
  customer: string;
  area: string;
  product: 'flood-map' | 'fire-impact';
  bbox: [number, number, number, number];
  receivedAt: string;
  deadline: string;
  sensor: Sensor | 'either';
  maxResolutionM: number;
  maxCloudPct: number;
  priority: 'emergency' | 'standard';
  screening: 'demo-cleared';
}

export interface Acquisition {
  id: string;
  satelliteId: string;
  area: string;
  start: string;
  end: string;
  volumeGb: number;
  batteryCostPct: number;
  coversArea: boolean;
}

export interface Contact {
  id: string;
  satelliteId: string;
  stationId: string;
  start: string;
  end: string;
  rateMbps: number;
  reservedGb: number;
}

export interface Weather {
  area: string;
  issuedAt: string;
  validFrom: string;
  validTo: string;
  cloudPct: number;
}

export interface Seed {
  scenario: { id: ScenarioId; name: string; country: string; areaLabel: string; description: string };
  referenceTime: string;
  request: MissionRequest;
  satellites: Satellite[];
  stations: Station[];
  acquisitions: Acquisition[];
  contacts: Contact[];
  weather: Weather;
  processing: { queuedUntil: string; durationMin: number; deliveryMin: number; product: string };
  provenance: { source: string; observedAt: string; validUntil: string; simulated: true }[];
  emergency: {
    id: string;
    kind: 'wildfire' | 'flood';
    area: string;
    title: string;
    detectedAt: string;
    observations: {
      id: string;
      at: string;
      areaKm2: number;
      confidence: 'illustrative';
      perimeter: [number, number][];
    }[];
    conditions: {
      observedAt: string;
      windSpeedKph: number;
      windFromDeg: number;
      temperatureC: number;
      humidityPct: number;
      smokePct: number;
    };
    assets: { id: string; name: string; kind: string; lat: number; lng: number }[];
  };
}

export interface AuditEvent {
  id: number;
  at: string;
  action: string;
  detail: string;
}

export interface DemoState {
  schemaVersion: 1;
  scenarioId: ScenarioId;
  revision: number;
  scenarioVersion: number;
  clock: string;
  request: MissionRequest;
  stationOutage: boolean;
  phase: Phase;
  approved: { optionId: string; planVersion: number; approvedAt: string; actor: string } | null;
  audit: AuditEvent[];
}

export interface Option {
  id: string;
  satelliteId: string;
  sensor: Sensor;
  acquisitionStart: string;
  acquisitionEnd: string;
  volumeGb: number;
  stationId: string | null;
  contactId: string | null;
  downlinkStart: string | null;
  downlinkEnd: string | null;
  processingStart: string | null;
  processingEnd: string | null;
  deliveryAt: string | null;
  marginMin: number | null;
  feasible: boolean;
  reasons: string[];
}

export interface Evaluation {
  planVersion: number;
  deadline: string;
  options: Option[];
  recommendation: Option | null;
  explanation: string;
  assumptions: string[];
}

export interface Snapshot {
  simulated: true;
  fabricConnected: false;
  state: DemoState;
  seed: Seed;
  evaluation: Evaluation;
  scenarios: Seed['scenario'][];
  consistency: { ok: boolean; checks: { name: string; ok: boolean; detail: string }[] };
  systems: Record<string, { scenarioId: ScenarioId; revision: number; simulated: true; records: unknown }>;
  business: BusinessData;
  mcp: { endpoint: string; readOnly: true; tools: string[]; resources: string[] };
}

export type BusinessSystem = 'tasking' | 'planner' | 'ground' | 'production' | 'delivery';

export interface WorkRecord {
  id: string;
  active: boolean;
  title: string;
  customer: string;
  areaLabel: string;
  product: string;
  satelliteId: string | null;
  receivedAt: string;
  deadline: string;
  acquisitionStart: string | null;
  acquisitionEnd: string | null;
  contactId: string | null;
  stationId: string | null;
  downlinkStart: string | null;
  downlinkEnd: string | null;
  processingStart: string | null;
  processingEnd: string | null;
  deliveryAt: string | null;
  volumeGb: number;
  orderStatus: 'received' | 'scheduled' | 'in-progress' | 'review' | 'delivered';
  jobId: string;
  jobStatus: 'waiting-data' | 'queued' | 'running' | 'complete';
  productId: string;
  productStatus: 'not-produced' | 'quality-review' | 'available';
}

export interface BusinessData {
  simulated: true;
  scenarioId: ScenarioId;
  revision: number;
  records: WorkRecord[];
  reservations: {
    id: string;
    contactId: string;
    orderId: string | null;
    volumeGb: number;
    kind: 'existing' | 'approved-plan';
  }[];
  incidents: {
    id: string;
    stationId: string;
    status: 'open' | 'closed';
    impact: string;
  }[];
}
