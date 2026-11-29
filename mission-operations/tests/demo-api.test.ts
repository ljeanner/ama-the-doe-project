import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DemoApiMirror, demoApiCalls, retryDelayMs } from '../server/demo-api.js';
import { initialOperations, type Action } from '../server/operations.js';

const evaluate = { action: 'evaluate', revision: 1 } as unknown as Action;

test('retry delay honours Retry-After and stays bounded', () => {
  assert.equal(retryDelayMs('3'), 3000);
  assert.equal(retryDelayMs('60'), 5000);
  assert.equal(retryDelayMs(null), 2000);
});

test('only mapped actions produce demo API calls', () => {
  const state = initialOperations();
  assert.deepEqual(demoApiCalls(evaluate, state).map(c => c.path), ['/orbitplanner/simulate']);
  assert.deepEqual(demoApiCalls({ action: 'accept', revision: 1 } as unknown as Action, state), []);
});

test('mirror is disabled without a key and never calls the network', () => {
  let called = false;
  const mirror = new DemoApiMirror('', 'http://x', async () => { called = true; return new Response('{}'); });
  mirror.mirror(evaluate, initialOperations());
  assert.equal(mirror.enabled, false);
  assert.equal(mirror.entries.length, 0);
  assert.equal(called, false);
});

test('mirror retries once after 429 and records the outcome with the key only in the header', async () => {
  const seen: { url: string; key: string | undefined }[] = [];
  let n = 0;
  const fake = async (url: string, init: RequestInit) => {
    seen.push({ url, key: (init.headers as Record<string, string>)['Ocp-Apim-Subscription-Key'] });
    return n++ === 0
      ? new Response('{}', { status: 429, headers: { 'Retry-After': '0' } })
      : new Response(JSON.stringify({ simulated: true, record: { id: 'abc' } }), { status: 200 });
  };
  const mirror = new DemoApiMirror('secret', 'http://x', fake);
  mirror.mirror(evaluate, initialOperations());
  await new Promise(r => setTimeout(r, 2300));
  assert.equal(seen.length, 2);
  assert.equal(seen[0].key, 'secret');
  assert.equal(mirror.entries[0].state, 'ok');
  assert.equal(mirror.entries[0].recordId, 'abc');
  assert.ok(!JSON.stringify(mirror.entries).includes('secret'));
});

test('readAzure reads stations and records read-only, newest first, and caches', async () => {
  const urls: string[] = [];
  const fake = async (url: string, init: RequestInit) => {
    urls.push(`${init.method} ${url}`);
    if (url.endsWith('/simulator/stations')) return new Response(JSON.stringify({ stations: [{ id: 'gs-norway', name: 'N' }] }));
    return new Response(JSON.stringify({ records: [{ id: 'a', entity: 'x', payload: {}, created_at: '2026-01-01T00:00:00Z' }, { id: 'b', entity: 'x', payload: {}, created_at: '2026-01-02T00:00:00Z' }] }));
  };
  const mirror = new DemoApiMirror('k', 'http://x', fake);
  const read = await mirror.readAzure();
  assert.equal(read.stations[0].id, 'gs-norway');
  assert.equal(read.records.orbitplanner[0].id, 'b');
  assert.ok(urls.every(u => u.startsWith('GET ')));
  await mirror.readAzure();
  assert.equal(urls.length, 5);
});
