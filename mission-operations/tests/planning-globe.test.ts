import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../server/store.js';
import { snapshot } from '../server/service.js';
import { attica, intakeReview, planningReviewChecks } from '../server/operations.js';
import { countdownLabel, globeActivityState, globeJourneyMetrics, globePosition, planningGlobeWorld, satelliteActivities, windowClock } from '../src/planningGlobe.js';

test('globe uses the same spacecraft positions, operational time and request as REST/MCP snapshot', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mission-globe-'));
  try {
    const data = snapshot(new Store(join(dir, 'state.json')));
    const world = planningGlobeWorld(data);
    assert.equal(world.sats.length, 30);
    for (const satellite of data.reference.satellites) {
      const position = globePosition(satellite.id, data.state.clock);
      assert.equal(position.lat, satellite.lat);
      assert.equal(position.lng, satellite.lng);
    }
    assert.equal(world.requests[0].id, data.state.request.id);
    assert.equal(world.requests[0].lat, data.reference.aoi.lat);
    assert.equal(world.requests[0].lng, data.reference.aoi.lon);
    assert.equal(world.downlink.segments.length, 0, 'no independent generic downlink schedule');
    assert.equal(world.plan.length, 0, 'no independent daily scenario');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
test('candidate preview is not an allocation, other missions remain separate, no unbooked transmission', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mission-globe-'));
  try {
    const store = new Store(join(dir, 'state.json'));
    const data = snapshot(store);
    const first = satelliteActivities(data, 'OPT-02')[0];
    assert.equal(first.status, 'Candidate — not assigned');
    assert.equal(first.start, attica.first.acquisitionAt);
    const position = globePosition('OPT-02', first.start);
    assert.ok(Math.abs(position.lat - data.reference.aoi.lat) < 1e-8);
    assert.ok(Math.abs(position.lng - data.reference.aoi.lon) < 1e-8);
    assert.deepEqual(globeActivityState(data, first, first.start).imaging, { satId: 'OPT-02', requestId: data.state.request.id });
    assert.equal(globeActivityState(data, first, first.contacts[0].start).link, null);
    assert.equal(globeActivityState(data, first, data.state.clock).imaging, null);
    const protectedActivity = satelliteActivities(data, 'OPT-01').find(item => item.id === 'AR-1739')!;
    const register = data.business.records.find(record => record.id === protectedActivity.id)!;
    assert.equal(protectedActivity.start, register.acquisitionAt);
    assert.equal(protectedActivity.status, 'Scheduled activity');
    assert.equal(protectedActivity.targetGeometry, false);
    assert.equal(globeActivityState(data, protectedActivity, protectedActivity.start).imaging, null);
    assert.equal(satelliteActivities(data, 'OPT-15').length, 0);
    assert.equal(store.read().revision, data.state.revision, 'inspecting all times is read-only');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
test('assigned activity and its exact booked transfer are projected without changing the state', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mission-globe-'));
  try {
    const store = new Store(join(dir, 'state.json'));
    store.apply({ action: 'submit', revision: store.read().revision });
    store.apply({ action: 'set-clock', running: false, speed: 1, revision: store.read().revision });
    store.apply({ action: 'accept', reviewed: true, checks: intakeReview, revision: store.read().revision });
    store.apply({ action: 'evaluate', revision: store.read().revision });
    store.apply({ action: 'review-option', revision: store.read().revision, opportunityId: attica.first.opportunityId, planVersion: store.read().planVersion, disposition: 'retain', passId: 'GP-99182', checks: planningReviewChecks, note: 'Optical source records and Svalbard contact reviewed.', deadlineAcknowledged: false });
    store.apply({ action: 'select', opportunityId: attica.first.opportunityId, planVersion: store.read().planVersion, revision: store.read().revision });
    store.apply({ action: 'approve-plan', revision: store.read().revision });
    store.apply({ action: 'validate-commands', revision: store.read().revision });
    store.apply({ action: 'approve-commands', revision: store.read().revision });
    store.apply({ action: 'book-pass', passId: 'GP-99182', planVersion: store.read().planVersion, revision: store.read().revision });
    const data = snapshot(store);
    const activity = satelliteActivities(data, 'OPT-02')[0];
    assert.equal(activity.status, 'Plan approved');
    const booking = activity.contacts[0].booking!;
    assert.equal(booking.start, data.business.booking!.start);
    assert.equal(booking.end, data.business.booking!.end);
    assert.ok(globeActivityState(data, activity, booking.start).link);
    assert.equal(globeActivityState(data, activity, new Date(Date.parse(booking.end) + 1000).toISOString()).link, null);
    assert.equal(store.read().clock, data.state.clock);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('acquisition and station countdowns follow the same preview time without confusing ground separation with travel', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mission-globe-'));
  try {
    const data = snapshot(new Store(join(dir, 'state.json')));
    const first = satelliteActivities(data, 'OPT-02')[0];
    const before = globeJourneyMetrics(data, 'OPT-02', first, '2026-07-14T14:09:00.000Z')!;
    assert.deepEqual(before.acquisition, { phase: 'before', seconds: 180 });
    assert.equal(before.contact!.clock.seconds, 582);
    assert.equal(countdownLabel(before.acquisition.seconds), '00:03:00');
    assert.ok(before.targetGroundSeparationKm! > 0);
    const imaging = globeJourneyMetrics(data, 'OPT-02', first, first.start)!;
    assert.deepEqual(imaging.acquisition, { phase: 'open', seconds: 38 });
    assert.equal(imaging.contact!.clock.seconds, 402);
    assert.ok(imaging.targetGroundSeparationKm! < 1e-8);
    const contact = globeJourneyMetrics(data, 'OPT-02', first, first.contacts[0].start)!;
    assert.equal(contact.contact!.clock.phase, 'open');
    assert.ok(contact.contact!.visible);
    assert.ok(contact.contact!.slantRangeKm > 600);
    assert.equal(contact.contact!.booked, false);
    const after = globeJourneyMetrics(data, 'OPT-02', first, '2026-07-14T14:27:00.000Z')!;
    assert.deepEqual(after.contact!.clock, { phase: 'after', seconds: 19 });
    const retry = satelliteActivities(data, 'OPT-04')[0];
    const tomorrow = globeJourneyMetrics(data, 'OPT-04', retry, '2026-07-14T14:09:00.000Z')!;
    assert.equal(countdownLabel(tomorrow.acquisition.seconds), '22:41:00');
    assert.equal(tomorrow.contact!.id, 'GP-99186');
    const protectedActivity = satelliteActivities(data, 'OPT-01').find(item => item.id === 'AR-1739')!;
    assert.equal(globeJourneyMetrics(data, 'OPT-01', protectedActivity, data.state.clock)!.targetGroundSeparationKm, null);
    assert.equal(globeJourneyMetrics(data, 'OPT-15', undefined, data.state.clock), null);
    assert.deepEqual(windowClock(first.end!, first.start, first.end), { phase: 'after', seconds: 0 });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
