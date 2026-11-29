import { retryDelayMs } from './allowlist';

// Browser client for the Meridian demo APIs. It only talks to the same-origin
// proxy (/api/meridian/*), which injects the APIM subscription key server-side.
export type CallState = 'pending' | 'ok' | 'error' | 'rate-limited';
export interface CallEntry {
  id: number;
  step: number;
  method: string;
  path: string;
  state: CallState;
  status?: number;
  ms?: number;
  recordId?: string;
  data?: unknown;
}

const BASE = '/api/meridian';
const TIMEOUT_MS = 8000;
const log: CallEntry[] = [];
const listeners = new Set<() => void>();
let seq = 0;
let chain: Promise<unknown> = Promise.resolve();
let offline = false;
const done = new Set<string>();

export const journal = (): readonly CallEntry[] => log;
export const isOffline = (): boolean => offline;
export const onJournal = (fn: () => void): (() => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};
const emit = () => listeners.forEach((fn) => fn());

async function once(method: string, path: string, body?: unknown): Promise<Response> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  try {
    return await fetch(BASE + path, {
      method,
      headers: body
        ? { 'Content-Type': 'application/json', Accept: 'application/json' }
        : { Accept: 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
      signal: ctl.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

// Calls run strictly one after the other (APIM rate-limits bursts with 429).
function enqueue(step: number, method: string, path: string, body?: unknown): void {
  const entry: CallEntry = { id: ++seq, step, method, path, state: 'pending' };
  log.push(entry);
  emit();
  const run = async (): Promise<void> => {
    if (offline) {
      entry.state = 'error';
      emit();
      return;
    }
    const t0 = performance.now();
    try {
      let res = await once(method, path, body);
      if (res.status === 429) {
        entry.state = 'rate-limited';
        emit();
        await new Promise((r) => setTimeout(r, retryDelayMs(res.headers.get('Retry-After'))));
        entry.state = 'pending';
        emit();
        res = await once(method, path, body);
      }
      entry.status = res.status;
      entry.ms = Math.round(performance.now() - t0);
      // No proxy on this host (e.g. static deploy): stop trying and stay local.
      if (res.status === 404 && !log.some((e) => e.state === 'ok')) offline = true;
      if (!res.ok) throw new Error(String(res.status));
      const json = (await res.json()) as { record?: { id?: string } };
      entry.recordId = json.record?.id;
      entry.data = json;
      entry.state = 'ok';
    } catch {
      entry.ms ??= Math.round(performance.now() - t0);
      entry.state = 'error';
    }
    emit();
  };
  chain = chain.then(run, run);
}

// Fire-and-forget: the UI never waits for the API; each key runs once.
export function callOnce(key: string, step: number, method: string, path: string, body?: unknown): void {
  if (done.has(key)) return;
  done.add(key);
  enqueue(step, method, path, body);
}

export function warmUp(): void {
  if (done.has('warm')) return;
  done.add('warm');
  for (const app of ['simulator', 'orbitplanner', 'groundlink', 'geofactory', 'missioncontrol'])
    enqueue(0, 'GET', `/${app}/health`);
}
