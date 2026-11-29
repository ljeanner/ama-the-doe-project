import React, { useState } from 'react';
import { Card, Heading, Meta, Status, Tabs, dateTime, href, stationName, type WorkspaceProps } from './shared';
import type { Bucket, Stages, WorkflowApp } from '../../server/workflow';

export const stageLabels: Record<keyof Stages, { title: string; values: Record<string, string> }> = {
  intake: { title: 'Intake', values: { 'not-submitted': 'Not submitted', 'pending-validation': 'Pending validation', 'info-requested': 'Information requested', approved: 'Approved', rejected: 'Rejected' } },
  acquisitionPlanning: { title: 'Acquisition planning', values: { blocked: 'Not eligible', 'to-plan': 'To plan', 'in-progress': 'In progress', 'awaiting-approval': 'Awaiting approval', scheduled: 'Scheduled' } },
  downlinkPlanning: { title: 'Downlink planning', values: { blocked: 'Not eligible', 'to-schedule': 'To schedule', scheduled: 'Scheduled' } },
  operationalApproval: { title: 'Operational approval', values: { blocked: 'Not eligible', 'checks-pending': 'Checks pending', 'awaiting-command-approval': 'Awaiting command approval', 'awaiting-release': 'Awaiting release', released: 'Released' } },
  acquisitionExecution: { title: 'Acquisition execution', values: { 'not-started': 'Not started', 'awaiting-upload': 'Awaiting command upload', acquiring: 'Acquiring', completed: 'Completed' } },
  dataReception: { title: 'Data reception', values: { 'not-scheduled': 'Not scheduled', expected: 'Expected', received: 'Received' } },
  processingQc: { title: 'Processing & QC', values: { blocked: 'Not eligible', ready: 'Ready to process', queued: 'Queued', running: 'Processing', 'qc-pending': 'Quality review', held: 'Quality hold', passed: 'Approved' } },
  delivery: { title: 'Delivery', values: { blocked: 'Not eligible', 'ready-to-publish': 'Ready to publish', published: 'Published', delivered: 'Delivered' } },
};
const done = new Set(['approved', 'scheduled', 'released', 'completed', 'received', 'passed', 'delivered']);
const tabs: Record<WorkflowApp, { id: Bucket; label: string }[]> = {
  planner: [{ id: 'todo', label: 'To plan' }, { id: 'in-progress', label: 'In progress' }, { id: 'scheduled', label: 'Scheduled' }, { id: 'completed', label: 'Completed' }, { id: 'exception', label: 'Exceptions' }],
  ground: [{ id: 'todo', label: 'To schedule' }, { id: 'in-progress', label: 'In progress' }, { id: 'scheduled', label: 'Scheduled' }, { id: 'completed', label: 'Completed' }, { id: 'exception', label: 'Exceptions' }],
  control: [{ id: 'todo', label: 'Approval queue' }, { id: 'in-progress', label: 'Monitoring' }, { id: 'upcoming', label: 'Awaiting prerequisites' }, { id: 'completed', label: 'Completed' }, { id: 'exception', label: 'Exceptions' }],
  production: [{ id: 'upcoming', label: 'Incoming data' }, { id: 'todo', label: 'Ready to process' }, { id: 'in-progress', label: 'In progress' }, { id: 'completed', label: 'Completed' }, { id: 'exception', label: 'Exceptions' }],
};
const headings: Record<WorkflowApp, [string, string]> = {
  planner: ['ORBITPLANNER', 'Acquisition planning backlog'], ground: ['GROUNDLINK', 'Downlink planning backlog'],
  control: ['MISSIONCONTROL', 'Operational approval queue'], production: ['GEOFACTORY', 'Processing backlog'],
};

type Rec = { stationId?: string | null; passId: string | null };
const stationOf = (data: WorkspaceProps['data'], record: Rec) => record.stationId ?? data.reference.passes.find(pass => pass.id === record.passId)?.stationId ?? null;

export function AppBacklog({ data, surface }: Pick<WorkspaceProps, 'data'> & { surface: WorkflowApp }) {
  const [tab, setTab] = useState<Bucket | null>(null);
  const [cols, setCols] = useState({ request: '', customer: '', priority: 'all', stage: '' });
  const customerOf = (id: string) => data.reference.customers.find(customer => customer.id === id)?.name ?? '';
  const items = data.workflow.items.flatMap(item => {
    const queue = item.queues[surface];
    const record = data.business.records.find(entry => entry.id === item.id);
    return queue && record ? [{ item, queue, record }] : [];
  });
  const count = (bucket: Bucket) => items.filter(entry => entry.queue.bucket === bucket).length;
  const active = tab ?? tabs[surface].find(entry => count(entry.id) > 0)?.id ?? tabs[surface][0].id;
  const has = (value: string, needle: string) => value.toLowerCase().includes(needle.trim().toLowerCase());
  const rows = items
    .filter(entry => entry.queue.bucket === active && has(`${entry.record.id} ${entry.record.title}`, cols.request) && has(`${customerOf(entry.record.customerId)} ${entry.record.area}`, cols.customer) && (cols.priority === 'all' || entry.record.priority === cols.priority) && has(entry.queue.stage, cols.stage))
    .sort((a, b) => Date.parse(a.record.deadline) - Date.parse(b.record.deadline));
  const open = (id: string) => { location.hash = `${href(surface, id)}&view=detail`; };
  const [eyebrow, title] = headings[surface];
  const urgent = items.filter(entry => entry.queue.bucket === 'todo' && entry.record.priority === 'High').length;
  const filtered = cols.request || cols.customer || cols.stage || cols.priority !== 'all';
  const activeTab = tabs[surface].find(entry => entry.id === active)!;
  return <section className="simple-operations" aria-label={title}>
    <Heading eyebrow={eyebrow} title={title}><Status tone={count('todo') ? 'warn' : 'good'}>{count('todo')} actionable</Status></Heading>
    <div className="kpi-row">{tabs[surface].map(entry => <button type="button" key={entry.id} className={`kpi ${active === entry.id ? 'selected' : ''} ${entry.id === 'exception' && count(entry.id) ? 'warn' : ''}`} onClick={() => setTab(entry.id)}><span>{entry.label}</span><strong>{count(entry.id)}</strong></button>)}{urgent > 0 && <div className="kpi"><span>High priority</span><strong>{urgent}</strong></div>}</div>
    <Tabs value={active} tabs={tabs[surface].map(entry => ({ id: entry.id, label: `${entry.label} (${count(entry.id)})` }))} onChange={setTab} />
    <Card title={activeTab.label} aside={<span className="count">{rows.length}</span>}>
      <div className="table-scroll"><table><thead><tr><th>Request</th><th>Customer / area</th><th>Priority</th><th>Deadline UTC</th><th>Stage</th><th>Acquisition</th></tr><tr className="filter-row"><th><input aria-label="Filter request" placeholder="Filter" value={cols.request} onChange={event => setCols({ ...cols, request: event.target.value })} /></th><th><input aria-label="Filter customer" placeholder="Filter" value={cols.customer} onChange={event => setCols({ ...cols, customer: event.target.value })} /></th><th><select aria-label="Filter priority" value={cols.priority} onChange={event => setCols({ ...cols, priority: event.target.value })}><option value="all">All</option><option>High</option><option>Standard</option></select></th><th></th><th><input aria-label="Filter stage" placeholder="Filter" value={cols.stage} onChange={event => setCols({ ...cols, stage: event.target.value })} /></th><th>{filtered && <button type="button" className="btn" onClick={() => setCols({ request: '', customer: '', priority: 'all', stage: '' })}>Clear</button>}</th></tr></thead>
        <tbody>{rows.map(({ item, queue, record }) => <tr key={record.id} className="clickable-row" tabIndex={0} onClick={() => open(record.id)} onKeyDown={event => { if (event.key === 'Enter') open(record.id); }}>
          <td><a href={`${href(surface, record.id)}&view=detail`}>{record.id}</a>{item.replacement && <Status tone="warn">Replacement</Status>}<span className="cell-sub">{record.title}</span></td>
          <td>{customerOf(record.customerId)}<span className="cell-sub">{record.area}</span></td>
          <td><Status tone={record.priority === 'High' ? 'warn' : ''}>{record.priority}</Status></td>
          <td>{dateTime(record.deadline)}</td>
          <td><Status tone={queue.bucket === 'exception' ? 'bad' : queue.bucket === 'todo' ? 'warn' : ''}>{queue.stage}</Status>{queue.reason && <span className="cell-sub">{queue.reason}</span>}</td>
          <td>{record.satelliteId ?? '—'}<span className="cell-sub">{record.acquisitionAt ? `${dateTime(record.acquisitionAt)} · ${stationName(data, stationOf(data, record))}` : ''}</span></td>
        </tr>)}</tbody></table>{rows.length === 0 && <div className="empty">No work items in this view.</div>}</div>
    </Card>
  </section>;
}

const verbs: Record<string, string> = {
  'approve-intake': 'Approve request', 'schedule-acquisition': 'Schedule acquisition', 'plan-downlink': 'Reserve downlink', 'authorize-command': 'Authorize commands',
  'upload-commands': 'Upload commands', 'complete-acquisition': 'Confirm acquisition', 'register-data': 'Register received imagery', 'start-processing': 'Start processing',
  'complete-processing': 'Complete processing', 'qc-approve': 'Approve quality', 'qc-hold': 'Place on quality hold', reprocess: 'Reprocess', publish: 'Publish product', deliver: 'Deliver to customer',
};

function FlowActions({ data, surface, id }: Pick<WorkspaceProps, 'data'> & { surface: WorkflowApp | 'tasking'; id: string }) {
  const item = data.workflow.items.find(entry => entry.id === id);
  const [satelliteId, setSatelliteId] = useState('');
  const [stationId, setStationId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const actions = item?.actions.filter(entry => entry.app === surface) ?? [];
  if (!item || actions.length === 0) return null;
  const stations = data.reference.stations.filter(station => !data.state.outages.includes(station.id));
  const run = async (action: string, input: 'satellite' | 'station' | null) => {
    setBusy(true); setError('');
    try {
      const response = await fetch(`/api/flow/${encodeURIComponent(id)}/action`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, ...(input === 'satellite' ? { satelliteId: satelliteId || data.reference.satellites[0]?.id } : {}), ...(input === 'station' ? { stationId: stationId || stations[0]?.id } : {}) }) });
      if (!response.ok) throw new Error(((await response.json().catch(() => ({}))) as { error?: string }).error ?? `Request failed (${response.status})`);
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'The action could not be completed.'); } finally { setBusy(false); }
  };
  return <Card title="Next action">
    <div className="padded">
      {actions.some(entry => entry.input === 'satellite') && <label>Satellite <select value={satelliteId || data.reference.satellites[0]?.id} onChange={event => setSatelliteId(event.target.value)}>{data.reference.satellites.map(satellite => <option key={satellite.id} value={satellite.id}>{satellite.id}</option>)}</select></label>}
      {actions.some(entry => entry.input === 'station') && <label>Ground station <select value={stationId || stations[0]?.id} onChange={event => setStationId(event.target.value)}>{stations.map(station => <option key={station.id} value={station.id}>{station.name}</option>)}</select></label>}
      <div className="actions">{actions.map(entry => <button type="button" key={entry.action} className={`btn ${entry.action === 'qc-hold' ? '' : 'primary'}`} disabled={busy} onClick={() => void run(entry.action, entry.input)}>{verbs[entry.action] ?? entry.label}</button>)}</div>
      {error && <p className="warning-box" role="alert">{error}</p>}
    </div>
  </Card>;
}

export function TicketPanel({ data, surface, id }: Pick<WorkspaceProps, 'data'> & { surface: WorkflowApp | 'tasking'; id: string }) {
  const item = data.workflow.items.find(entry => entry.id === id);
  const record = data.business.records.find(entry => entry.id === id);
  if (!item || !record) return null;
  const queue = surface === 'tasking' ? null : item.queues[surface];
  const customer = data.reference.customers.find(entry => entry.id === record.customerId);
  const stageKeys = Object.keys(stageLabels) as (keyof Stages)[];
  const eligible = surface === 'tasking' || !!queue && queue.bucket !== 'upcoming';
  const explanation = !eligible ? queue?.reason ?? item.blockedBy?.text : queue?.bucket === 'exception' ? queue.reason : null;
  return <>
    <p><a href={href(surface, id)}>← Back to backlog</a></p>
    <Card title={`${record.id} · ${record.title}`} aside={<Status tone={queue?.bucket === 'exception' ? 'bad' : queue?.bucket === 'todo' ? 'warn' : ''}>{queue?.stage ?? record.status}</Status>}>
      <div className="padded">
        <Meta values={[['Customer', customer?.name], ['Area of interest', record.area], ['Product', record.product], ['Priority', record.priority], ['Delivery deadline', `${dateTime(record.deadline)} UTC`], ['Satellite', record.satelliteId], ['Acquisition window', record.acquisitionAt ? `${dateTime(record.acquisitionAt)} UTC` : null], ['Ground station', stationOf(data, record) ? stationName(data, stationOf(data, record)) : null]]} />
        {explanation && <p className="warning-box" role="status"><strong>{eligible ? 'Needs attention' : 'Not yet actionable'}</strong> · {explanation}{!eligible && item.blockedBy && queue?.reason !== item.blockedBy.text && <> Next step: {item.blockedBy.text} ({item.blockedBy.app})</>}</p>}
        <ol className="stage-tracker" aria-label="Workflow state">{stageKeys.map(key => { const value = item.stages[key] as string; return <li key={key} className={done.has(value) ? 'done' : ['blocked', 'not-started', 'not-scheduled', 'not-submitted'].includes(value) ? 'idle' : 'current'}><span>{stageLabels[key].title}</span><strong>{stageLabels[key].values[value] ?? value}</strong></li>; })}</ol>
      </div>
    </Card>
    <FlowActions data={data} surface={surface} id={id} />
    <div className="two-column">
      <Card title="Workflow history"><div className="padded"><ul className="timeline">{item.history.length === 0 ? <li>No events recorded yet.</li> : item.history.map((event, index) => <li key={`${event.action}-${index}`}><time>{event.at ? `${dateTime(event.at, true)} UTC` : ''}</time><strong>{event.action}</strong><span>{event.detail}</span></li>)}</ul></div></Card>
      <Card title="Assignments"><div className="padded"><ul className="timeline">{item.assignments.map(entry => <li key={entry.role}><strong>{entry.role}</strong><span>{entry.team} · {entry.state === 'done' ? 'Completed' : entry.state === 'current' ? 'Active' : 'Waiting'}</span></li>)}</ul></div></Card>
    </div>
  </>;
}
