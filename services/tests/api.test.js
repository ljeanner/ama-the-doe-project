import { test } from 'node:test';
import assert from 'node:assert/strict';
import { start, json } from './helpers.js';

function assertContractReferencesResolve(contract) {
  const visit = value => {
    if (!value || typeof value !== 'object') return;
    if (typeof value.$ref === 'string' && value.$ref.startsWith('#/components/')) {
      const target = value.$ref.slice(2).split('/').reduce((node, key) => node?.[key], contract);
      assert.ok(target, `Unresolved OpenAPI reference: ${value.$ref}`);
    }
    Object.values(value).forEach(visit);
  };
  visit(contract);
}

for (const [role, valid] of Object.entries({
  orbitplanner: { requestId: 'AR-1842', satelliteId: 'OPT-04' },
  groundlink: { requestId: 'AR-1842', stationId: 'gs-norway' },
  geofactory: { requestId: 'AR-1842', manifestId: 'demo-manifest' },
  missioncontrol: { requestId: 'AR-1842', planId: 'demo-plan' }
})) {
  test(`${role} validates and persists its own records`, async t => {
    const app = await start(role);
    t.after(app.close);
    assert.equal((await json(`${app.url}/health`)).body.service, role);
    const schema = await json(`${app.url}/openapi.json`);
    assertContractReferencesResolve(schema.body);
    assert.equal(schema.body.openapi, '3.0.3');
    assert.equal(schema.body.paths['/openapi.json'].get.operationId, 'getOpenApiContract');
    assert.equal(schema.body.paths['/records'].post.operationId, 'createRecord');
    assert.equal(schema.body.components.securitySchemes.apimSubscriptionKey.name, 'Ocp-Apim-Subscription-Key');
    assert.deepEqual(schema.body.paths['/records'].post.requestBody.content['application/json'].schema.required, Object.keys(valid));
    assert.equal(schema.body.paths['/records'].get.responses['200'].content['application/json'].schema.$ref, '#/components/schemas/RecordList');
    assert.equal(schema.body.paths['/records'].post.responses['201'].content['application/json'].schema.$ref, '#/components/schemas/CreateRecordResponse');
    assert.equal(schema.body.components.schemas.RecordPayload.properties.status.enum[0],
      role === 'missioncontrol' ? 'submitted-for-human-review' : 'demo-recorded');
    assert.equal((await json(`${app.url}/records`, 'POST', {})).status, 400);
    const created = await json(`${app.url}/records`, 'POST', valid);
    assert.equal(created.status, 201);
    assert.equal(created.body.simulated, true);
    assert.equal((await json(`${app.url}/records`)).body.records.length, 1);
    assert.deepEqual((await json(`${app.url}/records?requestId=AR-1842`)).body.records, [created.body.record]);
    assert.deepEqual((await json(`${app.url}/records?requestId=OTHER`)).body.records, []);
    assert.deepEqual((await json(`${app.url}/records?requestId=${encodeURIComponent("' OR 1=1 --")}`)).body.records, []);
    for (const query of ['requestId=', 'requestId=%20', `requestId=${'x'.repeat(129)}`, 'requestId=A&requestId=B']) {
      assert.equal((await json(`${app.url}/records?${query}`)).status, 400);
    }
    const instances = `${app.url}/records`;
    const a = await json(instances, 'POST', { ...valid, instanceId: 'demo-a' });
    const b = await json(instances, 'POST', { ...valid, instanceId: 'demo-b' });
    assert.equal(a.status, 201);
    assert.equal(b.status, 201);
    assert.equal(a.body.record.payload.instanceId, 'demo-a');
    assert.deepEqual((await json(`${instances}?instanceId=demo-a&requestId=AR-1842`)).body.records, [a.body.record]);
    assert.deepEqual((await json(`${instances}?instanceId=demo-a&requestId=OTHER`)).body.records, []);
    assert.equal(schema.body.paths['/records'].delete.operationId, 'deleteInstanceRecords');
    assert.ok(schema.body.paths['/records'].post.requestBody.content['application/json'].schema.properties.instanceId);
    for (const instanceId of ['', null, 123, ' ', 'demo/a', 'demo*', 'a'.repeat(129)]) {
      assert.equal((await json(instances, 'POST', { ...valid, instanceId })).status, 400);
    }
    for (const query of ['', '?instanceId=', '?instanceId=%20', '?instanceId=*', '?instanceId=demo-a&instanceId=demo-b', '?instanceId=demo-a&requestId=AR-1842']) {
      assert.equal((await json(`${instances}${query}`, 'DELETE')).status, 400);
    }
    assert.equal((await json(`${instances}?instanceId=demo-a&instanceId=demo-b`)).status, 400);
    assert.equal((await json(`${instances}?instanceId=demo-a`, 'DELETE')).body.deleted, 1);
    assert.equal((await json(`${instances}?instanceId=demo-a`, 'DELETE')).body.deleted, 0);
    assert.deepEqual((await json(`${instances}?instanceId=demo-b`)).body.records, [b.body.record]);
    assert.equal((await json(instances)).body.records.length, 2);
    if (role === 'missioncontrol') {
      assert.equal(created.body.record.payload.status, 'submitted-for-human-review');
      assert.equal((await json(`${app.url}/commands`, 'POST', valid)).status, 404);
    }
  });
}

test('simulator uses the shared Meridian fleet and station facts', async t => {
  const simulator = await start('simulator');
  t.after(simulator.close);
  const fleet = await json(`${simulator.url}/opportunities`);
  assert.equal(fleet.body.fleet.satellites, 30);
  assert.equal(fleet.body.fleet.radar + fleet.body.fleet.optical, 30);
  const schema = await json(`${simulator.url}/openapi.json`);
  assertContractReferencesResolve(schema.body);
  assert.equal(schema.body.paths['/openapi.json'].get.operationId, 'getOpenApiContract');
  assert.equal(schema.body.paths['/stations'].get.responses['200'].content['application/json'].schema.$ref,
    '#/components/schemas/SimulatorStations');
  assert.equal(schema.body.paths['/opportunities'].get.responses['200'].content['application/json'].schema.$ref,
    '#/components/schemas/SimulatorOpportunities');
  const planner = await start('orbitplanner', { simulatorUrl: simulator.url });
  t.after(planner.close);
  const plannerContract = await json(`${planner.url}/openapi.json`);
  assertContractReferencesResolve(plannerContract.body);
  assert.equal(plannerContract.body.paths['/simulate'].post.responses['200'].content['application/json']
    .schema.properties.opportunities.items.$ref, '#/components/schemas/Opportunity');
  const stations = await json(`${simulator.url}/stations`);
  assert.equal(stations.body.stations.length, 3);
  assert.equal(stations.body.stations.reduce((sum, station) => sum + station.antennas, 0), 4);
});

test('simulation failures are visible and do not create reservations', async t => {
  const app = await start('orbitplanner', { simulatorUrl: 'http://127.0.0.1:1' });
  t.after(app.close);
  assert.equal((await json(`${app.url}/simulate`, 'POST', { requestId: 'AR-1842' })).status, 500);
  assert.equal((await json(`${app.url}/records`)).body.records.length, 0);
});
