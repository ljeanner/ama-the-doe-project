import type { BusinessData, DemoState, Evaluation, Seed, WorkRecord } from './types.js';

const iso = (value: number) => new Date(value).toISOString();
const minute = 60_000;

export function businessData(state: DemoState, seed: Seed, evaluation: Evaluation): BusinessData {
  const now = Date.parse(state.clock);
  const queueEnd = Date.parse(seed.processing.queuedUntil);
  const ref = Date.parse(seed.referenceTime);
  const context = [
    { id: 'ORD-1038', title: 'Mapping update · Balkans', customer: 'Atlas Mapping', area: 'Balkans', satellite: 'SAT-O16', station: 'gs-spain', product: 'Optical orthomosaic' },
    { id: 'ORD-1039', title: 'Coastal baseline · Aegean Sea', customer: 'Coastal Survey', area: 'Aegean Sea', satellite: 'SAT-R04', station: 'gs-kenya', product: 'SAR amplitude' },
    { id: 'ORD-1041', title: 'Crop monitoring · Po Valley', customer: 'AgriCoop Europe', area: 'Po Valley', satellite: 'SAT-O13', station: 'gs-norway', product: 'Land cover' },
    { id: 'ORD-1042', title: 'Port infrastructure · Adriatic Sea', customer: 'Adriatic Ports', area: 'Adriatic Sea', satellite: 'SAT-O14', station: 'gs-spain', product: 'Optical orthomosaic' },
    { id: 'ORD-1043', title: 'Coastal mapping', customer: 'Coastal Survey', area: 'Mediterranean Sea', satellite: 'SAT-R02', station: 'gs-kenya', product: 'SAR amplitude' },
    { id: 'ORD-1044', title: 'Vegetation index · Andalusia', customer: 'AgriCoop Europe', area: 'Andalusia', satellite: 'SAT-O15', station: 'gs-spain', product: 'Vegetation index' },
    { id: 'ORD-1045', title: 'Infrastructure monitoring', customer: 'Infrastructure Agency', area: 'Central Europe', satellite: 'SAT-R03', station: 'gs-norway', product: 'SAR amplitude' },
  ];
  // This single background queue explains the same 11:10 availability used by the planner.
  const background: WorkRecord[] = context.map((item, index) => {
    const processStart = queueEnd - (context.length - index) * seed.processing.durationMin * minute;
    const processEnd = processStart + seed.processing.durationMin * minute;
    const delivered = processEnd + seed.processing.deliveryMin * minute;
    const receive = ref - (50 - index * 5) * minute;
    return {
      id: item.id, active: false, title: item.title, customer: item.customer,
      areaLabel: item.area, product: item.product, satelliteId: item.satellite,
      receivedAt: iso(ref - (180 - index * 5) * minute),
      deadline: iso(ref + (180 + index * 15) * minute),
      acquisitionStart: iso(receive - 16 * minute), acquisitionEnd: iso(receive - 14 * minute),
      contactId: `HIST-DL-${item.id}`, stationId: item.station,
      downlinkStart: iso(receive - 2 * minute), downlinkEnd: iso(receive),
      processingStart: iso(processStart), processingEnd: iso(processEnd), deliveryAt: iso(delivered),
      volumeGb: 6,
      orderStatus: now >= delivered ? 'delivered' : 'in-progress',
      jobId: `JOB-${item.id}`, jobStatus: now >= processEnd ? 'complete' : now >= processStart ? 'running' : 'queued',
      productId: `PRD-${item.id}`, productStatus: now >= delivered ? 'available' : now >= processEnd ? 'quality-review' : 'not-produced',
    };
  });
  const approved = evaluation.options.find(option => option.id === state.approved?.optionId) ?? null;
  const active: WorkRecord = {
    id: state.request.id, active: true, title: state.request.title, customer: state.request.customer,
    areaLabel: seed.scenario.areaLabel, product: seed.processing.product, satelliteId: approved?.satelliteId ?? null,
    receivedAt: state.request.receivedAt, deadline: state.request.deadline,
    acquisitionStart: approved?.acquisitionStart ?? null, acquisitionEnd: approved?.acquisitionEnd ?? null,
    contactId: approved?.contactId ?? null, stationId: approved?.stationId ?? null,
    downlinkStart: approved?.downlinkStart ?? null, downlinkEnd: approved?.downlinkEnd ?? null,
    processingStart: approved?.processingStart ?? null, processingEnd: approved?.processingEnd ?? null,
    deliveryAt: approved?.deliveryAt ?? null, volumeGb: approved?.volumeGb ?? 0,
    orderStatus: state.phase === 'review' ? 'received' : state.phase === 'approved' ? 'scheduled' : state.phase === 'processed' ? 'review' : state.phase === 'delivered' ? 'delivered' : 'in-progress',
    jobId: `JOB-${state.request.id}`,
    jobStatus: state.phase === 'review' || state.phase === 'approved' || state.phase === 'acquired' ? 'waiting-data' : state.phase === 'downlinked' ? (approved?.processingStart && now >= Date.parse(approved.processingStart) ? 'running' : 'queued') : 'complete',
    productId: `PRD-${state.request.id}`,
    productStatus: state.phase === 'delivered' ? 'available' : state.phase === 'processed' ? 'quality-review' : 'not-produced',
  };
  return {
    simulated: true, scenarioId: state.scenarioId, revision: state.revision,
    records: [active, ...background],
    reservations: [
      ...seed.contacts.map(contact => ({
        id: `RES-${contact.id}`, contactId: contact.id, orderId: null,
        volumeGb: contact.reservedGb, kind: 'existing' as const,
      })),
      ...(approved ? [{ id: `RES-${state.request.id}-V${state.scenarioVersion}`, contactId: approved.contactId!, orderId: state.request.id, volumeGb: approved.volumeGb, kind: 'approved-plan' as const }] : []),
    ],
    incidents: state.stationOutage ? [{
      id: 'INC-GS-001', stationId: 'gs-norway', status: 'open',
      impact: 'Station unavailable; contacts excluded from the plan. Renewed approval required.',
    }] : [],
  };
}

export function verifyBusiness(data: BusinessData, state: DemoState, seed: Seed) {
  const active = data.records.find(record => record.active);
  const expectedPhases: Record<DemoState['phase'], WorkRecord['orderStatus']> = {
    review: 'received', approved: 'scheduled', acquired: 'in-progress',
    downlinked: 'in-progress', processed: 'review', delivered: 'delivered',
  };
  const keys = new Set(data.records.map(record => record.id));
  const checks = [
    {
      name: 'Orders and business relationships',
      ok: data.scenarioId === state.scenarioId && data.revision === state.revision &&
        keys.size === data.records.length && active?.id === state.request.id &&
        active.orderStatus === expectedPhases[state.phase] &&
        (state.approved ? active.satelliteId !== null : active.satelliteId === null) &&
        data.records.every(record =>
          (!record.satelliteId || seed.satellites.some(s => s.id === record.satelliteId)) &&
          (!record.stationId || seed.stations.some(s => s.id === record.stationId)) &&
          record.jobId === `JOB-${record.id}` && record.productId === `PRD-${record.id}`),
      detail: 'The same order links customer services, satellite activity, ground session, production job and product. Candidate windows are not presented as reservations.',
    },
    {
      name: 'Existing production queue',
      ok: data.records.filter(record => !record.active).every(record =>
        Date.parse(record.acquisitionEnd!) <= Date.parse(record.downlinkStart!) &&
        Date.parse(record.downlinkEnd!) <= Date.parse(record.processingStart!) &&
        Date.parse(record.processingEnd!) <= Date.parse(record.deliveryAt!)) &&
        Math.max(...data.records.filter(record => !record.active).map(record => Date.parse(record.processingEnd!))) === Date.parse(seed.processing.queuedUntil),
      detail: 'Seven background jobs, including two completed at scenario start, explain compute availability. Reception, processing and delivery remain ordered.',
    },
    {
      name: 'Capacity reservations',
      ok: seed.contacts.every(contact => {
        const reservations = data.reservations.filter(r => r.contactId === contact.id);
        const existing = reservations.filter(r => r.kind === 'existing').reduce((sum, r) => sum + r.volumeGb, 0);
        const total = reservations.reduce((sum, r) => sum + r.volumeGb, 0);
        const capacity = (Date.parse(contact.end) - Date.parse(contact.start)) / 1000 * contact.rateMbps / 8000;
        return existing === contact.reservedGb && total <= capacity;
      }) && data.reservations.every(r => seed.contacts.some(c => c.id === r.contactId) && (r.orderId === null || keys.has(r.orderId))),
      detail: 'Existing volumes and approved reservations reference the same contacts and remain within available capacity.',
    },
  ];
  return { ok: checks.every(check => check.ok), checks };
}
