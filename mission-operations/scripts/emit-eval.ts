// Emits agent-evaluation results (foundry/artifacts/agent-eval.json or agent-chain.json) to Fabric as `eval.case` events. Append-only; --dry-run to inspect.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { sendFabricEvent, type FabricEvent } from '../server/fabric-sync.js';

const dryRun = process.argv.includes('--dry-run');
const file = process.argv.find(a => a.endsWith('.json')) ?? '../foundry/artifacts/agent-eval.json';
const raw = JSON.parse(readFileSync(file, 'utf8'));
const records: any[] = Array.isArray(raw) ? raw : (raw.records ?? raw.results ?? []);
const clip = (s: unknown, n: number) => (typeof s === 'string' && s.length > n ? `${s.slice(0, n)}…` : s);

const events: FabricEvent[] = records.map(r => {
  const j = r.judges ?? {};
  const payloadJson = JSON.stringify({
    case: r.case, kind: r.kind, agent: r.agent, version: r.version, passed: r.passed, status: r.status, chainStep: r.chain_step ?? null,
    conversationId: r.conversation_id, runId: r.run_id, latencySeconds: r.latency_seconds, toolCalls: (r.tool_calls ?? []).map((t: any) => t?.name ?? t?.tool ?? String(t)).slice(0, 20), knowledgeBaseCalls: Array.isArray(r.knowledge_base_calls) ? r.knowledge_base_calls.length : r.knowledge_base_calls,
    decision: { passed: j.decision_correctness?.passed, failed: j.decision_correctness?.failed ?? [] },
    reasoning: { score: j.reasoning_quality?.score, reason: clip(j.reasoning_quality?.reason, 700) },
    adherence: { score: j.task_adherence?.score, reason: clip(j.task_adherence?.reason, 700) },
    summary: clip(r.result?.summary, 1200),
  });
  if (Buffer.byteLength(payloadJson) > 7800) throw new Error(`payload too large: ${r.case}`);
  const requestId = r.result?.request_id ?? r.case;
  return {
    schemaVersion: '1', eventId: createHash('sha256').update(JSON.stringify(['eval.case', r.run_id, r.case])).digest('hex'), eventType: 'eval.case', requestId,
    instanceId: 'agent-eval-v1', source: 'agent-eval', occurredAt: r.started_at ?? new Date().toISOString(), scenarioAt: r.started_at ?? new Date().toISOString(),
    correlationId: r.correlation_id, traceId: r.trace_id, callId: r.conversation_id ?? r.case, payloadJson, simulated: 'true',
  };
});
console.log(`${events.length} eval.case events from ${file}`);
if (!dryRun) {
  for (const e of events) await sendFabricEvent(e);
  console.log('Emitted to Fabric.');
}
