import React, { useEffect, useState } from 'react';
import { ActionButton, Card, Heading, Meta, Status, dateTime, href, isActive, stationName, type WorkspaceProps } from './shared';
import { PlanningMap } from './PlanningMap';
import MissionGlobe from './MissionGlobe';


type Surface = 'tasking' | 'planner' | 'control' | 'ground' | 'production' | 'delivery';
export function SimpleOperations({ surface, detail = false, ...props }: WorkspaceProps & { surface: Surface; detail?: boolean }) {
  const { data, act, busy, selectedId } = props;
  const [cols, setCols] = useState({ request: '', customer: '', priority: 'all', deadline: '', status: 'all' });
  const [choice, setChoice] = useState('');
  const [passId, setPassId] = useState('');
  const [reviewed, setReviewed] = useState(false);
  const [late, setLate] = useState(false);
  const [simulated, setSimulated] = useState(false);
  const [globe, setGlobe] = useState<string | null>(null);
  useEffect(() => { setReviewed(false); setLate(false); setSimulated(false); }, [surface, selectedId, data.state.planVersion, data.state.requestVersion, choice, passId, data.state.phase]);
  const selected = data.evaluation.find(item => item.id === (choice || data.state.selectedOpportunityId));
  const studiedPassId = passId || (data.state.approvedPlanVersion ? data.manualPlanning.assessments.find(item => item.opportunityId === selected?.id)?.passId : '');
  const contact = selected?.passes.find(item => item.id === studiedPassId);
  const estimate = data.manualPlanning.estimates.find(item => item.opportunityId === selected?.id && item.passId === contact?.id);
  const assigned = data.evaluation.find(item => item.id === data.state.selectedOpportunityId);
  const assessment = data.manualPlanning.assessments.find(item => item.opportunityId === assigned?.id);
  const reservation = data.groundReservations.find(item => item.passId === (data.business.booking?.passId || passId || assessment?.passId));
  const groundContact = assigned?.passes.find(item => item.id === reservation?.passId);
  const phase = data.state.phase;
  const quality = data.business.quality;
  const titles = { tasking: 'Review the customer request', planner: 'Observation opportunities & acquisition plans', control: 'Validate, authorize & monitor execution', ground: 'Downlink plans & transfer sessions', production: 'Raw datasets, processing & quality', delivery: 'Publish & deliver the approved product' };
  const next = (target: string, label: string) => <a className="btn primary" href={href(target, selectedId)}>{label} →</a>;
  if (surface === 'tasking' && !detail) {
    const customerOf = (id: string) => data.reference.customers.find(customer => customer.id === id)?.name ?? '';
    const pending = (status: string) => ['Draft', 'Awaiting validation'].includes(status);
    const statuses = [...new Set(data.business.records.map(record => record.status))];
    const priorities = [...new Set(data.business.records.map(record => record.priority))];
    const has = (value: string, needle: string) => value.toLowerCase().includes(needle.trim().toLowerCase());
    const rows = data.business.records
      .filter(record => has(`${record.id} ${record.title}`, cols.request) && has(`${customerOf(record.customerId)} ${record.area}`, cols.customer) && (cols.priority === 'all' || record.priority === cols.priority) && has(dateTime(record.deadline), cols.deadline) && (cols.status === 'all' || record.status === cols.status))
      .sort((a, b) => Number(pending(b.status)) - Number(pending(a.status)) || Date.parse(a.deadline) - Date.parse(b.deadline));
    const filtered = cols.request || cols.customer || cols.deadline || cols.priority !== 'all' || cols.status !== 'all';
    const text = (key: 'request' | 'customer' | 'deadline', label: string) => <input aria-label={`Filter ${label}`} placeholder="Filter" value={cols[key]} onChange={event => setCols({ ...cols, [key]: event.target.value })} />;
    const pick = (key: 'priority' | 'status', label: string, options: string[]) => <select aria-label={`Filter ${label}`} value={cols[key]} onChange={event => setCols({ ...cols, [key]: event.target.value })}><option value="all">All</option>{options.map(option => <option key={option} value={option}>{option}</option>)}</select>;    return <section className="simple-operations" aria-label="Request backlog">
      <Heading eyebrow="TASKING DESK" title="Request backlog"><Status tone="warn">{data.business.records.filter(record => pending(record.status)).length} to validate</Status></Heading>
      <Card title="Customer requests" aside={<span className="count">{rows.length}</span>}>
        <div className="table-scroll"><table><thead><tr><th>Request</th><th>Customer / area</th><th>Priority</th><th>Deadline UTC</th><th>Status</th></tr><tr className="filter-row"><th>{text('request', 'request')}</th><th>{text('customer', 'customer')}</th><th>{pick('priority', 'priority', priorities)}</th><th>{text('deadline', 'deadline')}</th><th>{pick('status', 'status', statuses)}{filtered && <button type="button" className="btn" onClick={() => setCols({ request: '', customer: '', priority: 'all', deadline: '', status: 'all' })}>Clear</button>}</th></tr></thead><tbody>{rows.map(record => <tr key={record.id} className="clickable-row" tabIndex={0} onClick={() => { location.hash = `${href('tasking', record.id)}&view=detail`; }} onKeyDown={event => { if (event.key === 'Enter') location.hash = `${href('tasking', record.id)}&view=detail`; }}><td><a href={`${href('tasking', record.id)}&view=detail`}>{record.id}</a><span className="cell-sub">{record.title}</span></td><td>{customerOf(record.customerId)}<span className="cell-sub">{record.area}</span></td><td><Status tone={record.priority === 'High' ? 'warn' : ''}>{record.priority}</Status></td><td>{dateTime(record.deadline)}</td><td><Status tone={pending(record.status) ? 'warn' : ''}>{record.status}</Status></td></tr>)}</tbody></table>{rows.length === 0 && <div className="empty">No requests match the current filters.</div>}</div>
      </Card>
    </section>;
  }
  if (!isActive(props)) return null;
  return <section className="simple-operations" aria-label="Simplified operational workflow">
    <Heading eyebrow={{ tasking: 'TASKING DESK', planner: 'ORBITPLANNER', ground: 'GROUNDLINK', control: 'MISSIONCONTROL', production: 'GEOFACTORY', delivery: 'GEOFACTORY' }[surface]} title={titles[surface]}><Status>{data.systems.portal.status}</Status></Heading>
    {surface === 'tasking' && <Card title="Customer request"><div className="padded">
      <h3>{data.state.request.title}</h3>
      <Meta values={[[ 'Customer', 'Greek Civil Protection' ], ['Product', data.state.request.product], ['Received', `${dateTime(data.state.request.submittedAt, true)} UTC`], ['Delivery deadline', `${dateTime(data.state.request.deadline)} UTC`]]} />
      <div className="source-strip"><span>CRM · customer, contract, entitlement & SLA</span><span>SharePoint · internal procedures & guidelines</span><small>Reference records · connectors not configured</small></div>
      {phase === 'submitted' ? <>
        <p>Review the request, customer rights, permitted use and service deadline. Accepting it opens planning; it does not authorize a satellite command.</p>
        <div className="simple-facts">{data.intakeValidation.checks.map(check => <p key={check.id}><strong>{check.name}</strong> · {check.evidence}{!check.eligible && <span className="reason"> {check.status}</span>}</p>)}</div>
        <label className="checkbox"><input type="checkbox" checked={reviewed} onChange={event => setReviewed(event.target.checked)} />I have reviewed the request and its contract checks.</label>
        <ActionButton act={act} action={{ action: 'accept', reviewed: true, checks: { completeness: true, entitlement: true, compliance: true, rights: true, sla: true } }} busy={busy} disabled={!reviewed || !data.intakeValidation.canAccept}>Accept request for planning</ActionButton>
      </> : phase === 'draft' ? next('portal', 'Open the customer request') : next('planner', 'Continue to satellite planning')}
    </div></Card>}
    {surface === 'planner' && <>
      {data.entities.events.length > 0 && <div className="warning-box"><strong>IMAGE_QUALITY_FAILED · GeoFactory → OrbitPlanner</strong><p>A recorded quality failure requires a replacement observation. Original acquisition, transfer and quality history are retained; the customer deadline is unchanged.</p></div>}
      {globe && <MissionGlobe data={data} act={act} busy={busy} satelliteId={globe} onSelect={setGlobe} onClose={() => setGlobe(null)} />}
      <div className="simple-planning"><div><PlanningMap data={data} fitVersion={0} /><Card title="Observation windows"><div className="padded"><p>Compare the times and source facts, then choose a spacecraft. No automatic shortlist.</p>
        {[...data.evaluation].sort((a, b) => Date.parse(a.start) - Date.parse(b.start)).map(option => <div className="simple-window" key={option.id}>
          <label className="checkbox"><input type="radio" name="simple-satellite" aria-label={`Inspect ${option.satelliteId}`} checked={selected?.id === option.id} disabled={!['validated', 'evaluated'].includes(phase)} onChange={() => { setChoice(option.id); setPassId(''); }} /><strong>{option.satelliteId}</strong> · {dateTime(option.start, true)} UTC</label>
          <span>{option.satellite.sensor} · clouds {option.cloudPct}% · coverage {option.coveragePct}%</span><button className="btn" onClick={() => setGlobe(option.satelliteId)}>See {option.satelliteId} on globe</button>
        </div>)}
      </div></Card></div><Card title={selected ? `${selected.satelliteId} · Mission summary` : 'Select an observation window'}><div className="padded">
        {selected ? <>
          <Meta values={[[ 'Acquisition', `${dateTime(selected.start, true)} UTC` ], ['Cloud forecast / maximum', `${selected.cloudPct}% / ${data.state.request.maxCloudPct}%`], ['Coverage / minimum', `${selected.coveragePct}% / ${data.state.request.minCoveragePct}%`], ['Commitment', selected.conflictRequestId ?? 'No protected conflict recorded']]} />
          <label>Ground contact to study<select aria-label="Mission ground contact" value={studiedPassId ?? ''} disabled={!['validated', 'evaluated'].includes(phase)} onChange={event => setPassId(event.target.value)}><option value="">Choose a contact</option>{selected.passes.map(pass => <option key={pass.id} value={pass.id}>{stationName(data, pass.stationId)} · {dateTime(pass.downlinkStart, true)} UTC</option>)}</select></label>
          {['validated', 'evaluated'].includes(phase) && <div className="action-bar"><button className="btn" disabled={busy || !contact || !estimate} onClick={() => setSimulated(true)}>Simulate acquisition plan</button><span className="fine">Read-only study · no satellite or ground capacity reserved.</span></div>}
          {estimate && simulated && <div className="simulation-result" role="region" aria-label="Acquisition plan simulation"><Status>Candidate · not reserved</Status><Meta values={[[ 'Processing available', `${dateTime(estimate.queueAvailableAt, true)} UTC` ], ['Conditional delivery estimate', `${dateTime(estimate.estimatedDeliveryAt, true)} UTC`], ['Customer deadline', `${dateTime(data.state.request.deadline)} UTC`]]} /><p className="fine">This estimate assumes a usable image and confirmed capacity, not a delivery guarantee. MissionControl authorization is still required.</p></div>}
          {selected.reasons.map(reason => <p className="reason" key={reason}>{reason}</p>)}
          {['validated', 'evaluated'].includes(phase) ? <>
            <label className="checkbox"><input type="checkbox" checked={reviewed} onChange={event => setReviewed(event.target.checked)} />I reviewed the satellite, weather, commitments, contact and processing summary.</label>
            {estimate && !estimate.meetsDeadline && <label className="checkbox"><input type="checkbox" checked={late} onChange={event => setLate(event.target.checked)} />I acknowledge delivery would miss the original deadline.</label>}
            <ActionButton act={act} action={{ action: 'prepare-mission', opportunityId: selected.id, passId, planVersion: data.state.planVersion, reviewed: true, deadlineAcknowledged: late }} busy={busy} disabled={!simulated || !reviewed || !selected.eligible || !contact?.eligible || !estimate || !estimate.meetsDeadline && !late}>Reserve acquisition plan</ActionButton>
          </> : data.state.approvedPlanVersion ? <><Meta values={[[ 'Acquisition reservation', data.entities.acquisitionReservations.find(item => item.planId.endsWith(`-V${data.state.planVersion}`))?.id ], ['Safety authorization', data.state.releasedVersion ? 'Released by MissionControl' : 'Not authorized for execution']]} />{next('ground', 'Continue to ground contact')}</> : <p>Accept the request in Tasking Desk before preparing its mission.</p>}
        </> : <p>Choose a satellite on the left. Its acquisition, contact and delivery assumptions will appear here.</p>}
      </div></Card></div>
      <details className="record-disclosure"><summary>Acquisition plans & reservation history</summary><p className="fine">Predictions and local simulations do not allocate capacity. The current reference scenario has one planned acquisition per plan; replacement observations have separate plan versions.</p><div className="table-scroll"><table><thead><tr><th>Plan / version</th><th>Acquisitions</th><th>State</th></tr></thead><tbody>{data.entities.acquisitionPlans.map(plan => <tr key={plan.id}><td>{plan.id}</td><td>{plan.acquisitionIds.join(', ')}</td><td>{plan.status}</td></tr>)}</tbody></table></div></details>
    </>}
    {surface === 'ground' && <Card title="Partner-network contact"><div className="padded">
      <p>Ground capacity is reserved the day before. Here you attach an existing operator reservation to the mission, not book a new last-minute partner slot.</p>
      {!assigned ? next('planner', 'Choose a satellite first') : <>
        {!data.business.booking && <label>Existing reservation<select aria-label="Existing ground reservation" value={reservation?.passId ?? ''} onChange={event => setPassId(event.target.value)}><option value="">Choose a reserved contact</option>{data.groundReservations.filter(item => item.satelliteId === assigned.satelliteId).map(item => <option value={item.passId} key={item.passId}>{stationName(data, item.stationId)} · {dateTime(item.start, true)} UTC</option>)}</select></label>}
        <Meta values={[[ 'Satellite', assigned.satelliteId ], ['Station', stationName(data, data.business.booking?.stationId ?? reservation?.stationId)], ['Network operator', reservation?.operator ?? 'Partner ground network'], ['Reserved the day before', reservation ? `${dateTime(reservation.reservedAt)} UTC` : 'Choose a reservation'], ['Reception', groundContact ? `${dateTime(groundContact.downlinkStart, true)}–${dateTime(groundContact.downlinkEnd, true)} UTC` : 'Not attached'], ['Data volume', `${assigned.volumeGb} GB`]]} />
        {!data.business.booking && <><button className="btn" disabled={busy || !groundContact} onClick={() => setSimulated(true)}>Simulate downlink plan</button>{simulated && <div className="simulation-result" role="region" aria-label="Downlink plan simulation"><Status>Direct route · no new reservation</Status><p>{assigned.satelliteId} → {stationName(data, reservation?.stationId)} · {assigned.volumeGb} GB · {groundContact ? Math.round((Date.parse(groundContact.downlinkEnd) - Date.parse(groundContact.downlinkStart)) / 1000) : '—'} seconds transfer</p><p className="fine">Capacity and station constraints remain enforced. No alternative laser-relay path is attached to this scenario.</p></div>}</>}
        {data.business.rawDataset ? <><Status tone="good">Image data received · checksum verified</Status><div className="action-bar">{next('production', 'Continue to image processing')}</div></> : !data.business.booking ? <ActionButton act={act} action={{ action: 'attach-reservation', passId: reservation?.passId ?? '', planVersion: data.state.planVersion }} busy={busy} disabled={!simulated || !groundContact?.eligible || !['planned', 'plan-approved', 'commands-validated', 'commands-approved'].includes(phase)}>Attach reserved contact</ActionButton> : phase === 'acquired' ? <ActionButton act={act} action={{ action: 'receive' }} busy={busy}>Record image reception</ActionButton> : next('control', data.state.releasedVersion ? 'Follow acquisition in MissionControl' : 'Continue to human authorization')}
        <Meta values={[[ 'Transmission route', 'Direct station reception' ], ['Laser-relay source', 'Not connected · no compatible relay plan'], ['Onboard / edge preprocessing', 'Adapter not connected · no task issued']]} />
        <details className="record-disclosure"><summary>Transfer sessions & data manifests</summary><p className="fine">Manifests link acquisitions and datasets to sessions explicitly. This reference observation uses one direct session; split, combined and relay transfers are not implemented.</p>{data.entities.transferSessions.length ? data.entities.transferSessions.map(session => <div className="lineage-record" key={session.id}><Meta values={[[ 'Transfer session', session.id ], ['Downlink reservation', session.reservationId], ['Status', session.status], ['Volume', `${session.volumeGb} GB`], ['Completed reception', dateTime(session.receivedAt, true)]]} />{data.entities.transferManifests.filter(manifest => manifest.sessionId === session.id).map(manifest => <Meta key={manifest.id} values={[[ 'DataTransferManifest', manifest.id ], ['Acquisitions', manifest.items.map(item => item.acquisitionId).join(', ')], ['Raw datasets', manifest.items.flatMap(item => item.rawDatasetIds).join(', ') || 'Awaiting reception'], ['Checksum', manifest.checksum ?? 'Pending'], ['Image storage', 'Not connected · references only']]} />)}</div>) : <p>No session allocated. A visibility window is not a reservation.</p>}</details>
      </>}
    </div></Card>}
    {surface === 'control' && <Card title="Human authorization"><div className="padded">
      <p className="warning-box">Operator-only authorization. Agents may consult authorized constraints and submit plans for validation; no direct telecommands. All controls here record local reference events, not spacecraft commands.</p>
      <Meta values={[[ 'Satellite', assigned?.satelliteId ], ['Acquisition', assigned ? `${dateTime(assigned.start, true)} UTC` : 'Not planned'], ['Ground contact', data.business.booking ? stationName(data, data.business.booking.stationId) : 'Not attached'], ['Safety checks', data.commandChecks.every(check => check.ok) ? 'Deterministic checks passed' : 'See checks below']]} />
      {!data.state.releasedVersion ? <>
        <p>One explicit human authorization records technical validation, command approval and release. It does not send commands automatically.</p>
        {data.commandChecks.filter(check => !check.ok).map(check => <p className="reason" key={check.name}>{check.name}: {check.detail}</p>)}
        {!data.business.booking ? next(data.state.approvedPlanVersion ? 'ground' : 'planner', data.state.approvedPlanVersion ? 'Attach a ground contact first' : 'Prepare a mission first') : <>
          <label className="checkbox"><input type="checkbox" checked={reviewed} onChange={event => setReviewed(event.target.checked)} />I authorize execution of this mission-plan version.</label>
          <ActionButton act={act} action={{ action: 'authorize-mission', planVersion: data.state.planVersion, confirmed: true }} busy={busy} disabled={!reviewed || !data.commandChecks.every(check => check.ok) || !['plan-approved', 'commands-validated', 'commands-approved'].includes(phase)}>Authorize mission execution</ActionButton>
        </>}
      </> : phase === 'released' ? <><p>Mission authorized. Record the separate command-upload acknowledgement.</p><ActionButton act={act} action={{ action: 'uplink' }} busy={busy}>Record command upload</ActionButton></> : phase === 'uplinked' ? <ActionButton act={act} action={{ action: 'acquire' }} busy={busy}>Record image acquisition</ActionButton> : next('ground', 'Continue to image reception')}
      <details className="record-disclosure"><summary>Command plan revisions, authorizations & execution records</summary><p className="fine">Authorizations are preserved audit decisions. Elapsed time alone is not evidence that a command executed.</p>{data.entities.commandPlanRevisions.map(plan => <Meta key={plan.id} values={[[ 'Command plan revision', plan.id ], ['Acquisition plan', plan.acquisitionPlanId], ['Human approval', dateTime(plan.approvedAt, true)], ['Release', dateTime(plan.releasedAt, true)]]} />)}<div className="table-scroll"><table><thead><tr><th>UTC</th><th>Recorded decision / execution</th><th>Actor</th></tr></thead><tbody>{[...data.entities.authorizations, ...data.entities.executionRecords].sort((a, b) => Date.parse(a.at) - Date.parse(b.at)).map(event => <tr key={event.id}><td>{dateTime(event.at, true)}</td><td>{event.action}</td><td>{event.actor}</td></tr>)}</tbody></table></div><p className="fine">{data.entities.telemetrySource}</p></details>
    </div></Card>}
    {surface === 'production' && <Card title="Image processing and quality"><div className="padded">
      <Meta values={[[ 'Satellite', assigned?.satelliteId ], ['Raw image received', `${dateTime(data.business.rawDataset?.receivedAt, true)} UTC`], ['Processing slot', `${dateTime(data.sla.queueAvailableAt, true)} UTC`], ['Processing duration', '13 minutes']]} />
      <div className="source-strip"><span>Target image storage & workers · on-prem / approved private environment</span><small>Metadata-only local adapter · no image store or raster engine connected. No image pixels are sent to Azure.</small></div>
      {['received', 'queued'].includes(phase) ? <><p>Start the optical workflow using the reserved processing capacity. The shortcut records queueing, priority and processing as separate audited events.</p><ActionButton act={act} action={{ action: 'run-processing' }} busy={busy}>Process this image</ActionButton></> : quality ? <>
        <div className="simple-facts">{quality.checks.slice(0, 3).map(check => <p key={check.name}><strong>{check.name}: {check.value}</strong> · required {check.threshold}</p>)}</div>
        {['processed', 'quality-held'].includes(phase) ? quality.acceptable ? <ActionButton act={act} action={{ action: 'approve-quality' }} busy={busy}>Approve image quality</ActionButton> : <><p className="warning-box">The image does not meet the optical quality requirement. It cannot be delivered.</p>{phase === 'processed' ? <ActionButton act={act} action={{ action: 'hold-quality', note: 'Measured cloud and smoke obscure the target; a replacement optical observation is required.' }} busy={busy}>Reject this image</ActionButton> : <><p className="warning-box">IMAGE_QUALITY_FAILED · recorded locally for OrbitPlanner. No event bus connected.</p><ActionButton act={act} action={{ action: 'replan', note: data.state.qualityNote }} busy={busy}>Plan a replacement observation</ActionButton></>}</> : next('delivery', 'Continue to product delivery')}
      </> : next('ground', 'Receive the image first')}
      <details className="record-disclosure"><summary>Dataset → processing job → products → quality reports</summary><p className="fine">{data.entities.cardinalityBoundary}</p>{data.business.attempts.map(attempt => <div className="lineage-record" key={attempt.attempt}><Meta values={[[ 'Observation', attempt.attempt ], ['Acquisition', attempt.acquisition?.id], ['Raw Dataset', attempt.rawDataset?.id], ['Processing Job', attempt.product?.jobId], ['Image Product', attempt.product?.id], ['Quality Report', attempt.quality?.id], ['Quality state', attempt.quality?.status ?? 'Not reviewed'], ['Storage reference', 'Not connected · no raster content']]} /></div>)}</details>
    </div></Card>}
    {surface === 'delivery' && <Card title="Customer delivery"><div className="padded">
      <Meta values={[[ 'Customer', 'Greek Civil Protection' ], ['Product', data.state.request.product], ['Quality', quality?.status ?? 'Not reviewed'], ['Deadline', `${dateTime(data.state.request.deadline)} UTC`], ['Delivered', data.business.delivery ? `${dateTime(data.business.delivery.at, true)} UTC` : 'Pending']]} />
      {['quality-approved', 'published'].includes(phase) ? <ActionButton act={act} action={{ action: 'deliver-product' }} busy={busy}>Publish and deliver to customer</ActionButton> : phase === 'delivered' ? next('portal', 'Open the delivered customer product') : next('production', 'Complete image quality review')}
      {data.sla.lateMin !== null && data.sla.lateMin > 0 && <p className="warning-box">Delivery missed the original deadline. The SLA was not extended.</p>}
    </div></Card>}
  </section>;
}
