import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync, renameSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { FabricSync, projectFabricEvents, type FabricEvent } from '../server/fabric-sync.js';
import { snapshot } from '../server/service.js';
import { Store } from '../server/store.js';

test('Fabric projection uses the same request status and identifiers as the operational snapshot', () => {
  const dir = mkdtempSync(join(tmpdir(), 'meridian-fabric-test-'));
  try {
    const data = snapshot(new Store(join(dir, 'state.json')));
    const events = projectFabricEvents(data, 'test-instance', '2026-11-26T10:00:00.000Z');
    const requests = events.filter(event => event.eventType === 'request.snapshot');
    assert.equal(requests.length, data.business.records.length);
    for (const record of data.business.records) {
      const event = requests.find(item => item.requestId === record.id);
      assert.ok(event);
      const body = JSON.parse(event.payloadJson);
      assert.equal(body.status, record.status);
      assert.equal(body.customerId, record.customerId);
      assert.equal(body.satelliteId, record.satelliteId);
      assert.equal(event.scenarioAt, data.state.clock);
      assert.equal(event.simulated, 'true');
    }
    assert.deepEqual(
      projectFabricEvents(data, 'test-instance', '2026-11-26T11:00:00.000Z').map(event => event.eventId),
      events.map(event => event.eventId),
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Fabric outbox persists unsent events and retries without inventing success', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'meridian-fabric-test-'));
  try {
    const data = snapshot(new Store(join(dir, 'state.json')));
    const path = join(dir, 'outbox.json');
    const received: FabricEvent[] = [];
    let unavailable = true;
    const send = async (event: FabricEvent) => {
      if (unavailable) throw new Error('test outage');
      received.push(event);
    };
    const first = new FabricSync(path, 'test-instance', send);
    first.capture(data);
    await first.flush();
    assert.equal(first.status().state, 'error');
    assert.equal(first.status().pending, data.business.records.length);

    unavailable = false;
    const restarted = new FabricSync(path, 'test-instance', send);
    restarted.capture(data);
    await restarted.flush();
    assert.equal(restarted.status().state, 'sent');
    assert.equal(restarted.status().pending, 0);
    assert.equal(restarted.status().lakehouseVisibility, 'not-verified');
    assert.equal(received.length, data.business.records.length);

    const repeated = new FabricSync(path, 'test-instance', send);
    repeated.capture(data);
    assert.equal(repeated.status().pending, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a failed outbox save retains the accepted event for retry', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'meridian-fabric-test-'));
  try {
    const data = snapshot(new Store(join(dir, 'state.json')));
    const path = join(dir, 'outbox.json');
    let breakSave = true;
    const received: string[] = [];
    const sync = new FabricSync(path, 'test-instance', async event => {
      received.push(event.eventId);
      if (breakSave) {
        breakSave = false;
        renameSync(path, `${path}.backup`);
        mkdirSync(path);
      }
    });
    sync.capture(data);
    await sync.flush();
    assert.equal(sync.status().state, 'error');
    assert.equal(sync.status().pending, data.business.records.length);
    rmSync(path, { recursive: true });
    renameSync(`${path}.backup`, path);
    await sync.flush();
    assert.equal(sync.status().pending, 0);
    assert.equal(received[0], received[1]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
