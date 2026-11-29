import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../server/store.js';
import { ids, intakeReview, type Action } from '../server/operations.js';
import { snapshot, applyFlow } from '../server/service.js';
import { flowActionSchema } from '../server/flows.js';

type Draft<T> = T extends { revision: number } ? Omit<T, 'revision'> : never;
const passId = 'GP-99182';
function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'workflow-'));
  const store = new Store(join(dir, 'state.json'), () => Date.parse('2026-11-09T15:00:00Z'));
  const apply = (action: Draft<Action>) => store.apply({ ...action, revision: store.read().revision } as Action);
  const queues = () => {
    const item = snapshot(store).workflow.items.find(entry => entry.id === ids.request)!;
    return { stages: item.stages, ...Object.fromEntries(Object.entries(item.queues).map(([app, queue]) => [app, queue?.bucket ?? null])) } as Record<string, any>;
  };
  return { store, apply, queues, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

test('AR-1842 becomes actionable in each application only when its prerequisites are met', () => {
  const f = fixture();
  try {
    assert.deepEqual([f.queues().planner, f.queues().ground, f.queues().control, f.queues().production], [null, null, null, null]);
    f.apply({ action: 'submit' }); f.apply({ action: 'set-clock', running: false, speed: 1 });
    assert.equal(f.queues().stages.intake, 'pending-validation');
    assert.equal(f.queues().planner, null);

    f.apply({ action: 'accept', reviewed: true, checks: intakeReview });
    assert.equal(f.queues().planner, 'todo');
    assert.equal(f.queues().ground, null);

    f.apply({ action: 'evaluate' });
    const opportunityId = snapshot(f.store).evaluation.find(option => option.eligible)!.id;
    f.apply({ action: 'prepare-mission', opportunityId, passId, planVersion: f.store.read().planVersion, reviewed: true, deadlineAcknowledged: true });
    assert.equal(f.queues().planner, 'scheduled');
    assert.equal(f.queues().ground, 'todo');
    assert.equal(f.queues().control, 'upcoming');
    assert.equal(f.queues().production, 'upcoming');

    f.apply({ action: 'attach-reservation', passId, planVersion: f.store.read().planVersion });
    assert.equal(f.queues().ground, 'scheduled');
    assert.equal(f.queues().control, 'todo');
    assert.equal(f.queues().production, 'upcoming');

    f.apply({ action: 'authorize-mission', planVersion: f.store.read().planVersion, confirmed: true });
    assert.equal(f.queues().stages.operationalApproval, 'released');
    for (const action of ['uplink', 'acquire', 'receive'] as const) f.apply({ action });
    assert.equal(f.queues().ground, 'completed');
    assert.equal(f.queues().production, 'todo');
    assert.equal(f.queues().stages.processingQc, 'ready');

    f.apply({ action: 'run-processing' });
    assert.equal(f.queues().stages.processingQc, 'qc-pending');
  } finally { f.cleanup(); }
});

test('reference orders are only listed where their workflow stage allows', () => {
  const f = fixture();
  try {
    const items = snapshot(f.store).workflow.items;
    const bucket = (id: string, app: 'planner' | 'ground' | 'control' | 'production') => items.find(item => item.id === id)!.queues[app]?.bucket ?? null;
    assert.equal(bucket('AR-1843', 'planner'), null);
    assert.equal(bucket('AR-1834', 'planner'), 'todo');
    assert.equal(bucket('AR-1834', 'ground'), null);
    assert.equal(bucket('AR-1837', 'ground'), 'scheduled');
    assert.equal(bucket('AR-1837', 'production'), 'upcoming');
    assert.equal(bucket('AR-1808', 'production'), 'todo');
    assert.equal(bucket('AR-1798', 'production'), 'exception');
    assert.equal(bucket('AR-1826', 'production'), 'completed');
    assert.equal(items.find(item => item.id === 'AR-1843')!.blockedBy?.app, 'Tasking Desk');
  } finally { f.cleanup(); }
});

test('a reference order moves through all four applications as each prerequisite is completed', () => {
  const f = fixture();
  try {
    const snap = () => snapshot(f.store);
    const target = snap().business.records.find(record => record.status === 'Awaiting validation' && record.id !== ids.request)!;
    const item = () => snap().workflow.items.find(entry => entry.id === target.id)!;
    const buckets = () => Object.values(item().queues).map(queue => queue?.bucket ?? null);
    const run = (action: string, extra: object = {}) => applyFlow(f.store, target.id, flowActionSchema.parse({ action, ...extra }));
    const satelliteId = snap().reference.satellites[0].id;
    const stationId = snap().reference.stations[0].id;

    assert.deepEqual(buckets(), [null, null, null, null]);
    assert.throws(() => run('schedule-acquisition', { satelliteId }), /requires "approved"/);
    run('approve-intake');
    assert.deepEqual(buckets().slice(0, 2), ['todo', null]);
    assert.throws(() => run('plan-downlink', { stationId }), /requires "scheduled"/);
    run('schedule-acquisition', { satelliteId });
    assert.deepEqual([item().queues.planner?.bucket, item().queues.ground?.bucket, item().queues.control?.bucket], ['scheduled', 'todo', 'upcoming']);
    assert.equal(snap().business.records.find(record => record.id === target.id)!.satelliteId, satelliteId);
    run('plan-downlink', { stationId });
    assert.deepEqual([item().queues.ground?.bucket, item().queues.control?.bucket, item().queues.production?.bucket], ['scheduled', 'todo', 'upcoming']);
    for (const action of ['authorize-command', 'upload-commands', 'complete-acquisition']) run(action);
    assert.equal(item().queues.production?.bucket, 'upcoming');
    run('register-data');
    assert.equal(item().queues.production?.bucket, 'todo');
    run('start-processing'); run('complete-processing'); run('qc-hold');
    assert.equal(item().queues.production?.bucket, 'exception');
    assert.throws(() => run('qc-approve'), /reprocessed/);
    run('reprocess'); run('complete-processing'); run('qc-approve'); run('publish'); run('deliver');
    assert.equal(item().queues.production?.bucket, 'completed');
    assert.equal(item().blockedBy, null);
    assert.ok(item().history.some(event => event.action === 'Product delivered'));
    f.apply({ action: 'reset' });
    assert.equal(snap().business.records.find(record => record.id === target.id)!.status, 'Awaiting validation');
  } finally { f.cleanup(); }
});