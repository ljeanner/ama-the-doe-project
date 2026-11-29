// Local planar approximation for small synthetic AOIs, not an operational geodesic.
export function polygonAreaKm2(ring: [number, number][]): number {
  const meanLat = ring.reduce((sum, point) => sum + point[1], 0) / ring.length * Math.PI / 180;
  const scaleY = 6371 * Math.PI / 180;
  const scaleX = scaleY * Math.cos(meanLat);
  const origin = ring[0];
  const points = ring.map(([lng, lat]) => [(lng - origin[0]) * scaleX, (lat - origin[1]) * scaleY]);
  return Math.abs(points.reduce((sum, point, index) => {
    const next = points[(index + 1) % points.length];
    return sum + point[0] * next[1] - next[0] * point[1];
  }, 0)) / 2;
}
