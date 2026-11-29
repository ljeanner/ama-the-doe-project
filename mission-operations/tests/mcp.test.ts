import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { z } from 'zod';
import { Store } from '../server/store.js';
import { createApp } from '../server/http.js';
import { customerPortal, snapshot, systemIds, toolNames } from '../server/service.js';
import { evaluateOperations, intakeReview } from '../server/operations.js';

const structured = (response: unknown) => z.object({ structuredContent: z.record(z.unknown()) }).parse(response).structuredContent;
test('MCP HTTP tools, eight projections, resources, what-if and REST share one revision', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mission-mcp-'));
  const store = new Store(join(dir, 'state.json'));
  const http = createApp(store).listen(0, '127.0.0.1');
  await new Promise<void>(resolve => http.once('listening', resolve));
  const address = http.address();
  assert.ok(address && typeof address !== 'string');
  const base = `http://127.0.0.1:${address.port}`;
  const client = new Client({ name: 'mission-integration-test', version: '2.0.0' });
  try {
    await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`)));
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map(tool => tool.name).sort(), [...toolNames].sort());
    assert.ok(tools.every(tool => tool.annotations?.readOnlyHint && !tool.annotations?.destructiveHint));
    assert.equal((await client.listResources()).resources.length, 4);
    for (const tool of tools) {
      const response = await client.callTool({ name: tool.name, arguments: tool.name === 'get_business_system' ? { system: 'tasking' } : {} });
      assert.equal(response.isError, undefined, tool.name);
      const content = z.array(z.object({ type: z.string(), text: z.string().optional() })).parse(response.content)[0];
      assert.equal(content.type, 'text');
      if (content.type === 'text') assert.deepEqual(JSON.parse(content.text!), response.structuredContent);
    }
    const rest = await (await fetch(`${base}/api/snapshot`)).json();
    assert.equal(rest.systems.tasking.requests.length, 25);
    assert.equal(rest.systems.control.scheduledActivities.length, 6);
    assert.equal(rest.systems.ground.allocations.length, 16);
    assert.ok(rest.systems.ground.reservations.every((reservation: { antennaId: string; reservedAt: string; start: string }) => reservation.antennaId && reservation.reservedAt < reservation.start));
    assert.deepEqual((await client.callTool({ name: 'get_mission_snapshot', arguments: {} })).structuredContent, rest);
    for (const system of systemIds) {
      const response = structured(await client.callTool({ name: 'get_business_system', arguments: { system } }));
      const { simulated, fabricConnected, system: name, ...projection } = response;
      const expected = { ...rest.systems[system] };
      delete expected.simulated; delete expected.fabricConnected;
      assert.deepEqual(projection, expected, system);
      assert.equal(name, system);
      assert.equal(response.revision, rest.state.revision);
    }
    const whatIf = structured(await client.callTool({ name: 'evaluate_mission_options', arguments: { stationOutage: true } }));
    const apiWhatIf = await (await fetch(`${base}/api/evaluate`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ stationOutage: true }) })).json();
    assert.deepEqual(whatIf.evaluation, apiWhatIf);
    assert.deepEqual(apiWhatIf, evaluateOperations(store.read(), { stationOutage: true }));
    assert.equal(store.read().outages.length, 0);
    const posted = await fetch(`${base}/api/customer/action`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'submit', revision: 1 }) });
    assert.equal(posted.status, 200);
    const submission = await posted.json();
    assert.equal(submission.clockControl.running, true);
    assert.equal(submission.startedAt, submission.request.submittedAt);
    store.apply({ action: 'set-clock', revision: 2, running: false, speed: 1 });
    assert.deepEqual((await client.callTool({ name: 'get_customer_portal', arguments: {} })).structuredContent, customerPortal(store.read()));
    assert.deepEqual((await client.callTool({ name: 'get_mission_snapshot', arguments: {} })).structuredContent, snapshot(store));
    assert.equal(store.read().revision, 3);
    for (const uri of ['mission://scenario/snapshot', 'mission://scenario/systems', 'mission://scenario/business-systems', 'mission://scenario/catalog']) {
      const resource = await client.readResource({ uri });
      const content = resource.contents[0];
      assert.equal(content.mimeType, 'application/json');
      if ('text' in content) assert.equal(JSON.parse(content.text).simulated, true);
    }
    assert.equal((await client.callTool({ name: 'evaluate_mission_options', arguments: { deadline: 'not-a-date' } })).isError, true);
    assert.equal((await client.callTool({ name: 'get_business_system', arguments: { system: 'unknown' } })).isError, true);
    const crossOrigin = await fetch(`${base}/api/action`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://untrusted.example' }, body: JSON.stringify({ action: 'reset', revision: 2 }) });
    assert.equal(crossOrigin.status, 403);
    const stale = await fetch(`${base}/api/action`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'reset', revision: 1 }) });
    assert.equal(stale.status, 409);
    const forbidden = await fetch(`${base}/api/customer/action`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'accept', reviewed: true, checks: intakeReview, revision: 2 }) });
    assert.equal(forbidden.status, 403);
    assert.equal((await fetch(`${base}/api/customer/products/EO-2026-1830/manifest`)).status, 404);
    assert.equal((await fetch(`${base}/api/customer/products/EO-2026-1826/manifest`)).status, 200);
    assert.equal((await fetch(`${base}/api/products/EO-2026-88291/manifest`)).status, 404);
    assert.equal((await fetch(`${base}/mcp`)).status, 405);
    const control = await fetch(`${base}/api/scenario/control`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'set-clock', revision: 3, running: false, speed: 30 }) });
    assert.equal(control.status, 200);
    const clock = await control.json();
    assert.deepEqual(Object.keys(clock).sort(), ['clock', 'clockControl', 'horizonAt', 'horizonReached', 'resetAt', 'revision', 'startedAt']);
    assert.deepEqual(clock.clockControl, { running: false, speed: 30 });
    assert.equal(clock.revision, 4);
    const blockedControl = await fetch(`${base}/api/scenario/control`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'accept', reviewed: true, checks: intakeReview, revision: 4 }) });
    assert.equal(blockedControl.status, 403);
    const staleControl = await fetch(`${base}/api/scenario/control`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'set-clock', revision: 2, running: true, speed: 1 }) });
    assert.equal(staleControl.status, 409);
    const controlOrigin = await fetch(`${base}/api/scenario/control`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://untrusted.example' }, body: JSON.stringify({ action: 'reset', revision: 3 }) });
    assert.equal(controlOrigin.status, 403);
    assert.equal(store.read().revision, 4);
  } finally {
    await client.close();
    await new Promise<void>((resolve, reject) => http.close(error => error ? reject(error) : resolve()));
    rmSync(dir, { recursive: true, force: true });
  }
});
test('stdio reads the same persisted state and supports customer-safe projection without stdout pollution', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mission-stdio-'));
  const file = join(dir, 'state.json');
  const store = new Store(file);
  store.apply({ action: 'submit', revision: 1 });
  store.apply({ action: 'set-clock', revision: 2, running: false, speed: 1 });
  const client = new Client({ name: 'mission-stdio-test', version: '2.0.0' });
  const transport = new StdioClientTransport({
    command: process.execPath, args: ['--import', 'tsx', fileURLToPath(new URL('../server/stdio.ts', import.meta.url))],
    cwd: fileURLToPath(new URL('..', import.meta.url)),
    env: { ...Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined)), MISSION_STATE_FILE: file }, stderr: 'pipe',
  });
  try {
    await client.connect(transport);
    assert.deepEqual((await client.callTool({ name: 'get_mission_snapshot', arguments: {} })).structuredContent, snapshot(store));
    const sats = structured(await client.callTool({ name: 'list_satellites', arguments: { sensor: 'radar' } }));
    assert.equal(z.array(z.unknown()).parse(sats.satellites).length, 15);
    assert.deepEqual((await client.callTool({ name: 'get_customer_portal', arguments: {} })).structuredContent, customerPortal(store.read()));
  } finally { await client.close(); rmSync(dir, { recursive: true, force: true }); }
});
