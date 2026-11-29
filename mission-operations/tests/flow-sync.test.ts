import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FlowSync } from '../server/flow-sync.js';
import type { Flow } from '../server/flows.js';

const flow = (step: string): Flow => ({ step, held: false, satelliteId: null, stationId: null, acquisitionAt: null, deliveredAt: null, events: [] }) as unknown as Flow;
const json = (status: number, body: unknown = {}) => new Response(JSON.stringify(body), { status });

test('shared flow persistence: loads Azure flows, writes with the expected revision and resolves a conflict once', async () => {
    const calls: { method: string; url: string; body?: { expectedRevision: number } }[] = [];
    let conflict = true;
    const fake = async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      calls.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (method === 'GET' && url.endsWith('/flows')) return json(200, { flows: [{ request_id: 'AR-1', flow: flow('approved'), revision: 3 }] });
      if (method === 'PUT' && url.endsWith('/AR-1') && conflict) { conflict = false; return json(409); }
      if (method === 'GET') return json(200, { record: { request_id: 'AR-1', flow: flow('approved'), revision: 5 } });
      if (method === 'PUT') return json(200, { record: { request_id: 'AR-1', flow: flow('scheduled'), revision: calls.at(-1)!.body!.expectedRevision + 1 } });
      return new Response(null, { status: 204 });
    };
    const sync = new FlowSync('k', 'https://apim.test', 'demo', fake, 1000);

    const merged = await sync.hydrate({ 'AR-2': flow('pending') });
    assert.deepEqual(Object.keys(merged).sort(), ['AR-1', 'AR-2']);

    sync.push('AR-1', flow('scheduled'));
    sync.reset();
    await (sync as unknown as { chain: Promise<void> }).chain;

    const puts = calls.filter(c => c.method === 'PUT').map(c => `${c.url.split('/').pop()}:${c.body!.expectedRevision}`);
    assert.deepEqual(puts, ['AR-2:0', 'AR-1:3', 'AR-1:5']);
    const deletes = calls.filter(c => c.method === 'DELETE').map(c => c.url.replace('https://apim.test/', ''));
  assert.deepEqual(deletes, ['orbitplanner/records?instanceId=demo', 'groundlink/records?instanceId=demo', 'geofactory/records?instanceId=demo', 'missioncontrol/records?instanceId=demo', 'missioncontrol/demo-instances/demo/flows']);
  assert.equal(calls.at(-1)!.method, 'DELETE');
  assert.equal(calls.at(-1)!.url, 'https://apim.test/missioncontrol/demo-instances/demo/flows');
    assert.equal(sync.status().state, 'ok');
  });

test('shared flow persistence: reports a degraded state instead of a false success when Azure is down', async () => {
    const sync = new FlowSync('k', 'https://apim.test', 'demo', async () => json(500), 1000);
    const local = { 'AR-1': flow('approved') };
    assert.equal(await sync.hydrate(local), local);
    assert.equal(sync.status().state, 'degraded');
});
