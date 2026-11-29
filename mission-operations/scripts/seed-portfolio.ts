// Seeds one coherent request portfolio into BOTH the demo APIs (PostgreSQL via APIM) and Fabric
// (Eventstream -> Eventhouse + Lakehouse). Source of truth: backgroundOrders in server/operations.ts.
// AR-1842 (Attica wildfire) keeps its real agent runs; only its control status is added here.
import { createHash } from 'node:crypto';
import { backgroundOrders, customers, ids, plus, type BackgroundOrder } from '../server/operations.js';
import { sendFabricEvent, type FabricEvent } from '../server/fabric-sync.js';

const INSTANCE = process.env.MERIDIAN_PORTFOLIO_INSTANCE ?? 'meridian-portfolio-en';
const APIM = process.env.MERIDIAN_APIM_URL ?? '';
const KEY = process.env.MERIDIAN_APIM_KEY ?? '';
const dryRun = process.argv.includes('--dry-run');

type Control = 'ok' | 'hold' | 'human';
type Outcome = 'done' | 'pending' | 'hold' | 'human';
interface Step { stage: string; actor: 'agent' | 'human'; who: string; action: string; reason: string; outcome: Outcome; at: string }
interface Plan { status?: string; control: Control; controlReason: string; stage: string; nextAction: string; steps: Step[] }

const AG = {
  intake: 'meridian-tasking-intake', priority: 'meridian-priority-negotiation', planning: 'meridian-acquisition-planning',
  downlink: 'meridian-downlink-processing', delivery: 'meridian-product-delivery',
};
const reached: Record<string, number> = {
  'Awaiting validation': 0, 'Ready for planning': 1, Scheduled: 3, Queued: 4, Received: 4, 'Quality hold': 5, 'Ready to publish': 5, Delivered: 6,
};
const overrides: Record<string, Pick<Plan, 'control' | 'controlReason' | 'nextAction'>> = {
  'AR-1739': { control: 'human', controlReason: 'A protected priority commitment conflicts with the Attica window: supervisor decision required.', nextAction: 'Supervisor resolves the OPT-01 conflict.' },
  'AR-1843': { control: 'human', controlReason: 'Flood emergency: operational-use rights and export control need sign-off.', nextAction: 'Compliance sign-off before planning.' },
  'AR-1845': { control: 'human', controlReason: 'Requested product resolution not confirmed by the customer.', nextAction: 'Confirm the resolution with the customer.' },
  'AR-1846': { control: 'hold', controlReason: 'No downlink allocation available yet.', nextAction: 'Wait for a ground station window.' },
  'AR-1836': { control: 'human', controlReason: 'Priority customer: cloud forecast and processing capacity need validation.', nextAction: 'Planner validates the weather / capacity trade-off.' },
  'AR-1804': { control: 'hold', controlReason: 'SAR processing is waiting for the shared worker, reserved after the Attica slot.', nextAction: 'Starts automatically once the worker is free.' },
  'AR-1808': { control: 'hold', controlReason: 'Raw image received, processing job not created yet.', nextAction: 'Processing job creation.' },
  'AR-1798': { control: 'human', controlReason: 'Cloud obstruction measured: the analyst must decide to re-acquire or deliver.', nextAction: 'Quality analyst decision.' },
  'AR-1799': { control: 'human', controlReason: 'Quality approved: publication and customer notification need sign-off.', nextAction: 'Approve publication.' },
};

function plan(o: BackgroundOrder): Plan {
  const n = reached[o.status] ?? 0;
  const t = (min: number) => plus(o.submittedAt, min);
  const cust = customers.find(c => c.id === o.customerId)?.name ?? o.customerId;
  const ov = overrides[o.id];
  const steps: Step[] = [];
  const add = (s: Step) => steps.push(s);
  const done = n > 0;
  add({ stage: 'Intake', actor: 'agent', who: AG.intake, outcome: done ? 'done' : ov?.control === 'human' ? 'human' : 'pending', at: t(2),
    action: done ? `Request ${o.id} registered for ${cust}.` : `Request ${o.id} analysed, waiting for intake validation.`,
    reason: done ? `Completeness, ${cust} contract rights and area "${o.area}" checked; no blocker found.` : o.note });
  if (n >= 1) add({ stage: 'Priority & compliance', actor: 'agent', who: AG.priority, outcome: 'done', at: t(6),
    action: `${o.priority === 'High' ? 'High' : 'Standard'} priority confirmed.`,
    reason: o.priority === 'High' ? `${customers.find(c => c.id === o.customerId)?.tier} contract: deadline ${o.deadline.slice(11, 16)} UTC, handled first.` : 'Standard contract: normal queue, no conflict with protected commitments.' });
  if (n >= 2 && o.satelliteId && o.acquisitionAt) add({ stage: 'Planning', actor: 'agent', who: AG.planning, outcome: 'done', at: t(14),
    action: `Acquisition booked on ${o.satelliteId} at ${o.acquisitionAt.slice(11, 16)} UTC.`,
    reason: `Best window for the deadline and cloud cover; ${o.note}` });
  else if (n === 1) add({ stage: 'Planning', actor: 'agent', who: AG.planning, outcome: ov ? (ov.control === 'human' ? 'human' : 'hold') : 'pending', at: t(10),
    action: 'Comparing optical / radar windows.', reason: o.note });
  if (n >= 3 && o.stationId && o.acquisitionAt) add({ stage: 'Downlink', actor: 'agent', who: AG.downlink, outcome: n >= 4 ? 'done' : 'pending', at: plus(o.acquisitionAt, 12),
    action: n >= 4 ? `Data received via ${o.stationId}.` : `Contact on ${o.stationId} booked, data pending.`,
    reason: 'Station chosen for antenna availability and throughput; booking does not conflict with protected contacts.' });
  if (n >= 4 && o.acquisitionAt) {
    const running = o.status === 'Queued';
    const waiting = o.status === 'Received';
    add({ stage: 'Processing', actor: 'agent', who: AG.delivery, outcome: waiting ? 'hold' : running ? 'pending' : 'done', at: o.processingStart ?? plus(o.acquisitionAt, 25),
      action: waiting ? 'Processing job not created.' : running ? 'Processing running or queued.' : 'Product generated.',
      reason: waiting ? 'The processing queue is busy with reserved jobs.' : 'Optical / SAR recipe applied for the product type.' });
  }
  if (n >= 5) add({ stage: 'Quality control', actor: 'human', who: 'Quality analyst', outcome: o.status === 'Quality hold' ? 'human' : 'done', at: plus(o.processingStart ?? o.submittedAt, 20),
    action: o.status === 'Quality hold' ? 'Product on hold.' : 'Quality approved.',
    reason: o.status === 'Quality hold' ? o.note : 'Coverage and cloud cover within contract thresholds.' });
  if (n >= 6) add({ stage: 'Delivery', actor: 'agent', who: AG.delivery, outcome: 'done', at: o.deliveredAt ?? plus(o.submittedAt, 120),
    action: 'Product published and customer notified.', reason: 'Quality approved, distribution rights checked.' });
  const stage = steps.at(-1)!.stage;
  const control: Control = ov?.control ?? 'ok';
  return {
    control, stage, steps,
    controlReason: ov?.controlReason ?? (o.status === 'Delivered' ? 'Delivered: no action expected.' : 'Nothing blocking: the next step can proceed.'),
    nextAction: ov?.nextAction ?? (o.status === 'Delivered' ? 'None' : 'Agents continue automatically.'),
  };
}

const attica: BackgroundOrder = {
  id: ids.request, customerId: ids.customer, title: 'Wildfire in Attica', area: 'Attica, Greece', product: 'Optical fire-impact map',
  classification: 'Commercial', priority: 'High', status: 'Ready for planning', deadline: '2026-07-14T18:00:00.000Z', submittedAt: '2026-07-14T14:00:00.000Z',
  satelliteId: 'OPT-02', acquisitionAt: null, passId: null, stationId: null, antennaId: 'ANT-01', rawId: null, jobId: null, productId: null,
  deliveryId: null, deliveredAt: null, processingStart: null, processingDurationMin: 13, volumeGb: 6, note: 'Real run: see the agent outputs.',
};
const atticaPlan: Plan = {
  control: 'human', stage: 'Priority & compliance', nextAction: 'Approve the export control before booking the satellite.',
  controlReason: 'Export control flagged "needs review": a person must approve before planning.',
  steps: [{ stage: 'Intake', actor: 'agent', who: AG.intake, outcome: 'done', at: '2026-07-14T14:02:00.000Z', action: 'Emergency request registered (Greek Civil Protection).', reason: 'Emergency contract active; Attica area valid. See the full agent trace.' }],
};

// Completed, fully audited history: every step, approval and rework is on record.
const histSpec: [string, string, string, string, string, string, string, boolean][] = [
  ['Crop condition assessment', 'CUST-AGRICO', 'Lombardy, Italy', 'Crop condition map', 'OPT-05', 'gs-spain', 'Standard', false],
  ['Flood extent mapping', 'CUST-CIVIL-IT', 'Piedmont, Italy', 'SAR flood extent map', 'SAR-03', 'gs-norway', 'High', false],
  ['Harbour activity survey', 'CUST-MARITIME', 'Trieste, Italy', 'SAR port activity image', 'SAR-02', 'gs-norway', 'Priority', true],
  ['Urban change analysis', 'CUST-ATLAS', 'Toulouse, France', 'Optical change map', 'OPT-06', 'gs-spain', 'Standard', false],
  ['Reservoir level update', 'CUST-WATER', 'Andalusia, Spain', 'Water surface map', 'OPT-07', 'gs-kenya', 'High', false],
  ['Forest fire scar mapping', ids.customer, 'Evia, Greece', 'Optical fire-impact map', 'OPT-02', 'gs-norway', 'High', true],
  ['Border corridor imagery', 'CUST-DEFENCE', 'Adriatic coast', 'Optical imagery', 'OPT-01', 'gs-norway', 'High', false],
  ['Wetland seasonal survey', 'CUST-ENV', 'Rhône delta, France', 'Habitat reference mosaic', 'OPT-09', 'gs-spain', 'Standard', false],
  ['Landslide assessment', 'CUST-CIVIL-IT', 'Liguria, Italy', 'SAR deformation map', 'SAR-04', 'gs-norway', 'High', false],
  ['Vineyard stress monitoring', 'CUST-AGRICO', 'Tuscany, Italy', 'Vegetation stress map', 'OPT-10', 'gs-spain', 'Standard', true],
  ['Coastal erosion survey', ids.customer, 'Crete, Greece', 'Optical shoreline map', 'OPT-08', 'gs-kenya', 'Standard', false],
  ['Shipping lane monitoring', 'CUST-MARITIME', 'Strait of Sicily', 'SAR vessel detection', 'SAR-05', 'gs-norway', 'Priority', false],
  ['Airfield perimeter imagery', 'CUST-DEFENCE', 'Sardinia, Italy', 'Optical imagery', 'OPT-03', 'gs-spain', 'High', false],
  ['Irrigation assessment', 'CUST-WATER', 'Extremadura, Spain', 'Vegetation stress map', 'OPT-11', 'gs-spain', 'Standard', true],
  ['Infrastructure survey', 'CUST-ATLAS', 'Genoa, Italy', 'Analysis-ready imagery', 'OPT-12', 'gs-norway', 'Standard', false],
  ['Peatland mapping', 'CUST-ENV', 'Brittany, France', 'Habitat reference mosaic', 'OPT-13', 'gs-kenya', 'Standard', false],
  ['Earthquake damage screening', 'CUST-CIVIL-IT', 'Marche, Italy', 'SAR damage proxy map', 'SAR-06', 'gs-norway', 'High', false],
  ['Olive grove census', 'CUST-AGRICO', 'Apulia, Italy', 'Crop condition map', 'OPT-14', 'gs-spain', 'Standard', false],
];
const histOrders: BackgroundOrder[] = histSpec.map((s, i) => {
  const id = `AR-${1701 + i}`;
  const day = 1 + (i % 12);
  const submittedAt = new Date(Date.UTC(2026, 6, day, 7 + (i % 6), 10 + (i % 4) * 10)).toISOString();
  const acquisitionAt = plus(submittedAt, 95 + (i % 5) * 10);
  const processingStart = plus(acquisitionAt, 30);
  const deliveredAt = plus(processingStart, 70 + (s[7] ? 120 : 0));
  return {
    id, customerId: s[1], title: s[0], area: s[2], product: s[3], classification: s[1] === 'CUST-DEFENCE' ? 'Restricted' : 'Commercial',
    priority: s[6] === 'Standard' ? 'Standard' : 'High', status: 'Delivered', deadline: plus(deliveredAt, 180), submittedAt, satelliteId: s[4], acquisitionAt,
    passId: `GP-HIST-${id.slice(3)}`, stationId: s[5], antennaId: 'ANT-01', rawId: `RAW-${id}`, jobId: `JOB-${id}`, productId: `EO-2026-${id.slice(3)}`,
    deliveryId: `DEL-${id}`, deliveredAt, processingStart, processingDurationMin: 14, volumeGb: 5 + (i % 4), note: s[7] ? 'Reworked after quality hold; fully audited.' : 'Completed on time; fully audited.',
  };
});
const rework = new Set(histSpec.map((s, i) => s[7] ? histOrders[i].id : ''));
const officers = ['Compliance officer', 'Quality analyst', 'Mission supervisor'];

function histPlan(o: BackgroundOrder): Plan {
  const cust = customers.find(c => c.id === o.customerId)?.name ?? o.customerId;
  const t = (m: number) => plus(o.submittedAt, m);
  const reworked = rework.has(o.id);
  const steps: Step[] = [];
  const add = (s: Step) => steps.push(s);
  add({ stage: 'Intake', actor: 'agent', who: AG.intake, outcome: 'done', at: t(2), action: `Request ${o.id} registered for ${cust}.`, reason: `Completeness, ${cust} contract rights and area "${o.area}" checked; no blocker found.` });
  add({ stage: 'Priority & compliance', actor: 'agent', who: AG.priority, outcome: 'done', at: t(6), action: `${o.priority === 'High' ? 'High' : 'Standard'} priority confirmed.`, reason: o.priority === 'High' ? 'Contract tier gives priority handling; no conflict with protected commitments.' : 'Standard contract: normal queue.' });
  add({ stage: 'Export control', actor: 'human', who: officers[0], outcome: 'done', at: t(18), action: 'Export control and end-use approved.', reason: o.classification === 'Restricted' ? 'Restricted customer: end-use certificate verified, dual-use screening passed.' : 'Dual-use screening passed; no restricted area or party.' });
  add({ stage: 'Planning', actor: 'agent', who: AG.planning, outcome: 'done', at: t(35), action: `Acquisition booked on ${o.satelliteId} at ${o.acquisitionAt!.slice(11, 16)} UTC.`, reason: 'Best window for the deadline, cloud cover and battery budget.' });
  add({ stage: 'Downlink', actor: 'agent', who: AG.downlink, outcome: 'done', at: plus(o.acquisitionAt!, 12), action: `Data received via ${o.stationId}.`, reason: 'Station chosen for antenna availability and throughput.' });
  add({ stage: 'Processing', actor: 'agent', who: AG.delivery, outcome: 'done', at: plus(o.processingStart!, 14), action: 'Product generated.', reason: 'Optical / SAR recipe applied for the product type.' });
  if (reworked) {
    add({ stage: 'Quality control', actor: 'human', who: officers[1], outcome: 'hold', at: plus(o.processingStart!, 30), action: 'Product rejected.', reason: 'Cloud obstruction above the contract threshold on the first acquisition.' });
    add({ stage: 'Planning', actor: 'agent', who: AG.planning, outcome: 'done', at: plus(o.processingStart!, 40), action: 'Re-acquisition booked on the next pass.', reason: 'Analyst rejection triggered a replan; next compatible window selected within the deadline.' });
    add({ stage: 'Processing', actor: 'agent', who: AG.delivery, outcome: 'done', at: plus(o.processingStart!, 150), action: 'Product regenerated from the new acquisition.', reason: 'Same recipe applied to the re-acquired data.' });
  }
  const qcAt = plus(o.processingStart!, reworked ? 165 : 30);
  add({ stage: 'Quality control', actor: 'human', who: officers[1], outcome: 'done', at: qcAt, action: 'Quality approved.', reason: 'Coverage and cloud cover within contract thresholds.' });
  add({ stage: 'Release approval', actor: 'human', who: officers[2], outcome: 'done', at: plus(qcAt, 6), action: 'Release to customer approved.', reason: 'Distribution rights confirmed; all upstream approvals on record.' });
  add({ stage: 'Delivery', actor: 'agent', who: AG.delivery, outcome: 'done', at: o.deliveredAt!, action: 'Product published and customer notified.', reason: 'Release approved, distribution rights checked.' });
  add({ stage: 'Audit closure', actor: 'agent', who: AG.delivery, outcome: 'done', at: plus(o.deliveredAt!, 5), action: `Audit trail sealed: ${steps.length + 1} steps, ${steps.filter(s => s.actor === 'human').length} human approvals.`, reason: 'Every step logged with its agent, reason and trace; nothing left open.' });
  return { control: 'ok', status: 'Closed', stage: 'Audit closure', steps, controlReason: `Completed and audited: ${steps.filter(s => s.actor === 'human').length} human approvals on record${reworked ? ', 1 rework' : ''}.`, nextAction: 'None: archived.' };
}

const all = [attica, ...backgroundOrders, ...histOrders].map(o => ({ o, p: o.id === ids.request ? atticaPlan : histOrders.includes(o) ? histPlan(o) : plan(o) }));

function event(eventType: string, requestId: string, occurredAt: string, key: string, payload: object): FabricEvent {
  const payloadJson = JSON.stringify(payload);
  if (Buffer.byteLength(payloadJson) > 7800) throw new Error(`payload too large for ${requestId}`);
  return {
    schemaVersion: '1', eventId: createHash('sha256').update(JSON.stringify([INSTANCE, eventType, requestId, key])).digest('hex'), eventType, requestId,
    instanceId: INSTANCE, source: 'mission-operations', occurredAt, scenarioAt: occurredAt,
    correlationId: `corr-${requestId}`, traceId: createHash('md5').update(requestId).digest('hex'), callId: `${requestId}-${key}`, payloadJson, simulated: 'true',
  };
}

function apiCalls(o: BackgroundOrder, p: Plan): { path: string; body: object }[] {
  const calls: { path: string; body: object }[] = [];
  if (o.satelliteId && o.acquisitionAt) calls.push({ path: '/orbitplanner/records', body: { requestId: o.id, satelliteId: o.satelliteId } });
  if (o.stationId && o.acquisitionAt) calls.push({ path: '/groundlink/records', body: { requestId: o.id, stationId: o.stationId } });
  if (o.productId) calls.push({ path: '/geofactory/records', body: { requestId: o.id, manifestId: o.productId } });
  if (p.control === 'human') calls.push({ path: '/missioncontrol/records', body: { requestId: o.id, planId: `MP-${o.id}` } });
  return calls;
}

async function main() {
  const events: FabricEvent[] = [];
  const expected: Record<string, Record<string, number>> = {};
  for (const { o, p } of all) {
    const calls = apiCalls(o, p);
    const api = calls.map(c => c.path.split('/')[1]);
    for (const c of calls) { const app = c.path.split('/')[1]; (expected[app] ??= {})[o.id] = 1; }
    events.push(event('request.control', o.id, o.submittedAt, 'control', {
      requestId: o.id, customerId: o.customerId, customer: customers.find(c => c.id === o.customerId)?.name, title: o.title, area: o.area, product: o.product,
      priority: o.priority, status: p.status ?? o.status, stage: p.stage, control: p.control, controlReason: p.controlReason, nextAction: p.nextAction,
      deadline: o.deadline, submittedAt: o.submittedAt, satelliteId: o.satelliteId, stationId: o.stationId, apiRecords: api,
    }));
    p.steps.forEach((s, i) => events.push(event('request.step', o.id, s.at, `step-${i}`, {
      requestId: o.id, seq: i + 1, stage: s.stage, actor: s.actor, who: s.who, action: s.action, reason: s.reason, outcome: s.outcome,
      logRef: `trace-${createHash('md5').update(o.id).digest('hex').slice(0, 8)}/${i + 1}`,
    })));
  }
  console.log(`${all.length} requests, ${events.length} events`);
  if (dryRun) { console.log(JSON.stringify(all.map(({ o, p }) => [o.id, p.control, p.stage, p.steps.length])));  return; }

  const headers = { 'Ocp-Apim-Subscription-Key': KEY, 'Content-Type': 'application/json', Accept: 'application/json' };
  for (const inst of [INSTANCE, 'meridian-portfolio']) {
    for (const app of ['missioncontrol', 'orbitplanner', 'groundlink', 'geofactory']) await fetch(`${APIM}/${app}/records?instanceId=${inst}`, { method: 'DELETE', headers });
  }
  for (const { o, p } of all) for (const c of apiCalls(o, p)) {
    for (let attempt = 0; attempt < 5; attempt++) {
      const res = await fetch(APIM + c.path, { method: 'POST', headers, body: JSON.stringify({ ...c.body, instanceId: INSTANCE }) });
      if (res.status === 429) { await new Promise(r => setTimeout(r, 3000)); continue; }
      if (!res.ok) throw new Error(`${c.path} ${res.status}`);
      break;
    }
  }
  for (const e of events) await sendFabricEvent(e);

  let ok = true;
  for (const app of Object.keys(expected)) {
    const res = await fetch(`${APIM}/${app}/records?instanceId=${INSTANCE}`, { headers });
    const got = new Set(((await res.json()) as { records: { payload: { requestId: string } }[] }).records.map(r => r.payload.requestId));
    const want = Object.keys(expected[app]);
    const missing = want.filter(id => !got.has(id));
    console.log(`${app}: API ${got.size} / expected ${want.length}${missing.length ? ' missing ' + missing : ''}`);
    if (missing.length) ok = false;
  }
  console.log(ok ? 'API and Fabric events emitted from the same source.' : 'API MISMATCH');
  if (!ok) process.exit(1);
}
await main();
