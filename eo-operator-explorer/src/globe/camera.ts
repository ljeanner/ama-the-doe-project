import type { ObjRef } from '../store';
import { deg, rad } from '../sim/math';
import { SVALBARD } from '../../../scenarios/attica';

export interface LatLng {
  lat: number;
  lng: number;
}

export const PRESETS: Record<string, { lat: number; lng: number; altitude: number }> = {
  global: { lat: 25, lng: 12, altitude: 1.9 },
  europe: { lat: 42, lng: 14, altitude: 1.15 },
  north: { lat: SVALBARD.lat, lng: SVALBARD.lon, altitude: 1.0 },
  equator: { lat: -2.99, lng: 40.19, altitude: 1.2 },
};

const toVec = (p: LatLng): [number, number, number] => {
  const la = rad(p.lat);
  const lo = rad(p.lng);
  return [Math.cos(la) * Math.cos(lo), Math.cos(la) * Math.sin(lo), Math.sin(la)];
};

/** Camera target that frames all given points. */
export function frameTarget(points: LatLng[]): { lat: number; lng: number; altitude: number } | null {
  if (points.length === 0) return null;
  if (points.length === 1) return { ...points[0], altitude: 0.9 };
  const vs = points.map(toVec);
  const c = vs.reduce((a, v) => [a[0] + v[0], a[1] + v[1], a[2] + v[2]], [0, 0, 0]);
  const n = Math.hypot(c[0], c[1], c[2]);
  if (n < 1e-6) return PRESETS.global;
  const u = [c[0] / n, c[1] / n, c[2] / n];
  let spread = 0;
  for (const v of vs)
    spread = Math.max(spread, Math.acos(Math.min(1, u[0] * v[0] + u[1] * v[1] + u[2] * v[2])));
  const altitude = spread > 1.2 ? 3.2 : Math.min(3.2, Math.max(0.7, 0.5 + spread * 2.2));
  return { lat: deg(Math.asin(u[2])), lng: deg(Math.atan2(u[1], u[0])), altitude };
}

export const refKey = (r: ObjRef): string => `${r.kind}:${r.id}`;
