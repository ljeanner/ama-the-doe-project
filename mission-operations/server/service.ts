import { Store } from './store.js';
import { applications } from './applications.js';
import { workflowModel } from './workflow.js';
import { advance, actorFor, flowRules, FlowError, type FlowAction } from './flows.js';
import { statusForStep, stepIndex } from './flows.js';
import { integrationModel } from './integration-model.js';
import {
  aoi, archivedState, attemptIds, attica, backgroundOrders, bookedPass, clockHorizon, commandChecks, commandSequence, customers, emergency, evaluateOperations, intakeValidation,
  groundReservations, ids, journey, minutes, passes, phaseLabels, plus, processingAvailableAt, processingMinutes, processingResource, processingSteps,
  qualityAcceptable, qualityEvidence, planningDeliveryEstimate, satellites, satellitesAt, selectedOpportunity, stations, systemIds, uplinkWindow, verifyOperations, type OperationsState, type SystemId,
} from './operations.js';

export const toolNames = [
  'get_mission_snapshot', 'list_satellites', 'get_tasking_request', 'list_ground_contacts', 'get_weather_and_processing',
  'evaluate_mission_options', 'get_mission_audit', 'get_emergency_context', 'list_scenarios', 'get_data_consistency',
  'get_business_system', 'get_customer_portal', 'get_request_journey',
];
export const resourceUris = ['mission://scenario/snapshot', 'mission://scenario/catalog', 'mission://scenario/systems', 'mission://scenario/business-systems'];
export const catalog = {
  simulated: true, fabricConnected: false, scenarioDate: attica.start.slice(0, 10), mode: 'current-state-manual',
  units: { timestamps: 'UTC ISO-8601', storage: 'decimal GB', rate: 'effective Mbps', resolution: 'metres', coordinates: 'longitude, latitude, EPSG:4326' },
  datasets: [
    { name: 'customers / acquisition requests / SLA / AOI', fabricTarget: 'Lakehouse reference and tasking events' },
    { name: 'satellites / orbit access / weather', fabricTarget: 'Lakehouse reference and Eventhouse telemetry' },
    { name: 'mission plans / command plans / approvals', fabricTarget: 'Lakehouse history and Eventhouse decision events' },
    { name: 'stations / passes / bookings / incidents', fabricTarget: 'Lakehouse capacity and Eventhouse station events' },
    { name: 'acquisitions / raw datasets / jobs / steps / quality', fabricTarget: 'Lakehouse lineage and Eventhouse processing events' },
    { name: 'products / publication / deliveries / audit', fabricTarget: 'Lakehouse catalogue and Eventhouse journey events' },
  ],
  boundary: 'Synthetic local analytic orbits, windows, approvals, data and events. No customer SI, Fabric, partner booking API, real commands, scientific raster processing, real compliance screening or flight-grade ephemeris provider is connected. Engineering envelope clearance, prior-day ground reservations and quality measurements are seeded inputs, not computed science or flight certification.',
  customerBoundary: 'The portal uses a separate customer-scoped projection and download endpoint. The app switcher is a presentation role switch, not authentication. Internal APIs and MCP are trusted local operator interfaces. Public deployment requires authentication, authorization and audited command integration.',
  scenarioAdaptation: 'Four core applications (OrbitPlanner, GroundLink, GeoFactory and MissionControl), plus customer portal and intake entry points, extend the film incident. OPT-02 acquisition fails measured optical suitability; OPT-04 supplies the next-day replacement. No SAR or thermal substitute. Catalogue/delivery and cross-system supervision are views, not additional core applications.',
  manualPlanning: 'Simplified default: manually choose a spacecraft and contact, review the consolidated source summary and confirm once. Advanced workspace: five individual source confirmations, explicit disposition and rationale. No automatic shortlist or new partner booking. Versioned assessments survive refresh and become historical when inputs change. ESA/Copernicus are ecosystem references, not connected systems or copied interfaces.',
  workload: '25 requests: one pilotable Attica journey and 24 read-only reference orders across 8 customers. Reference workflow decisions are a 14 July 14:00 UTC snapshot, not autonomous executions. Already queued reference jobs advance from recorded processing slots only; they never auto-approve quality or publish products. Ground slots and non-Attica acquisition times are illustrative registers, not orbit-certified visibility. The shared processing worker has job-specific optical/SAR recipes; only the Attica optical chain is executable here.',
  lineage: 'Shared scenarios/attica.ts, constellation.json and stations.json govern the source film, explorer and operational application. Afternoon reference incident: AR-1842, 14 July 14:00 UTC (16:00 Rome), 18:00 deadline, Svalbard contacts and 15 July 14:00 delivery. Earlier rendered video exports are preserved, not regenerated.',
  optimisticEstimate: 'Computed contact completion + 10 minute handoff + 13 minute optical pipeline + 5 minute delivery. Assumes immediately available processing and quality capacity; not a promise or autonomous optimization.',
};

const eventAt = (state: OperationsState, action: string) => state.audit.filter(event => event.attempt === state.attempt && event.action === action).at(-1)?.at ?? null;
const planEventAt = (state: OperationsState, action: string, version: number | null) => version === state.planVersion
  ? state.audit.filter(event => event.action === action && new RegExp(`\\bv${version}\\b`).test(event.detail)).at(-1)?.at ?? null
  : null;
function cycleData(state: OperationsState) {
  const refs = attemptIds(state.attempt);
  const opportunity = selectedOpportunity(state);
  const pass = bookedPass(state);
  const received = eventAt(state, 'Raw dataset received');
  const processed = eventAt(state, 'Processing completed');
  const quality = eventAt(state, 'Quality approved');
  const published = eventAt(state, 'Product published');
  const delivered = eventAt(state, 'Product delivered');
  const processingEvent = state.audit.find(event => event.attempt === state.attempt && event.action === 'Processing completed');
  const evidence = processed ? qualityEvidence(opportunity) : null;
  const active = {
    id: ids.request, customerId: ids.customer, title: state.request.title, area: aoi.name, product: state.request.product,
    classification: 'Commercial' as const, priority: state.request.priority === 'emergency' ? 'High' as const : 'Standard' as const,
    status: phaseLabels[state.phase], deadline: state.request.deadline, submittedAt: state.request.submittedAt,
    satelliteId: opportunity?.satelliteId ?? null, acquisitionAt: eventAt(state, 'Acquisition completed'),
    passId: pass?.id ?? null, rawId: received ? refs.raw : null, jobId: eventAt(state, 'Processing job created') ? refs.job : null,
    productId: processed ? refs.product : null, deliveryId: delivered ? refs.delivery : null, deliveredAt: delivered,
  };
  const orders = backgroundOrders.map(order => ({
    ...order, passId: order.id === 'AR-1732' && state.movedAgricultureBooking ? 'GP-AGR-2' : order.passId,
  }));
  const backgroundJobs = orders.flatMap(order => {
    if (!order.jobId || !order.rawId || !order.satelliteId || !order.acquisitionAt || !order.processingStart) return [];
    const expectedStart = order.processingStart;
    const durationMin = order.processingDurationMin;
    const completed = Date.parse(plus(expectedStart, durationMin)) <= Date.parse(state.clock);
    return [{
      id: order.jobId, requestId: order.id, rawId: order.rawId, satelliteId: order.satelliteId,
      status: completed ? 'Complete' : Date.parse(state.clock) >= Date.parse(expectedStart) ? 'Running' : 'Queued',
      priority: order.priority, productId: completed ? order.productId ?? `EO-2026-${order.id.slice(3)}` : null,
      createdAt: plus(order.acquisitionAt, 22), expectedStart, durationMin,
    }];
  });
  const projectedOrders = orders.map(order => ({
    ...order,
    productId: backgroundJobs.find(job => job.id === order.jobId)?.productId ?? order.productId,
    status: order.status === 'Queued' && backgroundJobs.find(job => job.id === order.jobId)?.status === 'Complete' ? 'Awaiting quality review'
      : order.status === 'Queued' && backgroundJobs.find(job => job.id === order.jobId)?.status === 'Running' ? 'Processing' : order.status,
  }));
  const activeJob = {
    id: refs.job, requestId: ids.request, rawId: refs.raw, satelliteId: opportunity?.satelliteId ?? null,
    status: processed ? 'Complete' : eventAt(state, 'Processing job created') ? 'Queued' : 'Awaiting raw data',
    priority: state.priorityRaised ? 'Emergency' : 'Standard', productId: processed ? refs.product : null,
    createdAt: eventAt(state, 'Processing job created'), expectedStart: processingEvent?.startedAt ?? qualityEvidence(opportunity)?.processingStart ?? processingAvailableAt,
    durationMin: processingMinutes,
  };
  const jobs = [...backgroundJobs, ...(activeJob.createdAt ? [activeJob] : [])];
  const products = [
    ...orders.flatMap(order => {
      const job = backgroundJobs.find(job => job.id === order.jobId);
      if (!job?.productId) return [];
      return [{
        id: job.productId, requestId: order.id, customerId: order.customerId, jobId: job.id, rawId: job.rawId,
        acquisitionId: `ACQ-${order.id}`, satelliteId: job.satelliteId, name: order.product,
        quality: ['Delivered', 'Ready to publish'].includes(order.status) ? 'Approved' : order.status === 'Quality hold' ? 'On hold' : 'Awaiting review', publishedAt: order.deliveredAt, deliveredAt: order.deliveredAt,
        deliveryId: order.deliveredAt ? order.deliveryId : null, status: order.status === 'Delivered' ? 'Delivered' : order.status === 'Ready to publish' ? 'Ready to publish' : 'Quality review',
      }];
    }),
    ...(processed ? [{
      id: refs.product, requestId: ids.request, customerId: ids.customer, jobId: refs.job, rawId: refs.raw,
      acquisitionId: refs.acquisition, satelliteId: opportunity!.satelliteId, name: state.request.product,
      quality: quality ? 'Approved' : state.phase === 'quality-held' && !qualityAcceptable(state) ? 'Insufficient' : state.phase === 'quality-held' ? 'On hold' : 'Awaiting review',
      publishedAt: published, deliveredAt: delivered, deliveryId: delivered ? refs.delivery : null,
      status: delivered ? 'Delivered' : published ? 'Published' : quality ? 'Ready to publish' : 'Quality review',
    }] : []),
  ];
  return {
    simulated: true as const, scenarioId: state.scenarioId, revision: state.revision,
    records: [active, ...projectedOrders], jobs, products,
    acquisition: opportunity ? { id: refs.acquisition, requestId: ids.request, opportunityId: opportunity.id, satelliteId: opportunity.satelliteId, start: opportunity.start, end: opportunity.end, completedAt: active.acquisitionAt, volumeGb: opportunity.volumeGb } : null,
    rawDataset: received ? { id: refs.raw, requestId: ids.request, acquisitionId: refs.acquisition, passId: pass!.id, receivedAt: received, checksum: 'Verified', volumeGb: opportunity!.volumeGb } : null,
    missionPlan: opportunity ? { id: ids.mission, requestId: ids.request, version: state.planVersion, opportunityId: opportunity.id, satelliteId: opportunity.satelliteId, status: state.approvedPlanVersion ? 'Approved' : 'Draft', approvedAt: planEventAt(state, 'Mission plan approved', state.approvedPlanVersion) } : null,
    commandPlan: state.approvedPlanVersion ? { id: ids.command, missionPlanId: ids.mission, requestId: ids.request, version: state.planVersion, checksCompletedAt: planEventAt(state, 'Command checks completed', state.commandCheckVersion), approvedAt: planEventAt(state, 'Command plan approved', state.commandApprovalVersion), releasedAt: planEventAt(state, 'Activity released', state.releasedVersion), uplink: uplinkWindow(opportunity!), commands: commandSequence(state) } : null,
    booking: pass ? { id: `BOOK-${ids.request}-V${state.planVersion}`, requestId: ids.request, passId: pass.id, stationId: pass.stationId, satelliteId: pass.satelliteId, planVersion: state.planVersion, volumeGb: opportunity!.volumeGb, start: pass.downlinkStart, end: pass.downlinkEnd } : null,
    quality: processed ? { id: `QC-${refs.job}`, requestId: ids.request, productId: refs.product, acceptable: qualityAcceptable(state), measuredAt: processed, status: quality ? 'Approved' : state.phase === 'quality-held' && !qualityAcceptable(state) ? 'Insufficient' : state.phase === 'quality-held' ? 'On hold' : 'Awaiting review', note: state.qualityNote, checks: [{ name: 'Measured usable AOI coverage', value: `${evidence!.usableCoveragePct}%`, threshold: `≥ ${state.request.minCoveragePct}%` }, { name: 'Measured cloud cover', value: `${evidence!.measuredCloudPct}%`, threshold: `≤ ${state.request.maxCloudPct}%` }, { name: 'Measured smoke obstruction', value: `${evidence!.measuredSmokePct}%`, threshold: 'Target must remain interpretable' }, { name: 'Reference registration', value: quality ? 'Reviewed' : 'Pending analyst review', threshold: emergency.baseline.id }, { name: 'Georeferencing / packaging', value: quality ? 'Reviewed' : 'Pending analyst review', threshold: 'EPSG:4326 / COG + GeoJSON' }] } : null,
    delivery: delivered ? { id: refs.delivery, productId: refs.product, requestId: ids.request, customerId: ids.customer, at: delivered, status: 'Acknowledged', channel: 'Customer portal + notification' } : null,
    incidents: state.outages.map(stationId => ({ id: `INC-${stationId}`, stationId, status: 'Open', impact: 'Planning and command approvals invalidated.' })),
    queue: { running: jobs.filter(job => job.status === 'Running').length, queued: jobs.filter(job => job.status === 'Queued').length, complete: jobs.filter(job => job.status === 'Complete').length, failed: 0 },
  };
}
export function businessData(state: OperationsState) {
  const current = cycleData(state);
  const history = state.completedAttempts.map(attempt => cycleData(archivedState(state, attempt)));
  const jobs = [...history.flatMap(cycle => cycle.jobs.filter(job => job.requestId === ids.request)), ...current.jobs];
  return {
    ...current, jobs,
    products: [...history.flatMap(cycle => cycle.products.filter(product => product.requestId === ids.request)), ...current.products],
    attempts: [...history, current].map((cycle, index) => ({
      attempt: state.completedAttempts.length ? index + 1 : state.attempt,
      acquisition: cycle.acquisition, rawDataset: cycle.rawDataset, missionPlan: cycle.missionPlan,
      commandPlan: cycle.commandPlan, booking: cycle.booking, quality: cycle.quality,
      product: cycle.products.find(product => product.requestId === ids.request) ?? null,
    })),
    queue: { running: jobs.filter(job => job.status === 'Running').length, queued: jobs.filter(job => job.status === 'Queued').length, complete: jobs.filter(job => job.status === 'Complete').length, failed: 0 },
  };
}
export type BusinessData = ReturnType<typeof businessData>;

export function scenarioClock(state: OperationsState) {
  const horizonAt = clockHorizon;
  return { revision: state.revision, clock: state.clock, startedAt: state.request.submittedAt, resetAt: attica.start, horizonAt, horizonReached: Date.parse(state.clock) >= Date.parse(horizonAt), clockControl: { running: state.clockControl.running, speed: state.clockControl.speed } };
}
function customerMilestones(state: OperationsState) {
  const cycles = [...state.completedAttempts.map(attempt => archivedState(state, attempt)), state];
  return [
    { id: 'received', label: 'Request received', at: state.request.submittedAt },
    { id: 'accepted', label: 'Accepted for planning', at: state.intake?.requestVersion === state.requestVersion ? state.intake.reviewedAt : null },
    ...cycles.flatMap(cycle => {
      const data = cycleData(cycle);
      const history = cycle.attempt !== state.attempt;
      const prefix = state.attempt === 1 ? '' : history ? 'First observation · ' : 'Replacement · ';
      return [
        { id: 'planning', label: 'Planning started', at: eventAt(cycle, 'Planning worksheet opened') ?? eventAt(cycle, 'Feasibility reviewed') },
        { id: 'scheduled', label: 'Acquisition plan approved', at: planEventAt(cycle, 'Mission plan approved', cycle.approvedPlanVersion) },
        { id: 'acquired', label: 'Acquisition completed', at: data.acquisition?.completedAt ?? null },
        { id: 'received-data', label: 'Data received', at: data.rawDataset?.receivedAt ?? null },
        { id: 'production', label: 'Processing queued', at: eventAt(cycle, 'Processing job created') },
        { id: 'processed', label: 'Processing completed', at: eventAt(cycle, 'Processing completed') },
        ...(eventAt(cycle, 'Quality hold placed') ? [{ id: 'quality-held', label: qualityAcceptable(cycle) ? 'Product quality held' : 'Image suitability failed', at: eventAt(cycle, 'Quality hold placed') }] : []),
        { id: 'quality', label: 'Product quality approved', at: eventAt(cycle, 'Quality approved') },
        { id: 'delivered', label: 'Delivered', at: data.delivery?.at ?? null },
      ].filter(milestone => !history || milestone.at).map(milestone => ({ ...milestone, id: history ? `attempt-${cycle.attempt}-${milestone.id}` : milestone.id, label: prefix + milestone.label }));
    }),
  ];
}
export function customerPortal(state: OperationsState) {
  const data = businessData(state);
  const status = ['draft', 'submitted', 'needs-info', 'rejected'].includes(state.phase) ? phaseLabels[state.phase]
    : state.phase === 'quality-held' && !qualityAcceptable(state) ? 'New observation required'
    : state.phase === 'delivered' ? 'Delivered' : ['published', 'quality-approved'].includes(state.phase) ? 'Preparing delivery'
    : ['queued', 'processed', 'quality-held'].includes(state.phase) ? 'In production'
    : state.phase === 'received' ? 'Data received' : state.phase === 'acquired' ? 'Acquisition completed'
    : state.approvedPlanVersion ? 'Acquisition scheduled' : 'Under planning';
  return {
    simulated: true as const, fabricConnected: false as const, ...scenarioClock(state),
    imageAccess: { mode: 'metadata-only' as const, note: 'Authorized product metadata only. Image storage, raster visualization and analysis services are not connected; no image pixels are served or uploaded to Azure.' },
    customer: customers.find(customer => customer.id === ids.customer)!,
    request: state.request, phase: state.phase, status, aoi, emergency,
    milestones: customerMilestones(state),
    orders: data.records.filter(order => order.customerId === ids.customer).map(order => ({
      id: order.id, title: order.title, product: order.product, submittedAt: order.submittedAt, deadline: order.deadline,
      status: order.id === ids.request ? status : order.status, deliveredAt: order.deliveredAt,
    })),
    products: data.products.filter(product => product.customerId === ids.customer && product.publishedAt).map(product => ({
      id: product.id, requestId: product.requestId, name: product.name, publishedAt: product.publishedAt, deliveredAt: product.deliveredAt,
    })),
    messages: state.audit.filter(event => ['Information requested', 'Request rejected', 'Request submitted', 'Information supplied', 'Product delivered', 'New observation requested'].includes(event.action)).map(event => ({ at: event.at, message: event.action === 'New observation requested' ? `The first image does not meet optical suitability requirements. A replacement observation is under planning. Original requested deadline: ${state.request.deadline}.` : event.action === 'Product delivered' ? 'Your approved optical fire-impact product is available in the customer portal.' : event.detail, action: event.action })),
  };
}
export type PortalData = ReturnType<typeof customerPortal>;
export function applyFlow(store: Store, id: string, input: FlowAction) {
  const state = store.read();
  if (id === ids.request) throw new FlowError('AR-1842 advances through its own operator actions.', 400);
  const record = snapshot(store).business.records.find(entry => entry.id === id);
  if (!record) throw new FlowError(`Request ${id} was not found.`, 404);
  const flows = store.flows.read();
  const flow = advance(flows[id], input, {
    id, status: flows[id] ? '' : record.status, passId: record.passId, clock: state.clock, outages: state.outages,
    satellites: satellitesAt(state.clock).map(satellite => satellite.id), stations: stations.map(station => station.id), actor: actorFor(flowRules[input.action].app),
  });
  store.flows.write({ ...flows, [id]: flow });
  return flow;
}
export function snapshot(store: Store) {
  const state = store.read();
  const consistency = verifyOperations(state);
  if (!consistency.ok) throw new Error('Publication blocked: operational data is inconsistent.');
  const business = businessData(state);
  const flows = store.flows.read();
  for (const record of business.records) {
    const flow = flows[record.id];
    if (!flow || record.id === ids.request) continue;
    Object.assign(record, {
      status: statusForStep(flow.step, flow.held), satelliteId: flow.satelliteId ?? record.satelliteId, acquisitionAt: flow.acquisitionAt ?? record.acquisitionAt,
      passId: stepIndex(flow.step) >= 3 ? record.passId ?? `GP-FLOW-${record.id}` : null, stationId: flow.stationId ?? ('stationId' in record ? record.stationId : null), deliveredAt: flow.deliveredAt ?? record.deliveredAt,
    });
  }
  const entities = integrationModel(state, business);
  const evaluation = evaluateOperations(state);
  const manualPlanning = {
    assessments: state.planningAssessments.filter(review => review.planVersion === state.planVersion && review.requestVersion === state.requestVersion),
    estimates: evaluation.flatMap(option => option.passes.map(pass => ({ opportunityId: option.id, passId: pass.id, ...planningDeliveryEstimate(state, option, pass) }))),
  };
  const fleet = satellitesAt(state.clock);
  const retryNeeded = state.attempt === 2 || business.quality && !business.quality.acceptable;
  const queueAvailableAt = retryNeeded ? attica.retry.processingStart : processingAvailableAt;
  const common = { requestId: ids.request, scenarioId: state.scenarioId, revision: state.revision, simulated: true };
  const projections = {
    portal: customerPortal(state),
    tasking: { ...common, requests: business.records, customers, request: state.request, validation: intakeValidation(state) },
    planner: { ...common, evaluation, manualPlanning, missionPlan: business.missionPlan, acquisitionPlans: entities.acquisitionPlans, acquisitionReservations: entities.acquisitionReservations, qualityEvents: entities.events, activities: business.records, satellites: fleet },
    control: { ...common, missionPlan: business.missionPlan, commandPlan: business.commandPlan, commandPlanRevisions: entities.commandPlanRevisions, authorizations: entities.authorizations, executionRecords: entities.executionRecords, checks: commandChecks(state), acquisition: business.acquisition, scheduledActivities: business.records.filter(record => record.status === 'Scheduled'), approvals: state.audit.filter(event => /approved|released/.test(event.action)) },
    ground: { ...common, stations, passes, reservations: groundReservations, allocations: business.records.flatMap(record => {
      const pass = passes.find(item => item.id === record.passId);
      return pass ? [{ requestId: record.id, passId: pass.id, satelliteId: pass.satelliteId, stationId: pass.stationId, antennaId: pass.antennaId, start: pass.start, end: pass.end }] : [];
    }), transferSessions: entities.transferSessions, transferManifests: entities.transferManifests, booking: business.booking, incidents: business.incidents, agriculturePassId: state.movedAgricultureBooking ? 'GP-AGR-2' : 'GP-AGR-1' },
    production: { ...common, rawDataset: business.rawDataset, rawDatasets: entities.rawDatasets, jobs: business.jobs, products: business.products, qualityReports: entities.qualityReports, integrationEvents: entities.events, delivery: business.delivery, queue: business.queue, resource: { ...processingResource, availableAt: queueAvailableAt }, steps: processingSteps, quality: business.quality, attempts: business.attempts },
    delivery: { ...common, products: business.products, delivery: business.delivery },
    occ: { ...common, journey: journey(state), audit: state.audit, phase: state.phase },
  } satisfies Record<SystemId, object>;
  const path = journey(state);
  const delivered = business.delivery?.at;
  const remainingMin = minutes(state.clock, state.request.deadline);
  const lateMin = delivered ? Math.max(0, minutes(state.request.deadline, delivered)) : null;
  const queueForecastDeliveryAt = retryNeeded ? attica.deliveredAt : plus(attica.first.reviewedAt, 5);
  return {
    simulated: true as const, fabricConnected: false as const, state, business, workflow: workflowModel(business.records, state, flows), entities, evaluation, manualPlanning, consistency,
    scenarioClock: scenarioClock(state), groundReservations,
    reference: { ids, customers, satellites: fleet, stations, passes, aoi, emergency, processingSteps, processingResource, catalog, applications },
    intakeValidation: intakeValidation(state), commandChecks: commandChecks(state), commandSequence: commandSequence(state), journey: path,
    sla: { id: 'SLA-GR-EMERGENCY', deadline: state.request.deadline, targetMinutes: 240, contractualAllowanceMin: state.request.submittedAt ? minutes(state.request.submittedAt, state.request.deadline) : 240, remainingMin, lateMin, queueAvailableAt, queueForecastDeliveryAt, forecastAssumptions: retryNeeded ? 'Replacement optical observation, new human approvals, Svalbard reception and scheduled product release. Original deadline is unchanged.' : 'First acquisition forecast assumes an interpretable target after processing and quality review. It is not a confirmed delivery or measured image suitability.', status: delivered ? lateMin! > 0 ? 'Breached' : 'Met' : remainingMin < 0 ? 'Breached' : state.request.submittedAt && Date.parse(queueForecastDeliveryAt) > Date.parse(state.request.deadline) || remainingMin <= 60 ? 'At risk' : 'Open' },
    systems: projections,
    mcp: { endpoint: 'http://127.0.0.1:5196/mcp', readOnly: true as const, tools: toolNames, resources: resourceUris },
  };
}
export type OperationsSnapshot = ReturnType<typeof snapshot>;
export function getSystem(store: Store, system: SystemId) { return snapshot(store).systems[system]; }
export function productManifest(store: Store, productId: string, customerOnly = false) {
  const state = store.read();
  const data = businessData(state);
  const product = data.products.find(item => item.id === productId && item.publishedAt && (!customerOnly || item.customerId === ids.customer));
  if (!product) return null;
  return {
    simulated: true, productId: product.id, requestId: product.requestId, customerId: product.customerId,
    product: product.name, crs: aoi.crs, ...(product.requestId === ids.request ? { bbox: aoi.bbox, referenceDatasetId: emergency.baseline.id } : {}),
    sensor: satellites.find(satellite => satellite.id === product.satelliteId)!.sensor, quality: product.quality, publishedAt: product.publishedAt, deliveredAt: product.deliveredAt,
    ...(customerOnly ? {} : { acquisitionId: product.acquisitionId, satelliteId: product.satelliteId, rawDatasetId: product.rawId, processingJobId: product.jobId }),
    assets: [], note: 'Metadata manifest only. No scientific raster or fire-detection result is generated by this local application.',
  };
}
export { systemIds };
