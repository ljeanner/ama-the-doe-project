import { propagate, R_EARTH_KM, type Satellite } from './orbits';
import { centralAngleDeg, deg, dot, geoToEcef, norm, normalize, rad, sub, type Vec3 } from './math';

export interface Site {
  id: string;
  lat: number;
  lng: number;
  elevationMaskDeg?: number;
}

export interface Pass {
  satId: string;
  stationId: string;
  start: number;
  end: number;
  maxElevDeg: number;
}

export interface Access {
  satId: string;
  aoiId: string;
  start: number;
  end: number;
  closestSec: number;
  minDistKm: number;
}

export interface CloudCell {
  id: string;
  lat: number;
  lng: number;
  radiusKm: number;
  driftDegPerHour?: [number, number];
}

export function elevationDeg(st: { lat: number; lng: number }, satEcef: Vec3): number {
  const s = geoToEcef(st.lat, st.lng, 0);
  const d = sub(satEcef, s);
  return deg(Math.asin(dot(d, normalize(s)) / norm(d)));
}

/** Ground radius (central angle, deg) of the visibility cone for an elevation mask. */
export function footprintCentralAngleDeg(hKm: number, maskDeg: number): number {
  const e = rad(maskDeg);
  return deg(Math.acos((R_EARTH_KM * Math.cos(e)) / (R_EARTH_KM + hKm)) - e);
}

export function footprintRadiusKm(hKm: number, maskDeg: number): number {
  return rad(footprintCentralAngleDeg(hKm, maskDeg)) * R_EARTH_KM;
}

export function findPasses(
  sat: Satellite,
  station: Site,
  fromSec: number,
  horizonSec: number,
  stepSec = 30,
): Pass[] {
  const mask = station.elevationMaskDeg ?? 10;
  const el = (t: number) => elevationDeg(station, propagate(sat, t).ecef);
  const refine = (lo: number, hi: number): number => {
    // lo is on one side of the mask crossing, hi on the other
    const loAbove = el(lo) >= mask;
    for (let k = 0; k < 6; k++) {
      const mid = (lo + hi) / 2;
      if (el(mid) >= mask === loAbove) lo = mid;
      else hi = mid;
    }
    return (lo + hi) / 2;
  };
  const passes: Pass[] = [];
  let prevT = fromSec;
  let prevAbove = el(prevT) >= mask;
  let start = prevAbove ? fromSec : 0;
  let maxEl = prevAbove ? el(prevT) : -90;
  for (let t = fromSec + stepSec; t <= fromSec + horizonSec; t += stepSec) {
    const e = el(t);
    const above = e >= mask;
    if (above && !prevAbove) {
      start = refine(prevT, t);
      maxEl = e;
    } else if (above) {
      maxEl = Math.max(maxEl, e);
    } else if (!above && prevAbove) {
      const end = refine(prevT, t);
      passes.push({ satId: sat.id, stationId: station.id, start, end, maxElevDeg: maxEl });
    }
    prevT = t;
    prevAbove = above;
  }
  return passes;
}

export function isClouded(lat: number, lng: number, cells: CloudCell[], tSec: number): boolean {
  const h = tSec / 3600;
  return cells.some((c) => {
    const [dLat, dLng] = c.driftDegPerHour ?? [0, 0];
    const d = centralAngleDeg(lat, lng, c.lat + dLat * h, c.lng + dLng * h);
    return rad(d) * R_EARTH_KM <= c.radiusKm;
  });
}

export interface AccessOptions {
  maxAccessKm: number;
  stepSec?: number;
  /** Optical-only: returns true when the AOI is blocked at that time. */
  blocked?: (tSec: number) => boolean;
}

export function findAccesses(
  sat: Satellite,
  aoi: { id: string; lat: number; lng: number },
  fromSec: number,
  horizonSec: number,
  opts: AccessOptions,
): Access[] {
  const step = opts.stepSec ?? 15;
  const dist = (t: number) => {
    const s = propagate(sat, t);
    return rad(centralAngleDeg(s.lat, s.lng, aoi.lat, aoi.lng)) * R_EARTH_KM;
  };
  const out: Access[] = [];
  let inside = false;
  let start = 0;
  let best = Infinity;
  let bestT = 0;
  const close = (end: number) => {
    if (!(opts.blocked && opts.blocked(bestT))) {
      out.push({ satId: sat.id, aoiId: aoi.id, start, end, closestSec: bestT, minDistKm: best });
    }
  };
  for (let t = fromSec; t <= fromSec + horizonSec; t += step) {
    const d = dist(t);
    if (d <= opts.maxAccessKm) {
      if (!inside) {
        inside = true;
        start = t;
        best = Infinity;
      }
      if (d < best) {
        best = d;
        bestT = t;
      }
    } else if (inside) {
      inside = false;
      close(t);
    }
  }
  if (inside) close(fromSec + horizonSec);
  return out;
}
