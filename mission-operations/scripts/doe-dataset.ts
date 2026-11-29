// Doe Control Tower dataset: 10 synthetic requests told as a business journey.
// Tables of the brief (request, stage, source, human_decision, plan_version, impact) are emitted as append-only events.
import { customers, ids, plus } from '../server/operations.js';

export type Level = 'High' | 'Medium' | 'Low';
export type StageKey = 'intake' | 'priority' | 'plan' | 'approval' | 'downlink' | 'delivery';
export type StageStatus = 'done' | 'in_progress' | 'waiting' | 'blocked' | 'skipped' | 'not_started';
export interface Source { type: string; title: string; ref?: string; version?: string; where?: string; asOf?: string; link?: string; flags: string[] }
export interface Person { name: string; role: string; action: string; at: string }
export interface Reason { level: Level; text: string }
export interface Stage {
  requestId: string; key: StageKey; title: string; agent: string; status: StageStatus; summary: string; decision: string; reason: string;
  start: string; end: string; confidence: Level; confidenceReasons: { track: Reason; evidence: Reason; clarity: Reason };
  actions: string[]; issues: string[]; people: Person[]; sources: Source[];
}
export interface Decision { requestId: string; stage: StageKey; who: string; role: string; at: string; planVersion: string; decision: 'approved' | 'rejected' | 'overridden' | 'pending'; before: string; after: string; comment: string; cutoff?: string }
export interface PlanVersion { requestId: string; version: string; at: string; summary: string; changes: string }
export interface Impact { requestId: string; otherId: string; otherCustomer: string; kind: string; text: string }
export interface Req {
  requestId: string; title: string; customerId: string; customer: string; sla: string; area: string; product: string; sensor: string;
  submittedAt: string; deadline: string; status: 'needs_approval' | 'on_hold' | 'ready' | 'delivered'; stage: StageKey; outcome: string;
  confidence: Level; slaRisk: 'on_track' | 'at_risk' | 'breached' | 'met'; waitingKind: 'agent' | 'person' | 'none'; waitingFor: string; compliance: boolean; traceUrl: string;
}

export const AS_OF = '2026-07-14T14:30:00Z';
export const STAGES: [StageKey, string, string][] = [
  ['intake', 'Intake & compliance', 'Intake agent'], ['priority', 'Priority', 'Priority agent'], ['plan', 'Acquisition plan', 'Planning agent'],
  ['approval', 'Approval', 'Mission supervisor'], ['downlink', 'Downlink & processing', 'Downlink agent'], ['delivery', 'Delivery', 'Delivery agent'],
];
const rank: Record<Level, number> = { Low: 0, Medium: 1, High: 2 };
const lowest = (...l: Level[]): Level => l.reduce((a, b) => rank[b] < rank[a] ? b : a);
const hhmm = (iso: string) => iso.slice(11, 16) + ' UTC';
const name = (id: string) => customers.find(c => c.id === id)?.name ?? id;

interface Spec {
  id: string; title: string; cust: string; sla: string; area: string; product: string; sensor: string; sat: string; station: string; sub: string; due: number;
  cur: number; curStatus: StageStatus; patch?: (s: Record<StageKey, Stage>, c: Ctx) => void; status: Req['status']; outcome: string; waiting: [Req['waitingKind'], string];
  plans: [string, number, string, string][]; impacts?: [string, string, string, string][]; decisions?: Omit<Decision, 'requestId'>[]; risk?: Req['slaRisk'];
}
interface Ctx { sub: string; acq: string; sat: string; station: string; sensor: string; cust: string; area: string; id: string; t: (m: number) => string }

const src = {
  contract: (c: Ctx, clause: string, eff = '1 Mar 2026'): Source => ({ type: 'Document', title: `Customer contract ${c.id.replace('AR-', 'C-')}, ${clause}`, version: `effective ${eff}`, where: 'SharePoint', link: 'https://example.sharepoint.com/contracts', flags: [] }),
  rule: (title: string, ref: string, version: string): Source => ({ type: 'Rule', title, ref, version, flags: [] }),
  data: (title: string, where: string, asOf: string, flags: string[] = []): Source => ({ type: 'Business data', title, where, asOf, flags }),
  sor: (title: string, ref: string, where: string, asOf: string, flags: string[] = []): Source => ({ type: 'System of record', title, ref, where, asOf, flags }),
  verdict: (title: string, ref: string, where: string, asOf: string): Source => ({ type: 'Deterministic verdict', title, ref, where, asOf, flags: [] }),
};

function base(c: Ctx, key: StageKey): Stage {
  const [, title, agent] = STAGES.find(s => s[0] === key)!;
  const track = (task: string, passed: number, over: number): Reason => ({ level: 'High', text: `Reliable on ${task}: ${passed} of 50 test cases passed; overridden ${over}% of the time this month.` });
  const evidence: Reason = { level: 'High', text: 'Every source was found, cited and up to date; every system change has a receipt.' };
  const clarity: Reason = { level: 'High', text: 'All deterministic verdicts were clear.' };
  const common = { requestId: c.id, key, title, agent, status: 'done' as StageStatus, confidence: 'High' as Level, issues: [] as string[], people: [] as Person[], start: '', end: '' };
  const make = (o: Partial<Stage> & { summary: string; decision: string; reason: string; actions: string[]; sources: Source[]; task: string; passed: number; over: number }): Stage => {
    const { task, passed, over, ...rest } = o;
    return { ...common, confidenceReasons: { track: track(task, passed, over), evidence, clarity }, ...rest } as Stage;
  };
  switch (key) {
    case 'intake': return make({
      summary: `The request was accepted. ${c.cust}'s contract allows ${c.sensor.toLowerCase()} imagery over ${c.area}.`, decision: 'Accepted', reason: 'Contract entitlements cover the area, product and delivery time; export-control screening is clear.',
      actions: ['Read the request and extracted area, product and deadline', 'Checked contract entitlements', 'Requested export-control screening'],
      sources: [src.contract(c, '§4.2 Delivery times'), src.verdict('Export-control screening: GREEN', 'EXP-12 v5', 'Export Control Screening service', c.t(3))], task: 'request intake', passed: 48, over: 1,
    });
    case 'priority': return make({
      summary: 'The request was placed in the backlog without displacing a protected commitment.', decision: 'Priority confirmed', reason: 'Contract class gives the request its slot; no conflict with higher-priority requests.',
      actions: ['Ranked the request against the open backlog', 'Checked protected commitments'],
      sources: [src.rule('Priority policy: emergency SLA preempts standard', 'PRI-07 v3', 'v3'), src.data('Customer postponement history, last 90 days', 'Fabric', c.t(8))], task: 'priority negotiation', passed: 47, over: 2,
    });
    case 'plan': return make({
      summary: `${c.sensor} acquisition planned for ${hhmm(c.acq)} on ${c.sat}, downlink via ${c.station}.`, decision: `Acquire on ${c.sat} at ${hhmm(c.acq)}`, reason: 'Best window before the deadline, with the lowest forecast cloud cover and enough battery budget.',
      actions: ['Compared candidate passes', `Booked ${c.sat}`, `Reserved the ${c.station} station`],
      sources: [src.sor('Acquisition plan v1 saved in OrbitPlanner', `PLN-${c.id.slice(3)}-1`, 'OrbitPlanner', c.t(30)), src.sor('Station reservation confirmed by GroundLink', `RS-${4400 + Number(c.id.slice(3)) % 90}`, 'GroundLink', c.t(31)), src.data('Cloud-cover forecast for the target area', 'Fabric', c.t(20))],
      task: 'acquisition planning', passed: 46, over: 3,
    });
    case 'approval': return make({
      summary: 'The mission supervisor approved the plan.', decision: 'Plan approved', reason: 'Plan is feasible and within the contract delivery time.',
      actions: ['Presented the plan and its changes to the supervisor'], sources: [src.sor('Approval recorded in Planning API', `APR-${c.id.slice(3)}`, 'Planning API', c.t(45))], task: 'plan review', passed: 50, over: 0,
    });
    case 'downlink': return make({
      summary: `Data was received via ${c.station} and the product was processed.`, decision: 'Data received and processed', reason: 'Reception was complete and the processing recipe matched the product type.',
      actions: [`Received the pass at ${c.station}`, 'Started processing', 'Checked completeness'],
      sources: [src.sor('Reception confirmed by GroundLink', `RX-${c.id.slice(3)}`, 'GroundLink', c.acq), src.sor('Product job completed in GeoFactory', `JOB-${c.id}`, 'GeoFactory', plus(c.acq, 90))], task: 'downlink and processing', passed: 49, over: 1,
    });
    case 'delivery': return make({
      summary: 'Quality check passed and the product was delivered to the customer.', decision: 'Delivered', reason: 'Coverage and cloud cover are within contract thresholds.',
      actions: ['Ran the quality check', 'Published the product', 'Notified the customer'],
      sources: [src.rule('Quality thresholds for delivered products', 'QC-03 v2', 'v2'), src.sor('Delivery receipt in GeoFactory', `DEL-${c.id}`, 'GeoFactory', plus(c.acq, 120))], task: 'product delivery', passed: 48, over: 1,
    });
  }
}

const lowerConf = (s: Stage, which: 'track' | 'evidence' | 'clarity', level: Level, text: string) => { s.confidenceReasons[which] = { level, text }; s.confidence = lowest(s.confidenceReasons.track.level, s.confidenceReasons.evidence.level, s.confidenceReasons.clarity.level); };

const specs: Spec[] = [
  {
    id: 'AR-1842', title: 'Wildfire damage mapping, Attica', cust: ids.customer, sla: 'Emergency', area: 'Attica, Greece', product: 'Fire-impact map', sensor: 'Optical', sat: 'OPT-02', station: 'Norway', sub: '2026-07-14T11:40:00Z', due: 240,
    cur: 3, curStatus: 'waiting', status: 'needs_approval', outcome: 'Optical acquisition planned for 14:12 UTC on OPT-02, downlink via Norway, awaiting supervisor approval.', waiting: ['person', 'Mission supervisor'], risk: 'at_risk',
    plans: [['v1', 33, 'First plan', 'Optical pass on OPT-02 at 14:12 UTC, Norway station.'], ['v2', 52, 'Station changed', 'Station reservation moved to Norway after Spain was fully booked.']],
    impacts: [['AR-1798', 'Agricultural water agency', 'postponed', 'Postponed by 20 minutes to free the Norway antenna.']],
    decisions: [{ stage: 'approval', who: '', role: 'Mission supervisor', at: '', planVersion: 'v2', decision: 'pending', before: 'No approved plan', after: 'Optical pass on OPT-02 at 14:12 UTC via Norway', comment: '', cutoff: '2026-07-14T14:45:00Z' }],
    patch: (s, c) => {
      s.plan.summary = `Optical acquisition planned for 14:12 UTC on ${c.sat}, downlink via Norway. The Norway reservation is not yet confirmed by GroundLink.`;
      s.plan.issues = ['Station reservation not yet confirmed by GroundLink.', 'The Spain station was fully booked; Norway was used instead.'];
      s.plan.sources[1] = src.sor('Station reservation requested from GroundLink', `RS-4471`, 'GroundLink', c.t(52), ['unconfirmed']);
      lowerConf(s.plan, 'evidence', 'Medium', 'Station reservation not yet confirmed.');
      s.approval.summary = 'The plan is waiting for the mission supervisor. Approval is needed before the uplink cut-off at 14:45 UTC.'; s.approval.decision = 'Waiting for approval';
      s.approval.reason = 'The plan changed (new station) since the last version; supervisor approval is required for emergency requests.'; s.approval.sources = [src.rule('Emergency requests require supervisor approval of the plan', 'APR-02 v2', 'v2')];
      s.approval.confidenceReasons.track = { level: 'High', text: 'Plan review is always done by a person.' };
    },
  },
  {
    id: 'AR-1843', title: 'Crop condition survey, Lombardy', cust: 'CUST-AGRICO', sla: 'Standard', area: 'Lombardy, Italy', product: 'Crop condition map', sensor: 'Optical', sat: 'OPT-05', station: 'Spain', sub: '2026-07-14T13:05:00Z', due: 2160,
    cur: 0, curStatus: 'waiting', status: 'on_hold', outcome: 'Export-control screening returned AMBER; the request is on hold for compliance review.', waiting: ['person', 'Compliance officer'], risk: 'on_track',
    plans: [], decisions: [{ stage: 'intake', who: '', role: 'Compliance officer', at: '', planVersion: '-', decision: 'pending', before: 'Screening AMBER', after: 'Verdict pending', comment: '' }],
    patch: (s, c) => {
      s.intake.summary = `The request is on hold. Export-control screening returned AMBER because the requested resolution is close to the dual-use threshold over ${c.area}.`;
      s.intake.decision = 'Held for compliance review'; s.intake.reason = 'An AMBER screening cannot be decided by an agent; a compliance officer must give the verdict.';
      s.intake.issues = ['Export-control screening returned AMBER.'];
      s.intake.sources[1] = src.verdict('Export-control screening: AMBER', 'EXP-12 v5', 'Export Control Screening service', c.t(3));
      lowerConf(s.intake, 'clarity', 'Low', 'Export-control screening returned AMBER.');
    },
  },
  {
    id: 'AR-1739', title: 'Port activity survey, Trieste', cust: 'CUST-MARITIME', sla: 'Priority', area: 'Trieste, Italy', product: 'Port activity image', sensor: 'Optical', sat: 'OPT-04', station: 'Norway', sub: '2026-07-14T06:50:00Z', due: 480,
    cur: 3, curStatus: 'waiting', status: 'needs_approval', outcome: 'Optical image rejected for 82% cloud cover. A radar alternative on SAR-02 is awaiting supervisor approval.', waiting: ['person', 'Mission supervisor'], risk: 'at_risk',
    plans: [['v1', 30, 'First plan', 'Optical pass on OPT-04.'], ['v2', 215, 'Rejected image', 'Optical result rejected, 82% cloud cover.'], ['v3', 232, 'Radar alternative', 'SAR pass on SAR-02 at 15:40 UTC replaces the optical pass.']],
    decisions: [{ stage: 'approval', who: '', role: 'Mission supervisor', at: '', planVersion: 'v3', decision: 'pending', before: 'Optical pass on OPT-04 (v1)', after: 'Radar pass on SAR-02 at 15:40 UTC (v3)', comment: '', cutoff: '2026-07-14T15:10:00Z' }],
    patch: (s, c) => {
      s.plan.summary = 'The first optical plan produced an unusable image, so a radar alternative was planned on SAR-02 for 15:40 UTC.';
      s.plan.issues = ['Optical image rejected: 82% cloud cover. Radar alternative proposed.'];
      s.plan.sources.push(src.data('Observed cloud cover on the optical image', 'GeoFactory', c.t(210)));
      s.plan.sources[0] = src.sor('Acquisition plan v3 saved in OrbitPlanner', 'PLN-1739-3', 'OrbitPlanner', c.t(232));
      lowerConf(s.plan, 'clarity', 'Medium', 'The first plan was marginal: forecast cloud cover was 60%.');
      s.approval.summary = 'The radar alternative is waiting for the mission supervisor.'; s.approval.decision = 'Waiting for approval';
      s.approval.reason = 'Changing the sensor changes the product the customer receives; a person must approve.'; s.approval.sources = [src.rule('Sensor changes require supervisor approval', 'APR-05 v1', 'v1')];
    },
  },
  {
    id: 'AR-1836', title: 'Reservoir level update, Andalusia', cust: 'CUST-WATER', sla: 'High', area: 'Andalusia, Spain', product: 'Water surface map', sensor: 'Optical', sat: 'OPT-07', station: 'Kenya', sub: '2026-07-14T08:20:00Z', due: 720,
    cur: 4, curStatus: 'in_progress', status: 'ready', outcome: 'Supervisor kept the agricultural request in its slot. Acquisition done on OPT-07; downlink in progress via Kenya.', waiting: ['agent', 'Downlink agent'], risk: 'on_track',
    plans: [['v1', 35, 'First plan', 'Optical pass on OPT-07 at 12:50 UTC.'], ['v2', 70, 'Slot kept', 'Slot of the agricultural request kept; this request moved 40 minutes later.']],
    impacts: [['AR-1798', 'Agricultural water agency', 'kept', 'Kept its slot after the supervisor override.']],
    decisions: [{ stage: 'priority', who: 'Elena Rossi', role: 'Mission supervisor', at: '2026-07-14T09:05:00Z', planVersion: 'v2', decision: 'overridden', before: 'This request first in the queue', after: 'Agricultural request first, this request 40 minutes later', comment: 'Harvest window closes tonight; the delay stays within this request\'s SLA.' },
      { stage: 'approval', who: 'Elena Rossi', role: 'Mission supervisor', at: '2026-07-14T09:12:00Z', planVersion: 'v2', decision: 'approved', before: 'v1', after: 'v2', comment: '' }],
    patch: (s, c) => {
      s.priority.summary = 'The Priority agent ranked this request first, but the supervisor kept the agricultural request in its slot.'; s.priority.decision = 'Priority changed by the supervisor';
      s.priority.reason = 'The agricultural request has a harvest deadline tonight; the delay stays within this request\'s SLA.'; s.priority.issues = ['Priority changed by the supervisor: the agricultural request was kept in its slot.'];
      s.priority.people = [{ name: 'Elena Rossi', role: 'Mission supervisor', action: 'Overrode the proposed order', at: '2026-07-14T09:05:00Z' }];
      lowerConf(s.priority, 'track', 'Medium', 'Reliable on priority negotiation: 47 of 50 test cases passed; overridden 9% of the time this month.');
      s.approval.people = [{ name: 'Elena Rossi', role: 'Mission supervisor', action: 'Approved plan v2', at: '2026-07-14T09:12:00Z' }];
    },
  },
  {
    id: 'AR-1798', title: 'Irrigation assessment, Extremadura', cust: 'CUST-WATER', sla: 'Standard', area: 'Extremadura, Spain', product: 'Vegetation stress map', sensor: 'Optical', sat: 'OPT-11', station: 'Spain', sub: '2026-07-14T09:30:00Z', due: 1440,
    cur: 2, curStatus: 'in_progress', status: 'ready', outcome: 'Request is in the backlog; the Planning agent is selecting an acquisition window.', waiting: ['agent', 'Planning agent'], risk: 'on_track',
    plans: [], patch: (s, c) => {
      s.priority.sources = [];
      s.priority.summary = 'The request was kept at standard priority and moved 20 minutes later to free the Norway antenna for an emergency request.';
      s.priority.reason = 'Emergency requests come first.'; s.priority.issues = ['Request postponed by a higher-priority request.'];
      lowerConf(s.priority, 'evidence', 'Medium', 'The decision cites no source.');
    },
  },
  {
    id: 'AR-1830', title: 'Flood extent mapping, Piedmont', cust: 'CUST-CIVIL-IT', sla: 'High', area: 'Piedmont, Italy', product: 'SAR flood extent map', sensor: 'Radar', sat: 'SAR-03', station: 'Norway', sub: '2026-07-13T05:40:00Z', due: 360,
    cur: 6, curStatus: 'done', status: 'delivered', outcome: 'Flood extent map delivered at 09:20 UTC, 25 minutes before the deadline.', waiting: ['none', 'Nothing'], risk: 'met',
    plans: [['v1', 32, 'Only plan', 'Radar pass on SAR-03 at 07:15 UTC.']],
    decisions: [{ stage: 'approval', who: 'Marco Bellini', role: 'Mission supervisor', at: '2026-07-13T06:25:00Z', planVersion: 'v1', decision: 'approved', before: 'No approved plan', after: 'Radar pass on SAR-03 at 07:15 UTC', comment: 'Radar is the right sensor under the storm front.' }],
    patch: (s) => { s.approval.people = [{ name: 'Marco Bellini', role: 'Mission supervisor', action: 'Approved plan v1', at: '2026-07-13T06:25:00Z' }]; },
  },
  {
    id: 'AR-1826', title: 'Urban change analysis, Toulouse', cust: 'CUST-ATLAS', sla: 'Standard', area: 'Toulouse, France', product: 'Optical change map', sensor: 'Optical', sat: 'OPT-06', station: 'Spain', sub: '2026-07-12T07:10:00Z', due: 2880,
    cur: 6, curStatus: 'done', status: 'delivered', outcome: 'Change map delivered on 12 July at 12:35 UTC; no human action was needed.', waiting: ['none', 'Nothing'], risk: 'met',
    plans: [['v1', 31, 'Only plan', 'Optical pass on OPT-06 at 09:20 UTC.']], patch: (s) => { s.approval.status = 'skipped'; s.approval.summary = 'Approval was not required.'; s.approval.decision = 'Not required'; s.approval.reason = 'Standard request with a High-confidence plan inside standing rules.'; s.approval.sources = [src.rule('Standard requests with High confidence need no approval', 'APR-01 v4', 'v4')]; },
  },
  {
    id: 'AR-1811', title: 'Wetland seasonal survey, Rhône delta', cust: 'CUST-ENV', sla: 'Standard', area: 'Rhône delta, France', product: 'Habitat reference mosaic', sensor: 'Optical', sat: 'OPT-09', station: 'Spain', sub: '2026-07-14T07:00:00Z', due: 2880,
    cur: 4, curStatus: 'in_progress', status: 'ready', outcome: 'Acquisition done on OPT-09; the product is being processed.', waiting: ['agent', 'Downlink agent'], risk: 'on_track',
    plans: [['v1', 33, 'Only plan', 'Optical pass on OPT-09 at 10:40 UTC.']], patch: (s) => { s.approval.status = 'skipped'; s.approval.summary = 'Approval was not required.'; s.approval.decision = 'Not required'; s.approval.reason = 'Standard request with a High-confidence plan inside standing rules.'; s.approval.sources = [src.rule('Standard requests with High confidence need no approval', 'APR-01 v4', 'v4')]; },
  },
  {
    id: 'AR-1804', title: 'Vineyard stress monitoring, Tuscany', cust: 'CUST-AGRICO', sla: 'Standard', area: 'Tuscany, Italy', product: 'Vegetation stress map', sensor: 'Optical', sat: 'OPT-10', station: 'Spain', sub: '2026-07-14T10:15:00Z', due: 1800,
    cur: 2, curStatus: 'blocked', status: 'on_hold', outcome: 'Planning is blocked: the station reservation could not be made and the contract rule used is out of date.', waiting: ['agent', 'Planning agent'], risk: 'at_risk',
    plans: [['v1', 38, 'Draft', 'Draft plan on OPT-10; reservation not obtained.']],
    patch: (s, c) => {
      s.plan.summary = 'The plan is blocked: the Spain station could not be reserved for the planned pass.'; s.plan.decision = 'Blocked'; s.plan.reason = 'No station window is available within the contract delivery time.';
      s.plan.issues = ['Station reservation not yet confirmed by GroundLink.'];
      s.plan.sources = [src.sor('Station reservation requested from GroundLink', 'RS-4480', 'GroundLink', c.t(38), ['unconfirmed'])];
      lowerConf(s.plan, 'evidence', 'Medium', 'Station reservation not yet confirmed.');
      s.intake.sources[0] = { ...src.contract(c, '§4.2 Delivery times', '1 Jan 2025'), flags: ['outdated'] };
      lowerConf(s.intake, 'evidence', 'Medium', 'The contract version used was superseded on 1 Mar 2026.');
    },
  },
  {
    id: 'AR-1846', title: 'Border corridor imagery, Adriatic', cust: 'CUST-DEFENCE', sla: 'High', area: 'Adriatic coast', product: 'Optical imagery', sensor: 'Optical', sat: 'OPT-01', station: 'Norway', sub: '2026-07-14T12:00:00Z', due: 540,
    cur: 1, curStatus: 'in_progress', status: 'ready', outcome: 'Request accepted after compliance clearance; the Priority agent is negotiating its slot.', waiting: ['agent', 'Priority agent'], risk: 'on_track',
    plans: [], decisions: [{ stage: 'intake', who: 'Sofia Greco', role: 'Compliance officer', at: '2026-07-14T12:35:00Z', planVersion: '-', decision: 'approved', before: 'Screening AMBER', after: 'Cleared for restricted end use', comment: 'End-use certificate verified.' }],
    patch: (s) => {
      s.intake.summary = 'The request was accepted after a compliance review: screening returned AMBER and a compliance officer cleared it.'; s.intake.decision = 'Accepted after compliance review';
      s.intake.people = [{ name: 'Sofia Greco', role: 'Compliance officer', action: 'Cleared the request', at: '2026-07-14T12:35:00Z' }];
      s.intake.issues = ['Export-control screening returned AMBER; cleared by a person.']; s.intake.sources[1].title = 'Export-control screening: AMBER, cleared by compliance officer'; s.intake.sources[1].flags = [];
      lowerConf(s.intake, 'clarity', 'Medium', 'Screening returned AMBER; a person gave the final verdict.');
    },
  },
];

export const ORIGINAL_IDS = new Set(specs.map(s => s.id));

// Routine portfolio: 60 delivered requests and 1 in progress. Together with the 10 scenario requests this gives 400 active stages:
// 388 High (97%), 8 Medium (2%), 4 Low (1%). Medium and Low stages are placed deliberately, and each Low one was reviewed by a person.
const catalogue: [string, string, string][] = [
  ['Veneto, Italy', 'Optical', 'Land-cover map'], ['Po delta, Italy', 'Radar', 'Coastal change map'], ['Sicily, Italy', 'Optical', 'Vegetation index map'], ['Apulia, Italy', 'Radar', 'Ground motion map'],
  ['Catalonia, Spain', 'Optical', 'Urban growth map'], ['Valencia, Spain', 'Radar', 'Reservoir surface map'], ['Provence, France', 'Optical', 'Forest health map'], ['Brittany, France', 'Radar', 'Ship detection report'],
  ['Crete, Greece', 'Optical', 'Burn scar map'], ['Sardinia, Italy', 'Optical', 'Soil moisture map'], ['Liguria, Italy', 'Radar', 'Landslide monitoring map'], ['Aragon, Spain', 'Optical', 'Crop condition map'],
];
const customerIds = ['CUST-AGRICO', 'CUST-ATLAS', 'CUST-MARITIME', 'CUST-WATER', 'CUST-ENV', 'CUST-CIVIL-IT', 'CUST-DEFENCE'];
const approvers = ['Elena Rossi', 'Marco Bellini', 'Giulia Ferri'];
const stationsList = ['Norway', 'Spain', 'Kenya'];
const slaList = ['Standard', 'Standard', 'High', 'Priority'];

function routine(i: number): Spec {
  const [area, sensor, product] = catalogue[i % catalogue.length];
  const id = `AR-${1499 - i}`;
  const radar = sensor === 'Radar'; const sat = `${radar ? 'SAR' : 'OPT'}-${String(1 + (i * 7) % 15).padStart(2, '0')}`;
  const sub = new Date(Date.UTC(2026, 5, 15, 6, 0) + i * 11 * 3600e3 + (i % 7) * 1.3e6).toISOString().slice(0, 19) + 'Z';
  const t = (m: number) => plus(sub, m); const station = stationsList[i % 3]; const approver = approvers[i % 3];
  const inProgress = i === 60;
  const patch: Spec['patch'] = (s, c) => {
    s.approval.people = [{ name: approver, role: 'Mission supervisor', action: 'Approved plan v1', at: t(58) }];
    if (i === 5) { s.priority.sources = [src.rule('Priority policy: emergency SLA preempts standard', 'PRI-07 v3', 'v3')]; lowerConf(s.priority, 'track', 'Medium', 'Reliable on priority negotiation: 47 of 50 test cases passed; overridden 6% of the time this month.'); }
    if (i === 12) {
      s.intake.summary = `The request was accepted after a compliance review: screening returned AMBER over ${c.area} and a compliance officer cleared it.`; s.intake.decision = 'Accepted after compliance review';
      s.intake.people = [{ name: 'Sofia Greco', role: 'Compliance officer', action: 'Cleared the request', at: t(40) }]; s.intake.issues = ['Export-control screening returned AMBER; cleared by a person.'];
      s.intake.sources[1] = src.verdict('Export-control screening: AMBER, cleared by compliance officer', 'EXP-12 v5', 'Export Control Screening service', c.t(3));
      lowerConf(s.intake, 'clarity', 'Low', 'Export-control screening returned AMBER.');
    }
    if (i === 31) {
      s.plan.summary = `${c.sensor} acquisition planned on ${c.sat}; the plan was marginal because the battery margin was under 5%, so a person reviewed it.`; s.plan.issues = ['Plan feasibility was marginal: battery margin under 5%.'];
      lowerConf(s.plan, 'clarity', 'Low', 'The plan was marginal: battery margin under 5%.');
    }
    if (i === 47) {
      s.delivery.sources[1] = src.sor('Delivery receipt requested from GeoFactory', `DEL-${c.id}`, 'GeoFactory', plus(c.acq, 120), ['unconfirmed']);
      s.delivery.issues = ['Delivery receipt not confirmed by the system; the account manager confirmed delivery with the customer.'];
      s.delivery.people = [{ name: 'Account manager', role: 'Account manager', action: 'Confirmed receipt with the customer', at: t(300) }];
      lowerConf(s.delivery, 'evidence', 'Low', 'Delivery receipt not confirmed by the system.');
    }
  };
  return {
    id, title: `${product}, ${area.split(',')[0]}`, cust: customerIds[i % customerIds.length], sla: slaList[i % 4], area, product, sensor, sat, station, sub, due: 480 + (i % 5) * 240,
    cur: inProgress ? 2 : 6, curStatus: inProgress ? 'in_progress' : 'done', status: inProgress ? 'ready' : 'delivered',
    outcome: inProgress ? 'Request is in the backlog; the Planning agent is selecting an acquisition window.' : `${product} delivered to the customer within the contract delivery time.`,
    waiting: inProgress ? ['agent', 'Planning agent'] : ['none', 'Nothing'], risk: inProgress ? 'on_track' : 'met',
    plans: inProgress ? [] : [['v1', 32, 'Only plan', `${sensor} pass on ${sat} at ${hhmm(t(160))}.`]],
    decisions: inProgress ? [] : [{ stage: 'approval', who: approver, role: 'Mission supervisor', at: t(58), planVersion: 'v1', decision: 'approved', before: 'No approved plan', after: `${sensor} pass on ${sat}`, comment: '' }],
    patch,
  };
}
const allSpecs: Spec[] = [...specs, ...Array.from({ length: 61 }, (_, i) => routine(i))];

export function buildDoe() {
  const requests: Req[] = []; const stages: Stage[] = []; const decisions: Decision[] = []; const plans: PlanVersion[] = []; const impacts: Impact[] = [];
  for (const sp of allSpecs) {
    const t = (m: number) => plus(sp.sub, m);
    const acq = t(sp.id === 'AR-1842' ? 152 : sp.id === 'AR-1739' ? 460 : 160);
    const c: Ctx = { sub: sp.sub, acq, sat: sp.sat, station: sp.station, sensor: sp.sensor, cust: name(sp.cust), area: sp.area, id: sp.id, t };
    const s = Object.fromEntries(STAGES.map(([k]) => [k, base(c, k)])) as Record<StageKey, Stage>;
    sp.patch?.(s, c);
    const windows: Record<StageKey, [number, number]> = { intake: [0, 6], priority: [6, 14], plan: [14, 40], approval: [40, 60], downlink: [170, 255], delivery: [255, 285] };
    STAGES.forEach(([k], i) => {
      const st = s[k];
      if (i < sp.cur) { if (st.status !== 'skipped') st.status = 'done'; st.start = t(windows[k][0]); st.end = t(windows[k][1]); }
      else if (i === sp.cur) {
        st.status = sp.curStatus; st.start = t(windows[k][0]); st.end = '';
        if (sp.curStatus === 'in_progress') {
          const text: Partial<Record<StageKey, string>> = { priority: 'The Priority agent is negotiating the slot against the open backlog.', plan: 'The Planning agent is selecting an acquisition window.', downlink: `Acquisition is done on ${sp.sat}; reception and processing are in progress via ${sp.station}.`, delivery: 'The Delivery agent is running the quality check.' };
          st.summary = text[k] ?? st.summary; st.decision = 'In progress'; st.reason = 'The decision will be recorded when the stage completes.'; st.sources = []; st.actions = st.actions.slice(0, 1); st.issues = [];
        }
      }
      else { st.status = 'not_started'; st.start = ''; st.end = ''; st.summary = k === 'approval' ? 'Waiting for the planning cycle.' : 'Waiting for the planning cycle.'; st.decision = ''; st.reason = ''; st.actions = []; st.sources = []; st.issues = []; st.people = []; }
    });
    if (sp.cur === 6) { s.delivery.end = plus(sp.sub, sp.due - 25); }
    STAGES.forEach(([k]) => { if (s[k].status === 'not_started') s[k].confidence = 'High'; stages.push(s[k]); });
    const active = STAGES.map(([k]) => s[k]).filter(x => x.status !== 'not_started' && x.status !== 'skipped');
    const confidence = lowest(...active.map(x => x.confidence));
    const compliance = sp.id === 'AR-1843' || sp.id === 'AR-1846';
    requests.push({
      requestId: sp.id, title: sp.title, customerId: sp.cust, customer: c.cust, sla: sp.sla, area: sp.area, product: sp.product, sensor: sp.sensor, submittedAt: sp.sub, deadline: plus(sp.sub, sp.due),
      status: sp.status, stage: STAGES[Math.min(sp.cur, 5)][0], outcome: sp.outcome, confidence, slaRisk: sp.risk ?? 'on_track', waitingKind: sp.waiting[0], waitingFor: sp.waiting[1], compliance,
      traceUrl: 'https://ai.azure.com/',
    });
    for (const d of sp.decisions ?? []) decisions.push({ ...d, requestId: sp.id, who: d.who || '', at: d.at || t(60) });
    for (const [version, m, summary, changes] of sp.plans) plans.push({ requestId: sp.id, version, at: t(m), summary, changes });
    for (const [otherId, otherCustomer, kind, text] of sp.impacts ?? []) impacts.push({ requestId: sp.id, otherId, otherCustomer, kind, text });
  }
  return { requests, stages, decisions, plans, impacts };
}
