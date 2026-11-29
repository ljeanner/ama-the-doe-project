import type { BusinessData } from './service.js';
import type { OperationsState } from './operations.js';

export function integrationModel(state: OperationsState, business: BusinessData) {
  const acquisitionPlans = business.attempts.flatMap(attempt => attempt.missionPlan && attempt.acquisition ? [{
    id: `${attempt.missionPlan.id}-V${attempt.missionPlan.version}`, version: attempt.missionPlan.version,
    requestId: attempt.missionPlan.requestId, status: attempt.missionPlan.status,
    acquisitionIds: [attempt.acquisition.id],
  }] : []);
  const acquisitionReservations = business.attempts.flatMap(attempt => attempt.missionPlan?.status === 'Approved' && attempt.acquisition ? [{
    id: `ARSV-${state.request.id}-V${attempt.missionPlan.version}`,
    planId: `${attempt.missionPlan.id}-V${attempt.missionPlan.version}`,
    acquisitionIds: [attempt.acquisition.id], satelliteId: attempt.acquisition.satelliteId,
    start: attempt.acquisition.start, end: attempt.acquisition.end,
    status: attempt.acquisition.completedAt ? 'Executed' : 'Reserved',
  }] : []);
  const transferSessions = business.attempts.flatMap(attempt => attempt.booking ? [{
    id: `TS-${attempt.booking.id}`, reservationId: attempt.booking.id, passId: attempt.booking.passId,
    satelliteId: attempt.booking.satelliteId, stationId: attempt.booking.stationId,
    start: attempt.booking.start, end: attempt.booking.end, volumeGb: attempt.booking.volumeGb,
    status: attempt.rawDataset ? 'Received' : attempt.acquisition?.completedAt ? 'Awaiting reception' : 'Authorized reservation; not executed',
    receivedAt: attempt.rawDataset?.receivedAt ?? null,
  }] : []);
  const transferManifests = business.attempts.flatMap(attempt => attempt.booking && attempt.acquisition ? [{
    id: `DTM-${attempt.booking.id}`, sessionId: `TS-${attempt.booking.id}`,
    items: [{ acquisitionId: attempt.acquisition.id, rawDatasetIds: attempt.rawDataset ? [attempt.rawDataset.id] : [], volumeGb: attempt.booking.volumeGb }],
    checksum: attempt.rawDataset?.checksum ?? null,
    storageReference: null,
  }] : []);
  const rawDatasets = business.attempts.flatMap(attempt => attempt.rawDataset ? [{
    ...attempt.rawDataset, storageReference: null, access: 'Metadata only; image store not connected',
  }] : []);
  const processingJobs = business.jobs.map(job => ({
    id: job.id, status: job.status, inputDatasetIds: [job.rawId], outputProductIds: job.productId ? [job.productId] : [],
    start: job.expectedStart, durationMin: job.durationMin,
  }));
  const imageProducts = business.products.map(product => ({
    id: product.id, requestIds: [product.requestId], processingJobIds: [product.jobId],
    inputDatasetIds: [product.rawId], quality: product.quality, storageReference: null,
    rasterAccess: 'Not connected', publishedAt: product.publishedAt,
  }));
  const qualityReports = business.attempts.flatMap(attempt => attempt.quality ? [{
    ...attempt.quality, attempt: attempt.attempt,
  }] : []);
  const events = state.audit.flatMap(event => {
    const report = qualityReports.find(report => report.attempt === event.attempt && !report.acceptable);
    return event.action === 'Quality hold placed' && report ? [{
      id: `INTEGRATION-${event.id}`, type: 'IMAGE_QUALITY_FAILED' as const, at: event.at,
      source: 'GeoFactory', target: 'OrbitPlanner', requestId: event.requestId,
      productId: report.productId, qualityReportId: report.id, reason: event.detail,
      recommendation: 'Request a replacement acquisition with new planning and command authorizations.',
    }] : [];
  });
  const commandPlanRevisions = business.attempts.flatMap(attempt => attempt.commandPlan ? [{
    id: `${attempt.commandPlan.id}-V${attempt.commandPlan.version}`,
    acquisitionPlanId: `${attempt.commandPlan.missionPlanId}-V${attempt.commandPlan.version}`,
    version: attempt.commandPlan.version, approvedAt: attempt.commandPlan.approvedAt,
    releasedAt: attempt.commandPlan.releasedAt, commands: attempt.commandPlan.commands,
  }] : []);
  const authorizations = state.audit.filter(event => ['Command plan approved', 'Activity released'].includes(event.action));
  const executionRecords = state.audit.filter(event => ['Command upload acknowledged', 'Acquisition completed', 'Raw dataset received'].includes(event.action));
  return {
    acquisitionPlans, acquisitionReservations, transferSessions, transferManifests, rawDatasets,
    processingJobs, imageProducts, qualityReports, events, commandPlanRevisions, authorizations, executionRecords,
    telemetrySource: 'Seeded engineering snapshot; no live telemetry ingestion',
    cardinalityBoundary: 'Array-based relationships support explicit lineage without assuming one acquisition per transfer or one input per job. The executable reference journey has one acquisition per plan and one direct transfer per observation; general multi-acquisition plans, split/combined transfers and laser relays are not implemented.',
  };
}
