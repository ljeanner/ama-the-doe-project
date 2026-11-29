import { z } from 'zod';
import { attica, scenarioAt, FIRST_CONTACT, RETRY_CONTACT, contactTimestamp } from '../../scenarios/attica.js';
import stationData from '../../scenarios/stations.json' with { type: 'json' };
import constellation from '../../scenarios/constellation.json' with { type: 'json' };
import { generateConstellation, propagate } from '../../eo-operator-explorer/src/sim/orbits.js';

export { attica };

export const systemIds = ['portal', 'tasking', 'planner', 'control', 'ground', 'production', 'delivery', 'occ'] as const;
export type SystemId = typeof systemIds[number];
export const ids = {
  customer: attica.customerId, request: attica.requestId, opportunity: attica.first.opportunityId,
  mission: 'MP-20260714-042', command: 'CP-20260714-021', acquisition: 'ACQ-66291',
  raw: 'RAW-66291', job: 'JOB-8821', product: 'EO-2026-88291', delivery: 'DEL-44182',
} as const;
export const at = scenarioAt;
export const plus = (time: string, minutes: number) => new Date(Date.parse(time) + minutes * 60_000).toISOString();
export const minutes = (start: string, end: string) => (Date.parse(end) - Date.parse(start)) / 60_000;

export const intakeReviewSchema = z.object({
  completeness: z.literal(true), entitlement: z.literal(true), compliance: z.literal(true),
  rights: z.literal(true), sla: z.literal(true),
}).strict();
export const intakeReview = { completeness: true, entitlement: true, compliance: true, rights: true, sla: true } as const;
export const planningReviewSchema = z.object({
  orbit: z.literal(true), weather: z.literal(true), commitments: z.literal(true),
  ground: z.literal(true), processing: z.literal(true),
}).strict();
export const planningReviewChecks = { orbit: true, weather: true, commitments: true, ground: true, processing: true } as const;
export const clockSpeedSchema = z.union([z.literal(1), z.literal(10), z.literal(30), z.literal(60), z.literal(300), z.literal(600)]);
export const clockHorizon = at('14:00', 2);
const planningAssessmentSchema = z.object({
  opportunityId: z.string(), planVersion: z.number().int().positive(), requestVersion: z.number().int().positive(),
  disposition: z.enum(['retain', 'exclude']), passId: z.string().nullable(), checks: planningReviewSchema,
  note: z.string().trim().min(5).max(500), deadlineAcknowledged: z.boolean(),
  reviewedAt: z.string().datetime(), actor: z.literal('Mission Planner'),
}).strict();
const phaseSchema = z.enum(['draft', 'submitted', 'needs-info', 'rejected', 'validated', 'evaluated', 'planned', 'plan-approved', 'commands-validated', 'commands-approved', 'released', 'uplinked', 'acquired', 'received', 'queued', 'processed', 'quality-held', 'quality-approved', 'published', 'delivered']);
export type OperationPhase = z.infer<typeof phaseSchema>;
export const phaseLabels: Record<OperationPhase, string> = {
  draft: 'Draft', submitted: 'Awaiting validation', 'needs-info': 'Information requested', rejected: 'Rejected',
  validated: 'Ready for planning', evaluated: 'Planning in progress', planned: 'Awaiting plan approval',
  'plan-approved': 'Plan approved', 'commands-validated': 'Checks completed', 'commands-approved': 'Command plan approved',
  released: 'Released for execution', uplinked: 'Upload acknowledged', acquired: 'Imagery onboard', received: 'Raw data received', queued: 'Queued for processing',
  processed: 'Awaiting quality review', 'quality-held': 'Quality hold', 'quality-approved': 'Quality approved',
  published: 'Published', delivered: 'Delivered',
};
export const requestSchema = z.object({
  id: z.literal(ids.request), customerId: z.literal(ids.customer), title: z.string().trim().min(3).max(120),
  product: z.literal('Optical fire-impact map'), sensor: z.literal('optical'),
  deadline: z.string().datetime().refine(value => Date.parse(value) > Date.parse(attica.start) && Date.parse(value) <= Date.parse(at('23:59')), 'Deadline must be on 14 Jul 2026 after 14:00 UTC.'),
  maxCloudPct: z.number().int().min(0).max(20), maxResolutionM: z.number().positive().max(10),
  minCoveragePct: z.number().min(95).max(100), priority: z.enum(['emergency', 'standard']),
  purpose: z.string().trim().min(3).max(500), submittedAt: z.string().datetime().nullable(),
}).strict();
export type AcquisitionRequest = z.infer<typeof requestSchema>;
export interface Satellite {
  id: string; sensor: 'SAR' | 'OPTICAL'; status: 'Nominal' | 'Degraded' | 'Maintenance';
  batteryPct: number; freeStorageGb: number; resolutionM: number; lat: number; lng: number;
}
export interface Opportunity {
  id: string; satelliteId: string; start: string; end: string; cloudPct: number; coveragePct: number;
  offNadirDeg: number; volumeGb: number; batteryCostPct: number; conflictRequestId: string | null;
  weatherIssuedAt: string; weatherValidUntil: string;
}
export interface GroundPass {
  id: string; stationId: string; satelliteId: string; start: string; end: string; rateMbps: number;
  reservedGb: number; conflictRequestId: string | null; antennaId: string;
}
export interface BackgroundOrder {
  id: string; customerId: string; title: string; area: string; product: string; classification: 'Commercial' | 'Restricted';
  priority: 'Standard' | 'High'; status: 'Awaiting validation' | 'Ready for planning' | 'Scheduled' | 'Received' | 'Queued' | 'Quality hold' | 'Ready to publish' | 'Delivered'; deadline: string; submittedAt: string;
  satelliteId: string | null; acquisitionAt: string | null; passId: string | null; stationId: string | null; antennaId: string;
  rawId: string | null; jobId: string | null; productId: string | null; deliveryId: string | null; deliveredAt: string | null;
  processingStart: string | null; processingDurationMin: number; volumeGb: number; note: string;
}
const auditSchema = z.object({
  id: z.string(), requestId: z.literal(ids.request), system: z.enum(systemIds), action: z.string(),
  actor: z.string(), attempt: z.union([z.literal(1), z.literal(2)]), startedAt: z.string().datetime(), at: z.string().datetime(), detail: z.string(),
}).strict();
const completedAttemptSchema = z.object({
  attempt: z.literal(1), planVersion: z.number().int().positive(), opportunityId: z.string(),
  passId: z.string(), qualityNote: z.string().min(5), status: z.literal('Unsuitable'),
}).strict();
export const operationsSchema = z.object({
  schemaVersion: z.literal(3), revision: z.number().int().positive(), planVersion: z.number().int().positive(),
  scenarioId: z.literal(attica.id), clock: z.string().datetime(), phase: phaseSchema,
  attempt: z.union([z.literal(1), z.literal(2)]), completedAttempts: z.array(completedAttemptSchema).max(1),
  requestVersion: z.number().int().positive(),
  intake: z.object({ requestVersion: z.number().int().positive(), reviewedAt: z.string().datetime(), actor: z.string(), checks: intakeReviewSchema }).strict().nullable(),
  request: requestSchema, selectedOpportunityId: z.string().nullable(), bookedPassId: z.string().nullable(),
  bookingPlanVersion: z.number().int().positive().nullable(), movedAgricultureBooking: z.boolean(),
  outages: z.array(z.string()), priorityRaised: z.boolean(), qualityNote: z.string(),
  approvedPlanVersion: z.number().int().positive().nullable(), commandCheckVersion: z.number().int().positive().nullable(),
  commandApprovalVersion: z.number().int().positive().nullable(), releasedVersion: z.number().int().positive().nullable(),
  audit: z.array(auditSchema),
  planningAssessments: z.array(planningAssessmentSchema).default([]),
  clockControl: z.object({ running: z.boolean(), speed: clockSpeedSchema, anchoredAt: z.string().datetime().nullable() }).strict().default({ running: false, speed: 1, anchoredAt: null }),
}).strict();
export type OperationsState = z.infer<typeof operationsSchema>;
export type Audit = z.infer<typeof auditSchema>;
export const actionInput = z.discriminatedUnion('action', [
  z.object({ action: z.literal('reset'), revision: z.number().int().positive() }).strict(),
  z.object({ action: z.literal('set-clock'), revision: z.number().int().positive(), running: z.boolean(), speed: clockSpeedSchema }).strict(),
  z.object({ action: z.literal('prepare-mission'), revision: z.number().int().positive(), opportunityId: z.string().max(40), passId: z.string().max(40), planVersion: z.number().int().positive(), reviewed: z.literal(true), deadlineAcknowledged: z.boolean() }).strict(),
  z.object({ action: z.literal('authorize-mission'), revision: z.number().int().positive(), planVersion: z.number().int().positive(), confirmed: z.literal(true) }).strict(),
  z.object({ action: z.enum(['run-processing', 'deliver-product']), revision: z.number().int().positive() }).strict(),
  z.object({ action: z.literal('edit-request'), revision: z.number().int().positive(), request: requestSchema.omit({ id: true, customerId: true, submittedAt: true, product: true, sensor: true }) }).strict(),
  z.object({ action: z.enum(['submit', 'resubmit', 'evaluate', 'approve-plan', 'validate-commands', 'approve-commands', 'uplink', 'acquire', 'receive', 'enqueue', 'prioritize', 'process', 'approve-quality', 'publish', 'deliver']), revision: z.number().int().positive() }).strict(),
  z.object({ action: z.literal('accept'), revision: z.number().int().positive(), reviewed: z.literal(true), checks: intakeReviewSchema }).strict(),
  z.object({ action: z.literal('release'), revision: z.number().int().positive(), confirmed: z.literal(true) }).strict(),
  z.object({ action: z.enum(['request-info', 'reject', 'hold-quality', 'replan', 'move-booking', 'escalate']), revision: z.number().int().positive(), note: z.string().trim().min(5).max(500) }).strict(),
  z.object({ action: z.literal('select'), revision: z.number().int().positive(), opportunityId: z.string().max(40), planVersion: z.number().int().positive() }).strict(),
  z.object({
    action: z.literal('review-option'), revision: z.number().int().positive(),
    opportunityId: z.string().max(40), planVersion: z.number().int().positive(),
    disposition: z.enum(['retain', 'exclude']), passId: z.string().max(40).nullable(),
    checks: planningReviewSchema, note: z.string().trim().min(5).max(500), deadlineAcknowledged: z.boolean(),
  }).strict(),
  z.object({ action: z.enum(['book-pass', 'attach-reservation']), revision: z.number().int().positive(), passId: z.string().max(40), planVersion: z.number().int().positive() }).strict(),
  z.object({ action: z.literal('outage'), revision: z.number().int().positive(), stationId: z.string().max(40), enabled: z.boolean() }).strict(),
]);
export type Action = z.infer<typeof actionInput>;
export class DomainError extends Error {
  constructor(message: string, public status = 409) { super(message); }
}
export const customers = [
  { id: ids.customer, name: 'Greek Civil Protection', tier: 'Emergency response', country: 'Greece' },
  { id: 'CUST-AGRICO', name: 'AgriCo Europe', tier: 'Standard', country: 'Italy' },
  { id: 'CUST-DEFENCE', name: 'Defence Operations', tier: 'Priority', country: 'Italy' },
  { id: 'CUST-ATLAS', name: 'Atlas Mapping', tier: 'Standard', country: 'France' },
  { id: 'CUST-MARITIME', name: 'Mediterranean Maritime', tier: 'Priority', country: 'Italy' },
  { id: 'CUST-CIVIL-IT', name: 'Italian Civil Protection', tier: 'Emergency response', country: 'Italy' },
  { id: 'CUST-WATER', name: 'Iberian Water Authority', tier: 'Priority', country: 'Spain' },
  { id: 'CUST-ENV', name: 'European Habitat Observatory', tier: 'Standard', country: 'France' },
];
export function satellitesAt(clock: string): Satellite[] {
  const seconds = (Date.parse(clock) - Date.parse(at('00:00'))) / 1000;
  return generateConstellation({ ...constellation, sensorPattern: ['radar', 'optical'] }).map((sat, index) => {
  const n = index + 1, position = propagate(sat, seconds);
  return {
    id: sat.id, sensor: sat.sensor === 'radar' ? 'SAR' : 'OPTICAL',
    status: n === 30 ? 'Maintenance' : [10, 29].includes(n) ? 'Degraded' : 'Nominal',
    batteryPct: n === 21 ? 87 : 72 + n % 23, freeStorageGb: n === 21 ? 61 : 30 + n * 2,
    resolutionM: sat.sensor === 'radar' ? 3 : 0.5,
    lat: position.lat, lng: position.lng,
  };
  });
}
export const satellites = satellitesAt(attica.start);
export const opportunities: Opportunity[] = [
  { id: 'OPP-7709', satelliteId: 'SAR-01', start: at('14:10'), end: at('14:10:38'), cloudPct: 0, coveragePct: 99, offNadirDeg: 18, volumeGb: attica.volumeGb, batteryCostPct: 7, conflictRequestId: null },
  { id: 'OPP-7710', satelliteId: 'OPT-01', start: at('14:11'), end: at('14:11:38'), cloudPct: 9, coveragePct: 99, offNadirDeg: 20, volumeGb: attica.volumeGb, batteryCostPct: 7, conflictRequestId: 'AR-1739' },
  { id: 'OPP-7711', satelliteId: 'OPT-03', start: at('14:14'), end: at('14:14:38'), cloudPct: 78, coveragePct: 98, offNadirDeg: 25, volumeGb: attica.volumeGb, batteryCostPct: 8, conflictRequestId: null },
  ...[attica.first, attica.retry].map(reference => ({
    id: reference.opportunityId, satelliteId: reference.satelliteId, start: reference.acquisitionAt,
    end: plus(reference.acquisitionAt, attica.collectionSeconds / 60), cloudPct: reference.cloudForecastPct,
    coveragePct: attica.plannedCoveragePct, offNadirDeg: attica.offNadirDeg, volumeGb: attica.volumeGb, batteryCostPct: 7, conflictRequestId: null,
  })),
].map(item => ({ ...item, weatherIssuedAt: at('13:50'), weatherValidUntil: at('13:00', 1) }));
export const stations = stationData.filter(station => station.type === 'station').map(station => ({
  id: station.id, name: station.country === 'Norway' ? 'Svalbard' : station.country,
  location: station.name, lat: station.lat, lng: station.lng, antenna: 'ANT-01', antennas: station.antennas,
}));
export const passes: GroundPass[] = [
  ...[FIRST_CONTACT, RETRY_CONTACT].map((contact, index) => ({
    id: index === 0 ? 'GP-99182' : 'GP-99186', stationId: attica.stationId,
    satelliteId: index === 0 ? attica.first.satelliteId : attica.retry.satelliteId,
    start: contactTimestamp(contact.start), end: contactTimestamp(contact.end),
    rateMbps: attica.rateMbps, reservedGb: 0, conflictRequestId: null, antennaId: 'ANT-01',
  })),
  { id: 'GP-AGR-1', stationId: 'gs-spain', satelliteId: 'OPT-05', start: at('15:31'), end: at('15:40'), rateMbps: 400, reservedGb: 0, conflictRequestId: null, antennaId: 'ANT-01' },
  { id: 'GP-AGR-2', stationId: 'gs-spain', satelliteId: 'OPT-05', start: at('16:40'), end: at('16:50'), rateMbps: 400, reservedGb: 0, conflictRequestId: null, antennaId: 'ANT-01' },
];
function referenceOrder(input: Pick<BackgroundOrder, 'id' | 'customerId' | 'title' | 'area' | 'product' | 'status' | 'submittedAt' | 'deadline' | 'note'> & Partial<Pick<BackgroundOrder, 'priority' | 'satelliteId' | 'acquisitionAt' | 'stationId' | 'antennaId' | 'processingStart' | 'processingDurationMin' | 'deliveredAt' | 'volumeGb'>>): BackgroundOrder {
  const acquired = ['Received', 'Queued', 'Quality hold', 'Ready to publish', 'Delivered'].includes(input.status);
  const processed = ['Quality hold', 'Ready to publish', 'Delivered'].includes(input.status);
  return {
    priority: 'Standard', satelliteId: null, acquisitionAt: null, stationId: null, antennaId: 'ANT-01',
    processingStart: null, processingDurationMin: 13, deliveredAt: null, volumeGb: 6,
    ...input, classification: input.customerId === 'CUST-DEFENCE' ? 'Restricted' : 'Commercial',
    passId: input.acquisitionAt ? `GP-BG-${input.id.slice(3)}` : null,
    rawId: acquired ? `RAW-${input.id}` : null, jobId: input.processingStart ? `JOB-${input.id}` : null,
    productId: processed ? `EO-2026-${input.id.slice(3)}` : null,
    deliveryId: input.deliveredAt ? `DEL-${input.id}` : null,
  };
}
export const backgroundOrders: BackgroundOrder[] = [
  { ...referenceOrder({ id: 'AR-1732', customerId: 'CUST-AGRICO', title: 'Crop condition assessment', area: 'Po Valley, Italy', product: 'Crop condition map', status: 'Scheduled', deadline: at('01:00', 1), submittedAt: at('13:15'), satelliteId: 'OPT-05', acquisitionAt: at('15:05'), stationId: 'gs-spain', note: 'Existing standard contract; rescheduling requires an explicit reason.' }), passId: 'GP-AGR-1' },
  referenceOrder({ id: 'AR-1739', customerId: 'CUST-DEFENCE', title: 'Priority area collection', area: 'Eastern Mediterranean', product: 'Optical imagery', priority: 'High', status: 'Scheduled', deadline: at('23:30'), submittedAt: at('13:20'), satelliteId: 'OPT-01', acquisitionAt: at('14:11'), stationId: attica.stationId, antennaId: 'ANT-02', note: 'Protected OPT-01 commitment overlaps the early Attica opportunity; no automatic cancellation.' }),
  ...[
    ['AR-1811', 'CUST-ATLAS', 'Urban change analysis', 'Lyon, France', 'OPT-06', '13:00', '20:30'],
    ['AR-1815', 'CUST-MARITIME', 'Coastal monitoring', 'Sicily, Italy', 'SAR-02', '13:05', '21:00'],
    ['AR-1821', 'CUST-AGRICO', 'Irrigation assessment', 'Andalusia, Spain', 'OPT-07', '13:10', '22:00'],
    ['AR-1826', ids.customer, 'Civil protection reference mosaic', 'Attica, Greece', 'OPT-08', '12:10', '13:10'],
    ['AR-1830', 'CUST-ATLAS', 'Infrastructure survey', 'Marseille, France', 'OPT-09', '12:25', '13:25'],
  ].map((row, i): BackgroundOrder => ({
    id: row[0], customerId: row[1], title: row[2], area: row[3], product: i === 3 ? 'Optical reference mosaic' : 'Analysis-ready imagery',
    classification: 'Commercial', priority: 'Standard', status: i >= 3 ? 'Delivered' : 'Queued',
    deadline: at(row[6]), submittedAt: plus(at(row[5]), -60), satelliteId: row[4], acquisitionAt: at(row[5]),
    passId: `GP-BG-${row[0].slice(3)}`, rawId: `RAW-${row[0]}`, jobId: `JOB-${row[0]}`,
    productId: i >= 3 ? `EO-2026-${row[0].slice(3)}` : null, deliveryId: i >= 3 ? `DEL-${row[0]}` : null, deliveredAt: i >= 3 ? at(row[6]) : null,
    stationId: i === 1 ? 'gs-spain' : i === 2 ? 'gs-kenya' : attica.stationId, antennaId: 'ANT-01',
    processingStart: i >= 3 ? plus(at(row[5]), 25) : plus(at('14:23'), i * 5), processingDurationMin: i >= 3 ? 13 : 5,
    volumeGb: 6, note: i >= 3 ? 'Completed reference delivery before the incident.' : 'Existing batch ahead of Attica; reserved work is not preempted.',
  })),
  referenceOrder({ id: 'AR-1843', customerId: 'CUST-CIVIL-IT', title: 'Flood extent update', area: 'Emilia-Romagna, Italy', product: 'SAR flood extent map', priority: 'High', status: 'Awaiting validation', submittedAt: at('13:56'), deadline: at('17:00'), note: 'Emergency intake; entitlement and operational use still require review.' }),
  referenceOrder({ id: 'AR-1844', customerId: 'CUST-AGRICO', title: 'Harvest readiness survey', area: 'Tuscany, Italy', product: 'Crop maturity map', status: 'Awaiting validation', submittedAt: at('13:48'), deadline: at('18:00', 1), note: 'Standard agriculture request; no spacecraft assigned.' }),
  referenceOrder({ id: 'AR-1845', customerId: 'CUST-WATER', title: 'Reservoir shoreline update', area: 'Extremadura, Spain', product: 'Water surface map', priority: 'High', status: 'Awaiting validation', submittedAt: at('13:52'), deadline: at('20:00'), note: 'Required product resolution needs intake confirmation.' }),
  referenceOrder({ id: 'AR-1846', customerId: 'CUST-MARITIME', title: 'Port access monitoring', area: 'Genoa, Italy', product: 'SAR port activity image', status: 'Awaiting validation', submittedAt: at('13:54'), deadline: at('10:00', 1), note: 'Customer request received; no downlink allocation yet.' }),
  referenceOrder({ id: 'AR-1847', customerId: 'CUST-ENV', title: 'Wetland seasonal survey', area: 'Camargue, France', product: 'Habitat reference mosaic', status: 'Awaiting validation', submittedAt: at('13:59'), deadline: at('17:00', 1), note: 'Standard environmental monitoring contract.' }),
  referenceOrder({ id: 'AR-1834', customerId: 'CUST-ATLAS', title: 'Urban expansion survey', area: 'Naples, Italy', product: 'Optical change map', status: 'Ready for planning', submittedAt: at('13:10'), deadline: at('09:00', 1), note: 'Intake accepted; planner must compare optical windows and weather.' }),
  referenceOrder({ id: 'AR-1835', customerId: ids.customer, title: 'Coastal erosion assessment', area: 'Peloponnese, Greece', product: 'Optical shoreline map', status: 'Ready for planning', submittedAt: at('13:25'), deadline: at('16:00', 1), note: 'No assignment; this request does not reserve the Attica spacecraft.' }),
  referenceOrder({ id: 'AR-1836', customerId: 'CUST-WATER', title: 'Drought impact assessment', area: 'Alentejo, Portugal', product: 'Vegetation stress map', priority: 'High', status: 'Ready for planning', submittedAt: at('13:35'), deadline: at('22:00'), note: 'Priority customer; cloud forecast and processing capacity need manual review.' }),
  referenceOrder({ id: 'AR-1837', customerId: 'CUST-CIVIL-IT', title: 'River flood follow-up', area: 'Veneto, Italy', product: 'SAR flood extent map', priority: 'High', status: 'Scheduled', submittedAt: at('12:40'), deadline: at('18:00'), satelliteId: 'SAR-03', acquisitionAt: at('14:20'), stationId: 'gs-kenya', note: 'Existing emergency acquisition and prior-day ground capacity are protected.' }),
  referenceOrder({ id: 'AR-1838', customerId: 'CUST-MARITIME', title: 'Shipping corridor survey', area: 'Adriatic Sea', product: 'SAR maritime image', priority: 'High', status: 'Scheduled', submittedAt: at('12:50'), deadline: at('20:00'), satelliteId: 'SAR-04', acquisitionAt: at('14:35'), stationId: attica.stationId, note: 'Partner contact already allocated; first-come reservation retained.' }),
  referenceOrder({ id: 'AR-1840', customerId: 'CUST-ATLAS', title: 'Roadworks progress survey', area: 'Turin, Italy', product: 'Optical infrastructure image', status: 'Scheduled', submittedAt: at('13:00'), deadline: at('12:00', 1), satelliteId: 'OPT-10', acquisitionAt: at('15:10'), stationId: attica.stationId, note: 'Standard SLA still occupies committed satellite and station capacity.' }),
  referenceOrder({ id: 'AR-1841', customerId: 'CUST-AGRICO', title: 'Vineyard water stress', area: 'Languedoc, France', product: 'Crop condition map', status: 'Scheduled', submittedAt: at('13:05'), deadline: at('14:00', 1), satelliteId: 'OPT-11', acquisitionAt: at('15:25'), stationId: 'gs-kenya', note: 'Pre-existing contact; no value-based reallocation in the manual baseline.' }),
  referenceOrder({ id: 'AR-1801', customerId: 'CUST-ENV', title: 'Coastal habitat mosaic', area: 'Sardinia, Italy', product: 'Optical habitat mosaic', status: 'Queued', submittedAt: at('11:40'), deadline: at('19:00'), satelliteId: 'OPT-12', acquisitionAt: at('13:10'), stationId: attica.stationId, processingStart: at('13:52'), note: 'Processing already running at incident start; emergency work cannot preempt it.' }),
  referenceOrder({ id: 'AR-1804', customerId: 'CUST-MARITIME', title: 'Harbour approach survey', area: 'Valencia, Spain', product: 'SAR coastal image', status: 'Queued', submittedAt: at('11:50'), deadline: at('21:00'), satelliteId: 'SAR-05', acquisitionAt: at('13:15'), stationId: 'gs-spain', processingStart: at('14:51'), processingDurationMin: 15, note: 'Shared batch worker reserved after the Attica optical slot; separate SAR recipe.' }),
  referenceOrder({ id: 'AR-1808', customerId: 'CUST-AGRICO', title: 'Orchard condition survey', area: 'Murcia, Spain', product: 'Orchard health map', status: 'Received', submittedAt: at('12:00'), deadline: at('11:00', 1), satelliteId: 'OPT-13', acquisitionAt: at('13:20'), stationId: 'gs-kenya', note: 'Raw image received; processing job has not yet been created.' }),
  referenceOrder({ id: 'AR-1798', customerId: 'CUST-AGRICO', title: 'Orchard cloud review', area: 'Apulia, Italy', product: 'Crop condition map', status: 'Quality hold', submittedAt: at('10:40'), deadline: at('18:00'), satelliteId: 'OPT-06', acquisitionAt: at('11:55'), stationId: attica.stationId, processingStart: at('12:18'), note: 'Measured cloud obstruction; analyst hold prevents publication.' }),
  referenceOrder({ id: 'AR-1799', customerId: 'CUST-ATLAS', title: 'Bridge corridor orthomosaic', area: 'Rhône Valley, France', product: 'Optical infrastructure mosaic', status: 'Ready to publish', submittedAt: at('11:00'), deadline: at('17:00'), satelliteId: 'OPT-07', acquisitionAt: at('12:30'), stationId: 'gs-kenya', processingStart: at('13:10'), note: 'Quality approved; publication and customer notification remain pending.' }),
];
passes.push(...backgroundOrders.flatMap(order => order.passId?.startsWith('GP-BG-') && order.stationId && order.satelliteId && order.acquisitionAt ? [{
  id: order.passId, stationId: order.stationId, satelliteId: order.satelliteId, start: plus(order.acquisitionAt, 12),
  end: plus(order.acquisitionAt, 22), rateMbps: 400, reservedGb: 0, conflictRequestId: null, antennaId: order.antennaId,
}] : []));
export const groundReservations = passes.map(pass => ({
  passId: pass.id, satelliteId: pass.satelliteId, stationId: pass.stationId, start: pass.start, end: pass.end,
  antennaId: pass.antennaId,
  reservedAt: `${new Date(Date.parse(pass.start) - 86_400_000).toISOString().slice(0, 10)}T12:00:00.000Z`,
  operator: pass.stationId === attica.stationId ? 'Partner ground network' : 'Operator ground network', status: 'Confirmed' as const, policy: 'First come, first served',
}));
export const aoi = { ...attica.aoi, crs: 'EPSG:4326', coverageRequirementPct: 95 };
export const emergency = {
  id: 'ALERT-GR-0714', kind: 'Wildfire', detectedAt: attica.start, title: attica.title,
  conditions: { windSpeedKph: 28, windFromDeg: 315, humidityPct: 24, temperatureC: 36, smokePct: 8 },
  perimeter: [[23.68, 38.06], [23.72, 38.10], [23.79, 38.12], [23.83, 38.08], [23.78, 38.03], [23.71, 38.02], [23.68, 38.06]] as [number, number][],
  baseline: { id: 'BASE-ATTICA-0710', acquiredAt: '2026-07-10T09:32:00.000Z', sensor: 'OPTICAL', product: 'Surface reflectance reference', coveragePct: 100 },
};
export const processingSteps = [
  { name: 'Ingest & checksum', minutes: 1 }, { name: 'Radiometric calibration', minutes: 2 },
  { name: 'Orthorectification', minutes: 3 }, { name: 'Cloud & smoke masking', minutes: 2 },
  { name: 'Pre/post-event change assessment', minutes: 3 }, { name: 'Product packaging', minutes: 2 },
];
export const processingMinutes = processingSteps.reduce((sum, step) => sum + step.minutes, 0);
export const processingResource = {
  id: 'PDGS-OPT-01', reservedUntil: at('14:23'),
  reservation: 'Existing production capacity allocation',
  backgroundDurationsMin: [5, 5, 5],
};
export const processingAvailableAt = plus(processingResource.reservedUntil, processingResource.backgroundDurationsMin.reduce((total, duration) => total + duration, 0));

export function initialOperations(revision = 1): OperationsState {
  return {
    schemaVersion: 3, revision, planVersion: revision, scenarioId: attica.id, clock: attica.start, phase: 'draft',
    attempt: 1, completedAttempts: [], requestVersion: 1, intake: null,
    request: {
      id: ids.request, customerId: ids.customer, title: attica.title, product: attica.product, sensor: 'optical',
      deadline: attica.deadline, maxCloudPct: 20, maxResolutionM: 10, minCoveragePct: 95, priority: 'emergency',
      purpose: 'Map areas affected by the wildfire to support civil protection assessment.', submittedAt: null,
    },
    selectedOpportunityId: null, bookedPassId: null, bookingPlanVersion: null, movedAgricultureBooking: false,
    outages: [], priorityRaised: false, qualityNote: '', approvedPlanVersion: null, commandCheckVersion: null,
    commandApprovalVersion: null, releasedVersion: null, audit: [], planningAssessments: [],
    clockControl: { running: false, speed: 1, anchoredAt: null },
  };
}
export function attemptIds(attempt: 1 | 2) {
  return attempt === 1 ? ids : {
    ...ids, acquisition: 'ACQ-66292', raw: 'RAW-66292', job: 'JOB-8822',
    product: 'EO-2026-88292', delivery: 'DEL-44183',
  };
}
export function qualityEvidence(opportunity: Opportunity | null) {
  if (!opportunity) return null;
  const source = opportunity.id === attica.first.opportunityId ? attica.first : attica.retry;
  return {
    measuredCloudPct: source.measuredCloudPct, measuredSmokePct: source.measuredSmokePct,
    usableCoveragePct: source.usableCoveragePct, processingStart: source.processingStart,
    reviewedAt: source.reviewedAt,
  };
}
export function intakeValidation(state: OperationsState) {
  const current = state.intake?.requestVersion === state.requestVersion;
  const complete = requestSchema.safeParse(state.request).success && Date.parse(state.request.deadline) > Date.parse(state.clock);
  const checks = [
    { id: 'completeness' as const, name: 'Request completeness', evidence: `${aoi.id} · optical product · resolution, cloud, coverage and UTC deadline supplied`, source: 'Customer request / AOI register', eligible: complete },
    { id: 'entitlement' as const, name: 'Customer entitlement', evidence: `${ids.customer} · CONTRACT-GR-EMERGENCY · emergency optical collection`, source: 'CRM reference / service contract · not connected', eligible: customers.some(customer => customer.id === state.request.customerId) },
    { id: 'compliance' as const, name: 'Permitted use & export review', evidence: `${state.request.purpose} Confirm authorized recipients and applicable dual-use restrictions.`, source: 'SharePoint procedure reference / compliance case CMP-1842 / operator review · not connected', eligible: true },
    { id: 'rights' as const, name: 'Licensing & distribution rights', evidence: 'Civil-protection use in Greece; redistribution only to authorized response agencies.', source: 'CRM contract LIC-GR-CIVPROT / SharePoint licensing guidance · not connected', eligible: true },
    { id: 'sla' as const, name: 'Service tier & requested deadline', evidence: `${state.request.priority} · requested delivery ${state.request.deadline}. Accepting intake does not confirm feasibility or guarantee delivery.`, source: 'CRM SLA-GR-EMERGENCY / tasking request · not connected', eligible: true },
  ];
  return {
    requestVersion: state.requestVersion, status: current ? 'Accepted for planning' : 'Operator review required',
    reviewedAt: current ? state.intake!.reviewedAt : null, actor: current ? state.intake!.actor : null,
    canAccept: state.phase === 'submitted' && checks.every(check => check.eligible),
    checks: checks.map(check => ({ ...check, status: current ? 'Reviewed by operator' : check.eligible ? 'Requires review' : 'Blocked' })),
  };
}
function planningSlots(state: OperationsState, opportunity?: Opportunity | null) {
  const retry = state.attempt === 2 || opportunity?.id === attica.retry.opportunityId;
  return retry
    ? { evaluate: at('15:02'), select: at('15:06'), approve: at('15:07'), validate: at('15:08'), commands: at('15:09'), book: at('15:09:30'), release: at('15:10') }
    : { evaluate: at('14:02'), select: at('14:04'), approve: at('14:05'), validate: at('14:06'), commands: at('14:07'), book: at('14:07:30'), release: at('14:08') };
}
export function archivedState(state: OperationsState, archived: OperationsState['completedAttempts'][number]): OperationsState {
  const audit = state.audit.filter(event => event.attempt === archived.attempt);
  return {
    ...state, attempt: archived.attempt, planVersion: archived.planVersion, completedAttempts: [],
    selectedOpportunityId: archived.opportunityId, bookedPassId: archived.passId,
    approvedPlanVersion: archived.planVersion, commandCheckVersion: archived.planVersion,
    commandApprovalVersion: archived.planVersion, releasedVersion: archived.planVersion, bookingPlanVersion: archived.planVersion,
    phase: 'quality-held', qualityNote: archived.qualityNote, audit, clock: audit.at(-1)!.at,
    clockControl: { ...state.clockControl, running: false, anchoredAt: null },
    planningAssessments: state.planningAssessments.filter(review => review.planVersion <= archived.planVersion),
    outages: [], priorityRaised: audit.some(event => event.action === 'Processing priority raised'),
  };
}
export interface PassOption extends GroundPass {
  eligible: boolean; reasons: string[]; downlinkStart: string; downlinkEnd: string; capacityGb: number;
  estimatedDeliveryAt: string; meetsDeadline: boolean; spareCapacityGb: number;
}
export function passOptions(state: OperationsState, opportunity: Opportunity): PassOption[] {
  return passes.filter(pass => pass.satelliteId === opportunity.satelliteId).map(pass => {
    const reasons: string[] = [];
    const capacityGb = minutes(pass.start, pass.end) * 60 * pass.rateMbps / 8000;
    const downlinkStart = plus(pass.start, pass.reservedGb * 8000 / pass.rateMbps / 60);
    const downlinkEnd = plus(downlinkStart, opportunity.volumeGb * 8000 / pass.rateMbps / 60);
    if (Date.parse(pass.start) <= Date.parse(opportunity.end)) reasons.push('Contact occurs before acquisition completes.');
    if (state.outages.includes(pass.stationId)) reasons.push('Station unavailable.');
    if (pass.conflictRequestId && !state.movedAgricultureBooking) reasons.push(`${pass.conflictRequestId} holds this antenna window.`);
    if (Date.parse(downlinkEnd) > Date.parse(pass.end)) reasons.push('Insufficient contact capacity.');
    const estimatedDeliveryAt = plus(downlinkEnd, 10 + processingMinutes + 5);
    return {
      ...pass, eligible: reasons.length === 0, reasons, downlinkStart, downlinkEnd, capacityGb,
      spareCapacityGb: capacityGb - pass.reservedGb - opportunity.volumeGb, estimatedDeliveryAt,
      meetsDeadline: Date.parse(estimatedDeliveryAt) <= Date.parse(state.request.deadline),
    };
  });
}
export interface EvaluatedOpportunity extends Opportunity {
  satellite: Satellite; eligible: boolean; reasons: string[]; passes: PassOption[]; estimate: PassOption | null;
}
export function uplinkWindow(opportunity: Opportunity) {
  const reference = opportunity.id === attica.retry.opportunityId ? attica.retry : attica.first;
  return { id: `TC-${opportunity.satelliteId}`, service: 'Fucino TT&C', start: reference.uploadStart, end: reference.uploadEnd };
}
function earliestRelease(state: OperationsState, opportunity: Opportunity) {
  const slots = planningSlots(state, opportunity);
  const samePlan = state.selectedOpportunityId === opportunity.id;
  let cursor = state.clock;
  const work = (start: string, duration: number) => { cursor = plus(new Date(Math.max(Date.parse(cursor), Date.parse(start))).toISOString(), duration); };
  if (!samePlan) work(slots.select, 1);
  if (!samePlan || state.approvedPlanVersion !== state.planVersion) work(slots.approve, 1);
  if (!samePlan || state.commandCheckVersion !== state.planVersion) work(slots.validate, 1);
  if (!samePlan || state.commandApprovalVersion !== state.planVersion) work(slots.commands, 0.5);
  if (!samePlan || !state.bookedPassId) work(slots.book, 0.5);
  work(slots.release, 0.5);
  return cursor;
}
export function evaluateOperations(state: OperationsState, overrides: { deadline?: string; stationOutage?: boolean } = {}): EvaluatedOpportunity[] {
  const whatIf = structuredClone(state);
  if (overrides.deadline) whatIf.request.deadline = overrides.deadline;
  if (overrides.stationOutage !== undefined) whatIf.outages = overrides.stationOutage ? [...new Set([...state.outages, attica.stationId])] : state.outages.filter(id => id !== attica.stationId);
  return opportunities.map(opportunity => {
    const satellite = satellitesAt(state.clock).find(item => item.id === opportunity.satelliteId)!;
    const reasons: string[] = [];
    if (state.completedAttempts.some(attempt => attempt.opportunityId === opportunity.id)) reasons.push('Acquisition already executed; its product was unsuitable. A new observation is required.');
    if (satellite.sensor !== 'OPTICAL') reasons.push('Requested product requires optical imagery; SAR is not a contractual substitute.');
    if (satellite.status !== 'Nominal') reasons.push('Spacecraft not nominal.');
    if (opportunity.cloudPct > whatIf.request.maxCloudPct) reasons.push(`Cloud cover ${opportunity.cloudPct}% exceeds ${whatIf.request.maxCloudPct}%.`);
    if (Date.parse(opportunity.weatherIssuedAt) > Date.parse(opportunity.start) || Date.parse(opportunity.weatherValidUntil) < Date.parse(opportunity.end)) reasons.push('Weather forecast does not cover acquisition.');
    if (opportunity.coveragePct < whatIf.request.minCoveragePct) reasons.push('AOI coverage below contractual threshold.');
    if (satellite.resolutionM > whatIf.request.maxResolutionM) reasons.push('Resolution below contractual requirement.');
    if (satellite.batteryPct - opportunity.batteryCostPct < 25) reasons.push('Battery reserve below 25%.');
    if (satellite.freeStorageGb < opportunity.volumeGb) reasons.push('Insufficient onboard storage.');
    if (opportunity.conflictRequestId) reasons.push(`Protected activity ${opportunity.conflictRequestId}; escalation required.`);
    if (!state.releasedVersion && Date.parse(opportunity.start) <= Date.parse(state.clock)) reasons.push('Acquisition window has passed.');
    if (!state.releasedVersion && Date.parse(earliestRelease(state, opportunity)) > Date.parse(uplinkWindow(opportunity).start)) reasons.push('Remaining approvals cannot finish before the TT&C upload window.');
    const ground = passOptions(whatIf, opportunity);
    const estimate = ground.filter(pass => pass.eligible).sort((a, b) => Date.parse(a.estimatedDeliveryAt) - Date.parse(b.estimatedDeliveryAt))[0] ?? null;
    if (!estimate) reasons.push('No compatible ground contact available.');
    return { ...opportunity, satellite, eligible: reasons.length === 0, reasons, passes: ground, estimate };
  });
}
export const selectedOpportunity = (state: OperationsState) => opportunities.find(item => item.id === state.selectedOpportunityId) ?? null;
export function currentPlanningAssessment(state: OperationsState, opportunityId: string) {
  return state.planningAssessments.find(review => review.opportunityId === opportunityId && review.planVersion === state.planVersion && review.requestVersion === state.requestVersion) ?? null;
}
export function planningDeliveryEstimate(state: OperationsState, opportunity: Opportunity, pass: PassOption) {
  const queueAvailableAt = opportunity.id === attica.retry.opportunityId ? attica.retry.processingStart : processingAvailableAt;
  const processingStart = new Date(Math.max(Date.parse(plus(pass.downlinkEnd, 10)), Date.parse(queueAvailableAt))).toISOString();
  const estimatedDeliveryAt = plus(processingStart, processingMinutes + 5);
  return { queueAvailableAt, processingStart, estimatedDeliveryAt, meetsDeadline: Date.parse(estimatedDeliveryAt) <= Date.parse(state.request.deadline) };
}
export const bookedPass = (state: OperationsState) => {
  const opportunity = selectedOpportunity(state);
  return opportunity ? passOptions(state, opportunity).find(pass => pass.id === state.bookedPassId) ?? null : null;
};
const has = (state: OperationsState, action: string) => state.audit.some(event => event.attempt === state.attempt && event.action === action);
export function qualityAcceptable(state: OperationsState) {
  const evidence = qualityEvidence(selectedOpportunity(state));
  return !!evidence && evidence.measuredCloudPct <= state.request.maxCloudPct && evidence.usableCoveragePct >= state.request.minCoveragePct;
}
export function commandSequence(state: OperationsState) {
  const opportunity = selectedOpportunity(state);
  if (!opportunity) return [];
  return [
    { name: 'Payload preparation', at: plus(opportunity.start, -2.35) },
    { name: 'Attitude slew', at: plus(opportunity.start, -1.8833333333) },
    { name: 'Optical payload ready', at: plus(opportunity.start, -0.1333333333) },
    { name: 'Start optical collection', at: opportunity.start },
    { name: 'Stop optical collection', at: opportunity.end },
    { name: 'Return to nominal attitude', at: plus(opportunity.end, 0.35) },
  ];
}
export function commandChecks(state: OperationsState) {
  const opportunity = selectedOpportunity(state);
  const satellite = satellites.find(item => item.id === opportunity?.satelliteId);
  const validationTime = state.audit.find(event => event.action === 'Command checks completed' && event.detail.includes(`v${state.planVersion}`))?.startedAt ?? state.clock;
  return [
    { name: 'Approved plan version', ok: state.approvedPlanVersion === state.planVersion, detail: `${ids.mission} · v${state.planVersion}`, source: 'Local state invariant' },
    { name: 'Instrument compatibility', ok: satellite?.sensor === 'OPTICAL', detail: 'Optical fire-impact mapping', source: 'Local capability check' },
    { name: 'Battery reserve', ok: !!satellite && !!opportunity && satellite.batteryPct - opportunity.batteryCostPct >= 25, detail: satellite && opportunity ? `${satellite.batteryPct - opportunity.batteryCostPct}% after acquisition · minimum 25%` : 'No activity selected', source: 'Local arithmetic check' },
    { name: 'Onboard storage', ok: !!satellite && !!opportunity && satellite.freeStorageGb >= opportunity.volumeGb, detail: satellite && opportunity ? `${opportunity.volumeGb} GB / ${satellite.freeStorageGb} GB free` : 'No activity selected', source: 'Local arithmetic check' },
    { name: 'Attitude / thermal / payload envelope', ok: !!opportunity, detail: 'Precomputed flight-dynamics clearance attached to this activity', source: 'Seeded engineering clearance; not a flight safety calculation' },
    { name: 'Command timing', ok: !!opportunity && Date.parse(validationTime) < Date.parse(plus(opportunity.start, -2.35)), detail: 'Validation before payload preparation; release timing checked separately', source: 'Local chronology check' },
  ];
}

export function transition(state: OperationsState, action: Action, wallTime = Date.now()): OperationsState {
  if (action.revision !== state.revision) throw new DomainError('The data has changed. Refresh before trying again.');
  if (action.action === 'reset') return initialOperations(state.revision + 1);
  if (['prepare-mission', 'authorize-mission', 'run-processing', 'deliver-product'].includes(action.action)) {
    let result = state;
    const step = (input: Action) => { result = transition(result, { ...input, revision: result.revision }, wallTime); };
    if (action.action === 'prepare-mission') {
      if (action.planVersion !== state.planVersion) throw new DomainError('Outdated plan version.');
      if (!['validated', 'evaluated'].includes(state.phase)) throw new DomainError('The request must be accepted before preparing a mission.');
      if (state.phase === 'validated') step({ action: 'evaluate', revision: result.revision });
      step({ action: 'review-option', revision: result.revision, planVersion: action.planVersion, opportunityId: action.opportunityId, passId: action.passId, disposition: 'retain', checks: planningReviewChecks, note: 'Planner reviewed the consolidated orbit, weather, commitment, ground contact and processing summary and explicitly selected this mission.', deadlineAcknowledged: action.deadlineAcknowledged });
      step({ action: 'select', revision: result.revision, planVersion: action.planVersion, opportunityId: action.opportunityId });
      step({ action: 'approve-plan', revision: result.revision });
    } else if (action.action === 'authorize-mission') {
      if (action.planVersion !== state.planVersion) throw new DomainError('Outdated plan version.');
      if (!state.bookedPassId) throw new DomainError('Attach a ground contact before authorizing execution.');
      if (!['plan-approved', 'commands-validated', 'commands-approved'].includes(state.phase)) throw new DomainError('An approved mission plan is required for authorization.');
      if (result.phase === 'plan-approved') step({ action: 'validate-commands', revision: result.revision });
      if (result.phase === 'commands-validated') step({ action: 'approve-commands', revision: result.revision });
      step({ action: 'release', revision: result.revision, confirmed: action.confirmed });
    } else if (action.action === 'run-processing') {
      if (!['received', 'queued'].includes(state.phase)) throw new DomainError('Received imagery is required for processing.');
      if (result.phase === 'received') step({ action: 'enqueue', revision: result.revision });
      if (!result.priorityRaised) step({ action: 'prioritize', revision: result.revision });
      step({ action: 'process', revision: result.revision });
    } else if (action.action === 'deliver-product') {
      if (!['quality-approved', 'published'].includes(state.phase)) throw new DomainError('Approved product quality is required for delivery.');
      if (result.phase === 'quality-approved') step({ action: 'publish', revision: result.revision });
      step({ action: 'deliver', revision: result.revision });
    }
    return result;
  }
  const next = structuredClone(state);
  const refs = attemptIds(state.attempt);
  const slots = planningSlots(state, selectedOpportunity(state));
  const requirePhase = (...phases: OperationPhase[]) => {
    if (!phases.includes(state.phase)) throw new DomainError(`Action unavailable while request is ${phaseLabels[state.phase].toLowerCase()}.`);
  };
  const record = (system: SystemId, label: string, targetStart: string, duration: number, detail: string, actor: string) => {
    const start = new Date(Math.max(Date.parse(state.clock), Date.parse(targetStart))).toISOString();
    const end = plus(start, duration);
    next.clock = end;
    next.audit.push({ id: `EVT-${String(next.revision + 1).padStart(4, '0')}`, requestId: ids.request, attempt: next.attempt, system, action: label, actor, startedAt: start, at: end, detail });
  };
  const invalidate = () => {
    next.planVersion++;
    next.selectedOpportunityId = null; next.bookedPassId = null; next.bookingPlanVersion = null;
    next.approvedPlanVersion = null; next.commandCheckVersion = null; next.commandApprovalVersion = null; next.releasedVersion = null;
    if (!['draft', 'submitted', 'needs-info', 'rejected'].includes(state.phase)) next.phase = 'validated';
  };
  switch (action.action) {
    case 'set-clock':
      if (action.running && !state.request.submittedAt) throw new DomainError('The operational clock starts when the customer sends the request. Submit the request first.');
      if (action.running && Date.parse(state.clock) >= Date.parse(clockHorizon)) throw new DomainError('The 48-hour scenario horizon has been reached. Reset the scenario to start again.');
      record('occ', action.running === state.clockControl.running ? 'Clock speed changed' : action.running ? 'Operational clock started' : 'Operational clock paused', state.clock, 0, `${action.speed}× · time progression only; no commands are authorized or executed by clock playback.`, 'Scenario Operator');
      next.clockControl = { running: action.running, speed: action.speed, anchoredAt: action.running ? new Date(wallTime).toISOString() : null };
      break;
    case 'edit-request': {
      if (state.releasedVersion) throw new DomainError('Released activity is locked. Mission control must handle operational recovery.');
      if (state.completedAttempts.length) throw new DomainError('The original request is locked after acquisition. A replacement observation preserves its original contract and deadline.');
      requirePhase('draft', 'submitted', 'needs-info', 'validated', 'evaluated', 'planned', 'plan-approved', 'commands-validated', 'commands-approved');
      next.request = { ...state.request, ...action.request };
      invalidate();
      next.requestVersion++; next.intake = null;
      if (!['draft', 'needs-info'].includes(state.phase)) next.phase = 'submitted';
      record('tasking', 'Request amended', state.clock, 1, 'Constraints updated; all previous selections, bookings and approvals invalidated.', 'Tasking Operator');
      break;
    }
    case 'submit':
      requirePhase('draft');
      record('portal', 'Request submitted', attica.start, 0, `${ids.request} · optical fire-impact map · deadline ${next.request.deadline}`, attica.customer);
      next.request.submittedAt = next.clock; next.phase = 'submitted';
      next.clockControl = { ...state.clockControl, running: true, anchoredAt: new Date(wallTime).toISOString() };
      break;
    case 'resubmit':
      requirePhase('needs-info');
      record('portal', 'Information supplied', plus(state.clock, 1), 2, next.request.purpose, 'Greek Civil Protection');
      next.phase = 'submitted';
      break;
    case 'request-info':
    case 'reject':
      requirePhase('submitted');
      record('tasking', action.action === 'reject' ? 'Request rejected' : 'Information requested', attica.start, 2, action.note, 'Tasking Operator');
      next.phase = action.action === 'reject' ? 'rejected' : 'needs-info';
      break;
    case 'accept':
      requirePhase('submitted');
      if (!intakeValidation(state).canAccept || !intakeReviewSchema.safeParse(action.checks).success) throw new DomainError('Complete the five intake reviews and resolve blocking request requirements.');
      record('tasking', 'Request validated', attica.start, 2, 'Completeness, entitlement, permitted use/export review, distribution rights and requested SLA reviewed. Accepted for planning only; delivery feasibility is not confirmed.', 'Tasking Operator');
      next.intake = { requestVersion: state.requestVersion, reviewedAt: next.clock, actor: 'Tasking Operator', checks: action.checks };
      next.phase = 'validated';
      break;
    case 'evaluate':
      requirePhase('validated');
      if (state.intake?.requestVersion !== state.requestVersion) throw new DomainError('Current request intake must be reviewed before planning.');
      record('planner', 'Planning worksheet opened', slots.evaluate, state.attempt === 1 ? 2 : 4, 'Source records opened for manual review. No opportunity is assessed or assigned; the planner must record the source checks and disposition of each inspected option.', 'Mission Planner');
      next.phase = 'evaluated';
      break;
    case 'review-option': {
      requirePhase('evaluated');
      if (action.planVersion !== state.planVersion) throw new DomainError('Outdated plan version.');
      if (!planningReviewSchema.safeParse(action.checks).success) throw new DomainError('Review all five source records before recording a planning assessment.', 400);
      const option = evaluateOperations(state).find(item => item.id === action.opportunityId);
      if (!option) throw new DomainError('Unknown opportunity.', 400);
      const pass = option.passes.find(pass => pass.id === action.passId);
      if (action.passId && !pass) throw new DomainError('Contact does not match the inspected satellite.', 400);
      if (action.disposition === 'retain') {
        if (!option.eligible) throw new DomainError(option.reasons.join(' '));
        if (!pass?.eligible) throw new DomainError('Inspect and choose a compatible ground contact before retaining this option.');
        if (!planningDeliveryEstimate(state, option, pass).meetsDeadline && !action.deadlineAcknowledged) throw new DomainError('Acknowledge the original customer deadline cannot be met by this option.');
      }
      record('planner', 'Planning assessment recorded', state.clock, 0, `${option.id} · ${action.disposition} · v${state.planVersion} · ${action.note}`, 'Mission Planner');
      next.planningAssessments = [
        ...state.planningAssessments.filter(review => !(review.opportunityId === option.id && review.planVersion === state.planVersion && review.requestVersion === state.requestVersion)),
        { opportunityId: option.id, planVersion: state.planVersion, requestVersion: state.requestVersion, disposition: action.disposition, passId: action.passId, checks: action.checks, note: action.note, deadlineAcknowledged: action.deadlineAcknowledged, reviewedAt: next.clock, actor: 'Mission Planner' },
      ];
      break;
    }
    case 'select': {
      requirePhase('evaluated', 'planned');
      if (action.planVersion !== state.planVersion) throw new DomainError('Outdated plan version.');
      const option = evaluateOperations(state).find(item => item.id === action.opportunityId);
      if (!option?.eligible) throw new DomainError(option?.reasons.join(' ') || 'Unknown opportunity.');
      if (currentPlanningAssessment(state, option.id)?.disposition !== 'retain') throw new DomainError('Record a retained manual assessment for this opportunity and current plan before assignment.');
      if (Math.max(Date.parse(state.clock), Date.parse(planningSlots(state, option).select)) + 60_000 >= Date.parse(option.start)) throw new DomainError('This window cannot be prepared in the current planning cycle.');
      next.selectedOpportunityId = option.id; next.bookedPassId = null; next.bookingPlanVersion = null;
      next.phase = 'planned';
      record('planner', 'Opportunity selected', planningSlots(state, option).select, 1, `${option.id} · ${option.satelliteId} · ${ids.mission} v${state.planVersion}`, 'Mission Planner');
      break;
    }
    case 'approve-plan':
      requirePhase('planned');
      if (!evaluateOperations(state).find(item => item.id === state.selectedOpportunityId)?.eligible) throw new DomainError('Selected opportunity is no longer feasible.');
      record('planner', 'Mission plan approved', slots.approve, 1, `${ids.mission} · v${state.planVersion}`, 'Planning Supervisor');
      next.approvedPlanVersion = state.planVersion; next.phase = 'plan-approved';
      break;
    case 'validate-commands':
      requirePhase('plan-approved');
      if (commandChecks(state).some(check => !check.ok)) throw new DomainError('Command checks failed; inspect the validation report.');
      record('control', 'Command checks completed', slots.validate, 1, `${ids.command} · v${state.planVersion} · local checks and attached engineering clearance reviewed.`, 'Flight Operations Engineer');
      next.commandCheckVersion = state.planVersion; next.phase = 'commands-validated';
      break;
    case 'approve-commands':
      requirePhase('commands-validated');
      if (state.commandCheckVersion !== state.planVersion) throw new DomainError('Current command checks required.');
      record('control', 'Command plan approved', slots.commands, 0.5, `${ids.command} · v${state.planVersion} · human approval recorded.`, 'Mission Control Supervisor');
      next.commandApprovalVersion = state.planVersion; next.phase = 'commands-approved';
      break;
    case 'move-booking':
      if (state.releasedVersion || state.movedAgricultureBooking) throw new DomainError('Booking cannot be moved in the current state.');
      requirePhase('validated', 'evaluated', 'planned', 'plan-approved', 'commands-validated', 'commands-approved');
      next.movedAgricultureBooking = true;
      invalidate();
      record('ground', 'Agriculture booking moved', state.clock, 2, `AR-1732: GP-AGR-1 → GP-AGR-2, 10:40–10:50 Spain. Reason: ${action.note}. Mission selection and approvals require review.`, 'Ground Network Operator');
      break;
    case 'escalate':
      requirePhase('validated', 'evaluated', 'planned');
      record('planner', 'Protected activity escalated', state.clock, 1, `AR-1739 remains protected pending supervisor decision. ${action.note}`, 'Mission Planner');
      break;
    case 'attach-reservation':
    case 'book-pass': {
      requirePhase('planned', 'plan-approved', 'commands-validated', 'commands-approved');
      if (action.planVersion !== state.planVersion) throw new DomainError('Outdated plan version.');
      const opportunity = selectedOpportunity(state);
      const pass = opportunity && passOptions(state, opportunity).find(item => item.id === action.passId);
      if (!pass?.eligible) throw new DomainError(pass?.reasons.join(' ') || 'Contact does not match the selected satellite.');
      const reservation = groundReservations.find(item => item.passId === pass.id);
      if (!reservation || Date.parse(reservation.reservedAt) > Date.parse(state.clock)) throw new DomainError('No confirmed prior-day operator reservation exists for this contact.');
      if (state.bookedPassId) throw new DomainError('A pass is already allocated to this plan.');
      record('ground', 'Ground pass allocated', action.action === 'attach-reservation' ? state.clock : slots.book, action.action === 'attach-reservation' ? 0 : 0.5, `${pass.id} · ${ids.request} · ${opportunity!.volumeGb} GB · plan v${state.planVersion} · existing operator capacity reserved ${reservation.reservedAt}; no new partner booking.`, 'Ground Network Operator');
      next.bookedPassId = pass.id; next.bookingPlanVersion = state.planVersion;
      break;
    }
    case 'release': {
      requirePhase('commands-approved');
      const opportunity = selectedOpportunity(state);
      if (!bookedPass(state)?.eligible || state.bookingPlanVersion !== state.planVersion) throw new DomainError('A compatible ground booking for the current plan is required.');
      if (state.commandApprovalVersion !== state.planVersion || state.approvedPlanVersion !== state.planVersion || state.commandCheckVersion !== state.planVersion) throw new DomainError('Current mission and command approvals required.');
      const releaseEnd = plus(new Date(Math.max(Date.parse(state.clock), Date.parse(slots.release))).toISOString(), 0.5);
      if (!opportunity || Date.parse(releaseEnd) >= Date.parse(plus(opportunity.start, -2.35)) || Date.parse(releaseEnd) > Date.parse(uplinkWindow(opportunity).start)) throw new DomainError('Command preparation or TT&C upload window has passed.');
      record('control', 'Activity released', slots.release, 0.5, `${ids.command} · v${state.planVersion} · critical activity released by human mission control.`, 'Mission Control Supervisor');
      next.releasedVersion = state.planVersion; next.phase = 'released';
      break;
    }
    case 'acquire': {
      requirePhase('uplinked');
      const opportunity = selectedOpportunity(state)!;
      if (state.releasedVersion !== state.planVersion || !bookedPass(state)?.eligible) throw new DomainError('Valid release and ground booking required.');
      if (Date.parse(state.clock) >= Date.parse(opportunity.start)) throw new DomainError('Acquisition window has passed.');
      record('control', 'Acquisition completed', opportunity.start, minutes(opportunity.start, opportunity.end), `${refs.acquisition} · ${opportunity.satelliteId} · ${opportunity.volumeGb} GB stored onboard.`, 'Space segment telemetry');
      next.phase = 'acquired';
      break;
    }
    case 'uplink': {
      requirePhase('released');
      const opportunity = selectedOpportunity(state)!;
      const upload = uplinkWindow(opportunity);
      if (Date.parse(state.clock) > Date.parse(upload.start) || Date.parse(upload.end) >= Date.parse(plus(opportunity.start, -2.35))) throw new DomainError('TT&C upload window is no longer available.');
      record('control', 'Command upload acknowledged', upload.start, minutes(upload.start, upload.end), `${ids.command} · ${upload.id} · ${upload.service} · ${upload.start}–${upload.end}. Separate from payload downlink.`, 'TT&C acknowledgement');
      next.phase = 'uplinked';
      break;
    }
    case 'receive': {
      requirePhase('acquired');
      const pass = bookedPass(state);
      if (!pass?.eligible || state.bookingPlanVersion !== state.planVersion) throw new DomainError('Allocated ground contact is not available.');
      if (Date.parse(state.clock) > Date.parse(pass.downlinkStart)) throw new DomainError('The reference reception start has passed. Reset the scenario to replay this reference sequence; no late transfer was recorded.');
      record('ground', 'Raw dataset received', pass.downlinkStart, minutes(pass.downlinkStart, pass.downlinkEnd), `${refs.raw} · ${pass.id} · checksum verified.`, 'Ground reception service');
      next.phase = 'received';
      break;
    }
    case 'enqueue':
      requirePhase('received');
      record('production', 'Processing job created', plus(state.clock, 4.3), 2, `${refs.job} · ${refs.raw} · optical change-assessment pipeline.`, 'PDGS Operator');
      next.phase = 'queued';
      break;
    case 'prioritize':
      requirePhase('queued');
      if (state.priorityRaised) throw new DomainError('Emergency processing priority already recorded.');
      record('production', 'Processing priority raised', plus(state.clock, 1), 1, `${refs.job} · emergency priority recorded; existing reserved batches are not preempted in this cycle.`, 'Production Supervisor');
      next.priorityRaised = true;
      break;
    case 'process':
      requirePhase('queued');
      if (Date.parse(state.clock) > Date.parse(qualityEvidence(selectedOpportunity(state))!.processingStart)) throw new DomainError('The reference processing start has passed. Scheduled processing events cannot be shifted silently.');
      record('production', 'Processing completed', qualityEvidence(selectedOpportunity(state))!.processingStart, processingMinutes, `${refs.job} → ${refs.product} · optical output awaiting measured suitability review.`, 'PDGS processing service');
      next.phase = 'processed';
      break;
    case 'hold-quality':
      requirePhase('processed');
      record('production', 'Quality hold placed', plus(qualityEvidence(selectedOpportunity(state))!.reviewedAt, -4), 4, action.note, 'Quality Analyst');
      next.qualityNote = action.note; next.phase = 'quality-held';
      break;
    case 'approve-quality':
      requirePhase('processed', 'quality-held');
      if (!qualityAcceptable(state)) throw new DomainError('Acquired-image suitability failed: measured cloud/smoke obscures the target or usable coverage is below contract. Replan a new observation; the forecast is not quality evidence.');
      record('production', 'Quality approved', plus(qualityEvidence(selectedOpportunity(state))!.reviewedAt, -4), 4, `${refs.product} · measured usable coverage, cloud/smoke mask, baseline registration and packaging reviewed.`, 'Quality Analyst');
      next.qualityNote = ''; next.phase = 'quality-approved';
      break;
    case 'publish':
      requirePhase('quality-approved');
      record('delivery', 'Product published', at('13:55', 1), 2, `${refs.product} · catalogue visibility granted to ${ids.customer}.`, 'Delivery Manager');
      next.phase = 'published';
      break;
    case 'deliver':
      requirePhase('published');
      record('delivery', 'Product delivered', plus(attica.deliveredAt, -2), 2, `${refs.delivery} · ${refs.product} · customer notification acknowledged.`, 'Delivery Manager');
      next.phase = 'delivered';
      break;
    case 'replan': {
      requirePhase('quality-held');
      if (state.attempt !== 1 || qualityAcceptable(state)) throw new DomainError('A new observation is only required after an unsuitable first product; review a recoverable quality hold separately.');
      if (!state.selectedOpportunityId || !state.bookedPassId) throw new DomainError('The failed acquisition and reception must remain traceable.');
      next.completedAttempts.push({ attempt: 1, planVersion: state.planVersion, opportunityId: state.selectedOpportunityId, passId: state.bookedPassId, qualityNote: state.qualityNote, status: 'Unsuitable' });
      invalidate();
      next.attempt = 2; next.phase = 'validated'; next.priorityRaised = false; next.qualityNote = '';
      record('planner', 'New observation requested', state.clock, 3, `First optical product unusable. ${action.note} Customer deadline remains ${state.request.deadline}; no silent SLA extension.`, 'Mission Planner');
      break;
    }
    case 'outage': {
      if (!stations.some(station => station.id === action.stationId)) throw new DomainError('Unknown station.', 400);
      if (state.releasedVersion) throw new DomainError('Released activity is locked. Mission control must handle operational recovery.');
      if (state.outages.includes(action.stationId) === action.enabled) throw new DomainError('Station availability is already applied.');
      next.outages = action.enabled ? [...state.outages, action.stationId] : state.outages.filter(id => id !== action.stationId);
      invalidate();
      record('ground', action.enabled ? 'Station incident opened' : 'Station restored', state.clock, 1, `${action.stationId} · all previous mission approvals and bookings invalidated.`, 'Ground Network Operator');
      break;
    }
  }
  next.revision++;
  return next;
}

export function journey(state: OperationsState) {
  const start = state.request.submittedAt;
  if (!start) return { startedAt: null, elapsedMin: 0, activeMin: 0, waitingMin: 0, stages: [] as { id: string; system: SystemId; label: string; startedAt: string; endedAt: string; activeMin: number; waitingMin: number; detail: string }[] };
  let cursor = start;
  const stages = state.audit.filter(event => Date.parse(event.at) > Date.parse(start)).map(event => {
    const waitingMin = Math.max(0, minutes(cursor, event.startedAt));
    const activeMin = minutes(event.startedAt, event.at);
    cursor = event.at;
    return { id: event.id, system: event.system, label: event.action, startedAt: event.startedAt, endedAt: event.at, activeMin, waitingMin, detail: event.detail };
  });
  const elapsedMin = minutes(start, state.clock);
  const activeMin = stages.reduce((sum, step) => sum + step.activeMin, 0);
  return { startedAt: start, elapsedMin, activeMin, waitingMin: elapsedMin - activeMin, stages };
}

export function verifyOperations(state: OperationsState) {
  const checks: { name: string; ok: boolean; detail: string }[] = [];
  const check = (name: string, ok: boolean, detail: string) => checks.push({ name, ok, detail });
  const selected = selectedOpportunity(state);
  const pass = bookedPass(state);
  check('Unique references', new Set([...satellites.map(s => s.id), ...opportunities.map(o => o.id), ...passes.map(p => p.id), ...backgroundOrders.map(r => r.id)]).size === satellites.length + opportunities.length + passes.length + backgroundOrders.length, 'Unique satellite, opportunity, pass and request keys.');
  check('Constellation', satellites.length === 30 && satellites.filter(s => s.sensor === 'SAR').length === 15 && satellites.filter(s => s.status === 'Nominal').length === 27, '30 satellites; 15 SAR, 15 optical, shared with the explorer; 27 nominal, 2 degraded, 1 maintenance.');
  check('Customer and area', state.request.id === ids.request && customers.some(c => c.id === state.request.customerId) && aoi.bbox[0] < aoi.bbox[2] && aoi.bbox[1] < aoi.bbox[3], 'AR-1842 → CUST-GR-CIVPROT → AOI-ATTICA-01.');
  check('Optical contract', state.request.sensor === 'optical' && state.request.product === 'Optical fire-impact map' && (!selected || satellites.find(s => s.id === selected.satelliteId)?.sensor === 'OPTICAL'), 'No SAR or thermal substitution.');
  check('Opportunity lineage', opportunities.every(o => satellites.some(s => s.id === o.satelliteId) && Date.parse(o.start) < Date.parse(o.end) && (!o.conflictRequestId || backgroundOrders.some(r => r.id === o.conflictRequestId))) && (!state.selectedOpportunityId || !!selected), 'All windows reference known assets and conflicts.');
  check('Ground lineage', passes.every(p => satellites.some(s => s.id === p.satelliteId) && stations.some(s => s.id === p.stationId) && Date.parse(p.start) < Date.parse(p.end) && p.rateMbps > 0) && (!state.bookedPassId || !!pass), 'Known stations and positive-rate contact windows.');
  check('Capacity and causality', !pass || (!!selected && pass.satelliteId === selected.satelliteId && Date.parse(selected.end) < Date.parse(pass.downlinkStart) && Date.parse(pass.downlinkEnd) <= Date.parse(pass.end) && pass.spareCapacityGb >= 0), 'Decimal GB × 8000 / effective Mbps; acquisition precedes downlink.');
  check('Versioned approvals', [state.approvedPlanVersion, state.commandCheckVersion, state.commandApprovalVersion, state.releasedVersion, state.bookingPlanVersion].every(version => version === null || version === state.planVersion), 'Approvals and bookings bind to the exact current plan version.');
  check('Approval dependencies', (!state.approvedPlanVersion || !!selected) && (!state.commandCheckVersion || !!state.approvedPlanVersion) && (!state.commandApprovalVersion || !!state.commandCheckVersion) && (!state.releasedVersion || (!!state.commandApprovalVersion && !!state.bookedPassId && !!pass?.eligible)), 'No release without reviewed mission, command checks, human approval and booking.');
  check('Chronological audit', state.audit.every((event, index) => Date.parse(event.startedAt) <= Date.parse(event.at) && Date.parse(event.at) <= Date.parse(state.clock) && (index === 0 || Date.parse(state.audit[index - 1].at) <= Date.parse(event.startedAt))) && new Set(state.audit.map(e => e.id)).size === state.audit.length && (state.audit.length === 0 || state.clockControl.running || state.audit.at(-1)!.at === state.clock), 'No overlapping work, future observations or time travel; a running clock may add waiting after the latest event.');
  check('Operational clock', state.clockControl.running ? !!state.request.submittedAt && state.clockControl.anchoredAt !== null : state.clockControl.anchoredAt === null, 'The clock can run only after submission with a server-owned anchor; paused clocks have no live anchor.');
  const path = journey(state);
  check('Latency accounting', Math.abs(path.activeMin + path.waitingMin - path.elapsedMin) < 0.00001 && path.stages.every(stage => stage.activeMin >= 0 && stage.waitingMin >= 0), 'Elapsed time equals disjoint active work plus waiting, derived from event timestamps.');
  check('Optical reference', Date.parse(emergency.baseline.acquiredAt) < Date.parse(attica.start) && emergency.baseline.sensor === 'OPTICAL' && processingMinutes === 13 && !processingSteps.some(step => /SAR/i.test(step.name)), 'Pre-event optical reference; six optical processing steps totalling 13 minutes.');
  check('Execution lineage', (!has(state, 'Command upload acknowledged') || !!state.releasedVersion) && (!has(state, 'Acquisition completed') || has(state, 'Command upload acknowledged')) && (!has(state, 'Raw dataset received') || has(state, 'Acquisition completed')) && (!has(state, 'Processing job created') || has(state, 'Raw dataset received')) && (!has(state, 'Processing completed') || has(state, 'Processing job created')) && (!has(state, 'Quality approved') || has(state, 'Processing completed')) && (!has(state, 'Product published') || has(state, 'Quality approved')) && (!has(state, 'Product delivered') || has(state, 'Product published')), 'Request → release → TT&C upload → acquisition → raw dataset → job → quality → publication → delivery.');
  const currentAudit = state.audit.filter(event => event.attempt === state.attempt);
  const acquisitionEvent = currentAudit.find(e => e.action === 'Acquisition completed');
  const receiveEvent = currentAudit.find(e => e.action === 'Raw dataset received');
  check('Execution windows', (!acquisitionEvent || (!!selected && acquisitionEvent.startedAt === selected.start && acquisitionEvent.at === selected.end)) && (!receiveEvent || (!!pass && receiveEvent.startedAt === pass.downlinkStart && receiveEvent.at === pass.downlinkEnd)), 'Executed acquisitions and receptions match the approved reference windows exactly.');
  check('Background relationships', backgroundOrders.every(order => {
    const pass = passes.find(item => item.id === order.passId);
    const unassigned = ['Awaiting validation', 'Ready for planning'].includes(order.status);
    return customers.some(c => c.id === order.customerId) && Date.parse(order.submittedAt) <= Date.parse(attica.start)
      && Date.parse(order.submittedAt) < Date.parse(order.deadline)
      && (unassigned ? !order.satelliteId && !order.acquisitionAt && !order.passId && !order.rawId && !order.jobId && !order.productId
        : !!order.acquisitionAt && satellites.some(s => s.id === order.satelliteId) && Date.parse(order.submittedAt) < Date.parse(order.acquisitionAt)
          && !!pass && pass.satelliteId === order.satelliteId && Date.parse(pass.start) > Date.parse(order.acquisitionAt))
      && (!order.jobId || !!order.rawId && !!order.processingStart && !!pass && Date.parse(order.processingStart) >= Date.parse(pass.end) && order.processingDurationMin > 0)
      && (!order.deliveredAt || !!order.processingStart && Date.parse(plus(order.processingStart, order.processingDurationMin)) <= Date.parse(order.deliveredAt) && Date.parse(order.deliveredAt) < Date.parse(attica.start));
  }), 'Reference intake, acquisition, ground, raw/job/product lineage and UTC chronology remain consistent; no downstream records are invented before their stage.');
  check('Reference resource allocations', passes.every(pass => {
    const station = stations.find(item => item.id === pass.stationId);
    return !!station && typeof station.antennas === 'number' && Number(pass.antennaId.slice(-2)) >= 1 && Number(pass.antennaId.slice(-2)) <= station.antennas
      && !passes.some(other => other.id !== pass.id && other.stationId === pass.stationId && other.antennaId === pass.antennaId && Date.parse(other.start) < Date.parse(pass.end) && Date.parse(pass.start) < Date.parse(other.end));
  }) && backgroundOrders.every(order => {
    const start = order.processingStart;
    if (!start) return true;
    const end = plus(start, order.processingDurationMin);
    return !backgroundOrders.some(other => other.id !== order.id && other.processingStart && Date.parse(other.processingStart) < Date.parse(end) && Date.parse(start) < Date.parse(plus(other.processingStart, other.processingDurationMin)))
      && ![attica.first, attica.retry].some(attempt => Date.parse(start) < Date.parse(plus(attempt.processingStart, 13)) && Date.parse(attempt.processingStart) < Date.parse(end));
  }), 'Antenna reservations and reference processing jobs do not double-book each other or the reference Attica processing slots.');
  check('Station incidents', state.outages.every(id => stations.some(station => station.id === id)) && new Set(state.outages).size === state.outages.length, 'Only known stations can be unavailable.');
  const requiredEvents: Partial<Record<OperationPhase, string>> = {
    submitted: 'Request submitted', 'needs-info': 'Information requested', rejected: 'Request rejected', validated: 'Request validated',
    evaluated: 'Planning worksheet opened', planned: 'Opportunity selected', 'plan-approved': 'Mission plan approved',
    'commands-validated': 'Command checks completed', 'commands-approved': 'Command plan approved', released: 'Activity released',
    uplinked: 'Command upload acknowledged', acquired: 'Acquisition completed', received: 'Raw dataset received',
    queued: 'Processing job created', processed: 'Processing completed', 'quality-held': 'Quality hold placed',
    'quality-approved': 'Quality approved', published: 'Product published', delivered: 'Product delivered',
  };
  const phaseEvidence = state.phase === 'validated' && state.attempt === 2 ? has(state, 'New observation requested')
    : state.phase === 'evaluated' ? has(state, 'Planning worksheet opened') || has(state, 'Feasibility reviewed') : has(state, requiredEvents[state.phase]!);
  check('Phase evidence', state.phase === 'draft' ? state.request.submittedAt === null : !!state.request.submittedAt && phaseEvidence && state.audit.some(event => event.action === 'Request submitted'), 'Every operational phase has a corresponding source event and submitted request.');
  const upload = currentAudit.find(event => event.action === 'Command upload acknowledged');
  const release = currentAudit.find(event => event.action === 'Activity released');
  check('TT&C causality', (!upload || (!!release && !!selected && Date.parse(release.at) <= Date.parse(upload.startedAt) && upload.startedAt === uplinkWindow(selected).start && upload.at === uplinkWindow(selected).end)) && (!acquisitionEvent || (!!upload && Date.parse(upload.at) < Date.parse(acquisitionEvent.startedAt))), 'Human release → distinct TT&C upload → acquisition, never post-acquisition downlink as command upload.');
  check('Intake evidence', (!state.intake || state.intake.requestVersion === state.requestVersion && state.audit.some(event => event.action === 'Request validated' && event.at === state.intake!.reviewedAt)) && (!selected || state.intake?.requestVersion === state.requestVersion), 'Five operator intake reviews bind to the current request version; amendments require new intake.');
  check('Planning assessment evidence', state.planningAssessments.every(review =>
    opportunities.some(option => option.id === review.opportunityId && (!review.passId || passes.some(pass => pass.id === review.passId && pass.satelliteId === option.satelliteId))) &&
    state.audit.some(event => event.action === 'Planning assessment recorded' && event.at === review.reviewedAt && event.detail.startsWith(`${review.opportunityId} · ${review.disposition} · v${review.planVersion} · `))),
  'Manual dispositions reference source windows, compatible spacecraft contacts and a versioned operator audit event; legacy plans do not acquire invented assessments.');
  check('Measured product suitability', !has(state, 'Quality approved') || qualityAcceptable(state), 'Forecast cloud cover cannot authorize publication; measured target usability must satisfy the contract.');
  check('Retry lineage', state.attempt === 1 ? state.completedAttempts.length === 0 : state.completedAttempts.length === 1 && state.completedAttempts.every(archived => archived.planVersion < state.planVersion && !qualityAcceptable(archivedState(state, archived)) && verifyOperations(archivedState(state, archived)).ok), 'An unsuitable first product is retained with its original commands, acquisition, downlink and quality hold; retry uses fresh versioned approvals.');
  return { ok: checks.every(c => c.ok), checks };
}

export function materializeClock(state: OperationsState, now: number): OperationsState {
  if (!state.clockControl.running || !state.clockControl.anchoredAt) return state;
  const elapsed = Math.floor(Math.max(0, now - Date.parse(state.clockControl.anchoredAt)) * state.clockControl.speed / 1000) * 1000;
  const value = Math.max(Date.parse(state.clock), Math.min(Date.parse(clockHorizon), Date.parse(state.clock) + elapsed));
  return {
    ...state, clock: new Date(value).toISOString(),
    clockControl: { ...state.clockControl, anchoredAt: new Date(now).toISOString() },
  };
}
