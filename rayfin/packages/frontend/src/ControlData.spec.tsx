import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import App from './App';

vi.mock('./lib/rayfin-client', () => {
  const query = {
    filter: '',
    select: () => query,
    where: (filter: { eventType: { eq?: string } }) => { query.filter = filter.eventType.eq ?? 'agents'; return query; },
    orderBy: () => query, first: () => query,
    execute: async () => query.filter === 'request.snapshot' ? [{
      eventId: 'snapshot', requestId: 'AR-1842', instanceId: 'demo', occurredAt: '2026-01-01T10:00:00Z',
      payloadJson: JSON.stringify({ requestId: 'AR-1842', customerId: 'CUST-GR-CIVPROT', status: 'Draft', area: 'Attica', product: 'Optical', revision: 1 }),
    }] : [{
      eventId: 'result', eventType: 'agent.result', requestId: 'AR-1842', instanceId: 'demo',
      occurredAt: '2026-01-01T10:01:00Z', callId: 'call', payloadJson: JSON.stringify({
        agent: { name: 'meridian-tasking-intake' }, status: 'human_review', summary: 'Review suggested.',
        humanReview: { state: 'not_observed', authoritative: false },
      }),
    }],
  };
  return { getRayfinClient: async () => ({ connectors: { meridiancontrollakehouse: { MeridianEvents: query } } }) };
});

describe('control data', () => {
  it('shows the selected instance and distinguishes a model review request from a decision', async () => {
    render(<App />);
    const select = await screen.findByLabelText('Instance de démonstration');
    await screen.findByRole('option', { name: 'demo' });
    fireEvent.change(select, { target: { value: 'demo' } });
    expect(await screen.findByText('CUST-GR-CIVPROT')).toBeVisible();
    expect(screen.getByText('Review suggested.')).toBeVisible();
    expect(screen.getByText(/revue et décision non observées/)).toBeVisible();
  });
});
