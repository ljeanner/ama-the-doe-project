import React, { useEffect, useState } from 'react';
import { ActionButton, Card, Heading, Links, Meta, RequestEditor, Status, Tabs, href, isActive, recordFor, time, type WorkspaceProps } from './shared';
import { AreaMap } from './AreaMap';

export function Tasking(props: WorkspaceProps) {
  const { data, act, busy } = props;
  const [search, setSearch] = useState('');
  const [emergencyOnly, setEmergencyOnly] = useState(false);
  const [tab, setTab] = useState<'review' | 'constraints' | 'area' | 'priority'>('review');
  const [checks, setChecks] = useState({ completeness: false, entitlement: false, compliance: false, rights: false, sla: false });
  useEffect(() => setChecks({ completeness: false, entitlement: false, compliance: false, rights: false, sla: false }), [data.state.requestVersion, props.selectedId, data.state.phase]);
  const [note, setNote] = useState('');
  const selected = recordFor(props);
  const rows = data.business.records.filter(record => `${record.id} ${record.title} ${data.reference.customers.find(c => c.id === record.customerId)?.name}`.toLowerCase().includes(search.toLowerCase()) && (!emergencyOnly || record.priority === 'High' && data.reference.customers.find(customer => customer.id === record.customerId)?.tier === 'Emergency response'));
  return <>
    <Heading eyebrow="TASKING / VALIDATION QUEUE" title="Acquisition requests"><Status tone="warn">{data.business.records.filter(record => ['Draft', 'Awaiting validation'].includes(record.status)).length} awaiting intake</Status></Heading>
    <div className="two-col register-grid">
      <Card title="Request register" aside={<span className="count">{rows.length}</span>}>
        <div className="toolbar"><input aria-label="Search requests" placeholder="Reference, customer or subject" value={search} onChange={e => setSearch(e.target.value)} /><label className="checkbox"><input type="checkbox" checked={emergencyOnly} onChange={e => setEmergencyOnly(e.target.checked)} />Emergency only</label></div>
        <div className="table-scroll"><table><thead><tr><th>Reference / subject</th><th>Customer / area</th><th>Priority</th><th>Deadline UTC</th><th>Status</th></tr></thead><tbody>{rows.map(record => <tr key={record.id} className={record.id === props.selectedId ? 'selected-row' : ''}><td><a href={href('tasking', record.id)}>{record.id}</a><span className="cell-sub">{record.title}</span></td><td>{data.reference.customers.find(customer => customer.id === record.customerId)?.name}<span className="cell-sub">{record.area}</span></td><td><Status tone={record.priority === 'High' ? 'warn' : ''}>{record.priority}</Status></td><td>{time(record.deadline)}</td><td><Status>{record.status}</Status></td></tr>)}</tbody></table>{rows.length === 0 && <div className="empty">No requests match the current filters.</div>}</div>
      </Card>
      <Card title={props.selectedId} aside={<Status tone="blue">{selected?.status ?? 'Not found'}</Status>}>
        {!selected ? <div className="empty" role="alert">Request not found.</div> : <>
          <Tabs value={tab} onChange={setTab} tabs={[{ id: 'review', label: 'Validation' }, { id: 'constraints', label: 'Requirements' }, { id: 'area', label: 'Area & event' }, { id: 'priority', label: 'Priority & commitments' }]} />
          {tab === 'priority' && <div className="padded"><h3>Contract tiers and existing commitments</h3><p className="fine">Source: customer contracts and tasking register. Compare the requested service tier with existing commitments before asking for an arbitration. A higher requested priority does not cancel a protected allocation.</p><Meta values={[[ 'Selected request', selected.id ], ['Customer', data.reference.customers.find(customer => customer.id === selected.customerId)?.name], ['Requested tier', selected.priority], ['Requested deadline UTC', selected.deadline]]} /><div className="table-scroll"><table><thead><tr><th>Request / customer</th><th>Tier</th><th>Deadline UTC</th><th>Spacecraft / commitment</th></tr></thead><tbody>{data.business.records.filter(record => record.id !== selected.id).map(record => <tr key={record.id}><td>{record.id}<span className="cell-sub">{data.reference.customers.find(customer => customer.id === record.customerId)?.name}</span></td><td>{record.priority}</td><td>{record.deadline}</td><td>{record.satelliteId ?? 'Not assigned'}<span className="cell-sub">{record.classification} · {record.status}</span></td></tr>)}</tbody></table></div><p className="fine">The mission planner records the commitment review in the planning worksheet. Protected activity AR-1739 requires explicit escalation; no automatic negotiation is active.</p></div>}
          {tab === 'review' && <div className="padded"><h3>{selected.title}</h3><Meta values={[['Customer', data.reference.customers.find(c => c.id === selected.customerId)?.name], ['Product', selected.product], ['Classification', selected.classification], ['Service tier', selected.priority === 'High' ? 'Priority / emergency' : 'Standard'], ['Received UTC', time(selected.submittedAt)]]} />
            {isActive(props) && <><div className="review-checks"><p>Review each source record before accepting this request for planning. This does not approve a mission, authorize spacecraft commands or guarantee the deadline.</p>
              {data.intakeValidation.checks.map(check => <div className="intake-check" key={check.id}><label className="checkbox"><input type="checkbox" checked={data.state.intake?.requestVersion === data.state.requestVersion || checks[check.id]} disabled={data.state.phase !== 'submitted' || !check.eligible} onChange={event => setChecks({ ...checks, [check.id]: event.target.checked })} />{check.name}</label><p className="fine">{check.evidence}</p><small>{check.source} · {check.status}</small></div>)}
              {data.intakeValidation.reviewedAt && <p className="fine">Accepted by {data.intakeValidation.actor} at {time(data.intakeValidation.reviewedAt)} UTC · request v{data.state.requestVersion}.</p>}
              </div>
              <div className="action-bar"><ActionButton act={act} action={{ action: 'accept', reviewed: true, checks: { completeness: true, entitlement: true, compliance: true, rights: true, sla: true } }} busy={busy} disabled={!Object.values(checks).every(Boolean) || !data.intakeValidation.canAccept}>Accept and validate request</ActionButton></div>
              <label>Review note<textarea maxLength={500} rows={3} value={note} onChange={event => setNote(event.target.value)} placeholder="Reason for requesting information or rejecting the request" /></label>
              <div className="action-bar"><ActionButton act={act} action={{ action: 'request-info', note }} busy={busy} disabled={data.state.phase !== 'submitted' || note.trim().length < 5}>Request information</ActionButton><ActionButton act={act} action={{ action: 'reject', note }} busy={busy} disabled={data.state.phase !== 'submitted' || note.trim().length < 5} danger>Reject request</ActionButton></div>
              {data.state.phase === 'draft' && <p className="fine">The customer has not submitted this request yet. Open Customer Tasking, select {data.state.request.id}, and submit it.</p>}
              {data.state.phase === 'validated' && <p className="fine">Intake accepted. Continue in OrbitPlan to assess satellite, weather, contact and processing feasibility.</p>}
            </>}
          </div>}
          {tab === 'constraints' && (isActive(props) && !data.state.releasedVersion && !data.state.completedAttempts.length && !['rejected', 'quality-held'].includes(data.state.phase) ? <RequestEditor request={data.state.request} act={act} busy={busy} /> : <div className="padded"><Meta values={[['Product', selected.product], ['Area', selected.area], ['Deadline UTC', time(selected.deadline)], ['Satellite', selected.satelliteId]]} /></div>)}
          {tab === 'area' && (isActive(props) ? <><AreaMap bbox={data.reference.aoi.bbox} perimeter={data.reference.emergency.perimeter} /><div className="padded"><Meta values={[['Alert', data.reference.emergency.id], ['Baseline', data.reference.emergency.baseline.id], ['Purpose', data.state.request.purpose]]} /></div></> : <div className="empty">{selected.area}</div>)}
          <Links request={props.selectedId} targets={['planner', 'occ']} />
        </>}
      </Card>
    </div>
  </>;
}
