import type { DemoState, Evaluation, Option, Seed } from './types.js';

const ms = (value: string) => Date.parse(value);
const iso = (value: number) => new Date(value).toISOString();
const minute = 60_000;

export function evaluate(state: DemoState, seed: Seed, overrides: { deadline?: string; stationOutage?: boolean } = {}): Evaluation {
  if (state.scenarioId !== seed.scenario.id || state.request.area !== seed.request.area) {
    throw new Error('Scenario mismatch between request and planning data.');
  }
  const request = { ...state.request, ...(overrides.deadline ? { deadline: overrides.deadline } : {}) };
  const outage = overrides.stationOutage ?? state.stationOutage;
  const options: Option[] = seed.acquisitions.map(acquisition => {
    const sat = seed.satellites.find(s => s.id === acquisition.satelliteId);
    if (!sat) throw new Error(`Unknown satellite ${acquisition.satelliteId}`);
    const reasons: string[] = [];
    if (!sat.available) reasons.push('Satellite unavailable.');
    if (!acquisition.coversArea || acquisition.area !== request.area) reasons.push('Window does not cover the requested area.');
    if (request.sensor !== 'either' && request.sensor !== sat.sensor) reasons.push('Instrument incompatible with the request.');
    if (request.product === 'fire-impact' && !sat.capabilities.includes('optical-imaging')) {
      reasons.push('The requested product requires optical imagery; radar provides different information, not a contractual substitute.');
    }
    if (sat.resolutionM > request.maxResolutionM) reasons.push('Insufficient resolution.');
    if (sat.freeStorageGb < acquisition.volumeGb) reasons.push('Insufficient onboard storage.');
    if (sat.batteryPct - acquisition.batteryCostPct < 25) reasons.push('Battery reserve below the minimum threshold of 25 %.');
    if (ms(acquisition.start) < ms(request.receivedAt)) reasons.push('Acquisition precedes the request.');
    if (sat.sensor === 'optical') {
      if (ms(acquisition.start) < ms(seed.weather.validFrom) || ms(acquisition.end) > ms(seed.weather.validTo)) {
        reasons.push('No valid weather forecast for this acquisition.');
      } else if (seed.weather.cloudPct > request.maxCloudPct) {
        reasons.push(`Cloud cover ${seed.weather.cloudPct} % > threshold ${request.maxCloudPct} %.`);
      }
    }

    // Decimal GB, effective rate, with existing traffic conservatively sent first.
    const contacts = seed.contacts.filter(contact =>
      contact.satelliteId === sat.id &&
      !(outage && contact.stationId === 'gs-norway') &&
      ms(contact.start) >= ms(acquisition.end) &&
      seed.stations.some(station => station.id === contact.stationId),
    ).map(contact => {
      const start = ms(contact.start) + contact.reservedGb * 8000 / contact.rateMbps * 1000;
      const end = start + acquisition.volumeGb * 8000 / contact.rateMbps * 1000;
      return { contact, start, end };
    }).filter(window => window.end <= ms(window.contact.end))
      .sort((a, b) => a.end - b.end);
    const selected = contacts[0];
    if (!selected) reasons.push('No ground contact with sufficient capacity after acquisition.');

    const processingStart = selected ? Math.max(selected.end, ms(seed.processing.queuedUntil)) : null;
    const processingEnd = processingStart === null ? null : processingStart + seed.processing.durationMin * minute;
    const delivery = processingEnd === null ? null : processingEnd + seed.processing.deliveryMin * minute;
    const marginMin = delivery === null ? null : (ms(request.deadline) - delivery) / minute;
    if (marginMin !== null && marginMin < 0) reasons.push(`Estimated delivery ${Math.ceil(-marginMin)} min after the deadline.`);

    return {
      id: acquisition.id,
      satelliteId: sat.id,
      sensor: sat.sensor,
      acquisitionStart: acquisition.start,
      acquisitionEnd: acquisition.end,
      volumeGb: acquisition.volumeGb,
      stationId: selected?.contact.stationId ?? null,
      contactId: selected?.contact.id ?? null,
      downlinkStart: selected ? iso(selected.start) : null,
      downlinkEnd: selected ? iso(selected.end) : null,
      processingStart: processingStart === null ? null : iso(processingStart),
      processingEnd: processingEnd === null ? null : iso(processingEnd),
      deliveryAt: delivery === null ? null : iso(delivery),
      marginMin,
      feasible: reasons.length === 0,
      reasons,
    };
  });
  const recommendation = options.filter(option => option.feasible)
    .sort((a, b) => ms(a.deliveryAt!) - ms(b.deliveryAt!))[0] ?? null;
  return {
    planVersion: state.scenarioVersion,
    deadline: request.deadline,
    options,
    recommendation,
    explanation: recommendation
      ? `${recommendation.satelliteId} provides the earliest estimated delivery among feasible options, with ${Math.floor(recommendation.marginMin!)} min of margin. ${outage ? 'Tromsø is unavailable; an alternative station is used.' : 'Ground contact and processing queue are included in the calculation.'}`
      : 'No option meets all constraints. Do not commit to this deadline: review the deadline or request additional planning windows.',
    assumptions: [
      'All data is synthetic. No customer systems or Fabric are connected.',
      'Acquisition and visibility windows come from a simulated planner; no orbital calculation.',
      'Existing reservations retained; no preemption or rescheduling of other missions.',
      'Constant effective rate, decimal GB volumes, complete uninterrupted transfers.',
      'One priority product; processing queue represented by its next availability.',
      'Screening and quality assumed for the scenario, without real regulatory or scientific validation.',
      ...(request.product === 'fire-impact' ? ['The optical product does not directly detect temperatures or flames. Smoke effects and usable image quality require validation; detection is not guaranteed.'] : []),
    ],
  };
}
