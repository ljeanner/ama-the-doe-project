import { deg, rad, wrapLng, R_EARTH_KM, type Vec3 } from './math';
import { attica, createOrbit } from '../../../scenarios/attica';

export { R_EARTH_KM };
export const MU = 398600.4418; // km^3/s^2
export const OMEGA_EARTH = 7.2921159e-5; // rad/s

export type Sensor = 'radar' | 'optical';

export interface Satellite {
  id: string;
  sensor: Sensor;
  plane: number;
  altitudeKm: number;
  inclinationDeg: number;
  raanDeg: number;
  meanAnomalyDeg: number;
}

export interface ConstellationParams {
  planes: number;
  satsPerPlane: number;
  altitudeKm: number;
  inclinationDeg: number;
  raanSpacingDeg: number;
  inPlaneSpacingDeg: number;
  interPlanePhaseDeg: number;
  sensorPattern: Sensor[];
  namePrefix: Record<Sensor, string>;
}

export function generateConstellation(p: ConstellationParams): Satellite[] {
  const sats: Satellite[] = [];
  const counters: Record<Sensor, number> = { radar: 0, optical: 0 };
  for (let plane = 0; plane < p.planes; plane++) {
    for (let slot = 0; slot < p.satsPerPlane; slot++) {
      const sensor = p.sensorPattern[(slot + plane) % p.sensorPattern.length];
      counters[sensor] += 1;
      sats.push({
        id: `${p.namePrefix[sensor]}-${String(counters[sensor]).padStart(2, '0')}`,
        sensor,
        plane,
        altitudeKm: p.altitudeKm,
        inclinationDeg: p.inclinationDeg,
        raanDeg: plane * p.raanSpacingDeg,
        meanAnomalyDeg: slot * p.inPlaneSpacingDeg + plane * p.interPlanePhaseDeg,
      });
    }
  }
  return sats.map((sat) => {
    const reference = [attica.first, attica.retry].find((item) => item.satelliteId === sat.id);
    if (!reference) return sat;
    const midnight = Date.parse(`${attica.start.slice(0, 10)}T00:00:00.000Z`);
    const orbit = createOrbit((Date.parse(reference.acquisitionAt) - midnight) / 1000);
    return {
      ...sat,
      altitudeKm: orbit.radius - R_EARTH_KM,
      inclinationDeg: deg(orbit.inclination),
      raanDeg: deg(orbit.raan),
      meanAnomalyDeg: deg(orbit.argument),
    };
  });
}

export function orbitalPeriodSec(altitudeKm: number): number {
  const a = R_EARTH_KM + altitudeKm;
  return 2 * Math.PI * Math.sqrt(a ** 3 / MU);
}

export interface SatState {
  lat: number;
  lng: number;
  altRatio: number;
  ecef: Vec3;
  eci: Vec3;
}

export function propagate(sat: Satellite, tSec: number, theta0 = 0): SatState {
  const a = R_EARTH_KM + sat.altitudeKm;
  const n = Math.sqrt(MU / a ** 3);
  const u = rad(sat.meanAnomalyDeg) + n * tSec;
  const i = rad(sat.inclinationDeg);
  const O = rad(sat.raanDeg);
  const x = a * (Math.cos(O) * Math.cos(u) - Math.sin(O) * Math.sin(u) * Math.cos(i));
  const y = a * (Math.sin(O) * Math.cos(u) + Math.cos(O) * Math.sin(u) * Math.cos(i));
  const z = a * (Math.sin(u) * Math.sin(i));
  const th = theta0 + OMEGA_EARTH * tSec;
  const xe = Math.cos(th) * x + Math.sin(th) * y;
  const ye = -Math.sin(th) * x + Math.cos(th) * y;
  return {
    lat: deg(Math.asin(z / a)),
    lng: wrapLng(deg(Math.atan2(ye, xe))),
    altRatio: sat.altitudeKm / R_EARTH_KM,
    ecef: [xe, ye, z],
    eci: [x, y, z],
  };
}

/** Inertial orbit ring points (ECI, km) for one plane. */
export function orbitRingEci(sat: Satellite, points = 180): Vec3[] {
  const a = R_EARTH_KM + sat.altitudeKm;
  const i = rad(sat.inclinationDeg);
  const O = rad(sat.raanDeg);
  const out: Vec3[] = [];
  for (let k = 0; k <= points; k++) {
    const u = (2 * Math.PI * k) / points;
    out.push([
      a * (Math.cos(O) * Math.cos(u) - Math.sin(O) * Math.sin(u) * Math.cos(i)),
      a * (Math.sin(O) * Math.cos(u) + Math.cos(O) * Math.sin(u) * Math.cos(i)),
      a * (Math.sin(u) * Math.sin(i)),
    ]);
  }
  return out;
}

/** Ground track of one satellite over the next full orbit. */
export function groundTrack(sat: Satellite, fromSec: number, stepSec = 30): { lat: number; lng: number }[] {
  const period = orbitalPeriodSec(sat.altitudeKm);
  const pts: { lat: number; lng: number }[] = [];
  for (let t = 0; t <= period; t += stepSec) {
    const s = propagate(sat, fromSec + t);
    pts.push({ lat: s.lat, lng: s.lng });
  }
  return pts;
}
