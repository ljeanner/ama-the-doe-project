import type { Access } from './visibility';
import { propagate, type Satellite } from './orbits';
import { formatHM } from './math';
import type { PlanEntry } from './dailyPlan';

export interface MissedPass {
  id: string;
  requestId: string;
  satId: string;
  sensor: 'radar' | 'optical';
  timeSec: number;
  startSec: number;
  endSec: number;
  distKm: number;
  lat: number;
  lng: number;
  message: string;
}

/**
 * Accesses of an urgent request, inside its needed-within window, that were not in the active plan.
 * `accesses` already excludes optical satellites blocked by cloud.
 */
export function findMissedPasses(
  req: { id: string; receivedAtSec: number; neededWithinHours: number },
  accesses: Access[],
  sats: Satellite[],
  plan: PlanEntry[],
): MissedPass[] {
  const from = req.receivedAtSec;
  const to = from + req.neededWithinHours * 3600;
  const bySat = new Map(sats.map((s) => [s.id, s]));
  const out: MissedPass[] = [];
  for (const a of accesses) {
    if (a.closestSec < from || a.closestSec > to) continue;
    const planned = plan.some(
      (p) => p.requestId === req.id && p.satId === a.satId && Math.abs(p.acquisitionSec - a.closestSec) < 60,
    );
    if (planned) continue;
    const sat = bySat.get(a.satId);
    if (!sat) continue;
    const pos = propagate(sat, a.closestSec);
    out.push({
      id: `mp-${req.id}-${a.satId}-${Math.round(a.closestSec)}`,
      requestId: req.id,
      satId: a.satId,
      sensor: sat.sensor,
      timeSec: a.closestSec,
      startSec: a.start,
      endSec: a.end,
      distKm: a.minDistKm,
      lat: pos.lat,
      lng: pos.lng,
      message: `${a.satId} flew within ${Math.round(a.minDistKm)} km of the target at ${formatHM(a.closestSec)} — not tasked (plan frozen)`,
    });
  }
  return out.sort((x, y) => x.timeSec - y.timeSec);
}
