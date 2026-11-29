import type { Access, Pass } from './visibility';

export interface PlanConfig {
  cutoffSec: number; // time of day of the planning cut-off
  planReadySec: number; // time of day the plan is finished
  acquisitionWindowSec: number; // how long a plan stays valid after upload
  dataRateGBps: number;
  urgentImageGB: number;
  standardImageGB: number;
  standardIntervalSec: number;
  backlogStartSec: number; // background acquisitions are generated from here
  minConflictSec: number;
}

export const DEFAULT_PLAN_CONFIG: PlanConfig = {
  cutoffSec: 16 * 3600,
  planReadySec: 20 * 3600,
  acquisitionWindowSec: 24 * 3600,
  dataRateGBps: 0.05,
  urgentImageGB: 6,
  standardImageGB: 4,
  standardIntervalSec: 1500,
  backlogStartSec: -3 * 3600,
  minConflictSec: 120,
};

export interface PlanRequest {
  id: string;
  urgency: 'urgent' | 'standard';
  receivedAtSec: number;
}

export interface PlanEntry {
  requestId: string;
  satId: string;
  cutoffSec: number;
  readySec: number;
  uploadSec: number;
  acquisitionSec: number;
}

export interface Acquisition {
  id: string;
  satId: string;
  requestId?: string;
  urgent: boolean;
  timeSec: number;
  sizeGB: number;
}

export interface DownlinkSlice {
  itemId: string;
  urgent: boolean;
  start: number;
  end: number;
}

export interface DownlinkSegment {
  satId: string;
  stationId: string;
  antenna: number;
  start: number;
  end: number;
  slices: DownlinkSlice[];
}

export interface DownlinkResult {
  segments: DownlinkSegment[];
  /** itemId -> first/last time the item was on the downlink */
  done: Map<string, { start: number; end: number }>;
  items: Acquisition[];
}

/** The first cut-off at or after the time a request is received. */
export function cutoffFor(receivedSec: number, cfg: PlanConfig = DEFAULT_PLAN_CONFIG): number {
  const day = Math.floor(receivedSec / 86400);
  let c = day * 86400 + cfg.cutoffSec;
  if (receivedSec > c) c += 86400;
  return c;
}

/** A plan reaches a satellite during its first station pass after the plan is ready. */
export function uploadTimeFor(satId: string, readySec: number, passes: Pass[]): number | null {
  let best: number | null = null;
  for (const p of passes) {
    if (p.satId !== satId || p.end <= readySec) continue;
    const t = Math.max(p.start, readySec);
    if (best === null || t < best) best = t;
  }
  return best;
}

export function buildPlan(
  requests: PlanRequest[],
  accessesByRequest: Record<string, Access[]>,
  passes: Pass[],
  cfg: PlanConfig = DEFAULT_PLAN_CONFIG,
): PlanEntry[] {
  const entries: PlanEntry[] = [];
  const ordered = [...requests].sort((a, b) => a.receivedAtSec - b.receivedAtSec || a.id.localeCompare(b.id));
  const uploadCache = new Map<string, number | null>();
  for (const r of ordered) {
    const cutoff = cutoffFor(r.receivedAtSec, cfg);
    const ready = cutoff - cfg.cutoffSec + cfg.planReadySec;
    const candidates = (accessesByRequest[r.id] ?? [])
      .map((a) => {
        const key = `${a.satId}@${ready}`;
        if (!uploadCache.has(key)) uploadCache.set(key, uploadTimeFor(a.satId, ready, passes));
        return { a, upload: uploadCache.get(key) ?? null };
      })
      .filter(
        (c): c is { a: Access; upload: number } =>
          c.upload !== null &&
          c.a.end > c.upload &&
          c.a.closestSec >= c.upload &&
          c.a.closestSec <= c.upload + cfg.acquisitionWindowSec,
      )
      .sort((x, y) => x.a.closestSec - y.a.closestSec);
    for (const c of candidates) {
      const clash = entries.some(
        (e) => e.satId === c.a.satId && Math.abs(e.acquisitionSec - c.a.closestSec) < cfg.minConflictSec,
      );
      if (clash) continue;
      entries.push({
        requestId: r.id,
        satId: c.a.satId,
        cutoffSec: cutoff,
        readySec: ready,
        uploadSec: c.upload,
        acquisitionSec: c.a.closestSec,
      });
      break;
    }
  }
  return entries;
}

/** Standard (low-value) background acquisitions that already fill every satellite's recorder. */
export function backgroundAcquisitions(
  satIds: string[],
  untilSec: number,
  cfg: PlanConfig = DEFAULT_PLAN_CONFIG,
): Acquisition[] {
  const out: Acquisition[] = [];
  satIds.forEach((satId, idx) => {
    const offset = (idx * 97) % cfg.standardIntervalSec;
    for (let t = cfg.backlogStartSec + offset; t <= untilSec; t += cfg.standardIntervalSec) {
      out.push({
        id: `bg-${satId}-${Math.round(t)}`,
        satId,
        urgent: false,
        timeSec: t,
        sizeGB: cfg.standardImageGB,
      });
    }
  });
  return out;
}

/**
 * Fixed downlink schedule: each station antenna serves passes in order of start time;
 * each satellite sends its buffer FIFO (oldest acquisition first), whatever its value.
 */
export function scheduleDownlink(
  passes: Pass[],
  antennasByStation: Record<string, number>,
  items: Acquisition[],
  satOrder: string[],
  cfg: PlanConfig = DEFAULT_PLAN_CONFIG,
  reservations: { satId: string; stationId: string; antenna: number; start: number; end: number }[] = [],
): DownlinkResult {
  const order = new Map(satOrder.map((s, i) => [s, i]));
  const queues = new Map<string, { item: Acquisition; remaining: number }[]>();
  [...items]
    .sort((a, b) => a.timeSec - b.timeSec || a.id.localeCompare(b.id))
    .forEach((item) => {
      const q = queues.get(item.satId) ?? [];
      q.push({ item, remaining: item.sizeGB });
      queues.set(item.satId, q);
    });
  const antennaFree = new Map<string, number[]>();
  for (const [st, n] of Object.entries(antennasByStation)) antennaFree.set(st, new Array(n).fill(-Infinity));
  const satBusy = new Map<string, number>();
  const sorted = [...passes].sort(
    (a, b) => a.start - b.start || (order.get(a.satId) ?? 0) - (order.get(b.satId) ?? 0),
  );
  const segments: DownlinkSegment[] = [];
  const done = new Map<string, { start: number; end: number }>();
  for (const p of sorted) {
    const free = antennaFree.get(p.stationId);
    if (!free) continue;
    const available = free.map((until, antenna) => {
      let start = Math.max(p.start, until, satBusy.get(p.satId) ?? -Infinity);
      for (const booking of [...reservations].sort((a, b) => a.start - b.start)) {
        if (
          (booking.satId === p.satId || (booking.stationId === p.stationId && booking.antenna === antenna)) &&
          start < booking.end &&
          p.end > booking.start
        )
          start = Math.max(start, booking.end);
      }
      return start;
    });
    let ant = 0;
    for (let i = 1; i < available.length; i++) if (available[i] < available[ant]) ant = i;
    const start = available[ant];
    if (start >= p.end - 20) continue;
    const q = queues.get(p.satId) ?? [];
    let cur = start;
    const slices: DownlinkSlice[] = [];
    while (q.length > 0 && cur < p.end) {
      const head = q[0];
      if (head.item.timeSec >= p.end) break;
      cur = Math.max(cur, head.item.timeSec);
      const need = head.remaining / cfg.dataRateGBps;
      const sliceEnd = Math.min(p.end, cur + need);
      if (sliceEnd <= cur) break;
      slices.push({ itemId: head.item.id, urgent: head.item.urgent, start: cur, end: sliceEnd });
      const prev = done.get(head.item.id);
      done.set(head.item.id, { start: prev?.start ?? cur, end: sliceEnd });
      head.remaining -= (sliceEnd - cur) * cfg.dataRateGBps;
      cur = sliceEnd;
      if (head.remaining <= 1e-9) q.shift();
    }
    const end = slices.length ? cur : start;
    antennaFree.get(p.stationId)![ant] = p.end;
    satBusy.set(p.satId, p.end);
    if (slices.length)
      segments.push({ satId: p.satId, stationId: p.stationId, antenna: ant, start, end, slices });
  }
  // unfinished items get no 'done' end
  for (const q of queues.values()) for (const e of q) if (e.remaining > 1e-9) done.delete(e.item.id);
  return { segments, done, items };
}

export interface DownlinkMetrics {
  standardShareWhileUrgentWaiting: number;
  avgUrgentAgeOnBoardSec: number;
}

export function downlinkMetrics(res: DownlinkResult): DownlinkMetrics {
  const urgent = res.items.filter((i) => i.urgent);
  let waitingTime = 0;
  let stdTime = 0;
  let ageSum = 0;
  let ageN = 0;
  for (const u of urgent) {
    const d = res.done.get(u.id);
    if (!d) continue;
    ageSum += d.end - u.timeSec;
    ageN++;
  }
  for (const seg of res.segments) {
    const waits = urgent.filter((u) => u.satId === seg.satId);
    for (const s of seg.slices) {
      const urgentWaiting = waits.some((u) => {
        const d = res.done.get(u.id);
        return u.timeSec <= s.start && (!d || d.end > s.start);
      });
      if (urgentWaiting) {
        waitingTime += s.end - s.start;
        if (!s.urgent) stdTime += s.end - s.start;
      }
    }
  }
  return {
    standardShareWhileUrgentWaiting: waitingTime ? stdTime / waitingTime : 0,
    avgUrgentAgeOnBoardSec: ageN ? ageSum / ageN : 0,
  };
}
