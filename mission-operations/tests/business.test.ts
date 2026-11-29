import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../server/reference-store.js';
import { snapshot } from '../server/reference-service.js';
import { getSeed } from '../server/seed.js';
import { verifyBusiness } from '../server/business.js';

test('all business systems share the order/job/product chain and explain the processing queue', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mission-business-'));
  const store = new Store(join(dir, 'state.json'));
  try {
    let data = snapshot(store);
    const active = () => data.business.records.find(record => record.active)!;
    assert.equal(data.business.records.length, 8);
    assert.equal(data.business.records.filter(record => record.productStatus === 'available').length, 2);
    assert.equal(active().customer, 'Greek Civil Protection');
    assert.equal(active().title, 'Wildfire in Attica');
    for (const record of data.business.records) {
      assert.doesNotMatch(`${record.customer} ${record.title} ${record.product}`, /ficti|mock|demo|simulat|synth/i);
    }
    assert.equal(active().satelliteId, null, 'candidate must not be presented as assigned');
    assert.equal(active().jobStatus, 'waiting-data');
    assert.equal(data.business.reservations.filter(r => r.kind === 'approved-plan').length, 0);

    store.apply({ action: 'approve', revision: data.state.revision, planVersion: data.state.scenarioVersion, optionId: 'ACQ-O12' });
    data = snapshot(store);
    assert.equal(active().orderStatus, 'scheduled');
    assert.equal(active().satelliteId, 'SAT-O12');
    assert.equal(active().contactId, 'DL-O12-N');
    assert.deepEqual(data.business.reservations.find(r => r.kind === 'approved-plan'), {
      id: `RES-${data.state.request.id}-V${data.state.scenarioVersion}`,
      contactId: 'DL-O12-N', orderId: data.state.request.id, volumeGb: 18, kind: 'approved-plan',
    });

    store.apply({ action: 'outage', revision: data.state.revision, enabled: true });
    data = snapshot(store);
    assert.equal(active().satelliteId, null);
    assert.equal(active().orderStatus, 'received');
    assert.equal(data.business.reservations.filter(r => r.kind === 'approved-plan').length, 0);
    assert.equal(data.business.incidents[0].stationId, 'gs-norway');
    assert.equal(data.consistency.ok, true);

    store.apply({ action: 'approve', revision: data.state.revision, planVersion: data.state.scenarioVersion, optionId: 'ACQ-O12' });
    for (const phase of ['acquired', 'downlinked', 'processed', 'delivered']) {
      data = snapshot(store);
      store.apply({ action: 'advance', revision: data.state.revision });
      data = snapshot(store);
      assert.equal(data.state.phase, phase);
      assert.equal(data.consistency.ok, true);
      if (phase === 'downlinked') assert.equal(active().jobStatus, 'running');
      if (phase === 'processed') assert.equal(active().productStatus, 'quality-review');
    }
    assert.equal(active().productStatus, 'available');
    assert.equal(active().orderStatus, 'delivered');
    assert.equal(active().jobId, `JOB-${active().id}`);
    assert.equal(active().productId, `PRD-${active().id}`);
    assert.equal(active().deliveryAt, '2026-11-05T12:34:00.000Z');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('business consistency detects broken relations and over-allocation', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mission-business-invalid-'));
  const store = new Store(join(dir, 'state.json'));
  try {
    const data = snapshot(store);
    const invalid = structuredClone(data.business);
    invalid.records[0].jobId = 'MISSING';
    assert.equal(verifyBusiness(invalid, data.state, getSeed(data.state.scenarioId)).ok, false);
    invalid.records[0].jobId = data.business.records[0].jobId;
    invalid.reservations[0].volumeGb = 9999;
    assert.equal(verifyBusiness(invalid, data.state, getSeed(data.state.scenarioId)).ok, false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
