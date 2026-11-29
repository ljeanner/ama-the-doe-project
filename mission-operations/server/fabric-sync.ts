import { createHash, createHmac } from 'node:crypto';
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { promisify } from 'node:util';
import { z } from 'zod';
import type { OperationsSnapshot } from './service.js';

// Set by fabric/deploy.ps1 output: the Eventstream custom-endpoint source connection URL.
function sourceUrl(): string {
  const url = process.env.MERIDIAN_FABRIC_EVENTSTREAM_SOURCE_URL;
  if (!url) throw new Error('MERIDIAN_FABRIC_EVENTSTREAM_SOURCE_URL is not set; deploy fabric/ first or set MERIDIAN_FABRIC_ENABLED=false.');
  return url;
}
const execFileAsync = promisify(execFile);

const eventSchema = z.object({
  schemaVersion: z.literal('1'), eventId: z.string().min(1), eventType: z.string().min(1),
  requestId: z.string(), instanceId: z.string().min(1), source: z.string().min(1),
  occurredAt: z.string().datetime({ offset: true }), scenarioAt: z.string(),
  correlationId: z.string(), traceId: z.string(), callId: z.string(),
  payloadJson: z.string(), simulated: z.literal('true'),
}).strict();
export type FabricEvent = z.infer<typeof eventSchema>;
const outboxSchema = z.object({
  version: z.literal(1), pending: z.array(eventSchema), sent: z.array(z.string()),
}).strict();
type Outbox = z.infer<typeof outboxSchema>;
type Sender = (event: FabricEvent) => Promise<void>;

export function projectFabricEvents(snapshot: OperationsSnapshot, instanceId: string, observedAt: string): FabricEvent[] {
  const project = (eventType: string, requestId: string, scenarioAt: string, payload: object): FabricEvent => {
    const payloadJson = JSON.stringify(payload);
    const eventId = createHash('sha256').update(JSON.stringify([instanceId, eventType, requestId, payload])).digest('hex');
    return eventSchema.parse({
      schemaVersion: '1', eventId, eventType, requestId, instanceId,
      source: 'mission-operations', occurredAt: observedAt, scenarioAt,
      correlationId: '', traceId: '', callId: '', payloadJson, simulated: 'true',
    });
  };
  const requests = snapshot.business.records.map(record => project('request.snapshot', record.id, snapshot.state.clock, {
    requestId: record.id, customerId: record.customerId,
    status: record.status, area: record.area, product: record.product,
    satelliteId: record.satelliteId, deadline: record.deadline,
    revision: snapshot.state.revision,
  }));
  const audit = snapshot.state.audit.map(event => project('mission.audit', event.requestId, event.at, {
    auditId: event.id, system: event.system, action: event.action,
    attempt: event.attempt,
  }));
  return [...requests, ...audit];
}

async function fabricToken(): Promise<string> {
  try {
    const command = 'az account get-access-token --resource https://api.fabric.microsoft.com --query accessToken -o tsv';
    const result = process.platform === 'win32'
      ? await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], { timeout: 20_000 })
      : await execFileAsync('az', ['account', 'get-access-token', '--resource', 'https://api.fabric.microsoft.com', '--query', 'accessToken', '-o', 'tsv'], { timeout: 20_000 });
    const token = result.stdout.trim();
    if (!token) throw new Error('Empty token');
    return token;
  } catch {
    throw new Error('Azure CLI authentication for Fabric is unavailable.');
  }
}

const connectionSchema = z.object({
  type: z.literal('CustomEndpoint'),
  fullyQualifiedNamespace: z.string().regex(/^[a-z0-9-]+\.servicebus\.windows\.net$/),
  eventHubName: z.string().regex(/^[a-zA-Z0-9_-]+$/),
  accessKeys: z.object({ primaryConnectionString: z.string().min(1) }),
});

type Connection = z.infer<typeof connectionSchema>;
let cachedConnection: { value: Connection; until: number } | null = null;

async function getConnection(): Promise<Connection> {
  if (cachedConnection && cachedConnection.until > Date.now()) return cachedConnection.value;
  const token = await fabricToken();
  const source = await fetch(sourceUrl(), {
    headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(10_000),
  });
  if (!source.ok) throw new Error(`Fabric event source returned HTTP ${source.status}.`);
  const connection = connectionSchema.parse(await source.json());
  cachedConnection = { value: connection, until: Date.now() + 15 * 60_000 };
  return connection;
}

export async function sendFabricEvent(event: FabricEvent): Promise<void> {
  const connection = await getConnection();
  const parts = new Map(connection.accessKeys.primaryConnectionString.split(';').flatMap(part => {
    const index = part.indexOf('=');
    return index > 0 ? [[part.slice(0, index), part.slice(index + 1)] as const] : [];
  }));
  const keyName = parts.get('SharedAccessKeyName');
  const key = parts.get('SharedAccessKey');
  if (!keyName || !key) throw new Error('Fabric event source returned an incomplete connection.');
  const resource = `https://${connection.fullyQualifiedNamespace}/${connection.eventHubName}`;
  const encoded = encodeURIComponent(resource.toLowerCase());
  const expiry = Math.floor(Date.now() / 1000) + 3600;
  const signature = encodeURIComponent(createHmac('sha256', key).update(`${encoded}\n${expiry}`).digest('base64'));
  const authorization = `SharedAccessSignature sr=${encoded}&sig=${signature}&se=${expiry}&skn=${encodeURIComponent(keyName)}`;
  const response = await fetch(`${resource}/messages?timeout=15&api-version=2014-01`, {
    method: 'POST', headers: { Authorization: authorization, 'Content-Type': 'application/json' },
    body: JSON.stringify(event), signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) {
    if (response.status === 401 || response.status === 403) cachedConnection = null;
    throw new Error(`Fabric Eventstream returned HTTP ${response.status}.`);
  }
}

export class FabricSync {
  private outbox: Outbox;
  private flushing = false;
  private state: 'idle' | 'pending' | 'sent' | 'error' = 'idle';
  private error: string | null = null;
  private lastSentAt: string | null = null;

  constructor(private readonly file: string, private readonly instanceId: string, private readonly send: Sender = sendFabricEvent) {
    this.outbox = existsSync(file)
      ? outboxSchema.parse(JSON.parse(readFileSync(file, 'utf8')))
      : { version: 1, pending: [], sent: [] };
  }

  status() {
    return { enabled: true, state: this.state, pending: this.outbox.pending.length, lastSentAt: this.lastSentAt, error: this.error,
      destination: 'Eventstream', lakehouseVisibility: 'not-verified' as const };
  }

  capture(snapshot: OperationsSnapshot): void {
    try {
      const known = new Set([...this.outbox.sent, ...this.outbox.pending.map(event => event.eventId)]);
      const events = projectFabricEvents(snapshot, this.instanceId, new Date().toISOString()).filter(event => !known.has(event.eventId));
      if (this.outbox.pending.length + events.length > 10_000) throw new Error('Fabric outbox is full; delivery requires attention.');
      if (events.length) {
        const previous = this.outbox;
        this.outbox = { ...previous, pending: [...previous.pending, ...events] };
        try {
          this.save();
        } catch (error) {
          this.outbox = previous;
          throw error;
        }
        this.state = 'pending';
      }
    } catch (error) {
      this.state = 'error';
      this.error = error instanceof Error ? error.message : 'Fabric outbox could not be saved.';
      throw error;
    }
  }

  recordAgentEvent(event: { eventType: 'agent.started' | 'agent.result' | 'agent.error'; requestId: string; callId: string; correlationId: string; traceId?: string; scenarioAt: string; payload: object }): void {
    try {
      const projected = eventSchema.parse({
        schemaVersion: '1', eventId: createHash('sha256').update(JSON.stringify([this.instanceId, event.eventType, event.callId])).digest('hex'),
        eventType: event.eventType, requestId: event.requestId, instanceId: this.instanceId,
        source: 'foundry-bridge', occurredAt: new Date().toISOString(), scenarioAt: event.scenarioAt,
        correlationId: event.correlationId, traceId: event.traceId ?? '', callId: event.callId,
        payloadJson: JSON.stringify(event.payload), simulated: 'true',
      });
      if (Buffer.byteLength(projected.payloadJson, 'utf8') > 7800) throw new Error('Agent event exceeds the Fabric payload limit.');
      if (this.outbox.sent.includes(projected.eventId) || this.outbox.pending.some(item => item.eventId === projected.eventId)) return;
      if (this.outbox.pending.length >= 10_000) throw new Error('Fabric outbox is full; delivery requires attention.');
      const next = { ...this.outbox, pending: [...this.outbox.pending, projected] };
      this.save(next);
      this.outbox = next;
      this.state = 'pending';
    } catch (error) {
      this.state = 'error';
      this.error = error instanceof Error ? error.message : 'Fabric outbox could not be saved.';
      throw error;
    }
  }

  async flush(): Promise<void> {
    if (this.flushing || !this.outbox.pending.length) return;
    this.flushing = true;
    try {
      while (this.outbox.pending.length) {
        const event = this.outbox.pending[0];
        await this.send(event);
        const next = {
          ...this.outbox,
          pending: this.outbox.pending.slice(1),
          sent: [...this.outbox.sent, event.eventId].slice(-10_000),
        };
        this.save(next);
        this.outbox = next;
        this.lastSentAt = new Date().toISOString();
      }
      this.state = 'sent';
      this.error = null;
    } catch (error) {
      this.state = 'error';
      this.error = error instanceof Error ? error.message : 'Fabric delivery failed.';
      console.error(`Fabric delivery failed: ${this.error}`);
    } finally {
      this.flushing = false;
    }
  }

  private save(outbox = this.outbox): void {
    mkdirSync(dirname(this.file), { recursive: true });
    const temporary = `${this.file}.${process.pid}.tmp`;
    writeFileSync(temporary, JSON.stringify(outbox), 'utf8');
    renameSync(temporary, this.file);
  }
}
