import { describe, expect, it } from 'vitest';
import { latestRequests, type SnapshotRow } from './request-snapshots';

function row(instanceId: string, eventId: string, status: string, revision: number, occurredAt: string): SnapshotRow {
  return {
    instanceId, eventId, requestId: 'AR-1842', occurredAt,
    payloadJson: JSON.stringify({ requestId: 'AR-1842', customerId: 'CUST-GR-CIVPROT', status, area: 'Attica', product: 'Optical', revision }),
  };
}

describe('latestRequests', () => {
  it('deduplicates retries and keeps each instance separate', () => {
    const first = row('demo', 'one', 'Draft', 1, '2026-01-01T10:00:00Z');
    const next = row('demo', 'two', 'Submitted', 2, '2026-01-01T11:00:00Z');
    const other = row('test', 'three', 'Draft', 1, '2026-01-01T10:00:00Z');
    const result = latestRequests([next, first, next, other]);
    expect(result).toHaveLength(2);
    expect(result.find(item => item.instanceId === 'demo')?.status).toBe('Submitted');
    expect(result.find(item => item.instanceId === 'test')?.status).toBe('Draft');
  });

  it('rejects events whose payload identifies a different request', () => {
    const invalid = row('demo', 'one', 'Draft', 1, '2026-01-01T10:00:00Z');
    invalid.requestId = 'AR-OTHER';
    expect(() => latestRequests([invalid])).toThrow('incohérente');
  });
});
