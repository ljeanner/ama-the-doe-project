import React, { useState } from 'react';
import { Card, Status, type WorkspaceProps } from './shared';

const agents = [
  ['tasking-intake', 'Tasking Intake'], ['priority-negotiation', 'Priority Negotiation'],
  ['acquisition-planning', 'Acquisition Planning'], ['downlink-processing', 'Downlink & Processing'],
  ['product-delivery', 'Product Delivery'],
] as const;

type Result = {
  ok: boolean;
  callId: string;
  code?: string;
  result?: { status: string; summary?: string; evidence?: string[]; actions?: string[]; truncated: boolean };
};

export function AgentPanel({ data, selectedId }: Pick<WorkspaceProps, 'data' | 'selectedId'>) {
  const [agent, setAgent] = useState<string>(agents[0][0]);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Result | null>(null);
  const [error, setError] = useState('');
  const record = data.business.records.find(item => item.id === selectedId);
  async function invoke() {
    if (!record || busy) return;
    setBusy(true); setOutcome(null); setError('');
    try {
      const response = await fetch('/api/agents/invoke', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ requestId: record.id, agent }),
      });
      const body = await response.json() as Result & { error?: string };
      if (body.callId) setOutcome(body);
      else if (!response.ok) setError(body.error ?? 'Agent invocation could not be started.');
    } catch {
      setError('The invocation outcome is unknown. Check the Fabric journal before retrying.');
    } finally { setBusy(false); }
  }
  return <Card title="Foundry agent · read-only" aside={<Status>{busy ? 'Running…' : 'Manual invocation'}</Status>}>
    <div className="padded">
      <p className="fine">Runs against existing synthetic API sources as the signed-in Azure CLI user. The agent may not have the live local request state. Its response is not an approval, reservation, command or verified human decision.</p>
      <label>Agent for {record?.id ?? 'the selected request'}<select value={agent} disabled={busy} onChange={event => setAgent(event.target.value)}>{agents.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>
      <button className="btn" type="button" disabled={!record || busy} onClick={() => void invoke()}>{busy ? 'Running…' : 'Run selected agent'}</button>
      {error && <p className="fine" role="alert">{error}</p>}
      {outcome && <div role="status"><p className="fine">Call <code>{outcome.callId}</code> · {outcome.ok ? `Agent status: ${outcome.result?.status}` : `No validated response: ${outcome.code}`}</p>
        {outcome.result?.summary && <p className="body-copy">{outcome.result.summary}</p>}
        {outcome.result?.truncated && <p className="fine">The Fabric event contains a bounded excerpt, not the complete agent response.</p>}
        <p className="fine">Human review decision: not observed. Check the Fabric delivery panel for the event queue.</p>
      </div>}
    </div>
  </Card>;
}
