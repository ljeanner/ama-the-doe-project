import fs from 'node:fs';
import { dirname } from 'node:path';
import { z } from 'zod';

// Per-request workflow progress for every order except the pilot (whose state machine lives in operations.ts).
// A request advances one step at a time; each step belongs to one application and has explicit prerequisites.
export const stepNames = ['pending', 'approved', 'scheduled', 'downlinked', 'authorized', 'uploaded', 'acquired', 'received', 'processing', 'qc-review', 'qc-passed', 'published', 'delivered'] as const;
export type StepName = typeof stepNames[number];
export const stepIndex = (name: StepName) => stepNames.indexOf(name);

export const flowActionSchema = z.object({
  action: z.enum(['approve-intake', 'schedule-acquisition', 'plan-downlink', 'authorize-command', 'upload-commands', 'complete-acquisition', 'register-data', 'start-processing', 'complete-processing', 'qc-approve', 'qc-hold', 'reprocess', 'publish', 'deliver']),
  satelliteId: z.string().min(1).max(40).optional(),
  stationId: z.string().min(1).max(40).optional(),
}).strict();
export type FlowAction = z.infer<typeof flowActionSchema>;

export const flowRules: Record<FlowAction['action'], { app: 'tasking' | 'planner' | 'ground' | 'control' | 'production'; from: StepName; to: StepName; label: string; detail: string; held?: boolean }> = {
  'approve-intake': { app: 'tasking', from: 'pending', to: 'approved', label: 'Intake approved', detail: 'Intake validation completed; request released to acquisition planning.' },
  'schedule-acquisition': { app: 'planner', from: 'approved', to: 'scheduled', label: 'Acquisition scheduled', detail: 'Acquisition window reserved on the selected satellite.' },
  'plan-downlink': { app: 'ground', from: 'scheduled', to: 'downlinked', label: 'Downlink reserved', detail: 'Ground-station contact reserved for the scheduled acquisition.' },
  'authorize-command': { app: 'control', from: 'downlinked', to: 'authorized', label: 'Command authorization granted', detail: 'Operational plan approved and released for command upload.' },
  'upload-commands': { app: 'control', from: 'authorized', to: 'uploaded', label: 'Commands uploaded', detail: 'Command sequence uploaded to the satellite.' },
  'complete-acquisition': { app: 'control', from: 'uploaded', to: 'acquired', label: 'Acquisition completed', detail: 'Acquisition executed on board; data awaiting downlink.' },
  'register-data': { app: 'ground', from: 'acquired', to: 'received', label: 'Imagery received', detail: 'Raw dataset received and registered; checksum verified.' },
  'start-processing': { app: 'production', from: 'received', to: 'processing', label: 'Processing started', detail: 'Processing job created and started.' },
  'complete-processing': { app: 'production', from: 'processing', to: 'qc-review', label: 'Processing completed', detail: 'Product generated; awaiting quality review.' },
  'qc-approve': { app: 'production', from: 'qc-review', to: 'qc-passed', label: 'Quality approved', detail: 'Quality control passed; product ready to publish.' },
  'qc-hold': { app: 'production', from: 'qc-review', to: 'qc-review', label: 'Quality hold', detail: 'Quality control failed; product held for reprocessing.', held: true },
  'reprocess': { app: 'production', from: 'qc-review', to: 'processing', label: 'Reprocessing started', detail: 'Held product sent back to processing.' },
  'publish': { app: 'production', from: 'qc-passed', to: 'published', label: 'Product published', detail: 'Product published to the catalogue.' },
  'deliver': { app: 'production', from: 'published', to: 'delivered', label: 'Product delivered', detail: 'Product delivered to the customer.' },
};

export const statusForStep = (step: StepName, held: boolean) => ({
  pending: 'Awaiting validation', approved: 'Ready for planning', scheduled: 'Scheduled', downlinked: 'Scheduled', authorized: 'Scheduled', uploaded: 'Scheduled', acquired: 'Scheduled',
  received: 'Received', processing: 'Processing', 'qc-review': held ? 'Quality hold' : 'Awaiting quality review', 'qc-passed': 'Ready to publish', published: 'Ready to publish', delivered: 'Delivered',
} as const)[step];

export const baselineStep = (status: string, hasPass: boolean): StepName => {
  switch (status) {
    case 'Awaiting validation': return 'pending';
    case 'Ready for planning': return 'approved';
    case 'Scheduled': return hasPass ? 'downlinked' : 'scheduled';
    case 'Received': case 'Queued': return 'received';
    case 'Processing': return 'processing';
    case 'Awaiting quality review': case 'Quality hold': return 'qc-review';
    case 'Ready to publish': return 'qc-passed';
    default: return 'delivered';
  }
};

export const flowEventSchema = z.object({ at: z.string(), action: z.string(), detail: z.string(), actor: z.string() });
export const flowSchema = z.object({
  step: z.enum(stepNames), held: z.boolean(), satelliteId: z.string().nullable(), stationId: z.string().nullable(),
  acquisitionAt: z.string().nullable(), deliveredAt: z.string().nullable(), events: z.array(flowEventSchema),
});
export type Flow = z.infer<typeof flowSchema>;
const fileSchema = z.object({ version: z.literal(1), flows: z.record(flowSchema) });
export type Flows = Record<string, Flow>;

export class FlowStore {
  constructor(private readonly file: string) {}
  read(): Flows {
    if (!fs.existsSync(this.file)) return {};
    try { return fileSchema.parse(JSON.parse(fs.readFileSync(this.file, 'utf8'))).flows; } catch { return {}; }
  }
  write(flows: Flows) {
    fs.mkdirSync(dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, JSON.stringify({ version: 1, flows }, null, 2), 'utf8');
  }
  clear() { if (fs.existsSync(this.file)) fs.unlinkSync(this.file); }
}

export type FlowContext = { id: string; status: string; passId: string | null; clock: string; outages: string[]; satellites: string[]; stations: string[]; actor: string };

export class FlowError extends Error { constructor(message: string, readonly status = 409) { super(message); } }

// Pure transition: returns the new flow for the request or throws when a prerequisite is not met.
export function advance(current: Flow | undefined, input: FlowAction, ctx: FlowContext): Flow {
  const rule = flowRules[input.action];
  const flow: Flow = current ?? { step: baselineStep(ctx.status, !!ctx.passId), held: ctx.status === 'Quality hold', satelliteId: null, stationId: null, acquisitionAt: null, deliveredAt: null, events: [] };
  if (flow.step !== rule.from || (input.action === 'qc-hold' && flow.held)) throw new FlowError(`${ctx.id} cannot ${rule.label.toLowerCase()} now: it is at "${flow.step}", the action requires "${rule.from}".`);
  if ((input.action === 'reprocess') && !flow.held) throw new FlowError('Only a product on quality hold can be reprocessed.');
  if ((input.action === 'qc-approve') && flow.held) throw new FlowError('A product on quality hold must be reprocessed before approval.');
  let detail = rule.detail;
  const next: Flow = { ...flow, step: rule.to, events: [...flow.events] };
  if (input.action === 'schedule-acquisition') {
    if (!input.satelliteId || !ctx.satellites.includes(input.satelliteId)) throw new FlowError('Select an operational satellite.', 400);
    next.satelliteId = input.satelliteId;
    next.acquisitionAt = new Date(Date.parse(ctx.clock) + 2 * 3600_000).toISOString();
    detail = `${input.satelliteId} reserved for the acquisition window.`;
  }
  if (input.action === 'plan-downlink') {
    if (!input.stationId || !ctx.stations.includes(input.stationId)) throw new FlowError('Select a ground station.', 400);
    if (ctx.outages.includes(input.stationId)) throw new FlowError(`${input.stationId} has an open incident; choose another station.`);
    next.stationId = input.stationId;
    detail = `Contact reserved on ${input.stationId} for ${flow.satelliteId ?? 'the satellite'}.`;
  }
  if (input.action === 'qc-hold') next.held = true;
  if (input.action === 'reprocess') next.held = false;
  if (input.action === 'deliver') next.deliveredAt = ctx.clock;
  next.events.push({ at: ctx.clock, action: rule.label, detail, actor: ctx.actor });
  return next;
}

export const actorFor = (app: string) => ({ tasking: 'Customer Operations', planner: 'Mission Planning', ground: 'Ground Network Operations', control: 'Mission Director on duty', production: 'Image Production' } as Record<string, string>)[app] ?? 'Operator';
