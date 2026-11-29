import * as THREE from 'three';
import type { Sensor } from '../sim/orbits';

export interface SatelliteVisual {
  object: THREE.Group;
  materials: THREE.Material[];
  indicator: THREE.MeshBasicMaterial;
}

/** Reuse geometry/textures, but give each spacecraft its own dimmable materials. */
export function createSatelliteModels() {
  const geometries = new Map<string, THREE.BufferGeometry>();
  const materials: THREE.Material[] = [];
  const geometry = (key: string, create: () => THREE.BufferGeometry) => {
    let result = geometries.get(key);
    if (!result) {
      result = create();
      geometries.set(key, result);
    }
    return result;
  };
  const width = 128;
  const height = 64;
  const pixels = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const offset = (y * width + x) * 4;
      const seam = x % 16 < 1 || y % 16 < 1;
      const trace = x % 4 === 0;
      pixels[offset] = seam ? 105 : trace ? 45 : 12;
      pixels[offset + 1] = seam ? 124 : trace ? 77 : 35;
      pixels[offset + 2] = seam ? 139 : trace ? 123 : 79;
      pixels[offset + 3] = 255;
    }
  }
  const solar = new THREE.DataTexture(pixels, width, height);
  solar.colorSpace = THREE.SRGBColorSpace;
  solar.magFilter = THREE.LinearFilter;
  solar.minFilter = THREE.LinearMipmapLinearFilter;
  solar.generateMipmaps = true;
  solar.needsUpdate = true;
  const blanketPixels = new Uint8Array(64 * 64 * 4);
  for (let y = 0; y < 64; y++) {
    for (let x = 0; x < 64; x++) {
      const crease = Math.abs(Math.sin(x * 0.37 + Math.sin(y * 0.21) * 2.4));
      const fold = Math.abs(Math.sin(y * 0.31 + Math.sin(x * 0.16)));
      const value = Math.round(40 + crease * 145 + fold * 60);
      blanketPixels.set([value, value, value, 255], (y * 64 + x) * 4);
    }
  }
  const blanket = new THREE.DataTexture(blanketPixels, 64, 64);
  blanket.magFilter = THREE.LinearFilter;
  blanket.needsUpdate = true;

  const create = (sensor: Sensor): SatelliteVisual => {
    const object = new THREE.Group();
    object.name = `${sensor}-spacecraft`;
    const own: THREE.Material[] = [];
    const surface = (parameters: THREE.MeshStandardMaterialParameters) => {
      const material = new THREE.MeshStandardMaterial({ transparent: true, ...parameters });
      materials.push(material);
      own.push(material);
      return material;
    };
    const aluminium = surface({ color: 0xc3cbd3, metalness: 0.65, roughness: 0.34 });
    const foil = surface({
      color: 0xc6a25b,
      metalness: 0.6,
      roughness: 0.55,
      bumpMap: blanket,
      bumpScale: 0.035,
    });
    const dark = surface({ color: 0x18202b, metalness: 0.35, roughness: 0.5 });
    const cells = surface({ map: solar, metalness: 0.35, roughness: 0.27 });
    const glass = surface({ color: 0x163c68, metalness: 0.55, roughness: 0.12 });
    const indicator = new THREE.MeshBasicMaterial({
      color: sensor === 'radar' ? 0xd09a62 : 0xf1ead9,
      transparent: true,
    });
    materials.push(indicator);
    own.push(indicator);
    const add = (
      name: string,
      shape: THREE.BufferGeometry,
      material: THREE.Material,
      x = 0,
      y = 0,
      z = 0,
    ) => {
      const mesh = new THREE.Mesh(shape, material);
      mesh.name = name;
      mesh.position.set(x, y, z);
      object.add(mesh);
      return mesh;
    };
    add(
      'thermal-blanket-bus',
      geometry('bus', () => new THREE.BoxGeometry(1.15, 1.5, 1.25)),
      foil,
    );
    const deck = geometry('deck', () => new THREE.BoxGeometry(1.24, 0.16, 1.34));
    add('upper-deck', deck, aluminium, 0, 0.76);
    add('lower-deck', deck, aluminium, 0, -0.76);
    const arm = geometry('arm', () => new THREE.BoxGeometry(0.65, 0.1, 0.12));
    const frame = geometry('solar-frame', () => new THREE.BoxGeometry(2.5, 0.09, 1.65));
    const panel = geometry('solar-cells', () => new THREE.PlaneGeometry(2.4, 1.55));
    for (const sign of [-1, 1]) {
      add('solar-hinge', arm, aluminium, sign * 0.88);
      add('solar-array-frame', frame, aluminium, sign * 2.45);
      const face = add('solar-cell-array', panel, cells, sign * 2.45, 0.052);
      face.rotation.x = -Math.PI / 2;
    }
    const dish = add(
      'communications-dish',
      geometry('dish', () => new THREE.ConeGeometry(0.36, 0.18, 20, 1, true)),
      aluminium,
      0.18,
      1.02,
      -0.2,
    );
    dish.rotation.z = -0.35;
    add(
      'antenna-feed',
      geometry('feed', () => new THREE.CylinderGeometry(0.025, 0.025, 0.42, 6)),
      dark,
      0.18,
      1.12,
      -0.2,
    );
    add(
      'sensor-indicator',
      geometry('indicator', () => new THREE.SphereGeometry(0.08, 8, 6)),
      indicator,
      0.6,
      0.45,
      0.62,
    );
    if (sensor === 'optical') {
      add(
        'telescope-baffle',
        geometry('telescope', () => new THREE.CylinderGeometry(0.36, 0.44, 0.7, 20)),
        dark,
        0,
        -1.13,
      );
      const lens = add(
        'optical-lens',
        geometry('lens', () => new THREE.CircleGeometry(0.34, 24)),
        glass,
        0,
        -1.49,
      );
      lens.rotation.x = Math.PI / 2;
      const rim = add(
        'telescope-rim',
        geometry('lens-rim', () => new THREE.TorusGeometry(0.37, 0.045, 6, 24)),
        aluminium,
        0,
        -1.49,
      );
      rim.rotation.x = Math.PI / 2;
    } else {
      add(
        'radar-boom',
        geometry('radar-boom', () => new THREE.BoxGeometry(0.14, 0.14, 1.4)),
        aluminium,
        0,
        -0.5,
        1.1,
      );
      const antenna = add(
        'sar-antenna',
        geometry('sar-panel', () => new THREE.BoxGeometry(1.45, 0.1, 2.9)),
        surface({ color: 0xb5a168, metalness: 0.6, roughness: 0.5 }),
        0,
        -0.72,
        2.08,
      );
      antenna.rotation.x = -0.26;
      for (const z of [1.1, 1.6, 2.1, 2.6, 3.1]) {
        const rib = add(
          'radar-array-rib',
          geometry('sar-rib', () => new THREE.BoxGeometry(1.44, 0.025, 0.025)),
          dark,
          0,
          -0.78 + (z - 2.08) * 0.26,
          z,
        );
        rib.rotation.x = -0.26;
      }
    }
    return { object, materials: own, indicator };
  };
  return {
    create,
    destroy() {
      for (const item of geometries.values()) item.dispose();
      for (const material of materials) material.dispose();
      solar.dispose();
      blanket.dispose();
    },
  };
}

const radial = new THREE.Vector3();
const alongTrack = new THREE.Vector3();
const acrossTrack = new THREE.Vector3();
const frame = new THREE.Matrix4();

/** Local -Y faces Earth, +Z follows the orbital tangent; there is no decorative spin. */
export function orientSatellite(object: THREE.Object3D, position: THREE.Vector3, next: THREE.Vector3) {
  radial.copy(position).normalize();
  alongTrack.copy(next).sub(position);
  alongTrack.addScaledVector(radial, -alongTrack.dot(radial)).normalize();
  acrossTrack.crossVectors(radial, alongTrack).normalize();
  alongTrack.crossVectors(acrossTrack, radial).normalize();
  frame.makeBasis(acrossTrack, radial, alongTrack);
  object.quaternion.setFromRotationMatrix(frame);
}
