export const attica = {
  id: 'attica-20260714-afternoon',
  requestId: 'AR-1842',
  legacyRequestId: 'req-fire-attica',
  customerId: 'CUST-GR-CIVPROT',
  customer: 'Greek Civil Protection',
  title: 'Wildfire observation — Attica, Greece',
  product: 'Optical fire-impact map',
  start: '2026-07-14T14:00:00.000Z',
  deadline: '2026-07-14T18:00:00.000Z',
  deliveredAt: '2026-07-15T14:00:00.000Z',
  aoi: {
    id: 'AOI-ATTICA-01', name: 'Attica, Greece', lat: 38.08, lon: 23.75, radiusKm: 25,
    bbox: [23.55, 37.95, 23.95, 38.23] as [number, number, number, number],
  },
  stationId: 'gs-norway',
  first: {
    opportunityId: 'OPP-7712', satelliteId: 'OPT-02', acquisitionAt: '2026-07-14T14:12:00.000Z',
    uploadStart: '2026-07-14T14:09:00.000Z', uploadEnd: '2026-07-14T14:09:30.000Z',
    processingStart: '2026-07-14T14:38:00.000Z', reviewedAt: '2026-07-14T14:55:00.000Z',
    cloudForecastPct: 12, measuredCloudPct: 82, measuredSmokePct: 38, usableCoveragePct: 18,
  },
  retry: {
    opportunityId: 'OPP-7714', satelliteId: 'OPT-04', acquisitionAt: '2026-07-15T12:50:00.000Z',
    uploadStart: '2026-07-15T12:47:00.000Z', uploadEnd: '2026-07-15T12:47:30.000Z',
    processingStart: '2026-07-15T13:19:40.000Z', reviewedAt: '2026-07-15T13:36:40.000Z',
    cloudForecastPct: 8, measuredCloudPct: 8, measuredSmokePct: 2, usableCoveragePct: 97,
  },
  collectionSeconds: 38,
  resolutionM: 0.5,
  swathKm: 50,
  offNadirDeg: 0,
  plannedCoveragePct: 98,
  volumeGb: 9,
  downlinkSeconds: 180,
  rateMbps: 400,
} as const;

export const scenarioAt = (time: string, day = 0) => {
  const date = new Date(attica.start);
  date.setUTCDate(date.getUTCDate() + day);
  return `${date.toISOString().slice(0, 10)}T${time.length === 5 ? `${time}:00` : time}.000Z`;
};
export const secondsSinceStart = (date: string) => (Date.parse(date) - Date.parse(attica.start)) / 1000;
export const EARTH_KM = 6371;
const MU = 398600.4418;
const ROTATION = 7.2921159e-5;
const RAD = Math.PI / 180;
export type Vector3 = readonly [number, number, number];
export const ATTICA = { lat: attica.aoi.lat, lon: attica.aoi.lon };
export const SVALBARD = { lat: 78.23, lon: 15.4, name: 'Svalbard, Norway', minimumElevation: 10 };
export const FIRST_ACQUISITION = secondsSinceStart(attica.first.acquisitionAt);
export const RETRY_ACQUISITION = secondsSinceStart(attica.retry.acquisitionAt);
export const FIRST_PRODUCT = secondsSinceStart(attica.first.reviewedAt);
export const RETRY_PRODUCT = secondsSinceStart(attica.retry.reviewedAt);
export const DELIVERY = secondsSinceStart(attica.deliveredAt);
export const DEADLINE = secondsSinceStart(attica.deadline);

export function groundPosition(lat: number, lon: number, radius = EARTH_KM): Vector3 {
  const phi = lat * RAD, lambda = lon * RAD;
  return [radius * Math.cos(phi) * Math.cos(lambda), radius * Math.cos(phi) * Math.sin(lambda), radius * Math.sin(phi)];
}
export function createOrbit(acquisition: number) {
  const radius = EARTH_KM + 600, inclination = 97.8 * RAD;
  const motion = Math.sqrt(MU / radius ** 3);
  const argumentAtTarget = Math.asin(Math.sin(ATTICA.lat * RAD) / Math.sin(inclination));
  const raan = ATTICA.lon * RAD + ROTATION * acquisition
    - Math.atan2(Math.cos(inclination) * Math.sin(argumentAtTarget), Math.cos(argumentAtTarget));
  return { radius, inclination, motion, raan, argument: argumentAtTarget - motion * acquisition, acquisition };
}
export type Orbit = ReturnType<typeof createOrbit>;
export const FIRST_ORBIT = createOrbit(FIRST_ACQUISITION);
export const RETRY_ORBIT = createOrbit(RETRY_ACQUISITION);
export function inertialPosition(orbit: Orbit, argument: number): Vector3 {
  const { radius: r, raan: o, inclination: i } = orbit;
  return [
    r * (Math.cos(o) * Math.cos(argument) - Math.sin(o) * Math.sin(argument) * Math.cos(i)),
    r * (Math.sin(o) * Math.cos(argument) + Math.cos(o) * Math.sin(argument) * Math.cos(i)),
    r * Math.sin(argument) * Math.sin(i),
  ];
}
export function satelliteAt(orbit: Orbit, seconds: number) {
  const [x, y, z] = inertialPosition(orbit, orbit.argument + orbit.motion * seconds);
  const theta = ROTATION * seconds;
  const position: Vector3 = [Math.cos(theta) * x + Math.sin(theta) * y, -Math.sin(theta) * x + Math.cos(theta) * y, z];
  return { position, lat: Math.asin(z / orbit.radius) / RAD, lon: Math.atan2(position[1], position[0]) / RAD };
}
export function elevationAt(orbit: Orbit, seconds: number) {
  const station = groundPosition(SVALBARD.lat, SVALBARD.lon);
  const direction = satelliteAt(orbit, seconds).position.map((coordinate, i) => coordinate - station[i]);
  return Math.asin(direction.reduce((sum, coordinate, i) => sum + coordinate * station[i] / EARTH_KM, 0) / Math.hypot(...direction)) / RAD;
}
export function nextContact(orbit: Orbit) {
  let start: number | undefined, peak = -90;
  for (let t = orbit.acquisition + 1; t < orbit.acquisition + 3600; t++) {
    const elevation = elevationAt(orbit, t);
    if (elevation >= SVALBARD.minimumElevation) { start ??= t; peak = Math.max(peak, elevation); }
    else if (start !== undefined) return { start, end: t - 1, peak, downlinkEnd: start + attica.downlinkSeconds };
  }
  throw new Error('No compatible Svalbard contact in the scenario orbit within one hour.');
}
export const FIRST_CONTACT = nextContact(FIRST_ORBIT);
export const RETRY_CONTACT = nextContact(RETRY_ORBIT);
export const contactTimestamp = (seconds: number) => new Date(Date.parse(attica.start) + seconds * 1000).toISOString();
export function isDownlink(seconds: number) {
  return [FIRST_CONTACT, RETRY_CONTACT].some(contact => seconds >= contact.start && seconds <= contact.downlinkEnd);
}
export function orbitRotation(seconds: number) { return -ROTATION * seconds; }
export function toWorld([x, y, z]: Vector3): [number, number, number] {
  return [x / EARTH_KM, z / EARTH_KM, -y / EARTH_KM];
}
export function elapsedLabel(seconds: number) {
  const value = Math.max(0, Math.floor(seconds));
  return [Math.floor(value / 3600), Math.floor(value / 60) % 60, value % 60].map(part => String(part).padStart(2, '0')).join(':');
}
