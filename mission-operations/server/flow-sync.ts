import { randomUUID } from 'node:crypto';
import type { Flow, Flows } from './flows.js';

type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;
type Record_ = { request_id: string; flow: Flow; revision: number };

export interface ResetResult { target: string; ok: boolean; deleted?: number; error?: string }
export interface FlowSyncStatus {
  enabled: boolean; instanceId: string; state: 'idle' | 'ok' | 'degraded'; lastSyncAt: string | null; error: string | null; pending: number; revisions: number;
  lastReset: { at: string; results: ResetResult[] } | null;
}
const recordApps = ['orbitplanner', 'groundlink', 'geofactory', 'missioncontrol'];

// Persists the per-request workflow in the shared Azure store (APIM /missioncontrol/demo-instances/{id}/flows).
// The local JSON stays the degraded read cache: an Azure failure is reported, never reported as a success.
export class FlowSync {
  private revisions = new Map<string, number>();
  private chain: Promise<void> = Promise.resolve();
  private pending = 0;
  private state: FlowSyncStatus['state'] = 'idle';
  private lastSyncAt: string | null = null;
  private error: string | null = null;
  private lastReset: FlowSyncStatus['lastReset'] = null;

  constructor(
    private readonly key = process.env.MERIDIAN_APIM_KEY ?? '',
    private readonly base = process.env.MERIDIAN_APIM_URL ?? 'https://apim-meridian-7kofkzjakzdsq.azure-api.net',
    readonly instanceId = process.env.MERIDIAN_DEMO_INSTANCE ?? 'meridian-demo',
    private readonly doFetch: Fetcher = (url, init) => fetch(url, init),
    private readonly timeoutMs = 8000,
  ) {}

  get enabled(): boolean { return this.key.length > 0; }

  status(): FlowSyncStatus {
    return { enabled: this.enabled, instanceId: this.instanceId, state: this.state, lastSyncAt: this.lastSyncAt, error: this.error, pending: this.pending, revisions: this.revisions.size, lastReset: this.lastReset };
  }

  private url(requestId?: string): string {
    const root = `${this.base}/missioncontrol/demo-instances/${encodeURIComponent(this.instanceId)}/flows`;
    return requestId ? `${root}/${encodeURIComponent(requestId)}` : root;
  }

  private send(url: string, method: 'GET' | 'PUT' | 'DELETE', body?: object): Promise<Response> {
    return this.doFetch(url, {
      method,
      headers: { 'Ocp-Apim-Subscription-Key': this.key, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(this.timeoutMs),
    });
  }

  private ok() { this.state = 'ok'; this.lastSyncAt = new Date().toISOString(); this.error = null; }
  private fail(what: string, detail: string) { this.state = 'degraded'; this.error = `${what}: ${detail}`; }

  // Loads the shared flows at startup. Azure wins for the requests it holds; local-only flows are pushed up.
  async hydrate(local: Flows): Promise<Flows> {
    if (!this.enabled) return local;
    try {
      const res = await this.send(this.url(), 'GET');
      if (!res.ok) throw new Error(String(res.status));
      const { flows } = (await res.json()) as { flows: Record_[] };
      const merged: Flows = { ...local };
      this.revisions.clear();
      for (const record of flows) { merged[record.request_id] = record.flow; this.revisions.set(record.request_id, record.revision); }
      this.ok();
      for (const [id, flow] of Object.entries(local)) if (!this.revisions.has(id)) this.push(id, flow);
      return merged;
    } catch (error) {
      this.fail('Azure flows unreadable', error instanceof Error ? error.message : 'error');
      return local;
    }
  }

  push(requestId: string, flow: Flow): void {
    if (!this.enabled) return;
    this.pending++;
    this.chain = this.chain.then(() => this.put(requestId, flow)).finally(() => { this.pending--; });
  }

  private async put(requestId: string, flow: Flow): Promise<void> {
    const mutationId = randomUUID();
    try {
      for (let attempt = 0; attempt < 2; attempt++) {
        const expectedRevision = this.revisions.get(requestId) ?? 0;
        const res = await this.send(this.url(requestId), 'PUT', { flow, expectedRevision, mutationId });
        if (res.ok) {
          this.revisions.set(requestId, ((await res.json()) as { record: Record_ }).record.revision);
          this.ok(); return;
        }
        if (res.status !== 409) throw new Error(String(res.status));
        // Another writer got in first: take its revision and apply this action on top once.
        const current = await this.send(this.url(requestId), 'GET');
        if (current.ok) this.revisions.set(requestId, ((await current.json()) as { record: Record_ }).record.revision);
        else if (current.status === 404) this.revisions.delete(requestId);
        else throw new Error(String(current.status));
      }
      throw new Error('409 conflict');
    } catch (error) {
      this.fail(`Azure write failed for ${requestId}`, error instanceof Error ? error.message : 'error');
    }
  }

  // Reset limited to this demo instance: the four /records stores, then the shared flows. Not atomic; partial results stay visible and the reset can be replayed.
  reset(): void {
    if (!this.enabled) return;
    this.pending++;
    this.chain = this.chain.then(async () => {
      this.revisions.clear();
      const results: ResetResult[] = [];
      const targets = [...recordApps.map(app => ({ target: app, url: `${this.base}/${app}/records?instanceId=${encodeURIComponent(this.instanceId)}` })), { target: 'flows', url: this.url() }];
      for (const { target, url } of targets) {
        try {
          const res = await this.send(url, 'DELETE');
          if (!res.ok) throw new Error(String(res.status));
          const deleted = res.status === 204 ? undefined : ((await res.json()) as { deleted?: number }).deleted;
          results.push({ target, ok: true, deleted });
        } catch (error) { results.push({ target, ok: false, error: error instanceof Error ? error.message : 'error' }); }
      }
      this.lastReset = { at: new Date().toISOString(), results };
      const failed = results.filter(result => !result.ok);
      if (failed.length) this.fail('Azure reset incomplete', failed.map(result => result.target).join(', '));
      else this.ok();
    }).finally(() => { this.pending--; });
  }
}
