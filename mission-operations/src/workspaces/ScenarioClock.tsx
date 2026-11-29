import React, { useState } from 'react';
import type { scenarioClock } from '../../server/service';
import { countdownLabel } from '../planningGlobe';
import { dateTime } from './shared';

type Clock = ReturnType<typeof scenarioClock>;
type Speed = Clock['clockControl']['speed'];
export type ClockAction = { action: 'reset' } | { action: 'set-clock'; running: boolean; speed: Speed };
const speeds: Speed[] = [1, 10, 30, 60, 300, 600];
export function ScenarioClock({ data, busy, act }: { data: Clock; busy: boolean; act: (action: ClockAction) => Promise<void> }) {
  const [confirming, setConfirming] = useState(false);
  const elapsed = data.startedAt ? (Date.parse(data.clock) - Date.parse(data.startedAt)) / 1000 : 0;
  return <section className="scenario-clock" aria-label="Shared operational clock controls">
    <div className="scenario-clock-time"><span>REQUEST ELAPSED TIME</span><strong aria-label="Elapsed scenario time">T+ {countdownLabel(elapsed)}</strong><small>{!data.startedAt ? 'Waiting for customer submission' : data.horizonReached ? '48-hour horizon reached' : data.clockControl.running ? 'Running since request submission' : 'Paused'} · shared across applications</small></div>
    <div className="scenario-clock-actions">
      <button className="btn" disabled={busy || !data.startedAt || data.horizonReached && !data.clockControl.running} onClick={() => void act({ action: 'set-clock', running: !data.clockControl.running, speed: data.clockControl.speed })}>{!data.startedAt ? 'Starts on submission' : data.clockControl.running ? 'Pause clock' : 'Start clock'}</button>
      <label>Playback speed<select aria-label="Operational clock speed" disabled={busy || data.horizonReached} value={data.clockControl.speed} onChange={event => {
        const speed = speeds.find(speed => String(speed) === event.target.value);
        if (speed) void act({ action: 'set-clock', speed, running: data.clockControl.running });
      }}>{speeds.map(speed => <option value={speed} key={speed}>{speed}×</option>)}</select></label>
      <button className="btn" disabled={busy} onClick={() => setConfirming(true)}>Reset scenario · T+0</button>
    </div>
    <details className="clock-explanation"><summary>About the clock</summary><p>The clock starts automatically when the customer sends the request. Reference start: {dateTime(data.resetAt)} UTC · 16:00 in Rome. Recorded work also advances time. Pause during detailed reviews; playback does not execute or approve commands.</p></details>
    {confirming && <div className="scenario-reset-confirmation" role="alert"><p>Reset clears the current request, assessments, bookings, approvals and observation history. The clock returns to {dateTime(data.resetAt)} UTC, at 1×, and waits for the customer to send the request.</p><button className="btn danger" disabled={busy} onClick={() => { setConfirming(false); void act({ action: 'reset' }); }}>Confirm reset and open request</button><button className="btn" onClick={() => setConfirming(false)}>Cancel reset</button></div>}
  </section>;
}
