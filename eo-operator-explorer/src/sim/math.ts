export type Vec3 = [number, number, number];

export const rad = (d: number): number => (d * Math.PI) / 180;
export const deg = (r: number): number => (r * 180) / Math.PI;

export function wrapLng(lng: number): number {
  let l = ((((lng + 180) % 360) + 360) % 360) - 180;
  if (l === -180 && lng > 0) l = 180;
  return l;
}

export const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const norm = (a: Vec3): number => Math.sqrt(dot(a, a));
export const normalize = (a: Vec3): Vec3 => {
  const n = norm(a);
  return [a[0] / n, a[1] / n, a[2] / n];
};

export const R_EARTH_KM = 6371;

export function geoToEcef(latDeg: number, lngDeg: number, altKm = 0): Vec3 {
  const r = R_EARTH_KM + altKm;
  const la = rad(latDeg);
  const lo = rad(lngDeg);
  return [r * Math.cos(la) * Math.cos(lo), r * Math.cos(la) * Math.sin(lo), r * Math.sin(la)];
}

/** Central angle between two points on a sphere, in degrees (haversine). */
export function centralAngleDeg(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const p1 = rad(lat1);
  const p2 = rad(lat2);
  const dp = p2 - p1;
  const dl = rad(lng2 - lng1);
  const a = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  return deg(2 * Math.asin(Math.min(1, Math.sqrt(a))));
}

/** Great-circle distance in km. */
export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  return rad(centralAngleDeg(lat1, lng1, lat2, lng2)) * R_EARTH_KM;
}

export function formatHM(sec: number): string {
  const s = Math.floor(((sec % 86400) + 86400) % 86400);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/** "Day 1 · 11:42" style label for simulation seconds. */
export function formatSimTime(sec: number): string {
  const day = Math.floor(sec / 86400) + 1;
  return `Day ${day} · ${formatHM(sec)}`;
}
