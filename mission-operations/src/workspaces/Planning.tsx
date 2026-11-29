import React, { useState } from 'react';
import { ActionButton, BackgroundRecord, Card, Heading, Links, Meta, Metrics, Status, Tabs, dateTime, day, duration, isActive, time, type WorkspaceProps } from './shared';
import MissionGlobe from './MissionGlobe';
import { PlanningMap } from './PlanningMap';
import { PlanningReview } from './PlanningReview';

type InspectSatellite = (satelliteId: string, activityId?: string) => void;
function Schedule({ data, inspect }: Pick<WorkspaceProps, 'data'> & { inspect: InspectSatellite }) {
  const days = [...new Set(data.evaluation.map(option => option.start.slice(0, 10)))].sort();
  return <div className="schedule">
    <p className="schedule-intro">Raw access and visibility windows, not a ranked recommendation. Each day has its own detailed time scale; the overnight gap is omitted. Inspect source records and record your own assessment.</p>
    <p className="schedule-deadline">Customer delivery deadline: <strong>{dateTime(data.state.request.deadline)} UTC</strong> · current time: {dateTime(data.state.clock, true)} UTC</p>
    {days.map((dateKey, index) => {
      const options = data.evaluation.filter(option => option.start.startsWith(dateKey));
      const bounds = options.flatMap(option => [Date.parse(option.start), Date.parse(option.end), ...option.passes.flatMap(pass => [Date.parse(pass.start), Date.parse(pass.end)])]);
      const tenMinutes = 600_000;
      const start = Math.floor(Math.min(...bounds) / tenMinutes) * tenMinutes - tenMinutes;
      const end = Math.ceil(Math.max(...bounds) / tenMinutes) * tenMinutes;
      const position = (date: string) => (Date.parse(date) - start) / (end - start) * 100;
      const width = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / (end - start) * 100;
      const ticks = Array.from({ length: 5 }, (_, tick) => new Date(start + (end - start) * tick / 4).toISOString());
      const now = position(data.state.clock);
      return <section className="schedule-day" key={dateKey} aria-label={`Observation windows ${dateKey}`}>
        {index > 0 && <div className="schedule-break">Overnight gap omitted · compare this date with the original requested delivery deadline.</div>}
        <h3>{day(options[0].start)} <span>{time(new Date(start).toISOString())}–{time(new Date(end).toISOString())} UTC · separate time scale</span></h3>
        <div className="table-scroll"><div className="gantt">
          <div className="gantt-head"><span>Spacecraft / instrument</span><div>{ticks.map((tick, i) => <time style={{ left: `${i * 25}%` }} key={tick}>{time(tick, true)}</time>)}</div><span>Operator assessment</span></div>
          {options.map(option => {
            const review = data.manualPlanning.assessments.find(review => review.opportunityId === option.id);
            return <div className="gantt-row" key={option.id} data-opportunity={option.id}>
              <div className="gantt-resource"><button className="satellite-link" onClick={() => inspect(option.satelliteId)} aria-label={`Show ${option.satelliteId} on globe`}>{option.satelliteId} ↗</button><small>{option.satellite.sensor} · {option.satellite.resolutionM} m</small><small>{option.id}</small>{data.state.selectedOpportunityId === option.id && <Status tone="blue">Assigned</Status>}</div>
              <div className="gantt-track">
                {[0, 25, 50, 75, 100].map(value => <i key={value} style={{ left: `${value}%` }} />)}
                {now >= 0 && now <= 100 && <span className="now-line" style={{ left: `${now}%` }} title="Current scenario time" />}
                <button aria-label={`Preview ${option.id} acquisition on globe`} onClick={() => inspect(option.satelliteId, option.id)} className={`gantt-bar candidate ${data.state.selectedOpportunityId === option.id ? 'chosen' : ''}`} style={{ left: `${position(option.start)}%`, width: `${width(option.start, option.end)}%` }} title={`${option.id} · ${dateTime(option.start, true)}–${time(option.end, true)}`} />
                <span className="gantt-acquisition-label">Image {time(option.start, true)}–{time(option.end, true)} · {duration((Date.parse(option.end) - Date.parse(option.start)) / 60000)}</span>
                {option.passes.map(pass => <div className="gantt-contact" key={pass.id} style={{ left: `${position(pass.start)}%`, width: `${width(pass.start, pass.end)}%` }} title={`${pass.id} · ${dateTime(pass.start, true)}–${time(pass.end, true)}`} />)}
                <span className="gantt-contact-label">{option.passes.length ? option.passes.map(pass => `${data.reference.stations.find(station => station.id === pass.stationId)?.name ?? pass.stationId} visibility ${time(pass.start, true)}–${time(pass.end, true)}`).join(' · ') : 'No compatible ground visibility window'}</span>
              </div>
              <div className="gantt-assessment"><Status>{review ? `${review.disposition === 'retain' ? 'Retained' : 'Excluded'} by planner` : 'Not reviewed'}</Status>
                {review ? <><span>{review.note}</span><small>{review.actor} · {dateTime(review.reviewedAt)} UTC</small></> : <span>Inspect source records before drawing a conclusion.</span>}
              </div>
            </div>;
          })}
          <div className="gantt-legend"><span><i className="acquisition-key" />Image acquisition</span><span><i className="contact-key" />Ground visibility, not a booking</span><span>Orange line: current time · exact durations shown on each row</span></div>
        </div></div>
      </section>;
    })}
    <p className="schedule-intro">Window visibility is not an allocation. Assignment requires a retained operator assessment; execution still requires the separate mission and command approvals.</p>
  </div>;
}
export function Planning(props: WorkspaceProps) {
  const { data, act, busy } = props;
  const [tab, setTab] = useState<'opportunities' | 'constellation' | 'history'>('opportunities');
  const [choice, setChoice] = useState('');
  const [note, setNote] = useState('Emergency optical request requires review of protected activity AR-1739.');
  const [inspection, setInspection] = useState<{ satelliteId: string; activityId?: string } | null>(null);
  const [sensor, setSensor] = useState('');
  const [from, setFrom] = useState(data.state.request.deadline.slice(0, 10));
  const [until, setUntil] = useState(data.evaluation.map(option => option.start.slice(0, 10)).sort().at(-1) ?? from);
  const [fitVersion, setFitVersion] = useState(0);
  const inspect: InspectSatellite = (satelliteId, activityId) => setInspection({ satelliteId, activityId });
  const selected = data.evaluation.find(option => option.id === (choice || data.state.selectedOpportunityId));
  const actionable = ['evaluated', 'planned'].includes(data.state.phase);
  const review = selected && data.manualPlanning.assessments.find(review => review.opportunityId === selected.id);
  const results = data.evaluation.filter(option => (!sensor || option.satellite.sensor === sensor) && option.start.slice(0, 10) >= from && option.start.slice(0, 10) <= until);
  const active = isActive(props);
  return <>
    <Heading eyebrow={active ? 'MISSION PLANNING / MANUAL ACCESS STUDY' : 'MISSION PLANNING / REQUEST RECORD'} title={active ? 'Observation search & planning' : 'Recorded mission activity'}>{active && <Status tone="blue">{data.reference.ids.mission} · v{data.state.planVersion}</Status>}</Heading>
    {inspection && <MissionGlobe data={data} act={act} busy={busy} {...inspection} onSelect={satelliteId => inspect(satelliteId)} onClose={() => setInspection(null)} />}
    {!isActive(props) ? <BackgroundRecord {...props} /> : <>
      <div className="planner-ribbon"><span>{data.state.request.id}</span><span>Optical · ≤ {data.state.request.maxResolutionM} m</span><span>Cloud ≤ {data.state.request.maxCloudPct}%</span><span>Coverage ≥ {data.state.request.minCoveragePct}%</span><span>Delivery by {time(data.state.request.deadline)} UTC</span></div>
      {data.state.phase === 'quality-held' && data.business.quality && !data.business.quality.acceptable && <div className="warning-box">The first product is unusable. Its acquisition and downlink are retained; a replacement requires a new plan, command approval and booking.<div className="action-bar"><ActionButton act={act} action={{ action: 'replan', note: data.state.qualityNote }} busy={busy}>Request new observation</ActionButton></div></div>}
      {data.state.attempt === 2 && <div className="warning-box">Replacement observation · the original {dateTime(data.state.request.deadline)} UTC deadline remains unchanged. OPT-04 is on 15 July, not the same day.</div>}
      <Tabs value={tab} onChange={setTab} tabs={[{ id: 'opportunities', label: 'Access windows & plan' }, { id: 'constellation', label: 'Constellation status' }, { id: 'history', label: 'Plan history' }]} />
      {tab === 'opportunities' && <>
        <div className="action-bar"><ActionButton act={act} action={{ action: 'evaluate' }} busy={busy} disabled={data.state.phase !== 'validated'}>Open planning worksheet</ActionButton><span className="fine">{['draft', 'submitted', 'needs-info'].includes(data.state.phase) ? 'Tasking must validate the request before planning.' : 'Inspect the source evidence, record your assessment, then prepare a plan. No ranking or automatic selection.'}</span></div>
        <div className="planning-browser">
          <aside className="planning-search">
            <Card title="Search access windows"><div className="padded">
              <label>Area of interest<input readOnly value={`${data.reference.aoi.name} · ${data.reference.aoi.id}`} /></label>
              <button className="btn" onClick={() => setFitVersion(version => version + 1)}>Locate request AOI</button>
              <p className="fine">AOI comes from the qualified request. Map navigation does not change it.</p>
              <label>Instrument filter<select aria-label="Instrument filter" value={sensor} onChange={event => setSensor(event.target.value)}><option value="">All instruments</option><option value="OPTICAL">Optical</option><option value="SAR">SAR</option></select></label>
              <div className="form-row"><label>Acquisition from<input aria-label="Acquisition from" type="date" value={from} max={until} onChange={event => setFrom(event.target.value)} /></label><label>Acquisition through<input aria-label="Acquisition through" type="date" value={until} min={from} onChange={event => setUntil(event.target.value)} /></label></div>
              <button className="btn" onClick={() => { setSensor(''); setFrom(data.state.request.deadline.slice(0, 10)); setUntil(data.evaluation.map(option => option.start.slice(0, 10)).sort().at(-1) ?? from); }}>Clear search filters</button>
            </div></Card>
            <Card title="Access results" aside={<span className="count">{results.length}</span>} className="access-results">
              <p className="fine padded">Chronological source windows. Inspecting a result does not assign its spacecraft.</p>
              {results.sort((a, b) => Date.parse(a.start) - Date.parse(b.start)).map(option => {
                const assessment = data.manualPlanning.assessments.find(review => review.opportunityId === option.id);
                return <article className={`access-result ${selected?.id === option.id ? 'active' : ''}`} key={option.id}>
                  <label className="checkbox"><input type="radio" name="opportunity" aria-label={`Select ${option.satelliteId}`} checked={selected?.id === option.id} onChange={() => setChoice(option.id)} /><strong>{option.satelliteId}</strong><span>{option.satellite.sensor}</span></label>
                  <p>{dateTime(option.start, true)} UTC</p><p className="fine">{option.id} · {duration((Date.parse(option.end) - Date.parse(option.start)) / 60000)} · {option.satellite.resolutionM} m</p>
                  <Status>{assessment ? `${assessment.disposition === 'retain' ? 'Retained' : 'Excluded'} by planner` : 'Not reviewed'}</Status>
                  <button className="satellite-link" onClick={() => inspect(option.satelliteId)} aria-label={`Show ${option.satelliteId} on globe`}>View {option.satelliteId} on globe ↗</button>
                </article>;
              })}
              {!results.length && <div className="empty">No source windows match these filters. Widen the date range or clear the instrument filter.</div>}
            </Card>
          </aside>
          <div className="planning-study"><PlanningMap data={data} fitVersion={fitVersion} />
            {selected ? <PlanningReview key={`${selected.id}-${data.state.planVersion}-${data.state.requestVersion}`} {...props} option={selected} /> : <Card title="Inspect an access result"><div className="empty"><strong>No window under review</strong><p>Choose a result, then inspect orbit and instrument, weather, protected commitments, ground contacts and processing capacity. The planner records the conclusion.</p></div></Card>}
          </div>
        </div>
        <details className="planning-timeline"><summary>Open detailed access timeline</summary><Schedule data={data} inspect={inspect} /></details>
        <div className="two-col">
          <Card title="Planning decision"><div className="padded">{selected ? <Meta values={[['Opportunity', selected.id], ['Satellite', selected.satelliteId], ['Operator assessment', review ? `${review.disposition} · ${review.actor}` : 'Not recorded'], ['Studied contact', review?.passId ?? 'Not chosen'], ['Assigned to request', data.state.selectedOpportunityId === selected.id ? 'Yes' : 'No']]} /> : <p className="fine">Inspect a source window and record a retained assessment before assigning it.</p>}<div className="action-bar"><ActionButton act={act} action={{ action: 'select', opportunityId: selected?.id ?? '', planVersion: data.state.planVersion }} busy={busy} disabled={!selected?.eligible || !actionable || review?.disposition !== 'retain'}>Assign selected opportunity</ActionButton><ActionButton act={act} action={{ action: 'approve-plan' }} busy={busy} disabled={data.state.phase !== 'planned'}>Approve mission plan</ActionButton></div></div><Links request={props.selectedId} targets={['control', 'ground']} /></Card>
          <Card title="Protected activity & delivery assumptions"><div className="padded"><p className="body-copy">OPT-01 has an earlier optical window, but AR-1739 is protected. Raising an escalation does not cancel that activity.</p><label>Escalation reason<textarea rows={2} maxLength={500} value={note} onChange={event => setNote(event.target.value)} /></label><ActionButton act={act} action={{ action: 'escalate', note }} busy={busy} disabled={!['validated', 'evaluated', 'planned'].includes(data.state.phase) || note.trim().length < 5}>Escalate protected activity</ActionButton><div className="warning-box">Delivery estimates assume an interpretable acquired image, a 10-minute handoff, available capacity, a 13-minute optical pipeline and a 5-minute delivery step. Cloud forecasts are not acquired-image quality. These estimates are not confirmed delivery times.</div></div></Card>
        </div>
      </>}
      {tab === 'constellation' && <>
        <Metrics values={[{ label: 'Nominal', value: data.reference.satellites.filter(s => s.status === 'Nominal').length }, { label: 'Degraded', value: data.reference.satellites.filter(s => s.status === 'Degraded').length }, { label: 'Maintenance', value: data.reference.satellites.filter(s => s.status === 'Maintenance').length }, { label: 'Optical / SAR', value: `${data.reference.satellites.filter(s => s.sensor === 'OPTICAL').length} / ${data.reference.satellites.filter(s => s.sensor === 'SAR').length}` }]} />
        <Card title="Spacecraft resource status"><div className="table-scroll"><table><thead><tr><th>Satellite</th><th>Instrument</th><th>Status</th><th>Battery</th><th>Free storage</th><th>Resolution</th></tr></thead><tbody>{data.reference.satellites.map(sat => <tr key={sat.id}><td><button className="satellite-link" onClick={() => inspect(sat.id)} aria-label={`Show ${sat.id} on globe`}>{sat.id} ↗</button></td><td>{sat.sensor}</td><td><Status tone={sat.status === 'Nominal' ? 'good' : 'warn'}>{sat.status}</Status></td><td>{sat.batteryPct}%</td><td>{sat.freeStorageGb} GB</td><td>{sat.resolutionM} m</td></tr>)}</tbody></table></div></Card>
      </>}
      {tab === 'history' && <Card title="Plan decisions"><div className="table-scroll"><table><thead><tr><th>UTC</th><th>Decision</th><th>Operator</th><th>Detail</th></tr></thead><tbody>{data.state.audit.filter(event => event.system === 'planner').map(event => <tr key={event.id}><td>{time(event.at)}</td><td>{event.action}</td><td>{event.actor}</td><td>{event.detail}</td></tr>)}</tbody></table></div>{!data.state.audit.some(event => event.system === 'planner') && <div className="empty">No planning decisions recorded.</div>}</Card>}
    </>}
  </>;
}
