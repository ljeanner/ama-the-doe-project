export type AgentRow = {
  eventId?: string | null; eventType?: string | null; requestId?: string | null;
  instanceId?: string | null; occurredAt?: string | null; callId?: string | null; payloadJson?: string | null;
};
export type AgentEvent = {
  eventId: string; eventType: 'agent.started' | 'agent.result' | 'agent.error';
  requestId: string; instanceId: string; occurredAt: string; callId: string;
  agent: string; status: string; summary: string; evidence: string[]; actions: string[];
  missingCapabilities: string[]; sourceUrls: string[]; truncated: boolean;
};

export function latestAgentEvents(rows: AgentRow[]): AgentEvent[] {
  const seen = new Set<string>();
  const calls = new Map<string, AgentEvent>();
  for (const row of rows) {
    if (!row.eventId || !row.callId || !row.requestId || !row.instanceId || !row.occurredAt || !row.payloadJson ||
      !['agent.started', 'agent.result', 'agent.error'].includes(row.eventType ?? '') || Number.isNaN(Date.parse(row.occurredAt))) {
      throw new Error('Un événement agent est incomplet.');
    }
    if (seen.has(row.eventId)) continue;
    seen.add(row.eventId);
    const raw: unknown = JSON.parse(row.payloadJson);
    if (!raw || typeof raw !== 'object') throw new Error('Un événement agent est invalide.');
    const item = raw as Record<string, unknown>;
    const agent = typeof item.agent === 'string' ? item.agent :
      item.agent && typeof item.agent === 'object' && 'name' in item.agent && typeof item.agent.name === 'string' ? item.agent.name : '';
    if (!agent) throw new Error('Un événement agent est sans auteur.');
    const strings = (value: unknown) => Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : [];
    const result: AgentEvent = {
      eventId: row.eventId, eventType: row.eventType as AgentEvent['eventType'], requestId: row.requestId,
      instanceId: row.instanceId, occurredAt: row.occurredAt, callId: row.callId, agent,
      status: typeof item.status === 'string' ? item.status : typeof item.code === 'string' ? item.code : '',
      summary: typeof item.summary === 'string' ? item.summary : '',
      evidence: strings(item.evidence), actions: strings(item.actions), missingCapabilities: strings(item.missingCapabilities),
      sourceUrls: strings(item.sourceUrls),
      truncated: item.truncated === true,
    };
    const key = JSON.stringify([result.instanceId, result.callId]);
    const current = calls.get(key);
    if (!current || (current.eventType === 'agent.started' && result.eventType !== 'agent.started') ||
      (current.eventType === result.eventType && Date.parse(result.occurredAt) > Date.parse(current.occurredAt))) calls.set(key, result);
  }
  return [...calls.values()].sort((a, b) => Date.parse(b.occurredAt) - Date.parse(a.occurredAt));
}
