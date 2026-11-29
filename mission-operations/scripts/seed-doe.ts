// Emits the Doe Control Tower dataset to Fabric (Eventstream -> Eventhouse + Lakehouse `events`). Append-only; run with --dry-run to inspect.
import { createHash } from 'node:crypto';
import { sendFabricEvent, type FabricEvent } from '../server/fabric-sync.js';
import { AS_OF, buildDoe, ORIGINAL_IDS } from './doe-dataset.js';

const INSTANCE = process.env.DOE_INSTANCE ?? 'doe-control-v1';
const dryRun = process.argv.includes('--dry-run');

function event(eventType: string, requestId: string, occurredAt: string, key: string, payload: object): FabricEvent {
  const payloadJson = JSON.stringify(payload);
  if (Buffer.byteLength(payloadJson) > 7800) throw new Error(`payload too large: ${eventType} ${requestId} ${key} (${Buffer.byteLength(payloadJson)} bytes)`);
  return {
    schemaVersion: '1', eventId: createHash('sha256').update(JSON.stringify([INSTANCE, eventType, requestId, key])).digest('hex'), eventType, requestId,
    instanceId: INSTANCE, source: 'doe-control-tower', occurredAt, scenarioAt: occurredAt, correlationId: `corr-${requestId}`,
    traceId: createHash('md5').update(requestId).digest('hex'), callId: `${requestId}-${key}`, payloadJson, simulated: 'true',
  };
}

const data = buildDoe();
// The 10 scenario requests are already in Fabric (same deterministic eventIds); only new records are sent unless DOE_FULL=1.
const only = <T extends { requestId: string }>(list: T[]) => process.env.DOE_FULL ? list : list.filter(x => !ORIGINAL_IDS.has(x.requestId));
const active = data.stages.filter(s => s.status !== 'not_started' && s.status !== 'skipped');
const share = (l: string) => `${active.filter(s => s.confidence === l).length} ${l} (${(100 * active.filter(s => s.confidence === l).length / active.length).toFixed(1)}%)`;
console.log(`Active stages: ${active.length}. ${share('High')}, ${share('Medium')}, ${share('Low')}`);
const events: FabricEvent[] = [
  ...only(data.requests).map(r => event('doe.request', r.requestId, r.submittedAt, 'request', { ...r, asOf: AS_OF })),
  ...only(data.stages).map(s => event('doe.stage', s.requestId, s.start || s.end || AS_OF, `stage-${s.key}`, s)),
  ...only(data.decisions).map((d, i) => event('doe.decision', d.requestId, d.at, `decision-${d.stage}-${i}`, d)),
  ...only(data.plans).map(p => event('doe.plan', p.requestId, p.at, `plan-${p.version}`, p)),
  ...only(data.impacts).map(i => event('doe.impact', i.requestId, AS_OF, `impact-${i.otherId}`, i)),
];
console.log(`${data.requests.length} requests, ${data.stages.length} stages, ${data.decisions.length} decisions, ${data.plans.length} plan versions, ${data.impacts.length} impacts = ${events.length} events (instance ${INSTANCE})`);
if (!dryRun) {
  for (const e of events) await sendFabricEvent(e);
  console.log('Emitted to Fabric.');
}
