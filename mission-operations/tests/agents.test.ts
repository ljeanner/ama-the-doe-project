import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { AgentInvoker } from '../server/agents.js';
import { FabricSync, type FabricEvent } from '../server/fabric-sync.js';

test('agent results are attributed to the selected request and retain unobserved human review', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'meridian-agents-test-'));
  try {
    const sent: FabricEvent[] = [];
    const sync = new FabricSync(join(dir, 'outbox.json'), 'instance-a', async event => { sent.push(event); });
    const invoker = new AgentInvoker(sync, 'instance-a', async input => {
      assert.equal(input.requestId, 'AR-1842');
      assert.equal(input.customerId, 'CUST-GR-CIVPROT');
      assert.equal(input.instanceId, 'instance-a');
      return {
        schemaVersion: 1, ok: true, invocationId: '4bf92f35-77b7-4eab-8866-d7a0e0e4736d',
        requestId: input.requestId, correlationId: input.correlationId, traceId: '0123456789abcdef0123456789abcdef',
        startedAt: '2026-01-01T10:00:00Z', completedAt: '2026-01-01T10:00:01Z',
        agent: { name: 'meridian-tasking-intake', version: '9' }, responseId: 'resp-test',
        sourceUrls: ['https://example.test/source'], humanReview: { state: 'not_observed', authoritative: false },
        result: { request_id: input.requestId, correlation_id: input.correlationId, agent: input.agent,
          status: 'human_review', summary: 'Review requested.', evidence: [], actions: [], missing_capabilities: [], next_agent: null },
      };
    });
    const result = await invoker.invoke({ requestId: 'AR-1842', agent: 'tasking-intake' }, 'CUST-GR-CIVPROT', '2026-07-14T14:00:00Z');
    assert.equal(result.ok, true);
    await sync.flush();
    assert.deepEqual(sent.map(event => event.eventType), ['agent.started', 'agent.result']);
    assert.equal(sent[0].callId, sent[1].callId);
    assert.equal(JSON.parse(sent[1].payloadJson).humanReview.state, 'not_observed');
    assert.equal(JSON.parse(sent[1].payloadJson).status, 'human_review');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('agent does not run if its start cannot be persisted', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'meridian-agents-test-'));
  try {
    let invoked = false;
    const path = join(dir, 'outbox.json');
    const sync = new FabricSync(path, 'instance-a');
    mkdirSync(path);
    const invoker = new AgentInvoker(sync, 'instance-a', async () => {
      invoked = true;
      throw new Error('unexpected');
    });
    await assert.rejects(invoker.invoke({ requestId: 'AR-1842', agent: 'tasking-intake' }, 'CUST-GR-CIVPROT', ''));
    assert.equal(invoked, false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a failed invocation records an explicit error instead of a result', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'meridian-agents-test-'));
  try {
    const sent: FabricEvent[] = [];
    const sync = new FabricSync(join(dir, 'outbox.json'), 'instance-a', async event => { sent.push(event); });
    const invoker = new AgentInvoker(sync, 'instance-a', async () => { throw new Error('source_unavailable'); });
    const result = await invoker.invoke({ requestId: 'AR-1842', agent: 'tasking-intake' }, 'CUST-GR-CIVPROT', '');
    assert.equal(result.ok, false);
    await sync.flush();
    assert.deepEqual(sent.map(event => event.eventType), ['agent.started', 'agent.error']);
    assert.equal(JSON.parse(sent[1].payloadJson).code, 'source_unavailable');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
