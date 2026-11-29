import fs from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FlowStore } from './flows.js';
import { actionInput, attica, initialOperations, materializeClock, operationsSchema, transition, verifyOperations, type Action, type OperationsState } from './operations.js';

export { actionInput, DomainError, type Action } from './operations.js';
export const defaultStateFile = resolve(dirname(fileURLToPath(import.meta.url)), '..', '.runtime', 'operations-state.json');

export class Store {
  readonly flows: FlowStore;
  constructor(private file = process.env.MISSION_STATE_FILE || defaultStateFile, private now = () => Date.now()) { this.flows = new FlowStore(`${file}.flows.json`); }

  read(wallTime = this.now()): OperationsState {
    if (!fs.existsSync(this.file)) {
      const state = initialOperations();
      this.save(state, wallTime);
      return state;
    }
    const content = fs.readFileSync(this.file, 'utf8');
    let raw: unknown = JSON.parse(content);
    const morning = !!raw && typeof raw === 'object' && 'schemaVersion' in raw && raw.schemaVersion === 3 && 'scenarioId' in raw && raw.scenarioId === 'attica-20260714';
    if (morning) {
      const shift = (value: unknown, key = ''): unknown => {
        if (key === 'anchoredAt') return value;
        if (typeof value === 'string') return value.replace(/2026-07-(?:14|15|16)T\d{2}:\d{2}:\d{2}\.\d{3}Z/g, timestamp => new Date(Date.parse(timestamp) + 6 * 3600_000).toISOString());
        if (Array.isArray(value)) return value.map(item => shift(item));
        if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, shift(item, name)]));
        return value;
      };
      const shifted = shift(raw);
      if (!shifted || typeof shifted !== 'object' || Array.isArray(shifted)) throw new Error('Invalid morning state; migration was not performed.');
      const candidate = operationsSchema.parse({ ...shifted, scenarioId: attica.id });
      const controls = candidate.audit.filter(event => ['Operational clock paused', 'Operational clock started', 'Clock speed changed'].includes(event.action));
      if (candidate.request.submittedAt && !controls.length) candidate.clockControl = { ...candidate.clockControl, running: true, anchoredAt: new Date(wallTime).toISOString() };
      const consistency = verifyOperations(candidate);
      if (!consistency.ok) throw new Error(`Morning timeline cannot be migrated: ${consistency.checks.filter(check => !check.ok).map(check => check.name).join(', ')}`);
      const backup = `${this.file}.before-afternoon-r${candidate.revision}.json`;
      if (fs.existsSync(backup)) {
        if (fs.readFileSync(backup, 'utf8') !== content) throw new Error('An afternoon migration backup exists with different content. Preserve both files before proceeding.');
      } else fs.writeFileSync(backup, content, { encoding: 'utf8', flag: 'wx' });
      candidate.revision++;
      this.save(candidate, wallTime);
      console.warn(`Morning timeline preserved in ${backup}; reference events shifted six hours to the afternoon.`);
      raw = candidate;
    }
    if (raw && typeof raw === 'object' && 'schemaVersion' in raw && raw.schemaVersion === 2 && 'scenarioId' in raw && raw.scenarioId === 'attica-current-state' && 'revision' in raw && typeof raw.revision === 'number' && Number.isInteger(raw.revision) && raw.revision > 0) {
      const backup = `${this.file}.before-unification-r${raw.revision}.json`;
      if (fs.existsSync(backup)) {
        if (fs.readFileSync(backup, 'utf8') !== content) throw new Error('An unification backup already exists with different content. Preserve both files before proceeding.');
      } else fs.writeFileSync(backup, content, { encoding: 'utf8', flag: 'wx' });
      const state = initialOperations(raw.revision + 1);
      this.save(state, wallTime);
      console.warn(`Previous July 18 journey preserved in ${backup}; unified July 14 scenario initialized at revision ${state.revision}.`);
      return state;
    }
    const parsed = operationsSchema.safeParse(raw);
    if (!parsed.success) throw new Error('Unsupported or corrupt operational state. Preserve the file and repair it before restarting.', { cause: parsed.error });
    const consistency = verifyOperations(parsed.data);
    if (!consistency.ok) throw new Error(`Inconsistent operational state: ${consistency.checks.filter(check => !check.ok).map(check => check.name).join(', ')}`);
    return materializeClock(parsed.data, wallTime);
  }

  apply(action: Action): OperationsState {
    const wallTime = this.now();
    const next = transition(this.read(wallTime), actionInput.parse(action), wallTime);
    this.save(next, wallTime);
    if (action.action === 'reset') this.flows.clear();
    return next;
  }

  private save(state: OperationsState, wallTime: number) {
    state.clockControl.anchoredAt = state.clockControl.running ? new Date(wallTime).toISOString() : null;
    operationsSchema.parse(state);
    const consistency = verifyOperations(state);
    if (!consistency.ok) throw new Error(`Inconsistent state rejected before saving: ${consistency.checks.filter(check => !check.ok).map(check => check.name).join(', ')}`);
    fs.mkdirSync(dirname(this.file), { recursive: true });
    const temporary = `${this.file}.${process.pid}.tmp`;
    fs.writeFileSync(temporary, JSON.stringify(state, null, 2), 'utf8');
    try {
      for (let attempt = 0; ; attempt++) {
        try {
          fs.renameSync(temporary, this.file);
          break;
        } catch (error) {
          const code = error instanceof Error && 'code' in error ? error.code : null;
          if (!['EPERM', 'EBUSY', 'EACCES'].includes(String(code)) || attempt >= 6) throw error;
          console.warn(`State-file replacement temporarily blocked (${code}); retry ${attempt + 1}/6.`);
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25 * 2 ** attempt);
        }
      }
    } finally {
      if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
    }
  }
}
