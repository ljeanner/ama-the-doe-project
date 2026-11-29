import type { SystemId } from './operations.js';

type Application = {
  id: SystemId; app: string; name: string; role: string; code: string;
  category: 'entry' | 'core' | 'view'; description: string; criticality: string; hosting: string;
  objects: string[]; sources: { name: string; data: string }[];
  boundary: string; agents: string; relationships: string[]; targetApi: string[];
};

export const applications: Application[] = [
  {
    id: 'portal', app: 'Customer Tasking', name: 'Customer Tasking Portal', code: 'CT',
    role: 'Greek Civil Protection', category: 'entry', criticality: 'Customer-scoped',
    hosting: 'Authorized customer access',
    description: 'Request an observation, follow its progress and retrieve authorized products.',
    objects: ['Observation Request', 'Published Image Product', 'Customer delivery'],
    sources: [{ name: 'Tasking Desk', data: 'Customer requests and progress' }, { name: 'GeoFactory', data: 'Authorized catalogue and product metadata' }],
    boundary: 'No satellite commands or other-customer records. This demo serves metadata manifests, not imagery or an image-analysis service.',
    agents: 'Customer-facing entry point. The five operational agent responsibilities remain in the operator applications.',
    relationships: ['One request can lead to several acquisition plans and products.'],
    targetApi: [],
  },
  {
    id: 'tasking', app: 'Tasking Desk', name: 'Request Intake & Priority Management', code: 'TD',
    role: 'Tasking Operator', category: 'entry', criticality: 'Contractual / restricted',
    hosting: 'Authorized business environment',
    description: 'Qualify customer requests and arbitrate competing priorities against contracts and SLAs.',
    objects: ['Observation Request', 'Customer contract', 'Entitlement', 'Priority decision'],
    sources: [{ name: 'CRM', data: 'Customers, contracts, entitlements and SLA commitments' }, { name: 'SharePoint', data: 'Internal guidelines, permitted-use procedures and operating documentation' }, { name: 'Customer Tasking Portal / customer APIs', data: 'Tasking requests and clarifications' }, { name: 'OrbitPlanner', data: 'Feasibility and protected acquisition commitments' }],
    boundary: 'CRM is the contractual source; SharePoint provides documentary context, not executable flight-safety validation. No real CRM or SharePoint connector is configured.',
    agents: 'Tasking Intake Agent · L4. Priority Negotiation Agent · L3 within policy. Manual decisions only in this demo.',
    relationships: ['An accepted request can generate several candidate acquisition plans.', 'Priority escalation does not cancel another customer reservation.'],
    targetApi: [],
  },
  {
    id: 'planner', app: 'OrbitPlanner', name: 'Mission Planning System', code: 'MP',
    role: 'Mission Planner', category: 'core', criticality: 'Critical',
    hosting: 'On-prem / private cloud',
    description: 'Find observation opportunities and reserve constellation capacity for an acquisition plan.',
    objects: ['Satellite / Sensor', 'Orbit Prediction', 'Observation Opportunity', 'Acquisition Plan', 'Acquisition Reservation'],
    sources: [{ name: 'Orbit prediction provider', data: 'Orbital access windows and sensor geometry' }, { name: 'MissionControl', data: 'Authorized spacecraft health, battery, storage and operational constraints' }, { name: 'Weather provider', data: 'Forecast cloud cover and validity' }, { name: 'Tasking Desk', data: 'Requests, SLA priorities and protected commitments' }, { name: 'GroundLink', data: 'Contact windows, capacity and reservation confirmations' }, { name: 'GeoFactory', data: 'Quality reports and reacquisition requests' }],
    boundary: 'A calculated opportunity or simulation consumes no capacity. Confirming an acquisition reservation does not authorize a spacecraft command.',
    agents: 'Acquisition Planning Agent · L3 within policy; MissionControl reviews safety-relevant plans.',
    relationships: ['Observation Request 1 → N Acquisition Plans', 'Acquisition Plan 1 → N Planned Acquisitions', 'Satellite 1 → N Sensors and Planned Acquisitions'],
    targetApi: ['GET /satellites/{id}/capabilities', 'POST /observation-opportunities/search', 'POST /acquisition-plans/simulate', 'POST /acquisition-plans', 'POST /acquisition-plans/{id}/reservations', 'POST /acquisition-reservations/{id}/cancel'],
  },
  {
    id: 'ground', app: 'GroundLink', name: 'Ground Station & Downlink Management', code: 'GN',
    role: 'Ground Network Operator', category: 'core', criticality: 'Critical',
    hosting: 'On-prem / private cloud',
    description: 'Plan transmission routes, allocate reserved antenna capacity and track data reception.',
    objects: ['Ground Station', 'Contact Window', 'Downlink Plan', 'Downlink Reservation', 'Transfer Session', 'DataTransferManifest'],
    sources: [{ name: 'Ground-station networks', data: 'Norway, Spain and Kenya visibility, antenna capacity and prior-day reservations' }, { name: 'OrbitPlanner', data: 'Spacecraft, acquisition windows and expected data volume' }, { name: 'MissionControl', data: 'Approved contact constraints and execution outcomes' }, { name: 'Onboard / edge services', data: 'Preprocessing requests and execution status' }, { name: 'GeoFactory', data: 'Raw-data receipt and storage-reference acknowledgements' }],
    boundary: 'Contact visibility is not a reservation. The reference route is direct Svalbard reception; no laser-relay path or onboard-preprocessing completion is fabricated.',
    agents: 'Downlink & Processing Agent · L4: allocate ground passes and trigger onboard / edge preprocessing. No live agent execution.',
    relationships: ['Planned Acquisition N ↔ N Transfer Sessions through DataTransferManifest', 'Ground Station 1 → N Contact Windows', 'Contact Window 1 → N Downlink Reservations'],
    targetApi: ['GET /ground-stations', 'POST /contact-windows/search', 'POST /downlink-plans/simulate', 'POST /downlink-reservations', 'GET /transfer-sessions/{id}', 'POST /downlink-reservations/{id}/cancel'],
  },
  {
    id: 'production', app: 'GeoFactory', name: 'Imagery Processing & Quality Control', code: 'GF',
    role: 'Geospatial Operator / Delivery Manager', category: 'core', criticality: 'Sensitive to highly sensitive',
    hosting: 'On-prem / private cloud',
    description: 'Generate analysis-ready products, assess image quality and deliver authorized results.',
    objects: ['Raw Dataset', 'Processing Job', 'Image Product', 'Quality Report', 'Product delivery'],
    sources: [{ name: 'GroundLink', data: 'Transfer manifests, checksums and raw-data references' }, { name: 'Authorized image storage', data: 'Raw images, reference imagery and derived products inside the permitted environment' }, { name: 'SAR / optical processing workers', data: 'Job status, analysis-ready products and change-detection outputs' }, { name: 'CRM', data: 'Product entitlements and distribution rights' }, { name: 'SharePoint', data: 'Quality procedures and internal documentation' }, { name: 'Customer Tasking Portal', data: 'Authorized catalogue publication and delivery acknowledgement' }],
    boundary: 'Target: keep restricted pixels and processing inside the authorized environment; exchange permitted identifiers, metadata and statuses. Local demo only: no image store, VM, Azure or raster-analysis engine is connected.',
    agents: 'Product Delivery Agent · L4: generate analysis-ready products and change-detection outputs, then prepare authorized delivery.',
    relationships: ['Executed Acquisition 1 → N Raw Datasets', 'Raw Dataset N ↔ N Processing Jobs', 'Processing Job 1 → N Image Products', 'Image Product 1 → N Quality Reports; distribution can serve several entitled requests'],
    targetApi: ['POST /processing-jobs', 'GET /processing-jobs/{id}', 'POST /processing-jobs/{id}/cancel', 'GET /image-products/{id}/metadata', 'GET /image-products/{id}/quality', 'POST /image-products/{id}/quality-assessments'],
  },
  {
    id: 'control', app: 'MissionControl', name: 'Satellite Operations / Mission Control', code: 'MC',
    role: 'Authorized Mission Control Supervisor', category: 'core', criticality: 'Maximum criticality',
    hosting: 'On-prem / isolated operational environment',
    description: 'Validate, authorize and supervise safety-relevant satellite operations in the control environment.',
    objects: ['Command Plan Revision', 'Command Authorization', 'Execution Record', 'Telemetry Record'],
    sources: [{ name: 'OrbitPlanner', data: 'Versioned acquisition plans submitted for validation' }, { name: 'GroundLink', data: 'Contact plans and transmission constraints' }, { name: 'Flight-control / TT&C systems', data: 'Authorized telemetry, command execution and acknowledgements' }, { name: 'Engineering validation services', data: 'Deterministic constraints and flight-envelope clearance' }, { name: 'SharePoint', data: 'Operator procedures; not a substitute for deterministic checks' }],
    boundary: 'Agents may consult authorized constraints and submit plans for validation; no direct telecommands. Final approval and execution remain in the secured control system. The app switcher is not authentication.',
    agents: 'No sixth agent. Human oversight of the five-agent workflow; deterministic validation outside the LLM.',
    relationships: ['Planned Acquisition 1 → N Command Plan Revisions', 'Authorizations are append-only audit decisions, never ordinary deletions.', 'Execution outcomes update OrbitPlanner and GroundLink.'],
    targetApi: ['GET /mission-operations/constraints', 'POST /command-plans/validation-requests', 'GET /command-plans/{id}/status', 'GET /executions/{id}/status'],
  },
  {
    id: 'delivery', app: 'GeoFactory', name: 'Imagery Processing & Quality Control', code: 'GF',
    role: 'Delivery Manager', category: 'view', criticality: 'Sensitive to highly sensitive',
    hosting: 'On-prem / private cloud', description: 'Catalogue and delivery view inside GeoFactory.',
    objects: [], sources: [], boundary: 'Legacy delivery route opens GeoFactory.', agents: '', relationships: [], targetApi: [],
  },
  {
    id: 'occ', app: 'Operations overview', name: 'Cross-application Operations Overview', code: 'OC',
    role: 'Operations Supervisor', category: 'view', criticality: 'Authorized operational metadata',
    hosting: 'Authorized operations environment', description: 'Inspect request chronology, handoffs and audit across applications.',
    objects: [], sources: [], boundary: 'A transverse view, not a fifth core application.', agents: '', relationships: [], targetApi: [],
  },
];

export const businessApplications = applications.filter(application => application.category !== 'view');
export const coreApplications = applications.filter(application => application.category === 'core');
