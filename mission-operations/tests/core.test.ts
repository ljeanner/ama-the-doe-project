import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { seed, initialState as createInitialState, getSeed, scenarios } from '../server/seed.js';
import { verifyMission, verifySeed } from '../server/consistency.js';
import { snapshot } from '../server/reference-service.js';
import { evaluate } from '../server/planner.js';
import { Store, actionInput, requestInput } from '../server/reference-store.js';

const initialState = () => createInitialState(1, 'italy-flood');

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'mission-core-'));
  const file = join(dir, 'state.json');
  return { file, store: new Store(file, 'italy-flood'), cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

test('baseline checks the complete chain and rejects clouds and late delivery', () => {
  const result = evaluate(initialState(), seed);
  assert.equal(result.recommendation?.satelliteId, 'SAT-R07');
  assert.equal(result.recommendation?.downlinkStart, '2026-11-05T11:07:00.000Z');
  assert.equal(result.recommendation?.downlinkEnd, '2026-11-05T11:15:00.000Z');
  assert.equal(result.recommendation?.deliveryAt, '2026-11-05T11:37:00.000Z');
  assert.equal(result.recommendation?.marginMin, 143);
  assert.match(result.options.find(o => o.satelliteId === 'SAT-O12')!.reasons.join(), /87 % > threshold/);
  assert.match(result.options.find(o => o.satelliteId === 'SAT-R19')!.reasons.join(), /12 min after/);
});

test('30 distinct fictional satellites with 12 radar and 18 optical instruments', () => {
  assert.equal(seed.satellites.length, 30);
  assert.equal(new Set(seed.satellites.map(s => s.id)).size, 30);
  assert.equal(seed.satellites.filter(s => s.sensor === 'radar').length, 12);
});

test('station failure selects the later complete chain, without mutating state', () => {
  const state = initialState();
  const result = evaluate(state, seed, { stationOutage: true });
  assert.equal(result.recommendation?.stationId, 'gs-spain');
  assert.equal(result.recommendation?.deliveryAt, '2026-11-05T12:57:00.000Z');
  assert.equal(result.recommendation?.marginMin, 63);
  assert.equal(state.stationOutage, false);
});

test('deadline is inclusive, but one second too early fails', () => {
  assert.equal(evaluate(initialState(), seed, { deadline: '2026-11-05T11:37:00Z' }).recommendation?.marginMin, 0);
  assert.equal(evaluate(initialState(), seed, { deadline: '2026-11-05T11:36:59Z' }).recommendation, null);
});

test('no-plan outcome is explicit when the outage and deadline are incompatible', () => {
  const result = evaluate(initialState(), seed, { stationOutage: true, deadline: '2026-11-05T12:00:00Z' });
  assert.equal(result.recommendation, null);
  assert.match(result.explanation, /No option/);
});

test('insufficient capacity and contact before acquisition cannot be used', () => {
  const input = structuredClone(seed);
  input.contacts = input.contacts.map(c => ({ ...c, reservedGb: 200 }));
  assert.equal(evaluate(initialState(), input).recommendation, null);
  input.contacts = [{ ...seed.contacts[0], start: '2026-11-05T10:01:00Z', end: '2026-11-05T10:20:00Z', reservedGb: 0 }];
  assert.equal(evaluate(initialState(), input).recommendation, null);
});

test('processing waits for both data and existing queue availability', () => {
  const input = structuredClone(seed);
  input.processing.queuedUntil = '2026-11-05T13:00:00Z';
  const result = evaluate(initialState(), input);
  assert.equal(result.recommendation?.processingStart, '2026-11-05T13:00:00.000Z');
  assert.equal(result.recommendation?.deliveryAt, '2026-11-05T13:22:00.000Z');
});

test('coverage, storage, energy, resolution and instrument constraints are enforced', () => {
  const input = structuredClone(seed);
  input.satellites = input.satellites.map(s => ({ ...s, freeStorageGb: 0, batteryPct: 20, resolutionM: 50 }));
  input.acquisitions = input.acquisitions.map(a => ({ ...a, coversArea: false }));
  const result = evaluate(initialState(), input);
  assert.equal(result.recommendation, null);
  const reasons = result.options[0].reasons.join(' ');
  assert.match(reasons, /storage/); assert.match(reasons, /Battery/); assert.match(reasons, /resolution/); assert.match(reasons, /cover/);
  const state = initialState(); state.request.sensor = 'optical';
  assert.equal(evaluate(state, seed).recommendation, null);
});

test('optical option becomes eligible only with sufficient cloud allowance and valid forecast', () => {
  const state = initialState(); state.request.sensor = 'optical'; state.request.maxCloudPct = 90; state.request.maxResolutionM = 30;
  assert.equal(evaluate(state, seed).recommendation?.satelliteId, 'SAT-O12');
  const input = structuredClone(seed); input.weather.validTo = '2026-11-05T10:01:00Z';
  assert.equal(evaluate(state, input).recommendation, null);
});

test('invalid inputs do not enter the scenario', () => {
  assert.equal(actionInput.safeParse({ action: 'outage', revision: 1, enabled: 'true' }).success, false);
  assert.equal(actionInput.safeParse({ action: 'advance', revision: 1, arbitrary: true }).success, false);
  const input = { ...seed.request, deadline: '2026-11-04T10:00:00Z' };
  assert.equal(requestInput.safeParse(input).success, false);
});

test('approval is exact-version, durable, and invalidated by an incident', () => {
  const f = fixture();
  try {
    const approved = f.store.apply({ action: 'approve', revision: 1, planVersion: 1, optionId: 'ACQ-R07' });
    assert.equal(new Store(f.file).read().phase, 'approved');
    assert.throws(() => f.store.apply({ action: 'outage', revision: 1, enabled: true }), /Refresh/);
    const changed = f.store.apply({ action: 'outage', revision: approved.revision, enabled: true });
    assert.equal(changed.approved, null);
    assert.equal(changed.phase, 'review');
    assert.equal(changed.scenarioVersion, 2);
    assert.throws(() => f.store.apply({ action: 'approve', revision: changed.revision, planVersion: 1, optionId: 'ACQ-R07' }), /Outdated/);
    assert.throws(() => f.store.apply({ action: 'advance', revision: changed.revision }), /Approval/);
  } finally { f.cleanup(); }
});

test('invalid option approval fails; no execution without approval', () => {
  const f = fixture();
  try {
    assert.throws(() => f.store.apply({ action: 'approve', revision: 1, planVersion: 1, optionId: 'ACQ-O12' }), /approved/);
    assert.throws(() => f.store.apply({ action: 'advance', revision: 1 }), /Approval/);
    assert.equal(f.store.read().revision, 1);
  } finally { f.cleanup(); }
});

test('guided execution advances monotonically, persists events and can reset', () => {
  const f = fixture();
  try {
    let state = f.store.apply({ action: 'approve', revision: 1, planVersion: 1, optionId: 'ACQ-R07' });
    let prior = Date.parse(state.clock);
    for (const phase of ['acquired', 'downlinked', 'processed', 'delivered']) {
      state = f.store.apply({ action: 'advance', revision: state.revision });
      assert.equal(state.phase, phase);
      assert.ok(Date.parse(state.clock) > prior);
      prior = Date.parse(state.clock);
    }
    assert.equal(state.audit.length, 6);
    assert.throws(() => f.store.apply({ action: 'outage', revision: state.revision, enabled: true }), /Acquisition has started/);
    assert.throws(() => f.store.apply({ action: 'advance', revision: state.revision }), /complete/);
    const reset = f.store.apply({ action: 'reset', revision: state.revision });
    assert.equal(reset.phase, 'review');
    assert.equal(reset.clock, seed.referenceTime);
    assert.ok(reset.revision > state.revision);
    assert.equal(reset.scenarioVersion, reset.revision);
  } finally { f.cleanup(); }
});

test('a corrupt state is surfaced instead of silently resetting the demo', () => {
  const f = fixture();
  try {
    writeFileSync(f.file, '{"schemaVersion": 99}');
    assert.throws(() => f.store.read(), /corrupt demo state/);
  } finally { f.cleanup(); }
});

test('all scenarios have coherent SI keys, AOIs, units, chronology and geometry-derived areas', () => {
  for (const scenario of scenarios) {
    const data = getSeed(scenario.id);
    const result = verifySeed(data);
    assert.equal(result.ok, true, JSON.stringify(result.checks.filter(c => !c.ok)));
    assert.equal(result.checks.length, 8);
  }
});

test('Greek wildfire needs the requested optical product, not a radar substitute', () => {
  const state = createInitialState();
  const data = getSeed('greece-fire');
  const result = evaluate(state, data);
  assert.equal(state.request.id, 'req-fire-attica');
  assert.equal(result.recommendation?.satelliteId, 'SAT-O12');
  assert.equal(result.recommendation?.deliveryAt, '2026-11-05T11:32:00.000Z');
  assert.match(result.options.find(o => o.satelliteId === 'SAT-R07')!.reasons.join(), /requires optical imagery/);
  assert.equal(result.options.find(o => o.satelliteId === 'SAT-O23')?.deliveryAt, '2026-11-05T14:10:00.000Z');
  assert.equal(evaluate(state, data, { stationOutage: true }).recommendation?.deliveryAt, '2026-11-05T12:34:00.000Z');
  assert.equal(evaluate(state, data, { stationOutage: true, deadline: '2026-11-05T12:00:00Z' }).recommendation, null);
});

test('mixed scenario data and broken references are rejected, not blended', () => {
  assert.throws(() => evaluate(createInitialState(), seed), /Scenario mismatch/);
  const data = structuredClone(getSeed('greece-fire'));
  data.contacts[0].satelliteId = 'MISSING';
  assert.equal(verifySeed(data).ok, false);
  data.contacts[0].satelliteId = 'SAT-O12';
  data.weather.area = 'emilia-romagna';
  assert.equal(verifySeed(data).ok, false);
});

test('scenario switching fully replaces the request, context, plan and approval', () => {
  const f = fixture();
  try {
    const first = f.store.apply({ action: 'approve', revision: 1, planVersion: 1, optionId: 'ACQ-R07' });
    const next = f.store.apply({ action: 'scenario', revision: first.revision, scenarioId: 'greece-fire' });
    assert.equal(next.scenarioId, 'greece-fire');
    assert.equal(next.request.product, 'fire-impact');
    assert.equal(next.request.id, 'req-fire-attica');
    assert.equal(next.approved, null);
    assert.equal(next.phase, 'review');
    assert.equal(evaluate(next, getSeed(next.scenarioId)).recommendation?.satelliteId, 'SAT-O12');
  } finally { f.cleanup(); }
});

test('coherence checks cover both missions before and after every execution step', () => {
  const f = fixture();
  try {
    for (const scenarioId of ['greece-fire', 'italy-flood'] as const) {
      let state = f.store.apply({ action: 'scenario', revision: f.store.read().revision, scenarioId });
      assert.equal(snapshot(f.store).consistency.ok, true);
      const rec = snapshot(f.store).evaluation.recommendation!;
      state = f.store.apply({ action: 'approve', revision: state.revision, planVersion: state.scenarioVersion, optionId: rec.id });
      assert.equal(snapshot(f.store).consistency.ok, true);
      for (let i = 0; i < 4; i++) {
        state = f.store.apply({ action: 'advance', revision: state.revision });
        assert.equal(snapshot(f.store).consistency.ok, true);
      }
      const expected = getSeed(scenarioId).emergency.observations.filter(o => Date.parse(o.at) <= Date.parse(state.clock));
      assert.deepEqual(snapshot(f.store).systems.emergency.records, { ...getSeed(scenarioId).emergency, observations: expected });
    }
  } finally { f.cleanup(); }
});

test('coherence blocks a wrong product or invented delivery time', () => {
  const state = createInitialState();
  const data = getSeed('greece-fire');
  const evaluation = evaluate(state, data);
  evaluation.options[0].deliveryAt = '2026-11-05T10:01:00Z';
  assert.equal(verifyMission(state, data, evaluation).ok, false);
  state.request.product = 'flood-map';
  assert.equal(verifyMission(state, data, evaluate(state, data)).ok, false);
});
