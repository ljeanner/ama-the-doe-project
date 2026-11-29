import { ids, bookedPass, selectedOpportunity, type Action, type OperationsState } from './operations.js';

// Optional mirror of operator actions to the Azure demo APIs (APIM). The key stays in the
// server process; the browser only reads the journal. Local state remains the source of truth.
// Local-only key file (git-ignored); absent file simply keeps the mirror disabled.
try { process.loadEnvFile('.env.local'); } catch { /* no local key */ }

export interface DemoApiCall {
  id: number; action: string; method: string; path: string;
  state: 'pending' | 'ok' | 'error' | 'rate-limited'; status?: number; ms?: number; recordId?: string; at: string;
}
export interface AzureStation { id: string; name: string; antennas?: number }
export interface AzureRecord { id: string; entity: string; payload: Record<string, unknown>; created_at: string }
export interface AzureRead { enabled: boolean; stations: AzureStation[]; records: Record<string, AzureRecord[]>; errors: string[] }
export type Fetcher = (url: string, init: RequestInit) => Promise<Response>;

export const retryDelayMs = (header: string | null, now = Date.now()): number => {
  if (!header) return 2000;
  const secs = Number(header);
  const ms = Number.isFinite(secs) ? secs * 1000 : Date.parse(header) - now;
  return Number.isFinite(ms) && ms > 0 ? Math.min(ms, 5000) : 2000;
};

export function demoApiCalls(action: Action, after: OperationsState): { method: 'GET' | 'POST'; path: string; body?: object }[] {
  const requestId = ids.request;
  switch (action.action) {
    case 'evaluate':
      return [{ method: 'POST', path: '/orbitplanner/simulate', body: { requestId } }];
    case 'select': {
      const satelliteId = selectedOpportunity(after)?.satelliteId;
      return satelliteId ? [{ method: 'POST', path: '/orbitplanner/records', body: { requestId, satelliteId } }] : [];
    }
    case 'attach-reservation':
    case 'book-pass': {
      const stationId = bookedPass(after)?.stationId;
      return stationId ? [{ method: 'POST', path: '/groundlink/records', body: { requestId, stationId } }] : [];
    }
    case 'publish':
      return [{ method: 'POST', path: '/geofactory/records', body: { requestId, manifestId: `EO-2026-${requestId.slice(3)}` } }];
    case 'release':
      return [{ method: 'POST', path: '/missioncontrol/records', body: { requestId, planId: ids.mission } }];
    default:
      return [];
  }
}

export function flowCalls(action: string, requestId: string, flow: { satelliteId: string | null; stationId: string | null }): { method: 'POST'; path: string; body: object }[] {
  switch (action) {
    case 'schedule-acquisition': return flow.satelliteId ? [{ method: 'POST', path: '/orbitplanner/records', body: { requestId, satelliteId: flow.satelliteId } }] : [];
    case 'plan-downlink': return flow.stationId ? [{ method: 'POST', path: '/groundlink/records', body: { requestId, stationId: flow.stationId } }] : [];
    case 'authorize-command': return [{ method: 'POST', path: '/missioncontrol/records', body: { requestId, planId: `MP-${requestId}` } }];
    case 'publish': return [{ method: 'POST', path: '/geofactory/records', body: { requestId, manifestId: `EO-2026-${requestId.slice(3)}` } }];
    default: return [];
  }
}

export class DemoApiMirror {
  readonly entries: DemoApiCall[] = [];
  private chain: Promise<void> = Promise.resolve();
  private seq = 0;
  constructor(
    private readonly key = process.env.MERIDIAN_APIM_KEY ?? '',
    private readonly base = process.env.MERIDIAN_APIM_URL ?? 'https://apim-meridian-7kofkzjakzdsq.azure-api.net',
    private readonly doFetch: Fetcher = (url, init) => fetch(url, init),
    private readonly timeoutMs = 8000,
    private readonly instanceId = process.env.MERIDIAN_DEMO_INSTANCE ?? 'meridian-demo',
  ) {}
  get enabled(): boolean { return this.key.length > 0; }

  // Resolves once every queued write has been sent, so a reset cannot be overtaken by a late POST.
  idle(): Promise<void> { return this.chain; }

  private snap: { at: number; data: AzureRead } | null = null;

  // Read-only view of what Azure currently holds (cached 5 s, sequential, errors reported per source).
  async readAzure(): Promise<AzureRead> {
    if (!this.enabled) return { enabled: false, stations: [], records: {}, errors: [] };
    if (this.snap && Date.now() - this.snap.at < 5000) return this.snap.data;
    const data: AzureRead = { enabled: true, stations: [], records: {}, errors: [] };
    const get = async (path: string): Promise<unknown> => {
      const res = await this.send(path);
      if (!res.ok) throw new Error(String(res.status));
      return res.json();
    };
    try {
      data.stations = ((await get('/simulator/stations')) as { stations: AzureStation[] }).stations;
    } catch { data.errors.push('simulator/stations'); }
    for (const app of ['orbitplanner', 'groundlink', 'geofactory', 'missioncontrol']) {
      try {
        data.records[app] = ((await get(`/${app}/records`)) as { records: AzureRecord[] }).records.sort((a, b) => b.created_at.localeCompare(a.created_at));
      } catch { data.errors.push(`${app}/records`); }
    }
    this.snap = { at: Date.now(), data };
    return data;
  }

  mirror(action: Action, after: OperationsState): void {
    this.enqueue(action.action, demoApiCalls(action, after));
  }

  enqueue(actionName: string, calls: { method: 'GET' | 'POST'; path: string; body?: object }[]): void {
    if (!this.enabled) return;
    for (const call of calls) {
      const entry: DemoApiCall = { id: ++this.seq, action: actionName, method: call.method, path: call.path, state: 'pending', at: new Date().toISOString() };
      this.entries.push(entry);
      if (this.entries.length > 40) this.entries.shift();
      this.chain = this.chain.then(() => this.run(entry, call.body));
    }
  }

  private async send(path: string, body?: object): Promise<Response> {
    return this.doFetch(this.base + path, {
      method: body ? 'POST' : 'GET',
      headers: { 'Ocp-Apim-Subscription-Key': this.key, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify({ ...body, instanceId: this.instanceId }) : undefined,
      signal: AbortSignal.timeout(this.timeoutMs),
    });
  }

  private async run(entry: DemoApiCall, body?: object): Promise<void> {
    const t0 = Date.now();
    try {
      let res = await this.send(entry.path, body);
      if (res.status === 429) {
        entry.state = 'rate-limited';
        await new Promise(r => setTimeout(r, retryDelayMs(res.headers.get('Retry-After'))));
        entry.state = 'pending';
        res = await this.send(entry.path, body);
      }
      entry.status = res.status; entry.ms = Date.now() - t0;
      if (!res.ok) throw new Error(String(res.status));
      entry.recordId = ((await res.json()) as { record?: { id?: string } }).record?.id;
      entry.state = 'ok';
    } catch {
      entry.ms ??= Date.now() - t0; entry.state = 'error';
    }
  }
}
