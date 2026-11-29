import React, { useEffect, useState } from 'react';
import type { AzureRead, DemoApiCall } from '../../server/demo-api';
import type { FlowSyncStatus } from '../../server/flow-sync';
import { Card, Status } from './shared';

interface Journal { enabled: boolean; entries: DemoApiCall[]; flowSync?: FlowSyncStatus }
type FabricStatus = { enabled: false } | {
  enabled: true; state: 'idle' | 'pending' | 'sent' | 'error'; pending: number;
  lastSentAt: string | null; error: string | null; destination: 'Eventstream'; lakehouseVisibility: 'not-verified';
};

const syncLabel = (s: FlowSyncStatus) =>
  s.state === 'degraded' ? `Azure unreachable · local cache in use${s.error ? ` (${s.error})` : ''}`
    : s.state === 'ok' ? `Synchronised${s.lastSyncAt ? ` at ${s.lastSyncAt.slice(11, 19)}Z` : ''}${s.pending ? ` · ${s.pending} pending` : ''}`
      : 'Waiting for the first exchange';

const label = (e: DemoApiCall) =>
  e.state === 'pending' ? 'waiting…' : e.state === 'rate-limited' ? 'rate limited · retrying' : e.state === 'ok' ? `${e.status} · ${((e.ms ?? 0) / 1000).toFixed(1)} s` : `failed${e.status ? ` ${e.status}` : ''} · local state kept`;

export function DemoApiPanel() {
  const [journal, setJournal] = useState<Journal | null>(null);
  const [azure, setAzure] = useState<AzureRead | null>(null);
  const [fabric, setFabric] = useState<FabricStatus | null>(null);
  useEffect(() => {
    let live = true;
    const load = () => fetch('/api/demo-api').then(r => r.json() as Promise<Journal>).then(j => live && setJournal(j)).catch(() => live && setJournal(null));
    const loadAzure = () => fetch('/api/demo-api/azure').then(r => r.json() as Promise<AzureRead>).then(j => live && setAzure(j)).catch(() => live && setAzure(null));
    const loadFabric = () => fetch('/api/fabric-status').then(r => {
      if (!r.ok) throw new Error('Fabric status unavailable');
      return r.json() as Promise<FabricStatus>;
    }).then(status => live && setFabric(status)).catch(() => live && setFabric(null));
    load(); loadAzure(); loadFabric();
    const timer = setInterval(load, 3000);
    const fabricTimer = setInterval(loadFabric, 3000);
    const azureTimer = setInterval(loadAzure, 10000);
    return () => { live = false; clearInterval(timer); clearInterval(fabricTimer); clearInterval(azureTimer); };
  }, []);
  const apps = azure ? Object.entries(azure.records) : [];
  return <><Card title="Fabric event delivery" aside={<Status tone={fabric?.enabled && fabric.state === 'error' ? 'bad' : undefined}>{!fabric ? 'Status unavailable' : !fabric.enabled ? 'Disabled' : fabric.state === 'sent' ? 'Accepted by Eventstream' : fabric.state === 'error' ? 'Delivery error' : 'Waiting to send'}</Status>}>
    <div className="padded">
      <p className="fine">Synthetic request snapshots, scenario audit events and manually invoked agent results are sent from Mission Operations. Acceptance by Eventstream does not confirm visibility in the Lakehouse.</p>
      {fabric?.enabled && <p className="fine">Pending: {fabric.pending}{fabric.lastSentAt ? ` · Last accepted: ${fabric.lastSentAt}` : ''}{fabric.error ? ` · ${fabric.error}` : ''}</p>}
    </div>
  </Card><Card title="Azure demo APIs" aside={<Status>{journal?.enabled ? 'Azure demo · connected' : 'Local only'}</Status>}>
    <div className="padded">
      <p className="fine">Operator decisions and clocks stay local. When enabled, selected actions also log a simulated <code>demo-recorded</code> record on the Azure demo APIs; it is not a real reservation, approval or execution.</p>
      {journal?.enabled === false && <p className="fine">No key configured: set MERIDIAN_APIM_KEY in .env.local and restart the API.</p>}
      {journal?.flowSync?.enabled && <>
        <p className="fine"><b>Request state</b> · instance <code>{journal.flowSync.instanceId}</code> · {syncLabel(journal.flowSync)}</p>
        {journal.flowSync.lastReset && <p className="fine"><b>Last reset</b> {journal.flowSync.lastReset.at.slice(11, 19)}Z · {journal.flowSync.lastReset.results.map(r => `${r.target} ${r.ok ? `cleared${r.deleted !== undefined ? ` (${r.deleted})` : ''}` : `failed (${r.error})`}`).join(' · ')}{journal.flowSync.lastReset.results.some(r => !r.ok) ? ' · incomplete, reset again to finish' : ''}</p>}
      </>}
      {azure?.enabled && <>
        <p className="fine"><b>Read from Azure</b> · stations: {azure.stations.length ? azure.stations.map(s => s.id).join(', ') : '—'}</p>
        {apps.map(([app, records]) => <p className="fine" key={app}><b>{app}</b> · {records.length} record{records.length === 1 ? '' : 's'}{records[0] ? <> · latest <code>{String(records[0].payload.requestId ?? '')}</code> <code>{records[0].id.slice(0, 8)}</code> {records[0].created_at.slice(11, 19)}Z</> : null}</p>)}
        {azure.errors.length > 0 && <p className="fine">Unavailable: {azure.errors.join(', ')}</p>}
      </>}
      {journal?.entries.slice().reverse().map(e => <p className="fine" key={e.id}><b>{e.method}</b> <code>{e.path}</code> · {e.action} · {label(e)}{e.recordId ? <> · <code>{e.recordId.slice(0, 8)}</code></> : null}</p>)}
    </div>
  </Card></>;
}
