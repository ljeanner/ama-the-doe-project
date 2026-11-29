export type Level = 'High' | 'Medium' | 'Low';
export type StageKey = 'intake' | 'priority' | 'plan' | 'approval' | 'downlink' | 'delivery';
export type StageStatus = 'done' | 'in_progress' | 'waiting' | 'blocked' | 'skipped' | 'not_started';
export type Role = 'Mission supervisor' | 'Mission planner' | 'Compliance officer' | 'Account manager' | 'Auditor';

export interface Row { eventId: string; eventType: string; requestId: string; instanceId?: string; occurredAt: string; callId?: string; payloadJson: string }
export interface Source { type: string; title: string; ref?: string; version?: string; where?: string; asOf?: string; link?: string; flags: string[] }
export interface Person { name: string; role: string; action: string; at: string }
export interface Reason { level: Level; text: string }
export interface Stage {
  requestId: string; key: StageKey; title: string; agent: string; status: StageStatus; summary: string; decision: string; reason: string; start: string; end: string;
  confidence: Level; confidenceReasons: { track: Reason; evidence: Reason; clarity: Reason }; actions: string[]; issues: string[]; people: Person[]; sources: Source[];
}
export interface Decision { requestId: string; stage: StageKey; who: string; role: string; at: string; planVersion: string; decision: 'approved' | 'rejected' | 'overridden' | 'pending'; before: string; after: string; comment: string; cutoff?: string }
export interface PlanVersion { requestId: string; version: string; at: string; summary: string; changes: string }
export interface Impact { requestId: string; otherId: string; otherCustomer: string; kind: string; text: string }
export interface Req {
  requestId: string; title: string; customerId: string; customer: string; sla: string; area: string; product: string; sensor: string; submittedAt: string; deadline: string;
  status: 'needs_approval' | 'on_hold' | 'ready' | 'delivered'; stage: StageKey; outcome: string; confidence: Level; slaRisk: 'on_track' | 'at_risk' | 'breached' | 'met';
  waitingKind: 'agent' | 'person' | 'none'; waitingFor: string; compliance: boolean; traceUrl: string; asOf: string;
}
export interface Doe { requests: Req[]; stages: Map<string, Stage[]>; decisions: Map<string, Decision[]>; plans: Map<string, PlanVersion[]>; impacts: Map<string, Impact[]> }

export const STAGE_ORDER: StageKey[] = ['intake', 'priority', 'plan', 'approval', 'downlink', 'delivery'];
export const DOE_EVENT_TYPES = ['doe.request', 'doe.stage', 'doe.decision', 'doe.plan', 'doe.impact'];
export const ROLES: Role[] = ['Mission supervisor', 'Mission planner', 'Compliance officer', 'Account manager', 'Auditor'];

const parse = (row: Row): Record<string, unknown> | null => {
  try { const value = JSON.parse(row.payloadJson); return value && typeof value === 'object' ? value as Record<string, unknown> : null; } catch { return null; }
};
const push = <T>(map: Map<string, T[]>, key: string, item: T) => map.set(key, [...(map.get(key) ?? []), item]);

export function buildDoe(rows: Row[]): Doe {
  const unique = [...new Map(rows.map(row => [row.eventId, row])).values()].sort((a, b) => a.occurredAt.localeCompare(b.occurredAt));
  const latest = new Map<string, Req>();
  const stageLatest = new Map<string, Stage>();
  const stages = new Map<string, Stage[]>(); const decisions = new Map<string, Decision[]>(); const plans = new Map<string, PlanVersion[]>(); const impacts = new Map<string, Impact[]>();
  for (const row of unique) {
    const p = parse(row);
    if (!p || !row.requestId) continue;
    // Append-only: a correction is a newer record, so the last one wins.
    if (row.eventType === 'doe.request') latest.set(row.requestId, p as unknown as Req);
    else if (row.eventType === 'doe.stage') stageLatest.set(`${row.requestId}/${(p as unknown as Stage).key}`, p as unknown as Stage);
    else if (row.eventType === 'doe.decision') push(decisions, row.requestId, p as unknown as Decision);
    else if (row.eventType === 'doe.plan') push(plans, row.requestId, p as unknown as PlanVersion);
    else if (row.eventType === 'doe.impact') push(impacts, row.requestId, p as unknown as Impact);
  }
  for (const stage of stageLatest.values()) push(stages, stage.requestId, stage);
  for (const list of stages.values()) list.sort((a, b) => STAGE_ORDER.indexOf(a.key) - STAGE_ORDER.indexOf(b.key));
  return { requests: [...latest.values()].sort((a, b) => a.requestId.localeCompare(b.requestId)), stages, decisions, plans, impacts };
}

export const stageFlags = (stage: Stage): string[] => {
  const flags: string[] = [];
  const decided = stage.status === 'done' || stage.status === 'blocked';
  if (decided && stage.sources.length === 0) flags.push('Unsupported decision');
  if (stage.sources.some(s => s.flags.includes('unconfirmed'))) flags.push('Not confirmed by the system');
  if (stage.sources.some(s => s.flags.includes('outdated'))) flags.push('Outdated source');
  return flags;
};

export const countdown = (deadline: string, asOf: string): string => {
  const minutes = Math.round((new Date(deadline).getTime() - new Date(asOf).getTime()) / 60000);
  if (minutes <= 0) return 'Deadline passed';
  if (minutes >= 360) return '';
  return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')} min left`;
};

export const riskRank = { breached: 0, at_risk: 1, on_track: 2, met: 3 } as const;
export const canApprove = (role: Role) => role === 'Mission supervisor';
export const pendingDecision = (list: Decision[] | undefined) => list?.find(d => d.decision === 'pending');

// Never show another customer's request details to a user who is not entitled to them.
export const entitled = (role: Role, ownCustomer: string, customer: string) => role !== 'Account manager' || customer === ownCustomer;
