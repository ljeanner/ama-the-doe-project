import * as THREE from 'three';
import type { LatLng } from './camera';
import { deg, rad } from '../sim/math';

/** A synthetic, unitless field for visual exploration, not meteorological data. */
export function illustrativeWind(lat: number, lng: number): { east: number; north: number } {
  const latitude = rad(lat);
  const longitude = rad(lng);
  return {
    east: 1.2 * Math.sin(3 * latitude) + 0.45 * Math.cos(2 * longitude + latitude),
    north: 0.55 * Math.sin(2 * longitude) * Math.cos(latitude),
  };
}

export function windTrace(lat: number, lng: number, count = 64): LatLng[] {
  const points: LatLng[] = [];
  for (let i = 0; i < count; i++) {
    points.push({ lat, lng });
    const vector = illustrativeWind(lat, lng);
    lat = Math.max(-85, Math.min(85, lat + vector.north * 0.65));
    lng = ((lng + (vector.east * 0.65) / Math.max(0.15, Math.cos(rad(lat))) + 540) % 360) - 180;
  }
  return points;
}

export function createWindLayer(
  at: (lat: number, lng: number, altitude: number) => THREE.Vector3,
  reducedMotion: boolean,
) {
  const count = 480;
  const tail = 7;
  const paths = Array.from({ length: count }, (_, i) =>
    windTrace(deg(Math.asin(1 - (2 * (i + 0.5)) / count)), ((i * 137.508) % 360) - 180).map((point) =>
      at(point.lat, point.lng, 0.022),
    ),
  );
  const position = new THREE.Float32BufferAttribute(new Float32Array(count * tail * 6), 3);
  const colors = new Float32Array(count * tail * 6);
  const tint = new THREE.Color(0xb0e6f2);
  for (let i = 0; i < count; i++) {
    for (let segment = 0; segment < tail; segment++) {
      const brightness = 0.15 + (0.85 * (segment + 1)) / tail;
      for (let vertex = 0; vertex < 2; vertex++) {
        const offset = ((i * tail + segment) * 2 + vertex) * 3;
        colors[offset] = tint.r * brightness;
        colors[offset + 1] = tint.g * brightness;
        colors[offset + 2] = tint.b * brightness;
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', position);
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  const material = new THREE.LineBasicMaterial({
    vertexColors: true,
    transparent: true,
    opacity: 0.8,
    depthWrite: false,
  });
  const object = new THREE.LineSegments(geometry, material);
  object.name = 'illustrative-wind';
  object.visible = false;
  object.frustumCulled = false;
  const point = new THREE.Vector3();
  let lastTime = NaN;
  const update = (time: number) => {
    const t = reducedMotion ? 0 : time;
    if (t === lastTime) return;
    lastTime = t;
    for (const [index, trace] of paths.entries()) {
      const head =
        (((t / 90 + index * 3.73) % (trace.length - tail - 1)) + trace.length - tail - 1) %
        (trace.length - tail - 1);
      const start = Math.floor(head);
      const fraction = head - start;
      for (let segment = 0; segment < tail; segment++) {
        for (let vertex = 0; vertex < 2; vertex++) {
          const i = start + segment + vertex;
          point.copy(trace[i]).lerp(trace[i + 1], fraction);
          position.setXYZ((index * tail + segment) * 2 + vertex, point.x, point.y, point.z);
        }
      }
    }
    position.needsUpdate = true;
  };
  update(0);
  return {
    object,
    update,
    destroy() {
      object.removeFromParent();
      geometry.dispose();
      material.dispose();
    },
  };
}
