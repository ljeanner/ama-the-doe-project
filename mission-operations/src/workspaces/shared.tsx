import React, { useEffect, useState } from 'react';
import type { Action, AcquisitionRequest, SystemId } from '../../server/operations';
import type { OperationsSnapshot } from '../../server/service';
import { applications, businessApplications } from '../../server/applications';

type WithoutRevision<T> = T extends { revision: number } ? Omit<T, 'revision'> : never;
export type Act = (action: WithoutRevision<Action>) => Promise<void>;
export type WorkspaceProps = { data: OperationsSnapshot; selectedId: string; act: Act; busy: boolean };
export const spaces = businessApplications;
export const time = (value: string | null | undefined, seconds = false) => value ? new Date(value).toISOString().slice(11, seconds ? 19 : 16) : '—';
export const day = (value: string | null | undefined) => value ? new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(value)) : '—';
export const dateTime = (value: string | null | undefined, seconds = false) => value ? `${day(value)} · ${time(value, seconds)}` : '—';
export const duration = (value: number) => {
  const seconds = Math.round(Math.abs(value) * 60);
  const h = Math.floor(seconds / 3600), m = Math.floor(seconds % 3600 / 60), s = seconds % 60;
  return h ? `${h}h ${String(m).padStart(2, '0')}m${s ? ` ${s}s` : ''}` : s ? `${m}m ${s}s` : `${m}m`;
};
export const href = (space: string, request = 'AR-1842') => `#${space === 'delivery' ? 'production' : space}?${new URLSearchParams({ request, ...(space === 'delivery' ? { view: 'delivery' } : {}) })}`;
export const isActive = (props: WorkspaceProps) => props.selectedId === props.data.state.request.id;
export const recordFor = (props: WorkspaceProps) => props.data.business.records.find(record => record.id === props.selectedId);
export const stationName = (data: OperationsSnapshot, id: string | null | undefined) => data.reference.stations.find(item => item.id === id)?.name ?? '—';
export function Status({ children, tone = '' }: { children: React.ReactNode; tone?: string }) {
  return <span className={`status ${tone}`}>{children}</span>;
}
export function Card({ title, children, aside, className = '' }: { title: string; children: React.ReactNode; aside?: React.ReactNode; className?: string }) {
  return <section className={`card ${className}`}><header className="card-title"><h2>{title}</h2>{aside}</header>{children}</section>;
}
export function Heading({ eyebrow, title, children }: { eyebrow: string; title: string; children?: React.ReactNode }) {
  return <div className="page-title"><div><p className="overline">{eyebrow}</p><h1>{title}</h1></div><div className="title-meta">{children}</div></div>;
}
export function Metrics({ values }: { values: { label: string; value: React.ReactNode; note?: string; tone?: string }[] }) {
  return <div className="metrics">{values.map(value => <div key={value.label} className={value.tone}><span>{value.label}</span><strong>{value.value}</strong>{value.note && <small>{value.note}</small>}</div>)}</div>;
}
export function Meta({ values }: { values: [string, React.ReactNode][] }) {
  return <dl className="metadata">{values.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value ?? '—'}</dd></div>)}</dl>;
}
export function Links({ request, targets }: { request: string; targets: SystemId[] }) {
  return <div className="record-links">{targets.map(target => <a href={href(target, request)} key={target}>{target === 'delivery' ? 'GeoFactory · delivery' : applications.find(space => space.id === target)?.app} <span aria-hidden="true">→</span></a>)}</div>;
}
export function ManualHandoff({ data, selectedId }: Pick<WorkspaceProps, 'data' | 'selectedId'>) {
  if (selectedId !== data.state.request.id) return null;
  const phase = data.state.phase;
  const step = ['draft', 'submitted', 'needs-info', 'rejected'].includes(phase)
    ? { system: 'tasking', role: 'Tasking Operator', task: 'Review the request, permitted use, rights and SLA. Acceptance opens a study; it does not promise a delivery.' }
    : ['validated', 'evaluated'].includes(phase)
    ? { system: 'planner', role: 'Mission Planner', task: 'Inspect source windows, compare commitments and record your assessment. No satellite or station is selected automatically.' }
    : phase === 'planned'
    ? { system: 'planner', role: 'Planning Supervisor', task: 'Review the prepared mission plan. Ground allocation and command authorization remain separate handoffs.' }
    : ['plan-approved', 'commands-validated'].includes(phase)
    ? { system: data.business.booking ? 'control' : 'ground', role: data.business.booking ? 'Mission Control' : 'Ground Network Operator', task: data.business.booking ? 'Review deterministic checks and explicitly authorize execution. Plan approval alone is not authorization to execute.' : 'Attach an existing prior-day ground reservation, then continue to human authorization.' }
    : phase === 'commands-approved'
    ? { system: data.business.booking ? 'control' : 'ground', role: data.business.booking ? 'Mission Control Supervisor' : 'Ground Network Operator', task: data.business.booking ? 'Verify the exact plan version and booking, then explicitly authorize release before the TT&C upload window.' : 'Inspect and allocate a compatible pass for the assigned spacecraft, then return to Mission Control for human release.' }
    : ['released', 'uplinked', 'acquired'].includes(phase)
    ? { system: phase === 'acquired' ? 'ground' : 'control', role: phase === 'acquired' ? 'Ground Network Operator' : 'Mission Control', task: phase === 'acquired' ? 'Monitor the allocated reception window and confirm the raw dataset and checksum before the PDGS handoff.' : 'Monitor the separate TT&C acknowledgement and approved acquisition. Event records are confirmations, not new planning decisions.' }
    : ['received', 'queued', 'processed', 'quality-held'].includes(phase)
    ? { system: 'production', role: 'PDGS Operator / Quality Analyst', task: 'Create and prioritize the processing job, inspect measured product quality and request a replacement if unsuitable.' }
    : { system: 'delivery', role: 'Delivery Manager', task: phase === 'delivered' ? 'Delivery is acknowledged. The audit trail retains the original deadline, failed observation and replacement.' : 'Check approved quality and distribution rights, publish the product and complete customer delivery.' };
  return <section className="manual-handoff" aria-label="Manual workflow handoff"><span className="manual-mode">MANUAL OPERATIONS</span><div><strong>{step.role}</strong><p>{step.task}</p></div><a href={href(step.system, selectedId)}>Open responsible workspace →</a></section>;
}
export function Tabs<T extends string>({ value, tabs, onChange }: { value: T; tabs: { id: T; label: string }[]; onChange: (id: T) => void }) {
  return <div className="tabs" role="tablist">{tabs.map(tab => <button key={tab.id} role="tab" aria-selected={value === tab.id} onClick={() => onChange(tab.id)}>{tab.label}</button>)}</div>;
}
export function ActionButton({ act, action, busy, disabled, children, danger = false }: { act: Act; action: WithoutRevision<Action>; busy: boolean; disabled?: boolean; children: React.ReactNode; danger?: boolean }) {
  return <button className={`btn ${danger ? 'danger' : 'primary'}`} disabled={busy || disabled} onClick={() => void act(action)}>{children}</button>;
}
export function BackgroundRecord(props: WorkspaceProps) {
  const record = recordFor(props);
  if (!record) return <div className="empty" role="alert">Request not found. Select a request from the register.</div>;
  const customer = props.data.reference.customers.find(customer => customer.id === record.customerId);
  return <Card title={record.id} aside={<Status>{record.status}</Status>}>
    <div className="padded"><h3>{record.title}</h3><Meta values={[
      ['Customer', customer?.name], ['Area', record.area], ['Product', record.product], ['Satellite', record.satelliteId],
      ['Deadline UTC', dateTime(record.deadline)], ['Acquisition UTC', dateTime(record.acquisitionAt)], ['Ground pass', record.passId],
      ['Raw dataset', record.rawId], ['Processing job', record.jobId], ['Product reference', record.productId], ['Delivered UTC', dateTime(record.deliveredAt)],
    ]} />{'note' in record && <p>{record.note}</p>}<p className="fine">Reference order · read-only operational record. Workflow snapshot: 14 Jul 2026 · 14:00 UTC; queued jobs follow their recorded processing slots.</p></div>
    <Links request={record.id} targets={['tasking', 'planner', 'control', 'ground', 'production', 'occ']} />
  </Card>;
}
export function RequestEditor({ request, act, busy, customer = false }: { request: AcquisitionRequest; act: Act; busy: boolean; customer?: boolean }) {
  const [draft, setDraft] = useState({ title: request.title, deadline: request.deadline.slice(11, 16), priority: request.priority, maxCloudPct: request.maxCloudPct, maxResolutionM: request.maxResolutionM, minCoveragePct: request.minCoveragePct, purpose: request.purpose });
  useEffect(() => {
    setDraft({ title: request.title, deadline: request.deadline.slice(11, 16), priority: request.priority, maxCloudPct: request.maxCloudPct, maxResolutionM: request.maxResolutionM, minCoveragePct: request.minCoveragePct, purpose: request.purpose });
  }, [request.title, request.deadline, request.priority, request.maxCloudPct, request.maxResolutionM, request.minCoveragePct, request.purpose]);
  return <form className="edit-form" onSubmit={event => {
    event.preventDefault();
    void act({ action: 'edit-request', request: { ...draft, deadline: `${request.deadline.slice(0, 10)}T${draft.deadline}:00.000Z` } });
  }}><fieldset disabled={busy}>
    <label>Request title<input required minLength={3} maxLength={120} value={draft.title} onChange={event => setDraft({ ...draft, title: event.target.value })} /></label>
    <div className="form-row"><label>Required delivery · 14 Jul UTC<input required type="time" min="14:01" max="23:59" value={draft.deadline} onChange={event => setDraft({ ...draft, deadline: event.target.value })} /></label><label>Service priority<select value={draft.priority} onChange={event => setDraft({ ...draft, priority: event.target.value as typeof draft.priority })}><option value="emergency">Emergency</option><option value="standard">Standard</option></select></label></div>
    <label>Product<input disabled value={request.product} /></label>
    <details className="request-requirements"><summary>Image requirements · cloud ≤ {draft.maxCloudPct}% · coverage ≥ {draft.minCoveragePct}%</summary>
    <div className="form-row"><label>Maximum cloud cover (%)<input type="number" required min={0} max={20} value={draft.maxCloudPct} onChange={event => setDraft({ ...draft, maxCloudPct: Number(event.target.value) })} /></label><label>Maximum resolution (m)<input type="number" required min={0.1} max={10} step={0.1} value={draft.maxResolutionM} onChange={event => setDraft({ ...draft, maxResolutionM: Number(event.target.value) })} /></label></div>
    <label>Minimum AOI coverage (%)<input type="number" min={95} max={100} required value={draft.minCoveragePct} onChange={event => setDraft({ ...draft, minCoveragePct: Number(event.target.value) })} /></label>
    </details>
    <label>Purpose / operational details<textarea rows={3} required minLength={3} maxLength={500} value={draft.purpose} onChange={event => setDraft({ ...draft, purpose: event.target.value })} /></label>
    <button className="btn" type="submit">{customer ? 'Save request details' : 'Save amended constraints'}</button>
  </fieldset><p className="fine">Optical collection required. Changes invalidate any previous plan approvals and reservations.</p></form>;
}
