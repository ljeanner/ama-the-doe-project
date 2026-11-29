import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { start, json } from './helpers.js';

const key = 'local-test-key-not-a-production-secret-123456';
async function connect(app, t, path = '/mcp', headers = {}) {
  const client = new Client({ name: 'meridian-test', version: '1.0.0' });
  const transport = new StreamableHTTPClientTransport(new URL(`${app.url}${path}`), {
    requestInit: { headers: { 'x-meridian-mcp-key': key, ...headers } }
  });
  await client.connect(transport);
  t.after(() => client.close());
  return client;
}

for (const [role, names] of Object.entries({
  simulator: ['list_ground_stations', 'list_illustrative_opportunities', 'list_satellites', 'list_candidate_windows', 'list_station_contacts', 'get_product_quality'],
  orbitplanner: ['list_demo_reservations', 'simulate_opportunity'],
  groundlink: ['list_demo_transfers'],
  geofactory: ['list_demo_products'],
  missioncontrol: ['list_review_submissions', 'submit_human_review']
})) {
  test(`${role} MCP initializes and exposes only its bounded tools`, async t => {
    const app = await start(role, { mcpBackendKey: key });
    t.after(app.close);
    const client = await connect(app, t);
    const tools = (await client.listTools()).tools;
    assert.deepEqual(tools.map(tool => tool.name).sort(), names.sort());
    for (const tool of tools) {
      assert.equal(tool.inputSchema.type, 'object');
      assert.equal(tool.inputSchema.additionalProperties, false);
      assert.equal(tool.outputSchema.type, 'object');
    }
    const forbidden = await client.callTool({ name: 'resetInstance', arguments: {} });
    assert.equal(forbidden.isError, true);
    if (role === 'simulator') {
      const result = await client.callTool({ name: 'list_ground_stations', arguments: {} });
      assert.equal(result.structuredContent.stations.length, 3);
      const windows = await client.callTool({ name: 'list_candidate_windows', arguments: { requestId: 'AR-EVAL-103' } });
      assert.notEqual(windows.isError, true);
      assert.match(JSON.stringify(windows.structuredContent), /SAR-07/);
    } else {
      const name = names.find(value => value.startsWith('list_'));
      const missing = await client.callTool({ name, arguments: {} });
      assert.equal(missing.isError, true);
      const result = await client.callTool({ name, arguments: { instanceId: 'demo' } });
      assert.deepEqual(result.structuredContent.records, []);
      assert.equal(result.structuredContent.truncated, false);
    }
  });
}

test('MCP denies missing keys, browser origins and stateful methods without changing REST', async t => {
  const app = await start('simulator', { mcpBackendKey: key });
  t.after(app.close);
  assert.equal((await fetch(`${app.url}/mcp`, { method: 'POST' })).status, 401);
  assert.equal((await fetch(`${app.url}/mcp`, { headers: { 'x-meridian-mcp-key': key } })).status, 405);
  assert.equal((await fetch(`${app.url}/mcp`, {
    method: 'POST', headers: { 'x-meridian-mcp-key': key, Origin: 'https://untrusted.example' }
  })).status, 403);
  assert.equal((await json(`${app.url}/health`)).status, 200);
});

test('MCP simulation stays read-only and MissionControl can only submit a review', async t => {
  const simulator = await start('simulator');
  const planner = await start('orbitplanner', { mcpBackendKey: key, simulatorUrl: simulator.url });
  const mission = await start('missioncontrol', { mcpBackendKey: key });
  t.after(simulator.close);
  t.after(planner.close);
  t.after(mission.close);
  const planning = await connect(planner, t);
  const result = await planning.callTool({ name: 'simulate_opportunity', arguments: { requestId: 'AR-1842' } });
  assert.equal(result.structuredContent.reservationCreated, false);
  assert.equal((await planner.store.list()).length, 0);
  const review = await connect(mission, t);
  const args = { instanceId: 'demo', requestId: 'AR-1842', planId: 'PLAN-1' };
  assert.equal((await review.callTool({ name: 'submit_human_review', arguments: args })).isError, true);
  const submitted = await review.callTool({ name: 'submit_human_review', arguments: { ...args, humanConfirmed: true } });
  assert.equal(submitted.structuredContent.record.payload.status, 'submitted-for-human-review');
  assert.equal(submitted.structuredContent.record.payload.instanceId, 'demo');
  const tools = (await review.listTools()).tools;
  assert.equal(tools.find(tool => tool.name === 'submit_human_review').annotations.idempotentHint, false);
  const failureApp = await start('groundlink', { mcpBackendKey: key, store: {
    async list() { throw new Error('Database unavailable'); }
  } });
  t.after(failureApp.close);
  const failing = await connect(failureApp, t);
  assert.equal((await failing.callTool({ name: 'list_demo_transfers', arguments: { instanceId: 'demo' } })).isError, true);
});

test('CRM exposes only sourced customer references and never grants unknown rights', async t => {
  const app = await start('simulator', { mcpBackendKey: key });
  t.after(app.close);
  assert.equal((await fetch(`${app.url}/mcp/crm/`, { method: 'POST' })).status, 401);
  const client = await connect(app, t, '/mcp/crm/');
  const tools = (await client.listTools()).tools;
  assert.deepEqual(tools.map(tool => tool.name).sort(), ['get_customer_authorizations', 'get_demo_customer_context', 'get_request_details', 'list_demo_customers', 'list_pending_requests']);
  for (const tool of tools) {
    assert.equal(tool.annotations.readOnlyHint, true);
    assert.equal(tool.annotations.idempotentHint, true);
    assert.equal(tool.inputSchema.additionalProperties, false);
    assert.equal(tool.outputSchema.type, 'object');
  }
  const listed = (await client.callTool({ name: 'list_demo_customers', arguments: {} })).structuredContent;
  assert.equal(listed.customers.length, 8);
  assert.equal(listed.customers.find(customer => customer.id === 'CUST-GR-CIVPROT').name, 'Greek Civil Protection');
  for (const customerId of [...listed.customers.map(customer => customer.id), 'UNKNOWN']) {
    const result = await client.callTool({ name: 'get_demo_customer_context', arguments: { customerId } });
    assert.notEqual(result.isError, true);
    const context = result.structuredContent;
    assert.equal(context.decision, 'review');
    assert.equal(context.exportScreening.status, 'review');
    assert.equal(context.sla.deliveryGuaranteed, false);
    assert.equal(context.provenance.publishedAt, '2026-11-15');
    assert.equal(context.provenance.sources.length, 2);
    if (customerId === 'CUST-GR-CIVPROT') {
      assert.equal(context.contract.id, 'CONTRACT-GR-EMERGENCY');
      assert.equal(context.contract.version, null);
      assert.equal(context.contract.validFrom, null);
      assert.equal(context.contract.validUntil, null);
      assert.equal(context.sla.request.requestedDeadline, '2026-07-14T18:00:00.000Z');
      assert.equal(context.entitlements[0].status, 'unverified-reference');
    } else {
      assert.equal(context.contract, null);
      assert.deepEqual(context.entitlements, []);
      assert.equal(context.sla.request, null);
      if (customerId === 'UNKNOWN') assert.equal(context.customer, null);
    }
  }
  for (const args of [{ customerId: '' }, { customerId: 'x'.repeat(129) }, { customerId: 'CUST-GR-CIVPROT', approve: true }]) {
    assert.equal((await client.callTool({ name: 'get_demo_customer_context', arguments: args })).isError, true);
  }
  assert.equal((await client.callTool({ name: 'submit_human_review', arguments: {} })).isError, true);
  const business = await start('groundlink', { mcpBackendKey: key });
  t.after(business.close);
  assert.equal((await fetch(`${business.url}/mcp/crm/`, { method: 'POST' })).status, 404);
});

test('MCP correlates each HTTP call, validates headers and forwards no secrets to simulation', async t => {
  const events = [];
  const capture = value => events.push(JSON.parse(value));
  t.mock.method(console, 'log', capture);
  t.mock.method(console, 'error', capture);
  const correlationId = '712421c3-6b3a-4eb1-88d8-0a42e85207be';
  const traceId = '4bf92f3577b34da6a3ce929d0e0e4736';
  const traceparent = `00-${traceId}-00f067aa0ba902b7-01`;
  const headers = { 'x-meridian-correlation-id': correlationId, traceparent };
  let forwarded;
  const app = await start('orbitplanner', {
    mcpBackendKey: key, simulatorUrl: 'http://simulator.test',
    fetchImpl: async (_url, options) => {
      forwarded = options.headers;
      return Response.json({ opportunities: [] });
    }
  });
  t.after(app.close);
  const client = await connect(app, t, '/mcp', headers);
  const first = await client.callTool({ name: 'simulate_opportunity', arguments: { requestId: 'AR-1842' } });
  assert.equal(first.structuredContent.reservationCreated, false);
  assert.deepEqual(forwarded, headers);
  const compactClient = await connect(app, t, '/mcp', { 'x-meridian-context': JSON.stringify({ correlationId, traceparent }) });
  const compactResult = await compactClient.callTool({ name: 'simulate_opportunity', arguments: { requestId: 'AR-1842' } });
  assert.deepEqual(compactResult.structuredContent, first.structuredContent);
  assert.deepEqual(forwarded, headers);
  await client.callTool({ name: 'simulate_opportunity', arguments: { requestId: 'AR-1842' } });
  const calls = events.filter(event => event.event === 'mcp.request' && event.method === 'tools/call');
  assert.equal(calls.length, 3);
  assert.equal(new Set(calls.map(call => call.callId)).size, 3);
  for (const call of calls) {
    assert.equal(call.correlationId, correlationId);
    assert.equal(call.traceId, traceId);
    const tool = events.find(event => event.event === 'mcp.tool' && event.callId === call.callId);
    assert.equal(tool.correlationId, correlationId);
    assert.equal(tool.traceId, traceId);
  }
  const requestHeaders = { 'x-meridian-mcp-key': key, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' };
  const payload = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
  const missing = await fetch(`${app.url}/mcp`, { method: 'POST', headers: requestHeaders, body: payload });
  assert.equal(missing.status, 200);
  const generated = missing.headers.get('x-meridian-call-id');
  assert.equal(missing.headers.get('x-meridian-correlation-id'), generated);
  assert.equal(missing.headers.get('traceparent'), null);
  assert.ok(events.some(event => event.callId === generated && event.traceId === null));
  await missing.body.cancel();
  const echoed = await fetch(`${app.url}/mcp`, {
    method: 'POST', headers: { ...requestHeaders, ...headers }, body: payload
  });
  assert.equal(echoed.headers.get('x-meridian-correlation-id'), correlationId);
  assert.equal(echoed.headers.get('traceparent'), traceparent);
  await echoed.body.cancel();
  const compact = JSON.stringify({ correlationId, traceparent });
  for (const combined of [
    { 'x-meridian-context': compact },
    { 'x-meridian-context': compact, ...headers },
    { 'x-meridian-context': JSON.stringify({ traceparent, correlationId: correlationId.toUpperCase() }), ...headers }
  ]) {
    const response = await fetch(`${app.url}/mcp`, {
      method: 'POST', headers: { ...requestHeaders, ...combined }, body: payload
    });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('x-meridian-correlation-id'), correlationId);
    assert.equal(response.headers.get('traceparent'), traceparent);
    assert.equal(response.headers.get('x-meridian-context'), null);
    await response.body.cancel();
  }
  for (const invalid of [
    { 'x-meridian-correlation-id': 'not-a-uuid' },
    { 'x-meridian-correlation-id': `${correlationId},${correlationId}` },
    { traceparent: `00-${'0'.repeat(32)}-00f067aa0ba902b7-01` },
    { traceparent: `00-${traceId}-${'0'.repeat(16)}-01` },
    { traceparent: traceparent.toUpperCase() },
    { traceparent: `${traceparent}-extra` },
    { traceparent: traceparent.replace(/^00/, 'ff') },
    { traceparent: traceparent.replace(/^00/, '01') },
    { 'x-meridian-context': '' },
    { 'x-meridian-context': '{' },
    { 'x-meridian-context': JSON.stringify({ correlationId }) },
    { 'x-meridian-context': JSON.stringify({ correlationId, traceparent, extra: true }) },
    { 'x-meridian-context': JSON.stringify({ correlationId, traceparent: 42 }) },
    { 'x-meridian-context': JSON.stringify({ correlationId: 'invalid-context-marker', traceparent }) },
    { 'x-meridian-context': JSON.stringify({ correlationId, traceparent: traceparent.toUpperCase() }) },
    { 'x-meridian-context': `${compact} ${compact}` },
    { 'x-meridian-context': `[${compact}]` },
    { 'x-meridian-context': `${compact} ${' '.repeat(256)}x` },
    { 'x-meridian-context': `{"correlationId":"${correlationId}","correlationId":"${correlationId}","traceparent":"${traceparent}"}` },
    { 'x-meridian-context': `{"correlationId":"${correlationId}","correlationId":"${correlationId}"}` },
    { 'x-meridian-context': compact, 'x-meridian-correlation-id': 'd059205c-afd2-4360-94ed-5ef107c2583a' },
    { 'x-meridian-context': compact, traceparent: traceparent.replace(/01$/, '00') },
    { 'x-meridian-context': compact, traceparent: '' }
  ]) {
    const response = await fetch(`${app.url}/mcp`, {
      method: 'POST', headers: { ...requestHeaders, ...invalid }, body: payload
    });
    assert.equal(response.status, 400);
    assert.ok(events.some(event => event.event === 'mcp.request.error'
      && event.callId === response.headers.get('x-meridian-call-id') && event.status === 400));
    await response.body.cancel();
  }
  const badBody = await fetch(`${app.url}/mcp`, {
    method: 'POST', headers: { ...requestHeaders, ...headers }, body: '{'
  });
  assert.equal(badBody.status, 400);
  const error = events.find(event => event.event === 'mcp.request.error'
    && event.callId === badBody.headers.get('x-meridian-call-id'));
  assert.equal(error.correlationId, correlationId);
  assert.equal(error.traceId, traceId);
  await badBody.body.cancel();
  const serialized = JSON.stringify(events);
  assert.ok(!serialized.includes(key));
  assert.ok(!serialized.includes('AR-1842'));
  assert.ok(!serialized.includes('not-a-uuid'));
  assert.ok(!serialized.includes('invalid-context-marker'));
  assert.ok(!serialized.includes('x-meridian-context'));
});
