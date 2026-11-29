import type { DemoState, Evaluation, Seed } from './types.js';
import { polygonAreaKm2 } from './geo.js';

export function verifySeed(seed: Seed) {
  const checks: { name: string; ok: boolean; detail: string }[] = [];
  const check = (name: string, ok: boolean, detail: string) => checks.push({ name, ok, detail });
  const dates = (a: string, b: string) => Number.isFinite(Date.parse(a)) && Number.isFinite(Date.parse(b)) && Date.parse(a) <= Date.parse(b);
  const unique = (values: string[]) => new Set(values).size === values.length;
  const bbox = seed.request.bbox;
  const inside = (lng: number, lat: number) => lng >= bbox[0] && lng <= bbox[2] && lat >= bbox[1] && lat <= bbox[3];
  check('Identifiers and constellation', seed.satellites.length === 30 &&
    unique(seed.satellites.map(s => s.id)) && unique(seed.stations.map(s => s.id)) &&
    unique(seed.acquisitions.map(a => a.id)) && unique(seed.contacts.map(c => c.id)),
  '30 distinct satellites; unique satellite, acquisition, station and contact identifiers.');
  check('Area and event', seed.request.area === seed.weather.area &&
    seed.request.area === seed.emergency.area && seed.acquisitions.every(a => a.area === seed.request.area) &&
    bbox[0] < bbox[2] && bbox[1] < bbox[3] &&
    seed.emergency.observations.every(o => o.perimeter.every(([lng, lat]) => inside(lng, lat))) &&
    seed.emergency.assets.every(a => inside(a.lng, a.lat)),
  'Intake, weather, planning and emergency context share the same area; perimeters and assets are within the bounding box.');
  check('Cross-system references', seed.acquisitions.every(a => seed.satellites.some(s => s.id === a.satelliteId)) &&
    seed.contacts.every(c => seed.satellites.some(s => s.id === c.satelliteId) && seed.stations.some(s => s.id === c.stationId)),
  'All acquisitions and contacts reference existing satellites and stations.');
  check('Instrument capabilities', seed.satellites.every(s => s.sensor === 'radar'
    ? s.capabilities.includes('radar-imaging') && !s.capabilities.includes('optical-imaging')
    : s.capabilities.includes('optical-imaging')) &&
    (seed.request.product !== 'fire-impact' || seed.acquisitions.some(a =>
      seed.satellites.find(s => s.id === a.satelliteId)?.capabilities.includes('optical-imaging'))),
  'Optical products require an optical sensor; radar is not treated as optical imagery or a thermal detector.');
  check('Source chronology', dates(seed.emergency.detectedAt, seed.request.receivedAt) &&
    dates(seed.request.receivedAt, seed.request.deadline) &&
    dates(seed.weather.issuedAt, seed.referenceTime) &&
    seed.provenance.every(p => dates(p.observedAt, seed.referenceTime) && dates(seed.referenceTime, p.validUntil)) &&
    seed.acquisitions.every(a => dates(seed.request.receivedAt, a.start) && dates(a.start, a.end)) &&
    seed.contacts.every(c => dates(c.start, c.end)) &&
    seed.emergency.observations.every((o, index, list) => dates(seed.emergency.detectedAt, o.at) &&
      (index === 0 || dates(list[index - 1].at, o.at))),
  'Events are ordered and sources timestamped; future observations remain part of the simulation script.');
  check('Units and physical values', seed.contacts.every(c =>
    c.rateMbps > 0 && c.reservedGb >= 0 &&
    c.reservedGb < (Date.parse(c.end) - Date.parse(c.start)) / 1000 * c.rateMbps / 8000) &&
    seed.acquisitions.every(a => a.volumeGb > 0 && a.batteryCostPct > 0) &&
    seed.satellites.every(s => s.batteryPct >= 0 && s.batteryPct <= 100 && s.freeStorageGb >= 0 && s.resolutionM > 0) &&
    seed.weather.cloudPct >= 0 && seed.weather.cloudPct <= 100 &&
    seed.processing.durationMin > 0 && seed.processing.deliveryMin >= 0,
  'Decimal GB volumes, effective Mbps rates, UTC timestamps; reservations stay below total capacity.');
  check('Weather validity', seed.acquisitions.every(a =>
    dates(seed.weather.validFrom, a.start) && dates(a.end, seed.weather.validTo)),
  'Candidate windows fall within the scenario forecast validity period.');
  check('Geometry and area', seed.emergency.observations.every(o => o.perimeter.length >= 4 &&
    o.perimeter[0][0] === o.perimeter.at(-1)![0] &&
    o.perimeter[0][1] === o.perimeter.at(-1)![1] &&
    Math.abs(o.areaKm2 - polygonAreaKm2(o.perimeter)) < .001),
  'Closed perimeters; areas calculated from the same coordinates using a local planar approximation.');
  return { ok: checks.every(c => c.ok), checks };
}

export function verifyMission(state: DemoState, seed: Seed, evaluation: Evaluation) {
  const { checks } = verifySeed(seed);
  checks.push({
    name: 'Active scenario identity',
    ok: state.scenarioId === seed.scenario.id &&
      state.request.id === seed.request.id && state.request.area === seed.request.area &&
      state.request.product === seed.request.product &&
      JSON.stringify(state.request.bbox) === JSON.stringify(seed.request.bbox) &&
      evaluation.planVersion === state.scenarioVersion && evaluation.deadline === state.request.deadline,
    detail: 'Request, bounding box, product type and plan version belong to the same scenario, without mixing Greece and Italy.',
  });
  checks.push({
    name: 'Acquisition → delivery chain',
    ok: evaluation.options.every(option => {
      const acquisition = seed.acquisitions.find(a => a.id === option.id);
      if (!acquisition || acquisition.satelliteId !== option.satelliteId ||
        acquisition.start !== option.acquisitionStart || acquisition.end !== option.acquisitionEnd ||
        acquisition.volumeGb !== option.volumeGb) return false;
      if (option.feasible && (option.reasons.length > 0 || !option.deliveryAt || option.marginMin === null || option.marginMin < 0)) return false;
      if (!option.contactId) return !option.feasible && option.deliveryAt === null;
      const contact = seed.contacts.find(c => c.id === option.contactId);
      if (!contact || contact.satelliteId !== option.satelliteId || contact.stationId !== option.stationId ||
        (state.stationOutage && contact.stationId === 'gs-norway')) return false;
      const expectedStart = Date.parse(contact.start) + contact.reservedGb * 8000 / contact.rateMbps * 1000;
      const expectedEnd = expectedStart + option.volumeGb * 8000 / contact.rateMbps * 1000;
      const expectedProcessing = Math.max(expectedEnd, Date.parse(seed.processing.queuedUntil));
      const expectedProduct = expectedProcessing + seed.processing.durationMin * 60_000;
      const expectedDelivery = expectedProduct + seed.processing.deliveryMin * 60_000;
      return Date.parse(option.acquisitionEnd) <= expectedStart &&
        Date.parse(option.downlinkStart!) === expectedStart &&
        Date.parse(option.downlinkEnd!) === expectedEnd && expectedEnd <= Date.parse(contact.end) &&
        Date.parse(option.processingStart!) === expectedProcessing &&
        Date.parse(option.processingEnd!) === expectedProduct && Date.parse(option.deliveryAt!) === expectedDelivery &&
        option.marginMin === (Date.parse(state.request.deadline) - expectedDelivery) / 60_000;
    }) && (evaluation.recommendation === null || evaluation.options.some(o => o.id === evaluation.recommendation!.id && o.feasible)),
    detail: 'Satellite, contact, volumes, reservations, reception, queue, processing, delivery and SLA margin are recalculated from source data.',
  });
  const approved = state.approved;
  const retained = approved ? evaluation.options.find(option => option.id === approved.optionId) : null;
  const expectedClock = state.phase === 'review' || state.phase === 'approved' ? seed.referenceTime
    : state.phase === 'acquired' ? retained?.acquisitionEnd
    : state.phase === 'downlinked' ? retained?.downlinkEnd
    : state.phase === 'processed' ? retained?.processingEnd : retained?.deliveryAt;
  checks.push({
    name: 'Approval and execution',
    ok: (state.phase === 'review' ? approved === null : approved !== null &&
      approved.planVersion === state.scenarioVersion && retained?.feasible === true) &&
      state.clock === expectedClock &&
      state.audit.every(event => Date.parse(event.at) <= Date.parse(state.clock)),
    detail: 'Approval is bound to the version and option; clock and events match the current simulated stage.',
  });
  return { ok: checks.every(c => c.ok), checks };
}
