import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { GlobeApi } from '../../../eo-operator-explorer/src/globe/globe';
import { countdownLabel, globeActivityState, globeJourneyMetrics, globePosition, globeSeconds, planningGlobeWorld, satelliteActivities } from '../planningGlobe';
import { ActionButton, dateTime, Meta, Status, type WorkspaceProps } from './shared';

type Props = Pick<WorkspaceProps, 'data' | 'act' | 'busy'> & {
  satelliteId: string; activityId?: string;
  onSelect: (satelliteId: string) => void; onClose: () => void;
};
export default function MissionGlobe({ data, act, busy, satelliteId, activityId, onSelect, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const globe = useRef<GlobeApi | null>(null);
  const latest = useRef({ data, satelliteId, onSelect });
  latest.current = { data, satelliteId, onSelect };
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const [selectedId, setSelectedId] = useState(activityId ?? '');
  const [previewAt, setPreviewAt] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const [focusVersion, setFocusVersion] = useState(0);
  const activities = satelliteActivities(data, satelliteId);
  const activity = activities.find(item => item.id === selectedId) ?? activities[0];
  const at = previewAt ?? data.state.clock;
  const atRef = useRef(at);
  atRef.current = at;
  const position = globePosition(satelliteId, at);
  const rangeStart = Math.min(Date.parse(data.state.clock), Date.parse(activity?.start ?? data.state.clock) - 120_000);
  const rangeEnd = Math.max(Date.parse(data.state.clock), Date.parse(activity?.end ?? activity?.start ?? data.state.clock) + 120_000, ...activities.flatMap(item => item.contacts.map(contact => Date.parse(contact.end))));
  const world = useMemo(() => planningGlobeWorld(data), [data.state.request.id, data.state.request.title]);
  const journey = globeJourneyMetrics(data, satelliteId, activity, at);

  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  useEffect(() => {
    setSelectedId(activityId ?? '');
    setPreviewAt(activityId ? satelliteActivities(latest.current.data, satelliteId).find(item => item.id === activityId)?.start ?? null : null);
    setPlaying(false);
    setFocusVersion(version => version + 1);
  }, [satelliteId, activityId]);
  useEffect(() => {
    let disposed = false;
    let frame = 0;
    let observer: ResizeObserver | undefined;
    let api: GlobeApi | undefined;
    void import('../../../eo-operator-explorer/src/globe/globe').then(({ createGlobe, webglAvailable }) => {
      if (disposed || !host.current) return;
      if (!webglAvailable()) throw new Error('WebGL is unavailable. Satellite positions and activity records remain available below.');
      api = createGlobe(host.current, world, {
        reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches,
        assetBaseUrl: '/globe-assets/',
        maxPixelRatio: 1,
        frameRateLimit: 15,
        selectedSatelliteLabel: true,
        onPick: ref => { if (ref?.kind === 'satellite' && ref.id !== latest.current.satelliteId) latest.current.onSelect(ref.id); },
        onHover: () => {},
      });
      globe.current = api;
      api.applyFilters({ radar: true, optical: true, orbits: false, footprints: false, clouds: false, wind: false, labels: true, requests: true, missedPasses: false });
      api.applySatFilter({ plane: 'all', zone: 'all' });
      api.setAutoRotate(false);
      observer = new ResizeObserver(() => api?.resize());
      observer.observe(host.current);
      let updatedAt = 0;
      const render = (now = 0) => {
        if (disposed) return;
        if (now - updatedAt >= 50) {
          api!.update(globeSeconds(atRef.current), 0);
          updatedAt = now;
        }
        frame = requestAnimationFrame(render);
      };
      render();
      setReady(true);
    }).catch((failure: unknown) => {
      if (!disposed) setError(failure instanceof Error ? failure.message : 'The interactive globe could not be loaded.');
    });
    return () => {
      disposed = true;
      cancelAnimationFrame(frame);
      observer?.disconnect();
      api?.destroy();
      globe.current = null;
    };
  }, [world]);
  useEffect(() => {
    const api = globe.current;
    if (!api || !ready) return;
    api.setSelected({ kind: 'satellite', id: satelliteId });
    api.applyHighlight([{ kind: 'satellite', id: satelliteId }, { kind: 'request', id: data.state.request.id }]);
    api.follow(null);
    api.update(globeSeconds(atRef.current), 0);
    api.flyTo([{ kind: 'satellite', id: satelliteId }, { kind: 'request', id: data.state.request.id }]);
  }, [satelliteId, ready, data.state.request.id, focusVersion]);
  useEffect(() => {
    const api = globe.current;
    if (!api) return;
    const scene = globeActivityState(data, activity, at);
    api.setOverlay(scene.imaging ? { imaging: scene.imaging } : null);
    api.setLink(scene.link);
  }, [data, activity, at, ready]);
  useEffect(() => {
    if (!playing) return;
    const timer = setInterval(() => {
      const next = Math.min(rangeEnd, Date.parse(atRef.current) + 2500);
      if (next >= rangeEnd) setPlaying(false);
      setPreviewAt(new Date(next).toISOString());
    }, 250);
    return () => clearInterval(timer);
  }, [playing, rangeEnd]);
  const inspectAt = (value: string) => { setPlaying(false); setPreviewAt(value); setFocusVersion(version => version + 1); };
  return <dialog ref={dialog} className="mission-globe-dialog" onCancel={onClose} onClose={onClose} aria-label="Satellite activity globe">
    <header className="mission-globe-header"><div><p className="overline">ORBITPLAN / SPATIAL VIEW</p><h2>{satelliteId} · satellite & activities</h2></div><button className="btn" onClick={onClose} autoFocus>Close globe</button></header>
    <div className="mission-globe-clock"><Status tone={previewAt ? 'warn' : 'blue'}>{previewAt ? 'Time preview — not execution' : 'Operational time'}</Status><strong data-globe-time={at}>{dateTime(at, true)} UTC</strong><span>Shared clock {!data.state.request.submittedAt ? 'waiting for submission' : data.scenarioClock.horizonReached ? 'at 48-hour horizon' : data.state.clockControl.running ? `running · ${data.state.clockControl.speed}×` : 'paused'} · revision {data.state.revision}</span><ActionButton act={act} busy={busy} disabled={!data.state.request.submittedAt || data.scenarioClock.horizonReached && !data.state.clockControl.running} action={{ action: 'set-clock', running: !data.state.clockControl.running, speed: data.state.clockControl.speed }}>{data.state.clockControl.running ? 'Pause operational clock' : 'Start operational clock'}</ActionButton><button className="btn" onClick={() => { setPlaying(false); setPreviewAt(null); setFocusVersion(version => version + 1); }}>Return to operational time</button></div>
    {journey && activity && <section className="globe-journey" aria-label="Acquisition and ground contact countdowns">
      <article data-testid="acquisition-countdown">
        <h3>1 · {satelliteId} · Image acquisition</h3>
        <span>{journey.acquisition.phase === 'before' ? 'Until acquisition window' : journey.acquisition.phase === 'open' ? 'Acquisition window open · time remaining' : activity.end ? 'Since acquisition window passed' : 'Since scheduled acquisition time'}</span>
        <strong className="journey-countdown">{countdownLabel(journey.acquisition.seconds)}</strong>
        <span>{dateTime(activity.start, true)} UTC · {activity.area}</span>
        <span>{journey.targetGroundSeparationKm === null ? 'Target coordinates not attached to this activity.' : `Ground separation to target now: ${Math.round(journey.targetGroundSeparationKm).toLocaleString('en-US')} km`}</span>
        <small>Ground separation is not remaining orbital travel distance. Window timing does not confirm execution.</small>
        <button className="btn" onClick={() => inspectAt(new Date(Date.parse(activity.start) - 120_000).toISOString())}>Preview {satelliteId} approach · 2 min before image</button>
      </article>
      <article data-testid="contact-countdown">
        <h3>2 · {satelliteId} → {journey.contact?.stationName ?? 'Ground contact'}</h3>
        {journey.contact ? <>
          <span>{journey.contact.clock.phase === 'before' ? 'Until ground visibility opens' : journey.contact.clock.phase === 'open' ? 'Contact window open · time remaining' : 'Since contact window closed'}</span>
          <strong className="journey-countdown">{countdownLabel(journey.contact.clock.seconds)}</strong>
          <span>{dateTime(journey.contact.start, true)} UTC · {journey.contact.id}</span>
          <span>Satellite-to-station range now: {Math.round(journey.contact.slantRangeKm).toLocaleString('en-US')} km</span>
          <span>{journey.contact.visible ? 'Above station visibility mask' : 'Below station visibility mask'} · elevation {journey.contact.elevationDeg.toFixed(1)}° · {journey.contact.booked ? 'Transfer booked' : 'Visibility only — not booked'}</span>
          <button className="btn" onClick={() => { if (journey.contact) inspectAt(journey.contact.start); }}>View {satelliteId} at contact opening</button>
        </> : <p>No ground contact is attached to this activity.</p>}
      </article>
      <p>Countdowns and distances follow the displayed UTC time. Operational mode follows the shared clock. A time preview is independent and never records work; it does not pause a running operational clock.</p>
    </section>}
    <div className="mission-globe-layout">
      <div>
        {!ready && !error && <p role="status">Loading interactive globe…</p>}
        <div className="mission-globe-viewport">
          <div ref={host} className="mission-globe-stage" aria-label="Interactive constellation globe" data-satellite={satelliteId} data-time={at} data-ready={ready} />
          <div className="globe-selected-identity"><strong>Selected spacecraft · {satelliteId}</strong><span>{previewAt ? `Same spacecraft · position at ${dateTime(at, true)} UTC` : 'Position at operational time'}</span></div>
        </div>
        {error && <p className="warning-box" role="alert">{error}</p>}
        <div className="action-bar globe-navigation">
          <button className="btn" onClick={() => { globe.current?.follow(null); globe.current?.flyTo([{ kind: 'satellite', id: satelliteId }]); }}>Focus {satelliteId}</button>
          <button className="btn" onClick={() => globe.current?.follow(() => ({ ...globePosition(latest.current.satelliteId, atRef.current), altitude: .9 }))}>Follow {satelliteId}</button>
          <button className="btn" onClick={() => { globe.current?.follow(null); globe.current?.flyTo([{ kind: 'request', id: data.state.request.id }]); }}>Show Attica target</button>
          <button className="btn" onClick={() => { globe.current?.follow(null); globe.current?.preset('global'); }}>Global view</button>
          <button className="btn" aria-label="Zoom in on globe" onClick={() => globe.current?.zoom(.8)}>+</button>
          <button className="btn" aria-label="Zoom out on globe" onClick={() => globe.current?.zoom(1.25)}>−</button>
        </div>
        <p className="fine">Drag to rotate, scroll to zoom, or click another spacecraft. Positions use the same reference orbits and UTC clock as the planning system.</p>
        <Meta values={[[`${satelliteId} latitude`, `${position.lat.toFixed(5)}°`], ['Longitude', `${position.lng.toFixed(5)}°`], ['Altitude', `${(position.altRatio * 6371).toFixed(0)} km`]]} />
      </div>
      <div className="mission-globe-activities">
        <label>Spacecraft<select aria-label="Globe spacecraft" value={satelliteId} onChange={event => onSelect(event.target.value)}>{data.reference.satellites.map(satellite => <option key={satellite.id}>{satellite.id}</option>)}</select></label>
        <h3>Activities & candidate windows</h3>
        <p className="fine">Candidates are not bookings. This list contains the operations register and the displayed request's opportunities, not a complete flight-dynamics schedule.</p>
        {!activities.length && <p>No activity recorded for this spacecraft in the current planning dataset.</p>}
        {activities.map(item => <article key={item.id} className={`globe-activity ${activity?.id === item.id ? 'active' : ''}`}>
          <button className="globe-activity-choice" aria-pressed={activity?.id === item.id} onClick={() => { setSelectedId(item.id); inspectAt(item.start); }}><strong>{item.id} · {item.requestId}</strong><span>{item.title}</span></button>
          <Status tone={item.status.includes('Candidate') ? '' : 'blue'}>{item.status}</Status>
          <p>{item.area} · {dateTime(item.start, true)} UTC{item.end ? ` · until ${dateTime(item.end, true)} UTC` : ' · acquisition duration not recorded'}</p>
          {item.reasons.length > 0 && <details className="technical-constraints"><summary>Source-system constraints · not an operator assessment</summary>{item.reasons.map(reason => <p className="reason" key={reason}>{reason}</p>)}</details>}
          {!item.targetGeometry && <p className="fine">Target geometry is not attached to this activity. No acquisition beam is drawn.</p>}
        </article>)}
        {activity && <>
          <h3>Inspect selected activity</h3>
          <p className="fine">These controls move {satelliteId} to another time on its orbit; they do not select a different spacecraft.</p>
          <div className="action-bar"><button className="btn" onClick={() => inspectAt(activity.start)}>View {satelliteId} at acquisition time</button>{activity.contacts.map(contact => <button className="btn" key={contact.id} onClick={() => inspectAt(contact.booking?.start ?? contact.start)}>View {satelliteId} at {data.reference.stations.find(station => station.id === contact.stationId)?.name} · {contact.id}</button>)}</div>
          {activity.contacts.map(contact => <p className="fine" key={contact.id}>{contact.id} · {data.reference.stations.find(station => station.id === contact.stationId)?.name} · visibility {dateTime(contact.start, true)}–{dateTime(contact.end, true)} UTC. {contact.booking ? `Booked transfer ${dateTime(contact.booking.start, true)}–${dateTime(contact.booking.end, true)} UTC.` : 'No booking for this candidate; no transmission beam is drawn.'}</p>)}
          <label>Preview time<input aria-label="Globe preview time" type="range" min={rangeStart} max={rangeEnd} step={1000} value={Math.max(rangeStart, Math.min(rangeEnd, Date.parse(at)))} onChange={event => inspectAt(new Date(Number(event.target.value)).toISOString())} /></label>
          <button className="btn" onClick={() => { if (playing) setPlaying(false); else { if (Date.parse(at) < rangeStart || Date.parse(at) >= rangeEnd) setPreviewAt(new Date(rangeStart).toISOString()); else setPreviewAt(at); setPlaying(true); } }}>{playing ? 'Pause preview' : 'Play preview · 10×'}</button>
        </>}
        <p className="fine">Read-only spatial inspection. Previewing a time or selecting a spacecraft does not assign a task, approve a plan or change the operational clock.</p>
      </div>
    </div>
  </dialog>;
}
