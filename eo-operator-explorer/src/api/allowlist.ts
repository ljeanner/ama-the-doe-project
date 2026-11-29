// Single source of truth for what the same-origin proxy may forward to APIM.
export const ALLOWED_SOURCE =
  '^/api/meridian/(simulator/(health|stations|opportunities)|(orbitplanner|groundlink|geofactory|missioncontrol)/(health|records)|orbitplanner/simulate)$';

export const isAllowed = (path: string): boolean => new RegExp(ALLOWED_SOURCE).test(path);

// Retry-After is in seconds (or an HTTP date); keep waits short for a live demo.
export function retryDelayMs(header: string | null, now = Date.now()): number {
  const fallback = 2000;
  if (!header) return fallback;
  const secs = Number(header);
  const ms = Number.isFinite(secs) ? secs * 1000 : Date.parse(header) - now;
  return Number.isFinite(ms) && ms > 0 ? Math.min(ms, 5000) : fallback;
}
