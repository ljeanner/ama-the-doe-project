import { test } from 'node:test';
import assert from 'node:assert/strict';
import { start, json } from './helpers.js';

test('illustrative journey keeps simulation distinct from reservations and human review', async t => {
  const simulator = await start('simulator');
  t.after(simulator.close);
  const planner = await start('orbitplanner', { simulatorUrl: simulator.url });
  const ground = await start('groundlink');
  const geo = await start('geofactory');
  const mission = await start('missioncontrol');
  for (const app of [planner, ground, geo, mission]) t.after(app.close);

  const simulation = await json(`${planner.url}/simulate`, 'POST', { requestId: 'AR-1842' });
  assert.equal(simulation.status, 200);
  assert.equal(simulation.body.reservationCreated, false);
  assert.equal((await json(`${planner.url}/records`)).body.records.length, 0);
  const reservation = await json(`${planner.url}/records`, 'POST', { requestId: 'AR-1842', satelliteId: 'OPT-04' });
  assert.equal(reservation.status, 201);
  const review = await json(`${mission.url}/records`, 'POST', { requestId: 'AR-1842', planId: reservation.body.record.id });
  assert.equal(review.body.record.payload.status, 'submitted-for-human-review');
  const transfer = await json(`${ground.url}/records`, 'POST', { requestId: 'AR-1842', stationId: 'gs-norway' });
  assert.equal(transfer.status, 201);
  const product = await json(`${geo.url}/records`, 'POST', { requestId: 'AR-1842', manifestId: transfer.body.record.id });
  assert.equal(product.status, 201);
  assert.equal(product.body.simulated, true);
});
