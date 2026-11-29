import { test } from 'node:test';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../server/store.js';
import {
  actionInput, at, attica, attemptIds, backgroundOrders, commandChecks, evaluateOperations, ids, initialOperations,
  intakeReview, intakeValidation, journey, operationsSchema, opportunities, passOptions, planningReviewChecks,
  transition, verifyOperations, type Action,
} from '../server/operations.js';
import { customerPortal, productManifest, scenarioClock, snapshot } from '../server/service.js';
import { applications, businessApplications, coreApplications } from '../server/applications.js';
import { FIRST_CONTACT, RETRY_CONTACT, contactTimestamp, satelliteAt, FIRST_ORBIT } from '../../scenarios/attica.js';

type Draft<T> = T extends { revision: number } ? Omit<T, 'revision'> : never;
const acceptance = { action: 'accept', reviewed: true, checks: intakeReview } as const;
function fixture(now?: () => number) {
  const dir = mkdtempSync(join(tmpdir(), 'mission-operations-')), file = join(dir, 'state.json');
  const store = new Store(file, now);
  const apply = (action: Draft<Action>) => store.apply({ ...action, revision: store.read().revision } as Action);
  const intake = () => { apply({ action: 'submit' }); apply({ action: 'set-clock', running: false, speed: 1 }); apply(acceptance); };
  const prepared = (opportunityId: string = ids.opportunity, first = true) => {
    if (first) intake();
    apply({ action: 'evaluate' });
    const option = evaluateOperations(store.read()).find(option => option.id === opportunityId)!;
    apply({ action: 'review-option', opportunityId, planVersion: store.read().planVersion, disposition: 'retain', passId: option.estimate?.id ?? null, checks: planningReviewChecks, note: 'Source records inspected and this acquisition retained by the mission planner.', deadlineAcknowledged: true });
    apply({ action: 'select', opportunityId, planVersion: store.read().planVersion });
  };
  const released = (passId = 'GP-99182', opportunityId: string = ids.opportunity, first = true) => {
    prepared(opportunityId, first);
    apply({ action: 'approve-plan' }); apply({ action: 'validate-commands' }); apply({ action: 'approve-commands' });
    apply({ action: 'book-pass', passId, planVersion: store.read().planVersion });
    apply({ action: 'release', confirmed: true });
  };
  const processed = (retry = false) => {
    released(retry ? 'GP-99186' : 'GP-99182', retry ? attica.retry.opportunityId : ids.opportunity, !retry);
    for (const action of ['uplink', 'acquire', 'receive', 'enqueue', 'prioritize', 'process'] as const) apply({ action });
  };
  const retry = () => {
    processed();
    apply({ action: 'hold-quality', note: 'Cloud and smoke obscure the target; insufficient usable optical coverage.' });
    apply({ action: 'replan', note: 'Replacement optical acquisition required for the original customer request.' });
  };
  return { file, store, apply, intake, prepared, released, processed, retry, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}
test('simplified mission shortcuts preserve full audited lineage, human authorization and the failed-image replacement journey', () => {
  const f = fixture(() => Date.parse('2026-11-09T15:00:00Z'));
  try {
    f.intake();
    for (const [opportunityId, passId, late] of [[ids.opportunity, 'GP-99182', false], [attica.retry.opportunityId, 'GP-99186', true]] as const) {
      f.apply({ action: 'prepare-mission', opportunityId, passId, planVersion: f.store.read().planVersion, reviewed: true, deadlineAcknowledged: late });
      assert.equal(f.store.read().phase, 'plan-approved');
      assert.equal(f.store.read().commandApprovalVersion, null);
      assert.equal(f.store.read().bookedPassId, null);
      f.apply({ action: 'attach-reservation', passId, planVersion: f.store.read().planVersion });
      f.apply({ action: 'authorize-mission', planVersion: f.store.read().planVersion, confirmed: true });
      assert.equal(f.store.read().phase, 'released');
      for (const action of ['uplink', 'acquire', 'receive', 'run-processing'] as const) f.apply({ action });
      assert.equal(f.store.read().phase, 'processed');
      assert.equal(snapshot(f.store).consistency.ok, true);
      if (!late) {
        assert.throws(() => f.apply({ action: 'deliver-product' }), /Approved product quality/);
        f.apply({ action: 'hold-quality', note: 'Measured image suitability fails; new observation required.' });
        f.apply({ action: 'replan', note: 'Replacement observation requested after measured quality failure.' });
      }
    }
    f.apply({ action: 'approve-quality' });
    f.apply({ action: 'deliver-product' });
    const data = snapshot(f.store);
    assert.equal(data.state.phase, 'delivered');
    assert.equal(data.business.delivery!.at, attica.deliveredAt);
    assert.equal(data.journey.elapsedMin, 1440);
    assert.equal(data.consistency.ok, true);
    assert.equal(new Set(data.state.audit.map(event => event.id)).size, data.state.audit.length);
    for (const name of ['Planning assessment recorded', 'Mission plan approved', 'Command checks completed', 'Command plan approved', 'Activity released', 'Processing job created', 'Processing completed', 'Product published', 'Product delivered']) assert.ok(data.state.audit.some(event => event.action === name), name);
    assert.ok(data.groundReservations.every(item => item.reservedAt.slice(0, 10) < item.start.slice(0, 10)));
    assert.ok(data.state.audit.filter(event => event.action === 'Ground pass allocated').every(event => event.detail.includes('no new partner booking')));
    assert.ok(data.state.completedAttempts.length === 1);
  } finally { f.cleanup(); }
});
test('simplified shortcuts fail atomically without bypassing consent, expired windows or source prohibitions', () => {
  let now = Date.parse('2026-11-09T15:00:00Z');
  const f = fixture(() => now);
  try {
    f.intake();
    const before = readFileSync(f.file, 'utf8');
    assert.throws(() => f.apply({ action: 'prepare-mission', opportunityId: 'OPP-7710', passId: 'GP-BG-1739', planVersion: f.store.read().planVersion, reviewed: true, deadlineAcknowledged: false }), /Protected activity/);
    assert.equal(readFileSync(f.file, 'utf8'), before);
    assert.throws(() => f.apply({ action: 'prepare-mission', opportunityId: attica.retry.opportunityId, passId: 'GP-99186', planVersion: f.store.read().planVersion, reviewed: true, deadlineAcknowledged: false }), /deadline/);
    assert.equal(readFileSync(f.file, 'utf8'), before);
    f.apply({ action: 'prepare-mission', opportunityId: ids.opportunity, passId: 'GP-99182', planVersion: f.store.read().planVersion, reviewed: true, deadlineAcknowledged: false });
    const planned = readFileSync(f.file, 'utf8');
    assert.throws(() => f.apply({ action: 'authorize-mission', planVersion: f.store.read().planVersion, confirmed: true }), /Attach a ground contact/);
    assert.equal(readFileSync(f.file, 'utf8'), planned);
    assert.equal(actionInput.safeParse({ action: 'authorize-mission', revision: 1, planVersion: 1, confirmed: false }).success, false);
    assert.equal(actionInput.safeParse({ action: 'prepare-mission', revision: 1, planVersion: 1, opportunityId: ids.opportunity, passId: 'GP-99182', reviewed: false, deadlineAcknowledged: false }).success, false);
    f.apply({ action: 'attach-reservation', passId: 'GP-99182', planVersion: f.store.read().planVersion });
    const attached = readFileSync(f.file, 'utf8');
    assert.throws(() => f.apply({ action: 'authorize-mission', planVersion: f.store.read().planVersion + 1, confirmed: true }), /Outdated plan/);
    assert.equal(readFileSync(f.file, 'utf8'), attached);
    f.apply({ action: 'authorize-mission', planVersion: f.store.read().planVersion, confirmed: true });
    for (const action of ['uplink', 'acquire', 'receive'] as const) f.apply({ action });
    f.apply({ action: 'set-clock', running: true, speed: 600 });
    now += 10_000;
    const received = readFileSync(f.file, 'utf8');
    assert.throws(() => f.apply({ action: 'run-processing' }), /reference processing start has passed/);
    assert.equal(readFileSync(f.file, 'utf8'), received);
    assert.equal(f.store.read().phase, 'received');
  } finally { f.cleanup(); }
});
test('25 parallel requests have stage-appropriate references, finite queue slots and customer-scoped products', () => {
  const f = fixture();
  try {
    const data = snapshot(f.store);
    assert.equal(data.business.records.length, 25);
    assert.equal(backgroundOrders.length, 24);
    assert.equal(new Set(data.business.records.map(record => record.id)).size, 25);
    assert.equal(new Set(data.business.records.map(record => record.customerId)).size, 8);
    assert.equal(data.business.records.filter(record => record.status === 'Awaiting validation').length, 5);
    assert.equal(data.business.records.filter(record => record.status === 'Ready for planning').length, 3);
    assert.equal(data.business.records.filter(record => record.status === 'Scheduled').length, 6);
    assert.equal(data.business.queue.running, 1);
    assert.equal(data.business.queue.queued, 4);
    for (const record of data.business.records.filter(record => ['Awaiting validation', 'Ready for planning'].includes(record.status))) {
      assert.equal(record.satelliteId, null);
      assert.equal(record.acquisitionAt, null);
      assert.equal(record.passId, null);
      assert.equal(record.rawId, null);
      assert.equal(record.jobId, null);
      assert.equal(record.productId, null);
    }
    for (const job of data.business.jobs) {
      assert.ok(Number.isFinite(job.durationMin) && job.durationMin > 0);
      assert.ok(Date.parse(job.createdAt!) <= Date.parse(job.expectedStart));
      const request = data.business.records.find(record => record.id === job.requestId)!;
      assert.equal(job.rawId, request.rawId);
      assert.equal(job.satelliteId, request.satelliteId);
      assert.equal(job.id, request.jobId);
    }
    assert.deepEqual(data.systems.tasking.requests, data.business.records);
    assert.deepEqual(data.systems.planner.activities, data.business.records);
    assert.deepEqual(data.systems.production.jobs, data.business.jobs);
    assert.deepEqual(data.systems.delivery.products, data.business.products);
    assert.equal(data.consistency.ok, true);
    assert.ok(data.consistency.checks.find(check => check.name === 'Reference resource allocations')?.ok);
    assert.equal(data.business.products.find(product => product.requestId === 'AR-1798')!.quality, 'On hold');
    assert.equal(data.business.products.find(product => product.requestId === 'AR-1799')!.status, 'Ready to publish');
    assert.ok(data.systems.portal.orders.every(order => data.business.records.find(record => record.id === order.id)?.customerId === ids.customer));
    assert.equal(data.systems.portal.orders.length, 3);
    assert.equal(data.systems.portal.products.length, 1);
    assert.equal(data.systems.portal.products[0].requestId, 'AR-1826');
    const initialReferences = JSON.stringify(backgroundOrders);
    f.intake();
    assert.equal(JSON.stringify(backgroundOrders), initialReferences, 'Attica decisions must not mutate reference orders');
  } finally { f.cleanup(); }
});
test('four core application contracts preserve sources, locality and the five-agent boundary', () => {
  assert.deepEqual(coreApplications.map(app => app.app), ['OrbitPlanner', 'GroundLink', 'GeoFactory', 'MissionControl']);
  assert.equal(businessApplications.length, 6);
  assert.equal(applications.find(app => app.id === 'delivery')!.category, 'view');
  assert.equal(applications.find(app => app.id === 'occ')!.category, 'view');
  const tasking = applications.find(app => app.id === 'tasking')!;
  assert.ok(tasking.sources.some(source => source.name === 'CRM'));
  assert.ok(tasking.sources.some(source => source.name === 'SharePoint'));
  assert.match(tasking.agents, /Tasking Intake Agent.*Priority Negotiation Agent/);
  assert.match(applications.find(app => app.id === 'production')!.agents, /Product Delivery Agent/);
  assert.match(applications.find(app => app.id === 'ground')!.agents, /Downlink & Processing Agent/);
  assert.match(applications.find(app => app.id === 'control')!.boundary, /no direct telecommands/);
  assert.ok(coreApplications.every(app => app.targetApi.length > 0 && app.hosting.includes('On-prem')));
});
test('integration entities retain both observations, explicit transfer/job links and quality failure events without serving pixels', () => {
  const f = fixture();
  try {
    let data = snapshot(f.store);
    assert.deepEqual(data.entities.transferSessions, []);
    assert.deepEqual(data.entities.events, []);
    assert.deepEqual(data.entities.authorizations, []);
    f.retry();
    data = snapshot(f.store);
    assert.equal(data.entities.events.length, 1);
    assert.equal(data.entities.events[0].type, 'IMAGE_QUALITY_FAILED');
    assert.equal(data.entities.events[0].target, 'OrbitPlanner');
    assert.ok(data.state.audit.some(event => data.entities.events[0].id === `INTEGRATION-${event.id}`));
    const failureId = data.entities.events[0].id;
    f.processed(true);
    data = snapshot(f.store);
    assert.equal(data.entities.acquisitionPlans.length, 2);
    assert.equal(new Set(data.entities.acquisitionPlans.map(plan => plan.id)).size, 2);
    assert.equal(data.entities.acquisitionReservations.length, 2);
    assert.equal(data.entities.transferSessions.length, 2);
    assert.equal(data.entities.transferManifests.length, 2);
    assert.equal(data.entities.rawDatasets.length, 2);
    assert.equal(data.entities.qualityReports.length, 2);
    assert.equal(data.entities.commandPlanRevisions.length, 2);
    assert.equal(data.entities.authorizations.length, 4);
    assert.equal(data.entities.executionRecords.length, 6);
    assert.equal(data.entities.events.length, 1);
    assert.equal(data.entities.events[0].id, failureId);
    for (const manifest of data.entities.transferManifests) {
      assert.ok(data.entities.transferSessions.some(session => session.id === manifest.sessionId && session.status === 'Received'));
      assert.equal(manifest.checksum, 'Verified');
      assert.equal(manifest.storageReference, null);
      for (const item of manifest.items) {
        assert.ok(data.entities.acquisitionPlans.some(plan => plan.acquisitionIds.includes(item.acquisitionId)));
        assert.ok(item.rawDatasetIds.every(id => data.entities.rawDatasets.some(raw => raw.id === id)));
      }
    }
    assert.ok(data.entities.rawDatasets.every(raw => raw.storageReference === null));
    assert.ok(data.entities.imageProducts.every(product => product.rasterAccess === 'Not connected' && product.storageReference === null));
    assert.deepEqual(data.systems.ground.transferManifests, data.entities.transferManifests);
    assert.deepEqual(data.systems.production.qualityReports, data.entities.qualityReports);
    assert.deepEqual(data.systems.planner.qualityEvents, data.entities.events);
    const portal = customerPortal(f.store.read());
    assert.equal(portal.imageAccess.mode, 'metadata-only');
    assert.equal('entities' in portal, false);
    assert.equal('applications' in portal, false);
    assert.equal(JSON.stringify(portal).includes('DTM-'), false);
  } finally { f.cleanup(); }
});
test('clock starts atomically on submission, never before it, and measures from actual receipt after draft preparation', () => {
  let now = Date.parse('2026-11-06T20:00:00Z');
  const f = fixture(() => now);
  try {
    assert.equal(scenarioClock(f.store.read()).startedAt, null);
    assert.throws(() => f.apply({ action: 'set-clock', running: true, speed: 1 }), /Submit the request first/);
    f.apply({ action: 'set-clock', running: false, speed: 30 });
    const { id, customerId, submittedAt, sensor, product, ...request } = f.store.read().request;
    f.apply({ action: 'edit-request', request: { ...request, title: 'Emergency afternoon acquisition' } });
    const draft = f.store.read();
    assert.equal(draft.clockControl.running, false);
    assert.equal(scenarioClock(draft).startedAt, null);
    now += 60_000;
    assert.equal(f.store.read().clock, draft.clock);
    const submitted = f.apply({ action: 'submit' });
    assert.equal(submitted.request.submittedAt, draft.clock);
    assert.equal(scenarioClock(submitted).startedAt, submitted.clock);
    assert.equal(submitted.clockControl.running, true);
    assert.equal(submitted.clockControl.speed, 30);
    assert.equal(submitted.clockControl.anchoredAt, new Date(now).toISOString());
    now += 1000;
    assert.equal(Date.parse(f.store.read().clock) - Date.parse(submitted.request.submittedAt!), 30_000);
    assert.equal(verifyOperations(f.store.read()).ok, true);
  } finally { f.cleanup(); }
});
test('morning timeline migration preserves bytes and decisions, retimes geometry, and respects an explicit pause', () => {
  const f = fixture();
  try {
    f.processed();
    const afternoon = f.store.read();
    const morning = JSON.stringify({ ...afternoon, scenarioId: 'attica-20260714', revision: 229 }).replace(/2026-07-(?:14|15|16)T\d{2}:\d{2}:\d{2}\.\d{3}Z/g, value => new Date(Date.parse(value) - 6 * 3600_000).toISOString());
    writeFileSync(f.file, morning);
    const migrated = f.store.read();
    assert.equal(migrated.revision, 230);
    assert.equal(migrated.planVersion, afternoon.planVersion);
    assert.equal(migrated.scenarioId, attica.id);
    assert.equal(migrated.clock, afternoon.clock);
    assert.equal(migrated.request.submittedAt, attica.start);
    assert.equal(migrated.request.deadline, attica.deadline);
    assert.equal(migrated.approvedPlanVersion, afternoon.approvedPlanVersion);
    assert.equal(migrated.clockControl.running, false);
    assert.equal(readFileSync(`${f.file}.before-afternoon-r229.json`, 'utf8'), morning);
    assert.equal(snapshot(f.store).consistency.ok, true);
    assert.equal(f.store.read().revision, 230);
    const submittedMorning = { ...initialOperations(231), scenarioId: 'attica-20260714', phase: 'submitted', request: { ...initialOperations().request, submittedAt: attica.start }, audit: [{ id: 'EVT-0232', requestId: ids.request, attempt: 1, system: 'portal', action: 'Request submitted', actor: attica.customer, startedAt: attica.start, at: attica.start, detail: `Deadline ${attica.deadline}` }] };
    writeFileSync(f.file, JSON.stringify(submittedMorning).replace(/2026-07-(?:14|15|16)T\d{2}:\d{2}:\d{2}\.\d{3}Z/g, value => new Date(Date.parse(value) - 6 * 3600_000).toISOString()));
    assert.equal(f.store.read().clockControl.running, true);
    assert.equal(f.store.read().request.submittedAt, attica.start);
  } finally { f.cleanup(); }
});
test('shared clock materializes seconds without writes, survives restart and reanchors speed changes continuously', () => {
  let now = Date.parse('2026-11-05T10:00:00Z');
  const f = fixture(() => now);
  try {
    f.intake();
    const initial = snapshot(f.store);
    f.apply({ action: 'set-clock', running: true, speed: 10 });
    const committed = readFileSync(f.file, 'utf8');
    const revision = f.store.read().revision;
    now += 2250;
    const advanced = snapshot(f.store);
    assert.equal(Date.parse(advanced.state.clock) - Date.parse(initial.state.clock), 22_000);
    assert.equal(advanced.state.revision, revision);
    assert.equal(readFileSync(f.file, 'utf8'), committed);
    assert.equal(new Store(f.file, () => now).read().clock, advanced.state.clock);
    assert.equal(customerPortal(f.store.read()).clock, advanced.state.clock);
    assert.notEqual(advanced.reference.satellites.find(s => s.id === 'OPT-02')!.lat, initial.reference.satellites.find(s => s.id === 'OPT-02')!.lat);
    assert.equal(advanced.consistency.ok, true);
    assert.equal(advanced.state.audit.length, initial.state.audit.length + 1);
    assert.equal(journey(advanced.state).activeMin, journey(initial.state).activeMin);
    assert.ok(journey(advanced.state).waitingMin > journey(initial.state).waitingMin);
    f.apply({ action: 'set-clock', running: true, speed: 60 });
    assert.equal(f.store.read().clock, advanced.state.clock);
    now += 1000;
    assert.equal(Date.parse(f.store.read().clock) - Date.parse(advanced.state.clock), 60_000);
    f.apply({ action: 'set-clock', running: false, speed: 60 });
    const paused = f.store.read();
    now += 3_600_000;
    assert.equal(new Store(f.file, () => now).read().clock, paused.clock);
    assert.equal(paused.audit.at(-1)!.at, paused.clock);
    assert.equal(paused.clockControl.anchoredAt, null);
    assert.equal(verifyOperations(paused).ok, true);
    assert.throws(() => f.store.apply({ action: 'set-clock', revision, running: true, speed: 1 }), /data has changed/);
    f.apply({ action: 'reset' });
    assert.equal(f.store.read().clock, attica.start);
    assert.deepEqual(f.store.read().clockControl, { running: false, speed: 1, anchoredAt: null });
    assert.equal(f.store.read().request.submittedAt, null);
    assert.equal(f.store.read().audit.length, 0);
  } finally { f.cleanup(); }
});
test('running clock preserves approvals but expires reference starts without generating telemetry or late success', () => {
  let now = Date.parse('2026-11-05T10:00:00Z');
  const f = fixture(() => now);
  try {
    f.released();
    const plan = f.store.read().approvedPlanVersion;
    f.apply({ action: 'set-clock', running: true, speed: 1 });
    now += 31_000;
    assert.equal(f.store.read().approvedPlanVersion, plan);
    assert.equal(f.store.read().phase, 'released');
    assert.throws(() => f.apply({ action: 'uplink' }), /TT&C upload window/);
    assert.equal(snapshot(f.store).consistency.ok, true);
    f.apply({ action: 'reset' }); f.released();
    f.apply({ action: 'uplink' }); f.apply({ action: 'acquire' });
    f.apply({ action: 'set-clock', running: true, speed: 600 });
    now += 1000;
    assert.throws(() => f.apply({ action: 'receive' }), /reference reception start has passed/);
    assert.equal(f.store.read().phase, 'acquired');
    assert.equal(snapshot(f.store).business.rawDataset, null);
    assert.equal(snapshot(f.store).consistency.ok, true);
    f.apply({ action: 'reset' }); f.released();
    for (const action of ['uplink', 'acquire', 'receive', 'enqueue', 'prioritize'] as const) f.apply({ action });
    f.apply({ action: 'set-clock', running: true, speed: 600 });
    now += 1000;
    assert.throws(() => f.apply({ action: 'process' }), /reference processing start has passed/);
    assert.equal(f.store.read().phase, 'queued');
    assert.equal(snapshot(f.store).consistency.ok, true);
  } finally { f.cleanup(); }
});
test('clock horizons are explicit, resettable, monotonic and do not create approvals', () => {
  let now = Date.parse('2026-11-05T10:00:00Z');
  const f = fixture(() => now);
  try {
    f.apply({ action: 'submit' });
    f.apply({ action: 'set-clock', running: true, speed: 600 });
    now -= 1000;
    assert.equal(f.store.read().clock, attica.start);
    now += 1_000_000;
    const horizon = snapshot(f.store);
    assert.equal(horizon.scenarioClock.horizonReached, true);
    assert.equal(horizon.state.clock, at('14:00', 2));
    assert.equal(horizon.state.phase, 'submitted');
    assert.equal(horizon.state.approvedPlanVersion, null);
    assert.equal(horizon.state.audit.length, 2);
    assert.throws(() => f.apply({ action: 'set-clock', running: true, speed: 10 }), /48-hour scenario horizon/);
    f.apply({ action: 'set-clock', running: false, speed: 600 });
    assert.equal(verifyOperations(f.store.read()).ok, true);
    assert.equal(actionInput.safeParse({ action: 'set-clock', revision: 1, running: true, speed: 2 }).success, false);
    assert.equal(actionInput.safeParse({ action: 'set-clock', revision: 1, running: true, speed: 10, clock: at('14:01') }).success, false);
  } finally { f.cleanup(); }
});
test('legacy clock-less state remains paused without rewriting bytes and frozen corruption remains rejected', () => {
  const f = fixture();
  try {
    f.intake();
    const { clockControl, ...legacy } = f.store.read();
    writeFileSync(f.file, JSON.stringify(legacy));
    const committed = readFileSync(f.file, 'utf8');
    assert.deepEqual(f.store.read().clockControl, { running: false, speed: 1, anchoredAt: null });
    assert.equal(readFileSync(f.file, 'utf8'), committed);
    writeFileSync(f.file, JSON.stringify({ ...legacy, clock: at('14:03') }));
    assert.throws(() => f.store.read(), /Chronological audit/);
  } finally { f.cleanup(); }
});
test('customer milestones are actual, distinguish intake from mission approval and retain failed observation dates', () => {
  const f = fixture();
  try {
    assert.ok(customerPortal(f.store.read()).milestones.every(row => row.at === null));
    f.intake();
    let rows = customerPortal(f.store.read()).milestones;
    assert.equal(rows.find(row => row.id === 'received')!.at, at('14:00'));
    assert.equal(rows.find(row => row.id === 'accepted')!.at, at('14:02'));
    assert.equal(rows.find(row => row.id === 'scheduled')!.at, null);
    f.apply({ action: 'reset' }); f.retry();
    rows = customerPortal(f.store.read()).milestones;
    assert.equal(rows.find(row => row.id === 'attempt-1-acquired')!.at, at('14:12:38'));
    assert.equal(rows.find(row => row.id === 'attempt-1-quality-held')!.at, at('14:55'));
    assert.equal(rows.find(row => row.id === 'acquired')!.at, null);
    f.processed(true); f.apply({ action: 'approve-quality' }); f.apply({ action: 'publish' }); f.apply({ action: 'deliver' });
    rows = customerPortal(f.store.read()).milestones;
    assert.equal(rows.find(row => row.id === 'acquired')!.at, at('12:50:38', 1));
    assert.equal(rows.find(row => row.id === 'delivered')!.at, at('14:00', 1));
    assert.ok(rows.every(row => Object.keys(row).sort().join(',') === 'at,id,label'));
    assert.ok(!JSON.stringify(rows).match(/CP-|GP-|JOB-|CUST-DEFENCE/));
  } finally { f.cleanup(); }
});
test('shared incident, fleet, date, AOI and eight projections are coherent before any event', () => {
  const f = fixture();
  try {
    const data = snapshot(f.store);
    assert.equal(data.consistency.ok, true);
    assert.equal(Object.keys(data.systems).length, 8);
    assert.equal(data.state.scenarioId, attica.id);
    assert.equal(data.state.clock, attica.start);
    assert.equal(data.state.request.title, attica.title);
    assert.equal(data.state.request.deadline, attica.deadline);
    assert.equal(data.reference.satellites.length, 30);
    assert.equal(data.reference.satellites.filter(s => s.sensor === 'OPTICAL').length, 15);
    assert.equal(data.reference.stations.find(station => station.id === attica.stationId)!.lat, 78.23);
    assert.equal(data.business.records.length, 25);
    assert.equal(data.business.products.length, 4);
    assert.equal(data.business.products.filter(product => product.publishedAt).length, 2);
    assert.equal(data.business.rawDataset, null);
    assert.equal(data.business.commandPlan, null);
    assert.equal(data.business.booking, null);
    assert.equal(data.sla.queueAvailableAt, attica.first.processingStart);
    assert.equal(data.systems.production.resource.availableAt, data.sla.queueAvailableAt);
    assert.equal(data.evaluation.find(option => option.id === attica.first.opportunityId)!.offNadirDeg, attica.offNadirDeg);
    assert.ok(attica.swathKm >= attica.aoi.radiusKm * 2);
    assert.equal(data.sla.queueForecastDeliveryAt, at('15:00'));
    assert.equal(JSON.parse(readFileSync(f.file, 'utf8')).schemaVersion, 3);
  } finally { f.cleanup(); }
});
test('analytic OPT-02 position is the same as the film at acquisition', () => {
  const f = fixture();
  try {
    f.released(); f.apply({ action: 'uplink' }); f.apply({ action: 'acquire' });
    const satellite = snapshot(f.store).reference.satellites.find(sat => sat.id === attica.first.satelliteId)!;
    const film = satelliteAt(FIRST_ORBIT, 12 * 60 + attica.collectionSeconds);
    assert.ok(Math.abs(satellite.lat - film.lat) < 1e-8);
    assert.ok(Math.abs(satellite.lng - film.lon) < 1e-8);
  } finally { f.cleanup(); }
});
test('manual assessment is required, persists, and never assigns or advances the clock', () => {
  const f = fixture();
  try {
    f.intake(); f.apply({ action: 'evaluate' });
    const before = f.store.read();
    assert.throws(() => f.apply({ action: 'select', opportunityId: ids.opportunity, planVersion: before.planVersion }), /retained manual assessment/);
    assert.equal(snapshot(f.store).manualPlanning.assessments.length, 0);
    const review = { action: 'review-option', opportunityId: ids.opportunity, planVersion: before.planVersion, disposition: 'retain', passId: 'GP-99182', checks: planningReviewChecks, note: 'Optical window and chosen Svalbard pass checked against processing capacity.', deadlineAcknowledged: false } as const;
    assert.equal(actionInput.safeParse({ ...review, revision: before.revision, checks: { ...planningReviewChecks, weather: false } }).success, false);
    assert.throws(() => f.apply({ ...review, passId: 'GP-99186' }), /does not match/);
    assert.throws(() => f.apply({ ...review, passId: null }), /choose a compatible ground contact/);
    f.apply(review);
    const readAgain = new Store(f.file).read();
    assert.equal(readAgain.selectedOpportunityId, null);
    assert.equal(readAgain.bookedPassId, null);
    assert.equal(readAgain.clock, before.clock);
    assert.equal(readAgain.planningAssessments[0].actor, 'Mission Planner');
    assert.equal(snapshot(f.store).manualPlanning.assessments[0].disposition, 'retain');
    assert.throws(() => f.apply({ action: 'evaluate' }), /unavailable/);
    f.apply({ action: 'select', opportunityId: ids.opportunity, planVersion: before.planVersion });
    assert.equal(f.store.read().selectedOpportunityId, ids.opportunity);
    assert.equal(verifyOperations(f.store.read()).ok, true);
  } finally { f.cleanup(); }
});
test('manual exclusion is permitted but a human note cannot override technical constraints or hide a missed deadline', () => {
  const f = fixture();
  try {
    f.intake(); f.apply({ action: 'evaluate' });
    const base = { action: 'review-option', planVersion: f.store.read().planVersion, checks: planningReviewChecks, note: 'Request and source evidence reviewed by the mission planner.', deadlineAcknowledged: false } as const;
    assert.throws(() => f.apply({ ...base, opportunityId: 'OPP-7710', disposition: 'retain', passId: 'GP-BG-1739' }), /Protected activity/);
    f.apply({ ...base, opportunityId: 'OPP-7711', disposition: 'exclude', passId: null });
    assert.equal(snapshot(f.store).manualPlanning.assessments[0].disposition, 'exclude');
    assert.throws(() => f.apply({ ...base, opportunityId: attica.retry.opportunityId, disposition: 'retain', passId: 'GP-99186' }), /deadline/);
    f.apply({ ...base, opportunityId: attica.retry.opportunityId, disposition: 'retain', passId: 'GP-99186', deadlineAcknowledged: true });
    const estimate = snapshot(f.store).manualPlanning.estimates.find(item => item.opportunityId === attica.retry.opportunityId)!;
    assert.equal(estimate.queueAvailableAt, attica.retry.processingStart);
    assert.equal(estimate.meetsDeadline, false);
    assert.ok(Date.parse(estimate.processingStart) >= Date.parse(estimate.queueAvailableAt));
  } finally { f.cleanup(); }
});
test('changed sources invalidate manual assessments without erasing their history or inventing reviews for legacy records', () => {
  const f = fixture();
  try {
    f.prepared();
    const old = f.store.read();
    f.apply({ action: 'outage', stationId: attica.stationId, enabled: true });
    assert.equal(snapshot(f.store).manualPlanning.assessments.length, 0);
    assert.equal(f.store.read().planningAssessments.length, 1);
    f.apply({ action: 'evaluate' });
    assert.throws(() => f.apply({ action: 'review-option', opportunityId: ids.opportunity, planVersion: old.planVersion, disposition: 'retain', passId: 'GP-99182', checks: planningReviewChecks, note: 'Stale source review should not be reusable.', deadlineAcknowledged: false }), /Outdated plan/);
    const legacy = f.store.read();
    const { planningAssessments, ...raw } = legacy;
    raw.audit = raw.audit.filter(event => event.action !== 'Planning assessment recorded').map(event => event.action === 'Planning worksheet opened' ? { ...event, action: 'Feasibility reviewed' } : event);
    writeFileSync(f.file, JSON.stringify(raw));
    assert.deepEqual(f.store.read().planningAssessments, []);
    assert.equal(f.store.read().revision, legacy.revision);
    assert.equal(f.store.read().clock, legacy.clock);
  } finally { f.cleanup(); }
});
test('intake acceptance requires all five reviews and binds to current request version', () => {
  const f = fixture();
  try {
    assert.equal(intakeValidation(f.store.read()).canAccept, false);
    f.apply({ action: 'submit' });
    assert.equal(intakeValidation(f.store.read()).checks.length, 5);
    assert.equal(intakeValidation(f.store.read()).canAccept, true);
    assert.equal(actionInput.safeParse({ action: 'accept', revision: 2, reviewed: true }).success, false);
    assert.equal(actionInput.safeParse({ ...acceptance, revision: 2, checks: { ...intakeReview, compliance: false } }).success, false);
    f.apply(acceptance);
    assert.equal(f.store.read().phase, 'validated');
    assert.equal(intakeValidation(f.store.read()).status, 'Accepted for planning');
    assert.equal(f.store.read().intake!.requestVersion, f.store.read().requestVersion);
    assert.equal(f.store.read().selectedOpportunityId, null, 'acceptance is not a satellite assignment');
  } finally { f.cleanup(); }
});
test('clarification, resubmission and rejection are explicit customer-visible intake decisions', () => {
  const f = fixture();
  try {
    f.apply({ action: 'submit' }); f.apply({ action: 'request-info', note: 'Please confirm authorized distribution recipients.' });
    assert.equal(customerPortal(f.store.read()).status, 'Information requested');
    assert.throws(() => f.apply(acceptance), /unavailable/);
    f.apply({ action: 'resubmit' }); f.apply(acceptance);
    assert.equal(snapshot(f.store).consistency.ok, true);
    f.apply({ action: 'reset' }); f.apply({ action: 'submit' });
    f.apply({ action: 'reject', note: 'Requested recipients are not authorized.' });
    assert.equal(customerPortal(f.store.read()).status, 'Rejected');
    assert.throws(() => f.apply({ action: 'evaluate' }), /unavailable/);
  } finally { f.cleanup(); }
});
test('request amendment clears intake and all mission approvals, and requires revalidation', () => {
  const f = fixture();
  try {
    f.prepared(); f.apply({ action: 'approve-plan' }); f.apply({ action: 'validate-commands' });
    const { id, customerId, submittedAt, sensor, product, ...request } = f.store.read().request;
    f.apply({ action: 'edit-request', request: { ...request, minCoveragePct: 100 } });
    const current = f.store.read();
    assert.equal(current.phase, 'submitted');
    assert.equal(current.intake, null);
    assert.equal(current.selectedOpportunityId, null);
    assert.equal(current.commandCheckVersion, null);
    assert.throws(() => f.apply({ action: 'evaluate' }), /unavailable/);
    f.apply(acceptance);
    assert.equal(evaluateOperations(f.store.read()).filter(option => option.eligible).length, 0);
  } finally { f.cleanup(); }
});
test('optical product rejects SAR, protected OPT-01 and excessive forecast clouds', () => {
  const options = evaluateOperations(initialOperations());
  assert.match(options.find(option => option.satelliteId === 'SAR-01')!.reasons.join(), /requires optical/);
  assert.match(options.find(option => option.satelliteId === 'OPT-01')!.reasons.join(), /AR-1739/);
  assert.match(options.find(option => option.satelliteId === 'OPT-03')!.reasons.join(), /78% exceeds 20%/);
  assert.equal(options.find(option => option.id === ids.opportunity)!.eligible, true);
  assert.equal(options.find(option => option.id === attica.retry.opportunityId)!.eligible, true);
  assert.equal(options.find(option => option.id === attica.retry.opportunityId)!.estimate!.meetsDeadline, false);
});
test('read-only Svalbard outage what-if has no substitute station and does not mutate state', () => {
  const state = initialOperations();
  assert.equal(evaluateOperations(state, { stationOutage: true }).filter(option => option.eligible).length, 0);
  assert.deepEqual(state.outages, []);
  const estimate = evaluateOperations(state).find(option => option.id === ids.opportunity)!.estimate!;
  assert.equal(evaluateOperations(state, { deadline: estimate.estimatedDeliveryAt }).find(option => option.id === ids.opportunity)!.estimate!.meetsDeadline, true);
  assert.equal(evaluateOperations(state, { deadline: new Date(Date.parse(estimate.estimatedDeliveryAt) - 1000).toISOString() }).find(option => option.id === ids.opportunity)!.estimate!.meetsDeadline, false);
});
test('9 GB at 400 Mbps uses exactly the film three-minute Svalbard downlink', () => {
  const state = initialOperations();
  for (const [opportunityId, contact] of [[attica.first.opportunityId, FIRST_CONTACT], [attica.retry.opportunityId, RETRY_CONTACT]] as const) {
    const pass = passOptions(state, opportunities.find(option => option.id === opportunityId)!)[0];
    assert.equal(pass.downlinkStart, contactTimestamp(contact.start));
    assert.equal(pass.downlinkEnd, contactTimestamp(contact.downlinkEnd));
    assert.equal((Date.parse(pass.downlinkEnd) - Date.parse(pass.downlinkStart)) / 1000, 180);
    assert.ok(pass.spareCapacityGb >= 0);
  }
});
test('missing human confirmations, unknown fields and out-of-order actions are rejected', () => {
  assert.equal(actionInput.safeParse({ action: 'release', revision: 1, confirmed: false }).success, false);
  assert.equal(actionInput.safeParse({ action: 'process', revision: 1, arbitrary: true }).success, false);
  assert.equal(actionInput.safeParse({ action: 'hold-quality', revision: 1, note: 'x' }).success, false);
  assert.equal(operationsSchema.safeParse({ ...initialOperations(), request: { ...initialOperations().request, sensor: 'radar' } }).success, false);
  const f = fixture();
  try {
    for (const action of ['evaluate', 'approve-plan', 'validate-commands', 'approve-commands', 'uplink', 'acquire', 'receive', 'enqueue', 'process', 'approve-quality', 'publish', 'deliver'] as const) assert.throws(() => f.apply({ action }), /unavailable/);
    f.prepared();
    assert.throws(() => f.apply({ action: 'book-pass', passId: 'GP-99186', planVersion: f.store.read().planVersion }), /does not match/);
    f.apply({ action: 'approve-plan' }); f.apply({ action: 'validate-commands' }); f.apply({ action: 'approve-commands' });
    assert.throws(() => f.apply({ action: 'release', confirmed: true }), /ground booking/);
    f.apply({ action: 'book-pass', passId: 'GP-99182', planVersion: f.store.read().planVersion }); f.apply({ action: 'release', confirmed: true });
    assert.throws(() => f.apply({ action: 'acquire' }), /unavailable/);
    assert.throws(() => f.apply({ action: 'outage', stationId: attica.stationId, enabled: true }), /Released activity is locked/);
  } finally { f.cleanup(); }
});
test('stale revision and plan versions fail; station changes invalidate current approvals', () => {
  const f = fixture();
  try {
    f.prepared(); f.apply({ action: 'approve-plan' });
    const old = f.store.read();
    assert.throws(() => f.store.apply({ action: 'reset', revision: 1 }), /Refresh/);
    assert.throws(() => f.apply({ action: 'book-pass', passId: 'GP-99182', planVersion: old.planVersion + 1 }), /Outdated/);
    f.apply({ action: 'outage', stationId: attica.stationId, enabled: true });
    assert.equal(f.store.read().approvedPlanVersion, null);
    assert.equal(f.store.read().planVersion, old.planVersion + 1);
    assert.equal(f.store.read().phase, 'validated');
    f.apply({ action: 'evaluate' });
    assert.equal(evaluateOperations(f.store.read()).filter(option => option.eligible).length, 0);
  } finally { f.cleanup(); }
});
test('first raw image arrives, but measured quality blocks approval, publication and delivery', () => {
  const f = fixture();
  try {
    f.processed();
    const data = snapshot(f.store);
    assert.equal(data.business.rawDataset!.receivedAt, contactTimestamp(FIRST_CONTACT.downlinkEnd));
    assert.equal(data.business.quality!.acceptable, false);
    assert.equal(data.business.quality!.checks.find(check => check.name === 'Measured cloud cover')!.value, '82%');
    assert.throws(() => f.apply({ action: 'approve-quality' }), /Acquired-image suitability failed/);
    assert.throws(() => f.apply({ action: 'publish' }), /unavailable/);
    assert.equal(productManifest(f.store, ids.product), null);
    f.apply({ action: 'hold-quality', note: 'Cloud and smoke obscure the target; new observation needed.' });
    assert.equal(f.store.read().clock, attica.first.reviewedAt);
    assert.equal(customerPortal(f.store.read()).status, 'New observation required');
    assert.equal(snapshot(f.store).business.quality!.status, 'Insufficient');
  } finally { f.cleanup(); }
});
test('replanning retains failed lineage, resets approvals and never extends the SLA', () => {
  const f = fixture();
  try {
    f.retry();
    const data = snapshot(f.store);
    assert.equal(data.state.attempt, 2);
    assert.equal(data.state.request.deadline, attica.deadline);
    assert.equal(data.state.approvedPlanVersion, null);
    assert.equal(data.business.rawDataset, null);
    assert.equal(data.business.attempts[0].rawDataset!.id, ids.raw);
    assert.equal(data.business.attempts[0].quality!.status, 'Insufficient');
    assert.equal(data.business.products.find(product => product.id === ids.product)!.publishedAt, null);
    assert.match(data.evaluation.find(option => option.id === ids.opportunity)!.reasons.join(), /already executed/);
    assert.equal(data.consistency.ok, true);
    const { id, customerId, submittedAt, product, sensor, ...request } = data.state.request;
    assert.throws(() => f.apply({ action: 'edit-request', request }), /original request is locked/);
    assert.throws(() => f.apply({ action: 'release', confirmed: true }), /unavailable/);
  } finally { f.cleanup(); }
});
test('complete two-acquisition journey matches film dates, contacts, usable product and 24h delivery', () => {
  const f = fixture();
  try {
    f.retry(); f.processed(true);
    const second = attemptIds(2);
    const pending = snapshot(f.store);
    assert.equal(pending.business.acquisition!.satelliteId, 'OPT-04');
    assert.equal(pending.business.rawDataset!.receivedAt, contactTimestamp(RETRY_CONTACT.downlinkEnd));
    assert.equal(pending.business.quality!.acceptable, true);
    assert.equal(pending.business.jobs.find(job => job.id === second.job)!.expectedStart, attica.retry.processingStart);
    assert.equal(productManifest(f.store, second.product), null);
    f.apply({ action: 'approve-quality' });
    assert.equal(f.store.read().clock, attica.retry.reviewedAt);
    f.apply({ action: 'publish' }); f.apply({ action: 'deliver' });
    const data = snapshot(f.store);
    assert.equal(data.state.clock, attica.deliveredAt);
    assert.equal(data.journey.elapsedMin, 1440);
    assert.equal(data.sla.lateMin, 1200);
    assert.equal(data.sla.status, 'Breached');
    assert.equal(data.consistency.ok, true);
    assert.equal(data.business.delivery!.productId, second.product);
    assert.equal(data.business.delivery!.requestId, ids.request);
    assert.equal(data.business.attempts.length, 2);
    assert.equal(data.business.attempts[0].acquisition!.satelliteId, 'OPT-02');
    assert.equal(data.business.attempts[1].acquisition!.satelliteId, 'OPT-04');
    assert.equal(Math.round((data.journey.activeMin + data.journey.waitingMin) * 60), 86400);
    assert.ok(commandChecks(data.state).every(check => check.ok));
    for (const system of Object.values(data.systems)) assert.equal(system.revision, data.state.revision);
    assert.equal(productManifest(f.store, ids.product), null);
    assert.equal(productManifest(f.store, second.product)!.satelliteId, 'OPT-04');
    assert.equal(new Store(f.file).read().clock, attica.deliveredAt);
  } finally { f.cleanup(); }
});
test('recoverable hold on the clear second product requires separate analyst approval', () => {
  const f = fixture();
  try {
    f.retry(); f.processed(true);
    f.apply({ action: 'hold-quality', note: 'Verify baseline registration and product packaging.' });
    assert.equal(snapshot(f.store).business.quality!.status, 'On hold');
    assert.throws(() => f.apply({ action: 'publish' }), /unavailable/);
    assert.throws(() => f.apply({ action: 'replan', note: 'Another observation requested.' }), /only required/);
    f.apply({ action: 'approve-quality' });
    assert.equal(snapshot(f.store).business.quality!.status, 'Approved');
  } finally { f.cleanup(); }
});
test('customer receives only their approved product, not failed or internal/other-customer records', () => {
  const f = fixture();
  try {
    f.retry(); f.processed(true); f.apply({ action: 'approve-quality' }); f.apply({ action: 'publish' });
    const portal = customerPortal(f.store.read()), encoded = JSON.stringify(portal);
    assert.doesNotMatch(encoded, /AR-1739|AR-1732|CUST-DEFENCE|CP-20260714|JOB-8821|GP-99182|OPT-02/);
    assert.equal(portal.products.some(product => product.id === ids.product), false);
    assert.equal(productManifest(f.store, 'EO-2026-1830', true), null);
    const manifest = productManifest(f.store, attemptIds(2).product, true)!;
    assert.equal(manifest.customerId, ids.customer);
    assert.equal('processingJobId' in manifest, false);
  } finally { f.cleanup(); }
});
test('commercial booking moves preserve other orders without inventing an Attica Spain window', () => {
  const f = fixture();
  try {
    f.intake(); f.apply({ action: 'evaluate' });
    f.apply({ action: 'move-booking', note: 'AgriCo supervisor approved the later commercial booking.' });
    const data = snapshot(f.store);
    assert.equal(data.business.records.find(record => record.id === 'AR-1732')!.passId, 'GP-AGR-2');
    assert.equal(data.evaluation.find(option => option.id === ids.opportunity)!.passes.length, 1);
    assert.equal(data.evaluation.find(option => option.id === ids.opportunity)!.passes[0].stationId, attica.stationId);
    assert.equal(data.consistency.ok, true);
  } finally { f.cleanup(); }
});
test('forged phases, temporal corruption, stale approvals and unknown references block publication', () => {
  const state = initialOperations();
  assert.equal(verifyOperations({ ...state, phase: 'delivered' }).ok, false);
  assert.equal(verifyOperations({ ...state, selectedOpportunityId: 'MISSING' }).ok, false);
  assert.equal(verifyOperations({ ...state, approvedPlanVersion: 999 }).ok, false);
  const f = fixture();
  try {
    f.apply({ action: 'submit' });
    const current = f.store.read(); current.audit[0].startedAt = at('21:00');
    assert.equal(verifyOperations(current).ok, false);
    writeFileSync(f.file, JSON.stringify(current));
    assert.throws(() => f.store.read(), /Inconsistent/);
    writeFileSync(f.file, '{"schemaVersion":99}');
    assert.throws(() => f.store.read(), /corrupt operational state/);
  } finally { f.cleanup(); }
});
test('journey starts on receipt and accounts for exact disjoint intervals', () => {
  let state = transition(initialOperations(), { action: 'submit', revision: 1 });
  assert.equal(journey(state).elapsedMin, 0);
  state = transition(state, { ...acceptance, revision: state.revision });
  assert.equal(journey(state).waitingMin, 0);
  assert.equal(journey(state).activeMin, 2);
});
test('unification preserves previous July 18 persisted bytes before initializing the new scenario', () => {
  const f = fixture();
  try {
    const old = JSON.stringify({ schemaVersion: 2, scenarioId: 'attica-current-state', revision: 119, clock: '2026-07-18T14:00:00.000Z', originalRecord: 'preserve me' });
    writeFileSync(f.file, old);
    const state = f.store.read();
    assert.equal(state.schemaVersion, 3); assert.equal(state.revision, 120);
    assert.equal(state.clock, attica.start);
    assert.equal(readFileSync(`${f.file}.before-unification-r119.json`, 'utf8'), old);
    assert.equal(new Store(f.file).read().revision, 120);
  } finally { f.cleanup(); }
});
test('transient Windows rename locks retry without duplicating an action', context => {
  const f = fixture();
  try {
    f.store.read();
    const rename = fs.renameSync; let attempts = 0;
    context.mock.method(fs, 'renameSync', (...args: Parameters<typeof fs.renameSync>) => {
      attempts++;
      if (attempts <= 2) throw Object.assign(new Error('File held by sync service'), { code: 'EPERM' });
      return rename(...args);
    });
    assert.equal(f.apply({ action: 'submit' }).revision, 2);
    assert.equal(attempts, 3);
    assert.equal(new Store(f.file).read().audit.length, 1);
  } finally { context.mock.restoreAll(); f.cleanup(); }
});
test('permanent persistence failure is explicit and preserves the committed revision', context => {
  const f = fixture();
  try {
    f.store.read();
    context.mock.method(fs, 'renameSync', () => { throw Object.assign(new Error('Disk failure'), { code: 'EIO' }); });
    assert.throws(() => f.apply({ action: 'submit' }), /Disk failure/);
    assert.equal(f.store.read().revision, 1);
    assert.equal(fs.readdirSync(join(f.file, '..')).filter(name => name.endsWith('.tmp')).length, 0);
  } finally { context.mock.restoreAll(); f.cleanup(); }
});
