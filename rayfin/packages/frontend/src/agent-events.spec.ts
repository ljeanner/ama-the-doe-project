import { describe, expect, it } from 'vitest';
import { latestAgentEvents, type AgentRow } from './agent-events';

function row(eventId: string, eventType: string, payload: object): AgentRow {
  return { eventId, eventType, requestId: 'AR-1842', instanceId: 'demo', callId: 'call-1',
    occurredAt: '2026-01-01T10:00:00Z', payloadJson: JSON.stringify(payload) };
}

describe('latestAgentEvents', () => {
  it('prefers a final result over its start and ignores delivery duplicates', () => {
    const start = row('start', 'agent.started', { agent: 'tasking-intake' });
    const result = row('result', 'agent.result', { agent: { name: 'meridian-tasking-intake' }, status: 'human_review', summary: 'Review suggested.', humanReview: { state: 'not_observed' } });
    const calls = latestAgentEvents([result, start, result]);
    expect(calls).toHaveLength(1);
    expect(calls[0].eventType).toBe('agent.result');
    expect(calls[0].status).toBe('human_review');
  });
});
