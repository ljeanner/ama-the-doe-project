import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { getSeed, initialState } from './seed.js';
import { evaluate } from './planner.js';
import { verifyMission } from './consistency.js';
import type { DemoState, Phase, ScenarioId } from './types.js';

export class DomainError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}

export const requestInput = z.object({
  title: z.string().trim().min(3).max(120),
  deadline: z.string().datetime().refine(value =>
    Date.parse(value) > Date.parse('2026-11-05T10:00:00Z') &&
    Date.parse(value) <= Date.parse('2026-11-05T23:59:00Z'),
  'Deadline must be on 05 Nov 2026, after 10:00 UTC.'),
  sensor: z.enum(['either', 'radar', 'optical']),
  maxCloudPct: z.number().int().min(0).max(100),
  maxResolutionM: z.number().positive().max(100),
  priority: z.enum(['emergency', 'standard']),
}).strict();

export const actionInput = z.discriminatedUnion('action', [
  z.object({ action: z.literal('reset'), revision: z.number().int().positive() }).strict(),
  z.object({ action: z.literal('scenario'), revision: z.number().int().positive(), scenarioId: z.enum(['greece-fire', 'italy-flood']) }).strict(),
  z.object({ action: z.literal('outage'), revision: z.number().int().positive(), enabled: z.boolean() }).strict(),
  z.object({ action: z.literal('request'), revision: z.number().int().positive(), request: requestInput }).strict(),
  z.object({ action: z.literal('approve'), revision: z.number().int().positive(), optionId: z.string().max(40), planVersion: z.number().int().positive() }).strict(),
  z.object({ action: z.literal('advance'), revision: z.number().int().positive() }).strict(),
]);
export type Action = z.infer<typeof actionInput>;

const stateSchema: z.ZodType<DemoState> = z.object({
  schemaVersion: z.literal(1),
  scenarioId: z.enum(['greece-fire', 'italy-flood']),
  revision: z.number().int().positive(),
  scenarioVersion: z.number().int().positive(),
  clock: z.string().datetime(),
  request: requestInput.extend({
    id: z.string(),
    customer: z.string(),
    area: z.string(),
    product: z.enum(['flood-map', 'fire-impact']),
    bbox: z.tuple([z.number(), z.number(), z.number(), z.number()]),
    receivedAt: z.string().datetime(),
    screening: z.literal('demo-cleared'),
  }),
  stationOutage: z.boolean(),
  phase: z.enum(['review', 'approved', 'acquired', 'downlinked', 'processed', 'delivered']),
  approved: z.object({ optionId: z.string(), planVersion: z.number().int().positive(), approvedAt: z.string().datetime(), actor: z.string() }).nullable(),
  audit: z.array(z.object({ id: z.number().int().positive(), at: z.string().datetime(), action: z.string(), detail: z.string() })),
}).strict();

export const defaultStateFile = resolve(dirname(fileURLToPath(import.meta.url)), '..', '.runtime', 'reference-state.json');

export class Store {
  constructor(private file = process.env.MISSION_STATE_FILE || defaultStateFile, private defaultScenario: ScenarioId = 'greece-fire') {}

  read(): DemoState {
    if (!existsSync(this.file)) return initialState(1, this.defaultScenario);
    const parsed = stateSchema.safeParse(JSON.parse(readFileSync(this.file, 'utf8')));
    if (!parsed.success) {
      throw new Error('Unsupported or corrupt demo state. Preserve the file and repair it before restarting.', { cause: parsed.error });
    }
    return parsed.data;
  }

  apply(action: Action): DemoState {
    const state = this.read();
    const seed = getSeed(state.scenarioId);
    if (action.revision !== state.revision) throw new DomainError('The data has changed. Refresh before trying again.', 409);
    const next = structuredClone(state);
    const log = (label: string, detail: string) => next.audit.push({
      id: next.audit.length + 1, at: next.clock, action: label, detail,
    });
    const invalidate = () => {
      next.scenarioVersion++;
      next.phase = 'review';
      next.approved = null;
    };
    if (action.action === 'reset' || action.action === 'scenario') {
      const reset = initialState(state.revision + 1, action.action === 'scenario' ? action.scenarioId : state.scenarioId);
      reset.audit.push({ id: 2, at: reset.clock, action: 'Session initialized', detail: 'Orders and reference data loaded.' });
      this.save(reset);
      return reset;
    }
    if (action.action === 'outage' || action.action === 'request') {
      if (!['review', 'approved'].includes(state.phase)) throw new DomainError('Acquisition has started. Mission constraints can no longer be changed.', 409);
      if (action.action === 'outage') {
        if (action.enabled === state.stationOutage) throw new DomainError('This availability status is already applied.', 409);
        next.stationOutage = action.enabled;
        invalidate();
        log(action.enabled ? 'Ground station incident' : 'Station restored', `Tromsø ${action.enabled ? 'unavailable' : 'available'}. Previous approval invalidated; plan v${next.scenarioVersion} requires review.`);
      } else {
        next.request = { ...next.request, ...action.request };
        invalidate();
        log('Request updated', `Constraints saved; plan v${next.scenarioVersion} requires review.`);
      }
    } else if (action.action === 'approve') {
      if (state.phase !== 'review') throw new DomainError('This plan is already approved or in progress.', 409);
      if (action.planVersion !== state.scenarioVersion) throw new DomainError('Outdated plan version.', 409);
      const option = evaluate(state, seed).options.find(item => item.id === action.optionId);
      if (!option?.feasible || Date.parse(option.acquisitionStart) <= Date.parse(state.clock)) {
        throw new DomainError('This option cannot be approved.', 409);
      }
      next.approved = { optionId: option.id, planVersion: state.scenarioVersion, approvedAt: state.clock, actor: 'Mission Control' };
      next.phase = 'approved';
      log('Plan approved', `${option.satelliteId} · ${option.contactId} · version ${state.scenarioVersion}.`);
    } else {
      if (!state.approved || state.approved.planVersion !== state.scenarioVersion) throw new DomainError('Approval of the current plan version is required.', 409);
      const option = evaluate(state, seed).options.find(item => item.id === state.approved!.optionId);
      if (!option?.feasible) throw new DomainError('The approved plan is no longer feasible.', 409);
      const steps: { phase: Phase; at: string | null; label: string }[] = [
        { phase: 'acquired', at: option.acquisitionEnd, label: 'Acquisition complete' },
        { phase: 'downlinked', at: option.downlinkEnd, label: 'Ground reception complete' },
        { phase: 'processed', at: option.processingEnd, label: 'Processing complete' },
        { phase: 'delivered', at: option.deliveryAt, label: 'Product delivered' },
      ];
      const index = ['approved', 'acquired', 'downlinked', 'processed'].indexOf(state.phase);
      const step = steps[index];
      if (!step?.at) throw new DomainError('No next step: the workflow is complete.', 409);
      next.phase = step.phase;
      next.clock = step.at;
      log(step.label, `${state.request.id} · plan v${state.scenarioVersion}.`);
    }
    next.revision++;
    this.save(next);
    return next;
  }

  private save(state: DemoState) {
    const seed = getSeed(state.scenarioId);
    const consistency = verifyMission(state, seed, evaluate(state, seed));
    if (!consistency.ok) throw new Error(`Inconsistent demo state rejected before saving: ${consistency.checks.filter(c => !c.ok).map(c => c.name).join(', ')}`);
    mkdirSync(dirname(this.file), { recursive: true });
    const tmp = `${this.file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8');
    renameSync(tmp, this.file);
  }
}
