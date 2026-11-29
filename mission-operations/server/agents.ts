import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import type { FabricSync } from './fabric-sync.js';
import { DomainError } from './operations.js';

export const agentName = z.enum(['tasking-intake', 'priority-negotiation', 'acquisition-planning', 'downlink-processing', 'product-delivery']);
export const agentRequest = z.object({ requestId: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/), agent: agentName }).strict();
export type AgentRequest = z.infer<typeof agentRequest>;

const response = z.object({
  schemaVersion: z.literal(1), ok: z.literal(true), invocationId: z.string().uuid(),
  requestId: z.string(), correlationId: z.string().uuid(), traceId: z.string().regex(/^[0-9a-f]{32}$/),
  startedAt: z.string().datetime({ offset: true }), completedAt: z.string().datetime({ offset: true }),
  agent: z.object({ name: z.string(), version: z.string() }),
  responseId: z.string().min(1), sourceUrls: z.array(z.string()),
  humanReview: z.object({ state: z.literal('not_observed'), authoritative: z.literal(false) }),
  result: z.object({
    request_id: z.string(), correlation_id: z.string().nullable(), agent: z.string(),
    status: z.enum(['completed', 'proposed', 'blocked', 'needs_input', 'human_review']),
    summary: z.string(), evidence: z.array(z.string()), actions: z.array(z.string()),
    missing_capabilities: z.array(z.string()), next_agent: z.string().nullable(),
  }),
});
const failure = z.object({ schemaVersion: z.literal(1), ok: z.literal(false), error: z.object({ code: z.string().regex(/^[a-z_]+$/).max(64) }) });
type AgentResponse = z.infer<typeof response>;
type Input = AgentRequest & { schemaVersion: 1; customerId: string; instanceId: string; correlationId: string };
type Runner = (input: Input) => Promise<AgentResponse>;

const venvPython = fileURLToPath(new URL('../../foundry/.venv/Scripts/python.exe', import.meta.url));
const python = process.env.MERIDIAN_FOUNDRY_PYTHON ?? (existsSync(venvPython) ? venvPython : 'C:\\Program Files\\Microsoft SDKs\\Azure\\CLI2\\python.exe');
const script = fileURLToPath(new URL('../../foundry/invoke_agent.py', import.meta.url));

export async function runFoundryBridge(input: Input): Promise<AgentResponse> {
  const env: NodeJS.ProcessEnv = {};
  for (const key of ['SystemRoot', 'SYSTEMROOT', 'PATH', 'Path', 'TEMP', 'TMP', 'USERPROFILE', 'HOME', 'APPDATA', 'LOCALAPPDATA', 'AZURE_CONFIG_DIR']) {
    if (process.env[key]) env[key] = process.env[key];
  }
  env.PYTHONUTF8 = '1';
  return new Promise((resolve, reject) => {
    const child = spawn(python, [script], { shell: false, windowsHide: true, env, stdio: ['pipe', 'pipe', 'ignore'] });
    const chunks: Buffer[] = [];
    let size = 0;
    let fault: string | null = null;
    const timer = setTimeout(() => { fault = 'timeout_outcome_unknown'; child.kill(); }, 360_000);
    child.stdout.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > 131_072) { fault = 'output_too_large'; child.kill(); return; }
      chunks.push(chunk);
    });
    child.stdin.on('error', () => { fault ??= 'bridge_input_error'; });
    child.on('error', () => { fault ??= 'bridge_unavailable'; });
    child.on('close', code => {
      clearTimeout(timer);
      if (fault) { reject(new Error(fault)); return; }
      let raw: unknown;
      try { raw = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { reject(new Error('invalid_bridge_output')); return; }
      const failed = failure.safeParse(raw);
      if (failed.success && code !== 0) { reject(new Error(failed.data.error.code)); return; }
      const parsed = response.safeParse(raw);
      if (code !== 0 || !parsed.success || parsed.data.requestId !== input.requestId ||
        parsed.data.result.request_id !== input.requestId || parsed.data.correlationId !== input.correlationId ||
        ![null, input.correlationId].includes(parsed.data.result.correlation_id)) {
        reject(new Error('invalid_bridge_output')); return;
      }
      resolve(parsed.data);
    });
    child.stdin.end(JSON.stringify(input));
  });
}

function boundedResult(result: AgentResponse) {
  const limit = (value: string) => value.slice(0, 400);
  const take = (items: string[]) => items.slice(0, 4).map(limit);
  const payload = {
    invocationId: result.invocationId, responseId: result.responseId, agent: result.agent,
    startedAt: result.startedAt, completedAt: result.completedAt, status: result.result.status,
    summary: result.result.summary.slice(0, 1200), evidence: take(result.result.evidence),
    actions: take(result.result.actions), missingCapabilities: take(result.result.missing_capabilities),
    nextAgent: result.result.next_agent ? limit(result.result.next_agent) : null,
    sourceUrls: result.sourceUrls.slice(0, 4).map(limit), humanReview: result.humanReview,
    truncated: result.result.summary.length > 1200 ||
      [result.result.evidence, result.result.actions, result.result.missing_capabilities, result.sourceUrls]
        .some(items => items.length > 4 || items.some(item => item.length > 400)) ||
      (result.result.next_agent?.length ?? 0) > 400,
  };
  if (Buffer.byteLength(JSON.stringify(payload), 'utf8') > 7800) {
    return { invocationId: result.invocationId, responseId: result.responseId, agent: result.agent,
      startedAt: result.startedAt, completedAt: result.completedAt, status: result.result.status,
      humanReview: result.humanReview, truncated: true };
  }
  return payload;
}

export class AgentInvoker {
  private running = false;
  constructor(private readonly fabric: FabricSync, private readonly instanceId: string, private readonly runner: Runner = runFoundryBridge) {}

  async invoke(input: AgentRequest, customerId: string, scenarioAt: string) {
    if (this.running) throw new DomainError('An agent invocation is already running.', 409);
    this.running = true;
    const callId = randomUUID();
    const correlationId = randomUUID();
    const common = { requestId: input.requestId, callId, correlationId, scenarioAt };
    try {
      this.fabric.recordAgentEvent({ ...common, eventType: 'agent.started', payload: { agent: input.agent, customerId } });
      void this.fabric.flush();
      let result: AgentResponse;
      try {
        result = await this.runner({ ...input, schemaVersion: 1, customerId, instanceId: this.instanceId, correlationId });
      } catch (error) {
        const code = error instanceof Error && /^[a-z_]{1,64}$/.test(error.message) ? error.message : 'internal_error';
        this.fabric.recordAgentEvent({ ...common, eventType: 'agent.error', payload: { agent: input.agent, code, outcome: 'not_confirmed' } });
        void this.fabric.flush();
        return { ok: false as const, callId, code };
      }
      const payload = boundedResult(result);
      this.fabric.recordAgentEvent({ ...common, eventType: 'agent.result', traceId: result.traceId, payload });
      void this.fabric.flush();
      return { ok: true as const, callId, result: payload };
    } finally { this.running = false; }
  }
}
