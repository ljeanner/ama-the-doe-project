import { describe, expect, it } from 'vitest';
import { canApprove, countdown, entitled, buildDoe, type Row } from './doe-data';

describe('doe-data', () => {
  it('shows a countdown only under 6 hours', () => {
    expect(countdown('2026-07-14T22:00:00Z', '2026-07-14T14:30:00Z')).toBe('');
    expect(countdown('2026-07-14T16:00:00Z', '2026-07-14T14:30:00Z')).not.toBe('');
  });

  it('limits approval to supervisors and account managers to their customer', () => {
    expect(canApprove('Mission supervisor')).toBe(true);
    expect(canApprove('Auditor')).toBe(false);
    expect(entitled('Account manager', 'A', 'B')).toBe(false);
    expect(entitled('Auditor', 'A', 'B')).toBe(true);
  });

  it('ignores other instances and malformed rows without throwing', () => {
    const rows: Row[] = [{ eventId: 'x', eventType: 'doe.request', requestId: 'R', instanceId: 'other', occurredAt: '2026-07-14T14:00:00Z', payloadJson: '{bad' }];
    expect(buildDoe(rows).requests).toEqual([]);
  });
});
