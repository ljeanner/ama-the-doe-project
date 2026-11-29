import { attica, ids, type OperationsState } from './operations.js';
import { baselineStep, flowRules, stepIndex, type Flow, type Flows } from './flows.js';

export type Stages = {
  intake: 'not-submitted' | 'pending-validation' | 'info-requested' | 'approved' | 'rejected';
  acquisitionPlanning: 'blocked' | 'to-plan' | 'in-progress' | 'awaiting-approval' | 'scheduled';
  downlinkPlanning: 'blocked' | 'to-schedule' | 'scheduled';
  operationalApproval: 'blocked' | 'checks-pending' | 'awaiting-command-approval' | 'awaiting-release' | 'released';
  acquisitionExecution: 'not-started' | 'awaiting-upload' | 'acquiring' | 'completed';
  dataReception: 'not-scheduled' | 'expected' | 'received';
  processingQc: 'blocked' | 'ready' | 'queued' | 'running' | 'qc-pending' | 'held' | 'passed';
  delivery: 'blocked' | 'ready-to-publish' | 'published' | 'delivered';
};
export type Bucket = 'todo' | 'in-progress' | 'scheduled' | 'completed' | 'exception' | 'upcoming';
export type WorkflowApp = 'planner' | 'ground' | 'control' | 'production';
export type QueueEntry = { bucket: Bucket; stage: string; reason: string | null };
export type WorkflowRecord = {
  id: string; status: string; passId: string | null; satelliteId: string | null; acquisitionAt: string | null; stationId?: string | null;
  submittedAt: string | null; deliveredAt: string | null;
};
export type WorkflowItem = {
  id: string; replacement: boolean; stages: Stages;
  queues: Record<WorkflowApp, QueueEntry | null>;
  blockedBy: { app: string; text: string } | null;
  history: { at: string | null; action: string; detail: string }[];
  assignments: { role: string; team: string; state: 'done' | 'current' | 'waiting' }[];
  actions: { action: string; app: string; label: string; input: 'satellite' | 'station' | null }[];
};

const phaseOrder = ['draft', 'submitted', 'needs-info', 'rejected', 'validated', 'evaluated', 'planned', 'plan-approved', 'commands-validated', 'commands-approved', 'released', 'uplinked', 'acquired', 'received', 'queued', 'processed', 'quality-held', 'quality-approved', 'published', 'delivered'] as const;

function pilotStages(state: OperationsState, booked: boolean): Stages {
  const at = (phase: typeof phaseOrder[number]) => phaseOrder.indexOf(state.phase) >= phaseOrder.indexOf(phase);
  const intake: Stages['intake'] = state.phase === 'draft' ? 'not-submitted' : state.phase === 'submitted' ? 'pending-validation' : state.phase === 'needs-info' ? 'info-requested' : state.phase === 'rejected' ? 'rejected' : 'approved';
  const acquisitionPlanning: Stages['acquisitionPlanning'] = intake !== 'approved' ? 'blocked' : at('plan-approved') ? 'scheduled' : state.phase === 'planned' ? 'awaiting-approval' : state.phase === 'evaluated' ? 'in-progress' : 'to-plan';
  const downlinkPlanning: Stages['downlinkPlanning'] = acquisitionPlanning !== 'scheduled' ? 'blocked' : booked ? 'scheduled' : 'to-schedule';
  const operationalApproval: Stages['operationalApproval'] = downlinkPlanning !== 'scheduled' ? 'blocked' : at('released') ? 'released' : state.phase === 'commands-approved' ? 'awaiting-release' : state.phase === 'commands-validated' ? 'awaiting-command-approval' : 'checks-pending';
  const acquisitionExecution: Stages['acquisitionExecution'] = operationalApproval !== 'released' ? 'not-started' : at('acquired') ? 'completed' : state.phase === 'uplinked' ? 'acquiring' : 'awaiting-upload';
  const dataReception: Stages['dataReception'] = downlinkPlanning !== 'scheduled' ? 'not-scheduled' : at('received') ? 'received' : 'expected';
  const processingQc: Stages['processingQc'] = dataReception !== 'received' ? 'blocked' : at('quality-approved') ? 'passed' : state.phase === 'quality-held' ? 'held' : state.phase === 'processed' ? 'qc-pending' : state.phase === 'queued' ? 'queued' : 'ready';
  const delivery: Stages['delivery'] = processingQc !== 'passed' ? 'blocked' : state.phase === 'delivered' ? 'delivered' : state.phase === 'published' ? 'published' : 'ready-to-publish';
  return { intake, acquisitionPlanning, downlinkPlanning, operationalApproval, acquisitionExecution, dataReception, processingQc, delivery };
}

function referenceStages(record: WorkflowRecord): Stages {
  const s = record.status;
  const stages: Stages = { intake: 'approved', acquisitionPlanning: 'scheduled', downlinkPlanning: 'scheduled', operationalApproval: 'released', acquisitionExecution: 'completed', dataReception: 'received', processingQc: 'passed', delivery: 'delivered' };
  if (s === 'Awaiting validation') return { ...stages, intake: 'pending-validation', acquisitionPlanning: 'blocked', downlinkPlanning: 'blocked', operationalApproval: 'blocked', acquisitionExecution: 'not-started', dataReception: 'not-scheduled', processingQc: 'blocked', delivery: 'blocked' };
  if (s === 'Ready for planning') return { ...stages, acquisitionPlanning: 'to-plan', downlinkPlanning: 'blocked', operationalApproval: 'blocked', acquisitionExecution: 'not-started', dataReception: 'not-scheduled', processingQc: 'blocked', delivery: 'blocked' };
  if (s === 'Scheduled') {
    const downlink = record.passId ? 'scheduled' : 'to-schedule';
    return { ...stages, downlinkPlanning: downlink, operationalApproval: record.passId ? 'awaiting-command-approval' : 'blocked', acquisitionExecution: 'not-started', dataReception: record.passId ? 'expected' : 'not-scheduled', processingQc: 'blocked', delivery: 'blocked' };
  }
  stages.processingQc = s === 'Received' ? 'ready' : s === 'Queued' ? 'queued' : s === 'Processing' ? 'running' : s === 'Awaiting quality review' ? 'qc-pending' : s === 'Quality hold' ? 'held' : 'passed';
  stages.delivery = s === 'Delivered' ? 'delivered' : s === 'Ready to publish' ? 'ready-to-publish' : 'blocked';
  return stages;
}

function stagesFromFlow(flow: Flow): Stages {
  const n = stepIndex(flow.step);
  return {
    intake: n >= 1 ? 'approved' : 'pending-validation',
    acquisitionPlanning: n < 1 ? 'blocked' : n < 2 ? 'to-plan' : 'scheduled',
    downlinkPlanning: n < 2 ? 'blocked' : n < 3 ? 'to-schedule' : 'scheduled',
    operationalApproval: n < 3 ? 'blocked' : n < 4 ? 'awaiting-command-approval' : 'released',
    acquisitionExecution: n < 4 ? 'not-started' : n < 5 ? 'awaiting-upload' : n < 6 ? 'acquiring' : 'completed',
    dataReception: n < 3 ? 'not-scheduled' : n < 7 ? 'expected' : 'received',
    processingQc: n < 7 ? 'blocked' : n < 8 ? 'ready' : n === 9 && flow.held ? 'held' : n < 9 ? 'running' : n < 10 ? 'qc-pending' : 'passed',
    delivery: n < 10 ? 'blocked' : n < 11 ? 'ready-to-publish' : n < 12 ? 'published' : 'delivered',
  };
}

function queues(stages: Stages, pilot: boolean, incident: boolean): WorkflowItem['queues'] {
  const entry = (bucket: Bucket, stage: string, reason: string | null = null): QueueEntry => ({ bucket, stage, reason });
  const acquired = stages.dataReception === 'received';
  const planner = stages.intake !== 'approved' ? null
    : stages.acquisitionPlanning === 'to-plan' ? entry('todo', 'Acquisition planning')
    : stages.acquisitionPlanning === 'in-progress' || stages.acquisitionPlanning === 'awaiting-approval' ? entry('in-progress', 'Acquisition planning')
    : stages.acquisitionExecution === 'completed' ? entry('completed', 'Acquisition completed') : entry('scheduled', 'Acquisition scheduled');
  const ground = stages.acquisitionPlanning !== 'scheduled' ? null
    : stages.downlinkPlanning === 'to-schedule' ? entry('todo', 'Downlink planning')
    : acquired ? entry('completed', 'Imagery received')
    : incident ? entry('exception', 'Downlink at risk', 'The reserved ground station has an open incident. Re-plan the contact before the acquisition window.')
    : stages.operationalApproval === 'released' ? entry('in-progress', 'Contact in execution') : entry('scheduled', 'Downlink scheduled');
  const control = stages.acquisitionPlanning !== 'scheduled' ? null
    : stages.downlinkPlanning !== 'scheduled' ? entry('upcoming', 'Operational approval', 'Waiting for a ground-contact reservation in GroundLink before command authorization.')
    : incident && !acquired ? entry('exception', 'Command authorization', 'Station incident: approvals are invalidated until the contact is re-planned.')
    : stages.operationalApproval !== 'released' ? entry('todo', 'Command authorization')
    : stages.acquisitionExecution === 'awaiting-upload' ? entry('todo', 'Command upload')
    : stages.acquisitionExecution === 'acquiring' ? entry('in-progress', 'Execution monitoring') : entry('completed', 'Execution completed');
  const production = stages.acquisitionPlanning !== 'scheduled' ? null
    : !acquired ? entry('upcoming', stages.downlinkPlanning === 'scheduled' ? 'Expected imagery' : 'Upcoming acquisition', stages.downlinkPlanning === 'scheduled' ? 'Imagery has not been received and registered yet.' : 'Acquisition is scheduled but no downlink is reserved.')
    : stages.processingQc === 'held' ? entry('exception', 'Quality hold', 'Measured image suitability fails the product requirement; a replacement observation is needed.')
    : stages.delivery === 'delivered' ? entry('completed', 'Delivered')
    : stages.delivery === 'ready-to-publish' || stages.delivery === 'published' ? entry('todo', 'Product delivery')
    : stages.processingQc === 'qc-pending' ? entry('todo', 'Quality control')
    : stages.processingQc === 'ready' || (stages.processingQc === 'queued' && pilot) ? entry('todo', 'Processing')
    : entry('in-progress', 'Processing');
  return { planner, ground, control, production };
}

function blocker(stages: Stages): WorkflowItem['blockedBy'] {
  if (stages.intake === 'pending-validation') return { app: 'Tasking Desk', text: 'Intake validation is pending.' };
  if (stages.intake === 'info-requested') return { app: 'Tasking Desk', text: 'Waiting for the customer to supply the requested information.' };
  if (stages.intake === 'rejected') return { app: 'Tasking Desk', text: 'The request was rejected at intake.' };
  if (stages.intake === 'not-submitted') return { app: 'Customer Tasking', text: 'The request has not been submitted.' };
  if (stages.acquisitionPlanning !== 'scheduled') return { app: 'OrbitPlanner', text: 'Acquisition is not scheduled on a satellite yet.' };
  if (stages.downlinkPlanning !== 'scheduled') return { app: 'GroundLink', text: 'No ground-station contact is reserved.' };
  if (stages.operationalApproval !== 'released') return { app: 'MissionControl', text: 'The mission is not yet authorized for execution.' };
  if (stages.acquisitionExecution !== 'completed') return { app: 'MissionControl', text: 'The acquisition has not been executed.' };
  if (stages.dataReception !== 'received') return { app: 'GroundLink', text: 'Imagery has not been received.' };
  if (stages.processingQc !== 'passed') return { app: 'GeoFactory', text: 'Processing and quality control are not complete.' };
  if (stages.delivery !== 'delivered') return { app: 'GeoFactory', text: 'The product has not been delivered.' };
  return null;
}

function assignments(stages: Stages): WorkflowItem['assignments'] {
  const state = (done: boolean, current: boolean): 'done' | 'current' | 'waiting' => done ? 'done' : current ? 'current' : 'waiting';
  const intakeDone = stages.intake === 'approved';
  const planned = stages.acquisitionPlanning === 'scheduled';
  const downlinked = stages.downlinkPlanning === 'scheduled';
  const released = stages.operationalApproval === 'released';
  const received = stages.dataReception === 'received';
  const delivered = stages.delivery === 'delivered';
  return [
    { role: 'Request intake', team: 'Customer Operations', state: state(intakeDone, !intakeDone) },
    { role: 'Acquisition planning', team: 'Mission Planning', state: state(planned, intakeDone && !planned) },
    { role: 'Downlink planning', team: 'Ground Network Operations', state: state(downlinked, planned && !downlinked) },
    { role: 'Command authorization', team: 'Mission Director on duty', state: state(released, downlinked && !released) },
    { role: 'Processing & delivery', team: 'Image Production', state: state(delivered, received) },
  ];
}

function history(record: WorkflowRecord, state: OperationsState, pilot: boolean, flow?: Flow): WorkflowItem['history'] {
  if (pilot) return state.audit.map(event => ({ at: event.at, action: event.action, detail: event.detail }));
  const recorded = (flow?.events ?? []).map(event => ({ at: event.at, action: event.action, detail: `${event.detail} · ${event.actor}` }));
  return [
    record.submittedAt ? { at: record.submittedAt, action: 'Request received', detail: 'Customer request registered.' } : null,
    record.acquisitionAt ? { at: record.acquisitionAt, action: 'Acquisition window', detail: `${record.satelliteId ?? 'Satellite'} scheduled for this request.` } : null,
    record.deliveredAt ? { at: record.deliveredAt, action: 'Product delivered', detail: 'Delivery acknowledged by the customer.' } : null,
  ].filter((event): event is { at: string; action: string; detail: string } => event !== null && !(flow && ['Product delivered', 'Acquisition window'].includes(event.action))).concat(recorded).sort((a, b) => (a.at ?? '').localeCompare(b.at ?? ''));
}

function flowActions(record: WorkflowRecord, flow?: Flow): WorkflowItem['actions'] {
  const step = flow?.step ?? baselineStep(record.status, !!record.passId);
  const held = flow?.held ?? record.status === 'Quality hold';
  return Object.entries(flowRules)
    .filter(([name, rule]) => rule.from === step && !(name === 'qc-hold' && held) && !(name === 'reprocess' && !held) && !(name === 'qc-approve' && held))
    .map(([name, rule]) => ({ action: name, app: rule.app, label: rule.label, input: name === 'schedule-acquisition' ? 'satellite' as const : name === 'plan-downlink' ? 'station' as const : null }));
}

export function workflowModel(records: readonly WorkflowRecord[], state: OperationsState, flows: Flows = {}) {
  const items: WorkflowItem[] = records.map(record => {
    const pilot = record.id === ids.request;
    const flow = pilot ? undefined : flows[record.id];
    const stages = pilot ? pilotStages(state, !!record.passId) : flow ? stagesFromFlow(flow) : referenceStages(record);
    const station = pilot ? (record.passId ? attica.stationId : null) : record.stationId;
    const incident = !!station && state.outages.includes(station) && stages.dataReception !== 'received';
    return {
      id: record.id, replacement: pilot && state.attempt === 2 && ['to-plan', 'in-progress', 'awaiting-approval'].includes(stages.acquisitionPlanning),
      stages, queues: queues(stages, pilot, incident), blockedBy: blocker(stages), history: history(record, state, pilot, flow), assignments: assignments(stages), actions: pilot ? [] : flowActions(record, flow),
    };
  });
  return { items };
}
export type WorkflowModel = ReturnType<typeof workflowModel>;
