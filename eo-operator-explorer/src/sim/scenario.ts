import scenarioData from '../data/flood-scenario.json';
import { attica, FIRST_CONTACT, RETRY_CONTACT, secondsSinceStart } from '../../../scenarios/attica';
import type { World } from './world';
import { formatSimTime } from './math';

export interface ScenarioStep {
  id: string;
  actor: string;
  title: string;
  narrative: string;
  globeAction: string;
  highlight: string;
  computed: boolean;
  /** simulation time (s) at which the step starts */
  atSec: number;
  /** simulation time (s) at which the step ends, if it spans a period */
  endSec?: number;
  satId?: string;
  stationId?: string;
  label?: string;
}

export interface ScenarioPlan {
  title: string;
  requestId: string;
  steps: ScenarioStep[];
  missedInWindow: number;
  receivedSec: number;
  neededSec: number;
  deliveredSec: number;
  deliveredAfterDays: number;
  finalCard: string | null;
  acquisition?: { satId: string; timeSec: number };
}

export function buildScenario(world: World, requestId: string = attica.requestId): ScenarioPlan {
  if (requestId === attica.requestId) return buildAtticaScenario(world);
  if (requestId !== scenarioData.requestId)
    throw new Error(`No narrative scenario for request ${requestId}.`);
  const req = world.requests.find((r) => r.id === scenarioData.requestId)!;
  const received = req.receivedAtSimHour * 3600;
  const needed = (req.neededWithinHours ?? 4) * 3600;
  const planEntry = world.plan.find((p) => p.requestId === req.id);
  const acq = world.downlink.items.find((i) => i.requestId === req.id);
  const done = acq ? world.downlink.done.get(acq.id) : undefined;
  const missed = world.missed.filter((m) => m.requestId === req.id);
  const lastMissed = missed.length ? missed[missed.length - 1].timeSec : received + needed;
  const seg = acq
    ? world.downlink.segments.find((s) => s.slices.some((sl) => sl.itemId === acq.id))
    : undefined;
  const firstSlice = seg?.slices.find((sl) => sl.itemId === acq?.id);
  const procSec = scenarioData.processingDays * 86400;
  const downEnd = done?.end ?? (acq?.timeSec ?? received) + 6 * 3600;
  const delivered = downEnd + procSec;
  const cutoff = planEntry?.cutoffSec ?? 16 * 3600;
  const ready = planEntry?.readySec ?? 20 * 3600;

  const at: Record<string, Partial<ScenarioStep>> = {
    'sc-1': { atSec: received },
    'sc-2': { atSec: received + 600 },
    'sc-3': { atSec: received + 1200, endSec: Math.max(lastMissed + 600, received + needed) },
    'sc-4': { atSec: cutoff, endSec: ready },
    'sc-5': {
      atSec: planEntry?.uploadSec ?? ready,
      satId: planEntry?.satId,
      stationId: stationFor(world, planEntry?.satId, planEntry?.uploadSec),
    },
    'sc-6': { atSec: acq?.timeSec ?? ready + 3600, satId: acq?.satId },
    'sc-7': {
      atSec: Math.max((acq?.timeSec ?? 0) + 60, (firstSlice?.start ?? 0) - 1800),
      endSec: downEnd,
      satId: acq?.satId,
      stationId: seg?.stationId,
    },
    'sc-8': { atSec: downEnd, endSec: delivered },
    'sc-9': { atSec: delivered },
  };

  const steps: ScenarioStep[] = scenarioData.steps.map((s) => ({
    ...(s as Omit<ScenarioStep, 'atSec'>),
    atSec: 0,
    ...at[s.id],
  }));
  // keep strict ordering of step start times
  for (let i = 1; i < steps.length; i++)
    if (steps[i].atSec < steps[i - 1].atSec) steps[i].atSec = steps[i - 1].atSec;

  const deliveredAfterDays = (delivered - received) / 86400;
  steps[8].label = `Delivered after ${deliveredAfterDays.toFixed(1)} days — customer needed ${req.neededWithinHours ?? 4} h`;
  steps[7].label = `Processing queue · ~${scenarioData.processingDays} days (illustrative)`;
  steps[2].label = `Missed passes in the first ${req.neededWithinHours ?? 4} h: ${missed.length}`;
  if (planEntry) steps[4].label = `${planEntry.satId} gets the plan at ${formatSimTime(planEntry.uploadSec)}`;
  if (acq) steps[5].label = `${acq.satId} images the area at ${formatSimTime(acq.timeSec)}`;

  return {
    title: scenarioData.title,
    requestId: req.id,
    steps,
    missedInWindow: missed.length,
    receivedSec: received,
    neededSec: needed,
    deliveredSec: delivered,
    deliveredAfterDays,
    finalCard:
      missed.length >= 1
        ? scenarioData.finalCard.replace('{n}', String(missed.length)).replace(/\b1 times\b/, '1 time')
        : null,
    acquisition: acq ? { satId: acq.satId, timeSec: acq.timeSec } : undefined,
  };
}

function buildAtticaScenario(world: World): ScenarioPlan {
  const request = world.requests.find((item) => item.id === attica.requestId);
  if (!request) throw new Error('The shared Attica request is missing from the explorer world.');
  const offset = request.receivedAtSimHour * 3600;
  const utc = (value: string) => offset + secondsSinceStart(value);
  const steps: ScenarioStep[] = [
    {
      id: 'gr-1',
      actor: attica.customer,
      title: 'Urgent optical request',
      narrative: `${attica.requestId}: assess wildfire impact in Attica. Received 14 July 14:00 UTC (16:00 Rome); requested by 18:00 UTC.`,
      globeAction: 'Target AOI',
      highlight: 'request',
      computed: false,
      atSec: offset,
    },
    {
      id: 'gr-2',
      actor: 'Tasking Desk',
      title: 'Intake accepted for planning',
      narrative:
        'Completeness, entitlement, permitted use, distribution rights and requested SLA reviewed. Delivery feasibility is not yet confirmed.',
      globeAction: 'Request',
      highlight: 'request',
      computed: false,
      atSec: offset + 120,
    },
    {
      id: 'gr-3',
      actor: 'Mission Planning',
      title: 'Plan and safety review',
      narrative:
        'Review existing commitments, the optical window and forecast weather; mission control authorizes the command plan.',
      globeAction: 'Planning inputs',
      highlight: 'puzzle',
      computed: false,
      atSec: offset + 240,
    },
    {
      id: 'gr-4',
      actor: 'TT&C',
      title: 'First command upload',
      narrative:
        'Separate command upload before payload preparation. Payload downlink is not command uplink.',
      globeAction: 'Uplink',
      highlight: 'uplink',
      computed: false,
      atSec: utc(attica.first.uploadStart),
      endSec: utc(attica.first.uploadEnd),
      satId: attica.first.satelliteId,
    },
    {
      id: 'gr-5',
      actor: 'OPT-02',
      title: 'First optical acquisition',
      narrative: 'The satellite observes Attica at 14:12 UTC. Cloud and smoke obscure the target.',
      globeAction: 'Imaging cone',
      highlight: 'imaging',
      computed: true,
      atSec: utc(attica.first.acquisitionAt),
      satId: attica.first.satelliteId,
    },
    {
      id: 'gr-6',
      actor: 'Svalbard',
      title: 'First image downlinked',
      narrative:
        'Nine GB transferred in a three-minute booked downlink inside the calculated Svalbard visibility window.',
      globeAction: 'Downlink beam',
      highlight: 'beams',
      computed: true,
      atSec: offset + FIRST_CONTACT.start,
      endSec: offset + FIRST_CONTACT.downlinkEnd,
      satId: attica.first.satelliteId,
      stationId: attica.stationId,
    },
    {
      id: 'gr-7',
      actor: 'Product Quality',
      title: 'Image received, product unusable',
      narrative:
        'At 14:55 UTC, measured cloud/smoke obstruction and insufficient usable coverage prevent approval. The forecast is not product-quality evidence.',
      globeAction: 'Quality review',
      highlight: 'hq',
      computed: false,
      atSec: utc(attica.first.reviewedAt),
    },
    {
      id: 'gr-8',
      actor: 'Mission Planning',
      title: 'Replacement observation',
      narrative:
        'Retain the failed acquisition and request a new optical observation, with fresh approvals and station booking. Original deadline is unchanged.',
      globeAction: 'Replanning',
      highlight: 'puzzle',
      computed: false,
      atSec: offset + 3600,
    },
    {
      id: 'gr-9',
      actor: 'TT&C',
      title: 'Replacement command upload',
      narrative: 'New reviewed command-plan version uploaded before the second acquisition.',
      globeAction: 'Uplink',
      highlight: 'uplink',
      computed: false,
      atSec: utc(attica.retry.uploadStart),
      endSec: utc(attica.retry.uploadEnd),
      satId: attica.retry.satelliteId,
    },
    {
      id: 'gr-10',
      actor: 'OPT-04',
      title: 'Next-day optical acquisition',
      narrative:
        '15 July 12:50 UTC: the replacement image covers the target with sufficient optical suitability.',
      globeAction: 'Imaging cone',
      highlight: 'imaging',
      computed: true,
      atSec: utc(attica.retry.acquisitionAt),
      satId: attica.retry.satelliteId,
    },
    {
      id: 'gr-11',
      actor: 'Svalbard',
      title: 'Replacement image downlinked',
      narrative: 'Second booked three-minute transfer through Svalbard, not Tromsø.',
      globeAction: 'Downlink beam',
      highlight: 'beams',
      computed: true,
      atSec: offset + RETRY_CONTACT.start,
      endSec: offset + RETRY_CONTACT.downlinkEnd,
      satId: attica.retry.satelliteId,
      stationId: attica.stationId,
    },
    {
      id: 'gr-12',
      actor: 'Product Quality',
      title: 'Replacement product approved',
      narrative:
        'Measured usable coverage and cloud mask satisfy the optical contract. Publication and delivery remain separate decisions.',
      globeAction: 'Quality review',
      highlight: 'hq',
      computed: false,
      atSec: utc(attica.retry.reviewedAt),
    },
    {
      id: 'gr-13',
      actor: 'Delivery',
      title: 'Usable product delivered',
      narrative: '15 July 14:00 UTC: delivered after 24 hours, against the requested four-hour deadline.',
      globeAction: 'Delivery',
      highlight: 'hq',
      computed: false,
      atSec: utc(attica.deliveredAt),
      label: 'Delivered after 24 h — customer needed 4 h',
    },
  ];
  return {
    title: attica.title,
    requestId: request.id,
    steps,
    missedInWindow: 0,
    receivedSec: offset,
    neededSec: 4 * 3600,
    deliveredSec: utc(attica.deliveredAt),
    deliveredAfterDays: 1,
    finalCard:
      'The first image reached the ground, but the target was obscured. A new observation and the full operational chain were needed. Usable delivery took 24 hours; the customer needed four.',
    acquisition: { satId: attica.first.satelliteId, timeSec: utc(attica.first.acquisitionAt) },
  };
}

function stationFor(world: World, satId?: string, t?: number): string | undefined {
  if (!satId || t === undefined) return undefined;
  return world.passes.find((p) => p.satId === satId && p.start <= t + 1 && p.end >= t)?.stationId;
}

export type ScenarioStatus = 'idle' | 'running' | 'paused' | 'done';

export class ScenarioMachine {
  status: ScenarioStatus = 'idle';
  stepIndex = -1;
  constructor(readonly plan: ScenarioPlan) {}
  get current(): ScenarioStep | null {
    return this.stepIndex >= 0 ? this.plan.steps[this.stepIndex] : null;
  }
  start(): void {
    if (this.status === 'idle' || this.status === 'done') {
      this.stepIndex = 0;
    }
    this.status = 'running';
  }
  pause(): void {
    if (this.status === 'running') this.status = 'paused';
  }
  next(): boolean {
    if (this.stepIndex >= this.plan.steps.length - 1) {
      this.status = 'done';
      return false;
    }
    this.stepIndex += 1;
    if (this.status === 'idle') this.status = 'paused';
    if (this.stepIndex === this.plan.steps.length - 1 && this.status === 'running') this.status = 'running';
    return true;
  }
  restart(): void {
    this.status = 'idle';
    this.stepIndex = -1;
  }
}
