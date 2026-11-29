import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { start, json } from './helpers.js';

test('mission flows persist by instance, compare revisions and replay only the latest identical mutation', async t => {
  const app = await start('missioncontrol');
  t.after(app.close);
  const base = `${app.url}/demo-instances/demo-a/flows`;
  const other = `${app.url}/demo-instances/demo-b/flows`;
  const first = { flow: { step: 'planning', events: [] }, expectedRevision: 0, mutationId: randomUUID() };
  assert.equal((await json(`${base}/AR-1842`)).status, 404);
  const created = await json(`${base}/AR-1842`, 'PUT', first);
  assert.equal(created.status, 200);
  assert.equal(created.body.record.revision, 1);
  assert.deepEqual((await json(`${base}/AR-1842`, 'PUT', first)).body, created.body);
  assert.equal((await json(`${base}/AR-1842`, 'PUT', { ...first, flow: { step: 'wrong' } })).status, 409);
  assert.equal((await json(`${base}/AR-1842`, 'PUT', { ...first, expectedRevision: 1 })).status, 409);
  assert.equal((await json(`${base}/AR-1842`, 'PUT', { ...first, mutationId: randomUUID() })).status, 409);
  const competing = await Promise.all(['downlink', 'processing'].map(step =>
    json(`${base}/AR-1842`, 'PUT', { flow: { step }, expectedRevision: 1, mutationId: randomUUID() })));
  assert.deepEqual(competing.map(r => r.status).sort(), [200, 409]);
  const winner = competing.find(r => r.status === 200);
  assert.equal(winner.body.record.revision, 2);
  assert.deepEqual((await json(`${base}/AR-1842`)).body, winner.body);
  assert.equal((await json(`${base}/AR-1842`, 'PUT', first)).status, 409);
  assert.equal((await json(`${base}/new`, 'PUT', { ...first, expectedRevision: 5 })).status, 409);
  await json(`${other}/AR-1842`, 'PUT', first);
  assert.equal((await json(base)).body.flows.length, 1);
  assert.equal((await json(base, 'DELETE')).body.deleted, 1);
  assert.equal((await json(base)).body.flows.length, 0);
  assert.equal((await json(other)).body.flows.length, 1);
  assert.equal((await json(`${app.url}/flows`, 'DELETE')).status, 404);
});

test('flow routes validate input and publish the contract only for MissionControl', async t => {
  const app = await start('missioncontrol');
  const other = await start('orbitplanner');
  t.after(app.close);
  t.after(other.close);
  const base = `${app.url}/demo-instances/demo/flows`;
  const valid = { flow: {}, expectedRevision: 0, mutationId: randomUUID() };
  for (const body of [
    { ...valid, flow: [] }, { ...valid, flow: null }, { ...valid, mutationId: 'invalid' },
    { ...valid, expectedRevision: -1 }, { ...valid, expectedRevision: 0.1 },
    { ...valid, expectedRevision: 2147483647 }, { ...valid, revision: 1 }
  ]) {
    assert.equal((await json(`${base}/AR-1842`, 'PUT', body)).status, 400);
  }
  assert.equal((await json(`${base}/%20`, 'PUT', valid)).status, 400);
  assert.equal((await json(`${base}/${'a'.repeat(129)}`, 'PUT', valid)).status, 400);
  assert.equal((await json(`${base}/AR-1842`, 'PUT', { ...valid, flow: { text: 'a'.repeat(65536) } })).status, 413);
  const trimmed = await json(`${base}/%20AR-1842%20`, 'PUT', valid);
  assert.equal(trimmed.body.record.request_id, 'AR-1842');
  const schema = (await json(`${app.url}/openapi.json`)).body;
  assert.equal(schema.paths['/demo-instances/{instanceId}/flows/{requestId}'].put.operationId, 'putMissionOpsFlow');
  assert.equal((await json(`${other.url}/demo-instances/demo/flows`)).status, 404);
});

test('flow database failure is visible rather than an empty success', async t => {
  const app = await start('missioncontrol', { store: {
    async listFlows() { throw new Error('Database unavailable'); }
  } });
  t.after(app.close);
  const response = await json(`${app.url}/demo-instances/demo/flows`);
  assert.equal(response.status, 500);
  assert.equal(response.body.error, 'Service error');
  assert.equal(response.body.flows, undefined);
});
