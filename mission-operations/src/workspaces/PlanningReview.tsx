import React, { useState } from 'react';
import type { EvaluatedOpportunity } from '../../server/operations';
import { ActionButton, Card, Meta, Status, Tabs, dateTime, href, stationName, type WorkspaceProps } from './shared';

const sources = [
  { id: 'orbit', label: '1 · Orbit & instrument', check: 'Orbit and instrument reviewed' },
  { id: 'weather', label: '2 · Weather', check: 'Weather evidence reviewed' },
  { id: 'commitments', label: '3 · Commitments', check: 'Existing commitments reviewed' },
  { id: 'ground', label: '4 · Ground contacts', check: 'Ground contact evidence reviewed' },
  { id: 'processing', label: '5 · Processing & SLA', check: 'Processing and SLA reviewed' },
] as const;
type Source = typeof sources[number]['id'];
export function PlanningReview({ data, act, busy, selectedId, option }: WorkspaceProps & { option: EvaluatedOpportunity }) {
  const recorded = data.manualPlanning.assessments.find(review => review.opportunityId === option.id);
  const [tab, setTab] = useState<Source>('orbit');
  const [checks, setChecks] = useState<Record<Source, boolean>>(recorded?.checks ?? { orbit: false, weather: false, commitments: false, ground: false, processing: false });
  const [passId, setPassId] = useState(recorded?.passId ?? '');
  const [disposition, setDisposition] = useState<'' | 'retain' | 'exclude'>(recorded?.disposition ?? '');
  const [note, setNote] = useState(recorded?.note ?? '');
  const [deadlineAcknowledged, setDeadlineAcknowledged] = useState(recorded?.deadlineAcknowledged ?? false);
  const [visited, setVisited] = useState<Source[]>(['orbit']);
  const pass = option.passes.find(pass => pass.id === passId);
  const estimate = data.manualPlanning.estimates.find(item => item.opportunityId === option.id && item.passId === passId);
  const mayReview = data.state.phase === 'evaluated';
  const source = sources.find(source => source.id === tab)!;
  const allReviewed = Object.values(checks).every(Boolean);
  const retentionAllowed = option.eligible && !!pass?.eligible && !!estimate && (estimate.meetsDeadline || deadlineAcknowledged);
  const conflict = data.business.records.find(record => record.id === option.conflictRequestId);
  return <Card title={`${option.satelliteId} · ${option.id} · Operator worksheet`} aside={<Status>{recorded ? `${recorded.disposition === 'retain' ? 'Retained' : 'Excluded'} by planner` : 'Not reviewed'}</Status>} className="planning-review">
    <p className="fine padded">Inspect each source, record your assessment, then assign a retained window. This worksheet is not an acquisition approval or a ground booking.</p>
    <Tabs value={tab} onChange={next => { setTab(next); setVisited(previous => previous.includes(next) ? previous : [...previous, next]); }} tabs={sources.map(source => ({ id: source.id, label: `${source.label}${checks[source.id] ? ' ✓' : ''}` }))} />
    <div className="padded source-evidence">
      {tab === 'orbit' && <><p className="source-caption">Source: orbit access service / spacecraft resource register · snapshot {dateTime(data.state.clock, true)} UTC</p>
        <Meta values={[[ 'Window', `${dateTime(option.start, true)} – ${dateTime(option.end, true)} UTC` ], ['Instrument / requested', `${option.satellite.sensor} / ${data.state.request.sensor}`], ['Resolution / required', `${option.satellite.resolutionM} m / ≤ ${data.state.request.maxResolutionM} m`], ['Spacecraft status', option.satellite.status], ['Battery after collection / minimum', `${option.satellite.batteryPct - option.batteryCostPct}% / 25%`], ['Storage required / free', `${option.volumeGb} / ${option.satellite.freeStorageGb} GB`], ['Planned AOI coverage / required', `${option.coveragePct}% / ≥ ${data.state.request.minCoveragePct}%`], ['Off-nadir angle', `${option.offNadirDeg}°`]]} />
      </>}
      {tab === 'weather' && <><p className="source-caption">Source: acquisition weather forecast · {option.id}. Forecasts do not establish acquired-image quality.</p><Meta values={[[ 'Issued UTC', dateTime(option.weatherIssuedAt, true) ], ['Valid until UTC', dateTime(option.weatherValidUntil, true)], ['Acquisition UTC', dateTime(option.start, true)], ['Forecast cloud / contractual maximum', `${option.cloudPct}% / ${data.state.request.maxCloudPct}%`], ['Measured image quality', 'Not available before acquisition and processing']]} /></>}
      {tab === 'commitments' && <><p className="source-caption">Source: tasking register / protected resource commitments</p>{conflict ? <><Meta values={[[ 'Protected request', conflict.id ], ['Customer', data.reference.customers.find(customer => customer.id === conflict.customerId)?.name], ['Priority / classification', `${conflict.priority} / ${conflict.classification}`], ['Collection UTC', dateTime(conflict.acquisitionAt, true)], ['Requested delivery UTC', dateTime(conflict.deadline, true)]]} /><p className="warning-box">This allocation is protected. An escalation records a request for arbitration; it does not cancel the commitment or release this satellite.</p><a href={href('tasking', conflict.id)} target="_blank" rel="noreferrer">Open protected request in Tasking Desk ↗</a></> : <p>No protected acquisition conflict is attached to this window in the resource register. This is not a complete flight schedule.</p>}</>}
      {tab === 'ground' && <><p className="source-caption">Source: GroundLink visibility and capacity records. Choose a contact to study; no reservation is made.</p>
        {!option.passes.length && <p>No compatible satellite contact is supplied in the current planning dataset.</p>}
        {option.passes.map(item => <article className="source-contact" key={item.id}><label className="checkbox"><input type="radio" name="study-pass" aria-label={`Study ${item.id}`} checked={passId === item.id} disabled={!mayReview} onChange={() => { setPassId(item.id); setChecks(previous => ({ ...previous, ground: false, processing: false })); setDeadlineAcknowledged(false); }} />{stationName(data, item.stationId)} · {item.id}</label>
          <Meta values={[[ 'Visibility UTC', `${dateTime(item.start, true)} – ${dateTime(item.end, true)}` ], ['Effective rate', `${item.rateMbps} Mbps`], ['Capacity / already allocated', `${item.capacityGb.toFixed(2)} / ${item.reservedGb} GB`], ['Collection volume', `${option.volumeGb} GB`], ['Transfer if reserved', `${dateTime(item.downlinkStart, true)} – ${dateTime(item.downlinkEnd, true)} UTC`], ['Station condition', data.state.outages.includes(item.stationId) ? 'Unavailable' : 'Available']]} />
          {item.reasons.map(reason => <p className="reason" key={reason}>{reason}</p>)}
        </article>)}
      </>}
      {tab === 'processing' && <><p className="source-caption">Source: GeoFactory capacity and optical workflow / customer SLA. The calculation applies only to the contact you chose.</p>
        <Meta values={[[ 'Processing lane', data.reference.processingResource.id ], ['Optical processing', `${data.reference.processingSteps.reduce((total, step) => total + step.minutes, 0)} min`], ['Handoff / delivery allowance', '10 min / 5 min'], ['Original requested deadline UTC', dateTime(data.state.request.deadline, true)]]} />
        {estimate && pass ? <div className="manual-estimate"><Meta values={[[ 'Studied contact', pass.id ], ['Queue available UTC', dateTime(estimate.queueAvailableAt, true)], ['Processing start if image usable', dateTime(estimate.processingStart, true)], ['Delivery estimate for this combination', `${dateTime(estimate.estimatedDeliveryAt, true)} UTC`]]} /><p>{estimate.meetsDeadline ? 'This arithmetic estimate is before the requested deadline.' : 'This combination is after the original requested deadline.'} Quality review and resource confirmation are still required; this is not a delivery commitment.</p></div> : <p>Select a ground contact in step 4 before calculating this combination. No contact or processing route is selected automatically.</p>}
        <div className="record-links"><a href={href('ground', selectedId)} target="_blank" rel="noreferrer">Open GroundLink source records ↗</a><a href={href('production', selectedId)} target="_blank" rel="noreferrer">Open GeoFactory queue ↗</a></div>
      </>}
      <label className="checkbox source-confirmation"><input type="checkbox" checked={checks[tab]} disabled={!mayReview || (tab === 'processing' && !!option.passes.length && !passId)} onChange={event => setChecks(previous => ({ ...previous, [tab]: event.target.checked }))} />{source.check}</label>
    </div>
    <div className="padded manual-decision">
      <h3>Your assessment · {Object.values(checks).filter(Boolean).length} / 5 source checks recorded</h3>
      {option.reasons.length > 0 && <details className="technical-constraints"><summary>System constraints · {option.reasons.length} prohibition{option.reasons.length > 1 ? 's' : ''}</summary>{option.reasons.map(reason => <p className="reason" key={reason}>{reason}</p>)}<p className="fine">Deterministic constraints remain enforced. An operator note cannot override a protected activity, technical limit or expired upload window.</p></details>}
      <label>Operator disposition<select aria-label="Operator disposition" disabled={!mayReview} value={disposition} onChange={event => setDisposition(event.target.value as typeof disposition)}><option value="">Choose your assessment</option><option value="retain" disabled={!option.eligible}>Retain for plan preparation</option><option value="exclude">Exclude from my shortlist</option></select></label>
      {disposition === 'retain' && estimate && !estimate.meetsDeadline && <label className="checkbox"><input type="checkbox" checked={deadlineAcknowledged} disabled={!mayReview} onChange={event => setDeadlineAcknowledged(event.target.checked)} />I acknowledge this option misses the original customer deadline; retaining it does not amend the SLA.</label>}
      <label>Planning rationale<textarea aria-label="Planning rationale" rows={2} minLength={5} maxLength={500} disabled={!mayReview} value={note} onChange={event => setNote(event.target.value)} placeholder="Explain what you retained or excluded and the evidence supporting your decision." /></label>
      <ActionButton act={act} action={{ action: 'review-option', opportunityId: option.id, planVersion: data.state.planVersion, disposition: disposition || 'exclude', passId: passId || null, checks: { orbit: true, weather: true, commitments: true, ground: true, processing: true }, note, deadlineAcknowledged }} busy={busy} disabled={!mayReview || !allReviewed || visited.length !== 5 || !disposition || note.trim().length < 5 || (disposition === 'retain' && !retentionAllowed)}>Record operator assessment</ActionButton>
      {recorded && <p className="fine">Recorded by {recorded.actor} · {dateTime(recorded.reviewedAt, true)} UTC · plan v{recorded.planVersion}. {recorded.note}</p>}
      {!mayReview && <p className="fine">Open the planning worksheet after intake. Once assigned, the plan proceeds through separate approvals; changed source conditions require a fresh planning cycle.</p>}
    </div>
  </Card>;
}
