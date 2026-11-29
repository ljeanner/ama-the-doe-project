import * as THREE from 'three';

export function createStarField() {
  const object = new THREE.Group();
  object.name = 'distant-stars';
  const halo = new Uint8Array(16 * 16 * 4);
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      const falloff = Math.max(0, 1 - Math.hypot((x - 7.5) / 8, (y - 7.5) / 8));
      const value = Math.round(255 * falloff * falloff);
      halo.set([value, value, value, 255], (y * 16 + x) * 4);
    }
  }
  const disc = new THREE.DataTexture(halo, 16, 16);
  disc.needsUpdate = true;
  const layers: THREE.Points<THREE.BufferGeometry, THREE.PointsMaterial>[] = [];
  for (const [count, size, opacity] of [
    [6600, 1.35, 0.8],
    [520, 2.1, 0.95],
  ]) {
    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    const color = new THREE.Color();
    for (let i = 0; i < count; i++) {
      const y = 1 - (2 * (i + 0.5)) / count;
      const angle = i * Math.PI * (3 - Math.sqrt(5)) + size;
      const radius = Math.sqrt(1 - y * y);
      positions.set([1800 * radius * Math.cos(angle), 1800 * y, 1800 * radius * Math.sin(angle)], i * 3);
      color.set(i % 11 === 0 ? 0xf3ddbf : i % 5 === 0 ? 0xc3d7ff : 0xe0e6ef);
      color.multiplyScalar(0.35 + ((i * 73) % 101) / 155);
      colors.set([color.r, color.g, color.b], i * 3);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const material = new THREE.PointsMaterial({
      size,
      sizeAttenuation: false,
      vertexColors: true,
      transparent: true,
      opacity,
      alphaMap: disc,
      depthWrite: false,
      toneMapped: false,
    });
    const points = new THREE.Points(geometry, material);
    points.frustumCulled = false;
    object.add(points);
    layers.push(points);
  }
  return {
    object,
    // Keep an infinitely distant backdrop: zooming must not move stars like nearby dust.
    update(cameraPosition: THREE.Vector3) {
      object.position.copy(cameraPosition);
    },
    destroy() {
      object.removeFromParent();
      for (const layer of layers) {
        layer.geometry.dispose();
        layer.material.dispose();
      }
      disc.dispose();
    },
  };
}
