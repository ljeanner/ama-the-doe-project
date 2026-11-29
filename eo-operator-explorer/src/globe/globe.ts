import Globe from 'globe.gl';
import * as THREE from 'three';
import constellationData from '../../../scenarios/constellation.json';
import type { Filters, ObjRef, SatFilter } from '../store';
import { propagate, orbitRingEci, groundTrack, OMEGA_EARTH, R_EARTH_KM, type Satellite } from '../sim/orbits';
import { activeBeams, urgentWaiting, SIM_WRAP_SEC, type World } from '../sim/world';
import { footprintCentralAngleDeg, isClouded } from '../sim/visibility';
import { deg, rad } from '../sim/math';
import { frameTarget, PRESETS, refKey, type LatLng } from './camera';
import { expandRefs } from '../content';
import { createWindLayer } from './wind';
import { createSatelliteModels, orientSatellite, type SatelliteVisual } from './satelliteModel';
import { createStarField } from './stars';

const COL = {
  radar: 0xd09a62,
  optical: 0xf1ead9,
  station: 0xa9c0a0,
  hq: 0xf1d58a,
  urgent: 0xe58b6a,
  teal: 0x4fb3a5,
  grey: 0x8b8a84,
  emergency: 0xdc8a5c,
  agriculture: 0xb9c58a,
  defence: 0xb4b0cf,
};

export interface Overlay {
  uplink?: { satId: string; stationId: string } | null;
  imaging?: { satId: string; requestId: string } | null;
}

export interface FireZone {
  lat: number;
  lng: number;
  radiusKm: number;
  /** synthetic cloud cover over the zone, 0–1 */
  cloudPct?: number;
  shots: { id: string; lat: number; lng: number; sizeKm: number }[];
}

/** One candidate satellite pass over a target (sensor reach, footprint and approach). */
export interface CandidateSpec {
  satId: string;
  lat: number;
  lng: number;
  swathKm: number;
  startSec: number;
  endSec: number;
  atSec: number;
}

export interface GlobeOptions {
  assetBaseUrl?: string;
  maxPixelRatio?: number;
  frameRateLimit?: number;
  selectedSatelliteLabel?: boolean;
  onFirePick?: () => void;
  onPick: (ref: ObjRef | null) => void;
  onHover: (ref: ObjRef | null, ev: PointerEvent | null) => void;
  reducedMotion: boolean;
}

export interface GlobeApi {
  update(tSec: number, dtReal: number): void;
  applyFilters(f: Filters): void;
  applySatFilter(f: SatFilter): void;
  applyHighlight(refs: ObjRef[] | null): void;
  setSelected(ref: ObjRef | null): void;
  flyTo(refs: ObjRef[]): void;
  flyToPoint(p: { lat: number; lng: number; altitude: number }): void;
  /** Each frame, point the camera at fn()'s result (null stops following). */
  follow(fn: (() => { lat: number; lng: number; altitude: number } | null) | null): void;
  /** Draw a satellite→station link while sim time is within [start, end]. */
  setLink(l: { satId: string; stationId: string; start: number; end: number } | null): void;
  preset(name: keyof typeof PRESETS): void;
  zoom(factor: number): void;
  rotate(dLng: number, dLat: number): void;
  setAutoRotate(on: boolean): boolean;
  setOverlay(o: Overlay | null): void;
  setFire(f: FireZone | null): void;
  /** Candidate passes: footprints, approach cone and track for the selected one. */
  setCandidates(list: CandidateSpec[] | null, selectedSatId?: string | null): void;
  setEligible(ids: string[] | null): void;
  resize(): void;
  posOf(ref: ObjRef): LatLng | null;
  destroy(): void;
}

export function webglAvailable(): boolean {
  try {
    const c = document.createElement('canvas');
    return !!(c.getContext('webgl2') || c.getContext('webgl'));
  } catch {
    return false;
  }
}

function glowTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.25, 'rgba(255,255,255,0.55)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

function bangTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  g.fillStyle = '#e879f9';
  g.beginPath();
  g.arc(32, 32, 28, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = '#050b1a';
  g.font = 'bold 40px sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText('!', 32, 36);
  return new THREE.CanvasTexture(c);
}

interface Entity {
  ref: ObjRef;
  mats: { m: THREE.Material & { opacity: number }; base: number }[];
  label?: HTMLElement;
  group: THREE.Object3D;
}

export function createGlobe(host: HTMLElement, world: World, opts: GlobeOptions): GlobeApi {
  const base = opts.assetBaseUrl ?? import.meta.env.BASE_URL;
  const tex = (n: string) => `${base}textures/${n}`;
  const labels: { el: HTMLElement; ref: ObjRef; filter: 'labels' | 'requests' }[] = [];

  const makeLabel = (ref: ObjRef, text: string, cls: string, filter: 'labels' | 'requests') => {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = `globe-label ${cls}`;
    el.textContent = text;
    el.setAttribute('aria-label', text);
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      opts.onPick(ref);
    });
    el.addEventListener('pointerenter', (e) => opts.onHover(ref, e as PointerEvent));
    el.addEventListener('pointerleave', () => opts.onHover(null, null));
    labels.push({ el, ref, filter });
    return el;
  };

  const labelData: { lat: number; lng: number; el: HTMLElement }[] = [
    {
      lat: world.hq.lat,
      lng: world.hq.lng,
      el: makeLabel({ kind: 'hq', id: world.hq.id }, 'HQ Rome', 'hq', 'labels'),
    },
    ...world.stations.map((s) => ({
      lat: s.lat,
      lng: s.lng,
      el: makeLabel({ kind: 'station', id: s.id }, s.name.replace(/\s*\(.*\)/, ''), 'station', 'labels'),
    })),
  ];

  const globe = new Globe(host, {
    rendererConfig: { antialias: true, powerPreference: 'high-performance' },
  } as never) as any; // eslint-disable-line @typescript-eslint/no-explicit-any
  globe
    .backgroundColor('#020408')
    .showAtmosphere(true)
    .atmosphereColor('#76b5ef')
    .atmosphereAltitude(0.12)
    .htmlElementsData(labelData)
    .htmlLat('lat')
    .htmlLng('lng')
    .htmlAltitude(0.01)
    .htmlElement((d: { el: HTMLElement }) => d.el)
    .htmlElementVisibilityModifier((el: HTMLElement, visible: boolean) => {
      el.classList.toggle('occluded', !visible);
    });
  globe.width(host.clientWidth || 800).height(host.clientHeight || 600);
  let renderTimer: ReturnType<typeof setInterval> | undefined;
  if (opts.frameRateLimit !== undefined) {
    globe.pauseAnimation();
    renderTimer = setInterval(() => {
      globe.resumeAnimation();
      globe.pauseAnimation();
    }, 1000 / opts.frameRateLimit);
  }
  const controls = globe.controls();
  controls.autoRotate = false;
  controls.enableDamping = true;
  controls.minDistance = 100 * (1 + 0.15);
  controls.maxDistance = 100 * (1 + 6);
  controls.enableRotate = true;
  controls.enableZoom = true;
  controls.enablePan = false;
  controls.zoomSpeed = 0.9;
  // Slow the drag down as we zoom in so the surface follows the finger/cursor
  const tuneSpeed = () => {
    const alt = Math.max(0.05, controls.getDistance() / 100 - 1);
    controls.rotateSpeed = Math.min(0.9, Math.max(0.12, alt * 0.55));
  };
  controls.addEventListener('change', tuneSpeed);
  tuneSpeed();
  (globe.renderer().domElement as HTMLElement).style.touchAction = 'none';
  globe.pointOfView(PRESETS.global, 0);

  const scene: THREE.Scene = globe.scene();
  const camera: THREE.Camera = globe.camera();
  const renderer: THREE.WebGLRenderer = globe.renderer();
  if (opts.maxPixelRatio !== undefined)
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, opts.maxPixelRatio));
  const R = globe.getGlobeRadius() as number;
  const at = (lat: number, lng: number, alt = 0) => {
    const c = globe.getCoords(lat, lng, alt) as { x: number; y: number; z: number };
    return new THREE.Vector3(c.x, c.y, c.z);
  };

  // Camera-relative daylight keeps the explored region visible, not physically sunlit.
  const loader = new THREE.TextureLoader();
  const loadTexture = (name: string) =>
    loader.load(tex(name), undefined, undefined, (error) => {
      console.error(`Globe texture unavailable: ${name}`, error);
      let notice = host.querySelector<HTMLElement>('.globe-art-error');
      if (!notice) {
        notice = document.createElement('p');
        notice.className = 'globe-art-error';
        notice.setAttribute('role', 'alert');
        host.append(notice);
      }
      notice.textContent = 'Globe artwork could not be loaded. Use the object list to explore the scenario.';
    });
  const dayTex = loadTexture('earth-day.jpg');
  const bumpTex = loadTexture('earth-bump.png');
  const stars = createStarField();
  scene.add(stars.object);
  const spacecraftLight = new THREE.DirectionalLight(0xfff2db, 2.4);
  const spacecraftFill = new THREE.HemisphereLight(0xdcecff, 0x192331, 1.2);
  globe.lights([spacecraftLight, spacecraftFill]);
  dayTex.colorSpace = THREE.SRGBColorSpace;
  const earthMat = new THREE.ShaderMaterial({
    uniforms: {
      dayTex: { value: dayTex },
      bumpTex: { value: bumpTex },
      viewDir: { value: new THREE.Vector3(1, 0, 0) },
    },
    vertexShader: `varying vec3 vNormal; varying vec2 vUv;
      void main(){ vNormal = normalize(mat3(modelMatrix) * normal); vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `uniform sampler2D dayTex; uniform sampler2D bumpTex; uniform vec3 viewDir;
      varying vec3 vNormal; varying vec2 vUv;
      void main(){
        vec3 lightDir = normalize(viewDir + vec3(-0.3, 0.45, 0.0));
        float i = max(dot(normalize(vNormal), lightDir), 0.0);
        float h = texture2D(bumpTex, vUv).r;
        vec3 d = texture2D(dayTex, vUv).rgb;
        gl_FragColor = vec4(d * (0.42 + 0.58 * i) * (0.94 + h * 0.12), 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  globe.globeMaterial(earthMat);

  // ---- visual cloud sphere ----
  const cloudTex = loadTexture('clouds.png');
  const cloudSphere = new THREE.Mesh(
    new THREE.SphereGeometry(R * 1.012, 64, 64),
    new THREE.MeshBasicMaterial({
      map: cloudTex,
      color: 0xffffff,
      transparent: true,
      opacity: 0.4,
      depthWrite: false,
    }),
  );
  scene.add(cloudSphere);
  const wind = createWindLayer(at, opts.reducedMotion);
  scene.add(wind.object);

  const root = new THREE.Group();
  scene.add(root);
  const glow = glowTexture();
  const bang = bangTexture();
  const entities = new Map<string, Entity>();
  const pickables: THREE.Object3D[] = [];

  const register = (
    ref: ObjRef,
    group: THREE.Object3D,
    mats: (THREE.Material | THREE.Material[])[],
    pick: THREE.Object3D[] = [],
  ) => {
    const list = mats.flat() as (THREE.Material & { opacity: number })[];
    const e: Entity = { ref, group, mats: list.map((m) => ({ m, base: m.opacity })) };
    entities.set(refKey(ref), e);
    for (const p of pick) {
      p.userData.ref = ref;
      pickables.push(p);
    }
    return e;
  };

  // geometry helpers
  const ringPoints = (lat: number, lng: number, angDeg: number, alt: number, n = 72): THREE.Vector3[] => {
    const la = rad(lat);
    const lo = rad(lng);
    const d = rad(angDeg);
    const pts: THREE.Vector3[] = [];
    for (let k = 0; k < n; k++) {
      const brg = (2 * Math.PI * k) / n;
      const lat2 = Math.asin(Math.sin(la) * Math.cos(d) + Math.cos(la) * Math.sin(d) * Math.cos(brg));
      const lng2 =
        lo +
        Math.atan2(Math.sin(brg) * Math.sin(d) * Math.cos(la), Math.cos(d) - Math.sin(la) * Math.sin(lat2));
      pts.push(at(deg(lat2), deg(lng2), alt));
    }
    return pts;
  };
  const discMesh = (
    lat: number,
    lng: number,
    angDeg: number,
    alt: number,
    color: number,
    opacity: number,
  ) => {
    const ring = ringPoints(lat, lng, angDeg, alt);
    const pos: number[] = [...at(lat, lng, alt).toArray()];
    ring.forEach((p) => pos.push(p.x, p.y, p.z));
    const idx: number[] = [];
    for (let k = 0; k < ring.length; k++) idx.push(0, 1 + k, 1 + ((k + 1) % ring.length));
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    const m = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    return { mesh: new THREE.Mesh(g, m), ring };
  };
  const outline = (pts: THREE.Vector3[], color: number, opacity: number) => {
    const m = new THREE.LineBasicMaterial({ color, transparent: true, opacity });
    return new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(pts), m);
  };
  const kmToDeg = (km: number) => deg(km / R_EARTH_KM);
  const orient = (obj: THREE.Object3D, p: THREE.Vector3) => {
    obj.position.copy(p);
    obj.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), p.clone().normalize());
  };

  // ---- HQ and stations ----
  {
    const g = new THREE.Group();
    const m = new THREE.MeshBasicMaterial({ color: COL.hq, transparent: true });
    const mesh = new THREE.Mesh(new THREE.OctahedronGeometry(1.5), m);
    const hit = new THREE.Mesh(
      new THREE.SphereGeometry(3.2),
      new THREE.MeshBasicMaterial({ visible: false }),
    );
    mesh.add(hit);
    g.add(mesh);
    orient(mesh, at(world.hq.lat, world.hq.lng, 0.012));
    root.add(g);
    register({ kind: 'hq', id: world.hq.id }, g, [m], [hit]);
  }
  const footprintMats: THREE.Material[] = [];
  for (const st of world.stations) {
    const g = new THREE.Group();
    const m = new THREE.MeshBasicMaterial({ color: COL.station, transparent: true });
    const cone = new THREE.Mesh(new THREE.ConeGeometry(1.1, 3, 12), m);
    orient(cone, at(st.lat, st.lng, 0.012));
    const hit = new THREE.Mesh(
      new THREE.SphereGeometry(3.2),
      new THREE.MeshBasicMaterial({ visible: false }),
    );
    cone.add(hit);
    g.add(cone);
    root.add(g);
    register({ kind: 'station', id: st.id }, g, [m], [hit]);

    const fp = new THREE.Group();
    const { mesh, ring } = discMesh(
      st.lat,
      st.lng,
      footprintCentralAngleDeg(550, st.elevationMaskDeg ?? 10),
      0.003,
      COL.station,
      0.1,
    );
    const line = outline(ring, COL.station, 0.7);
    fp.add(mesh, line);
    root.add(fp);
    register(
      { kind: 'footprint', id: st.id },
      fp,
      [mesh.material as THREE.Material, line.material as THREE.Material],
      [mesh, line],
    );
    footprintMats.push(mesh.material as THREE.Material);
  }

  // ---- cloud cells ----
  const cloudGroups: THREE.Object3D[] = [];
  for (const c of world.clouds) {
    const g = new THREE.Group();
    const a = discMesh(c.lat, c.lng, kmToDeg(c.radiusKm), 0.012, 0xffffff, 0.34);
    const b = discMesh(c.lat, c.lng, kmToDeg(c.radiusKm * 1.35), 0.011, 0xffffff, 0.14);
    g.add(b.mesh, a.mesh);
    root.add(g);
    cloudGroups.push(g);
    register({ kind: 'cloud', id: c.id }, g, [a.mesh.material, b.mesh.material], [a.mesh]);
  }

  // ---- customer requests ----
  const pulseRings: { line: THREE.LineLoop; base: number }[] = [];
  for (const q of world.requests) {
    const g = new THREE.Group();
    const color = q.urgency === 'urgent' ? COL.urgent : COL[q.segment];
    const { mesh, ring } = discMesh(q.lat, q.lng, kmToDeg(q.radiusKm), 0.014, color, 0.12);
    const line = outline(ring, color, 0.95);
    const outer = outline(ringPoints(q.lat, q.lng, kmToDeg(q.radiusKm * 1.6), 0.014), color, 0.5);
    g.add(mesh, line, outer);
    pulseRings.push({ line: outer, base: 0.5 });
    root.add(g);
    register({ kind: 'request', id: q.id }, g, [mesh.material, line.material, outer.material], [mesh, line]);
  }

  // ---- wildfire simulation zone ----
  const fireGroup = new THREE.Group();
  fireGroup.visible = false;
  root.add(fireGroup);
  const fireHits: THREE.Object3D[] = [];
  const firePulse: THREE.MeshBasicMaterial[] = [];
  let fireKey = '';
  // The real fire is ~18 km across: exaggerated so it stays readable at globe scale
  const FIRE_VIS = 9;
  const FIRE_WIND = 200; // spread direction (bearing, deg): northerly wind pushes the fire south
  const fireHot: THREE.MeshBasicMaterial[] = [];
  const fireShape = (r: number, brg: number) => {
    const b = (brg * Math.PI) / 180;
    const w = (FIRE_WIND * Math.PI) / 180;
    return r * (1 + 0.75 * Math.cos(b - w)) * (1 + 0.14 * Math.sin(5 * b + 1) + 0.09 * Math.sin(9 * b + 2));
  };
  const shapePts = (lat: number, lng: number, fn: (brg: number) => number, alt: number, n = 72) => {
    const la = rad(lat);
    const lo = rad(lng);
    const pts: THREE.Vector3[] = [];
    for (let k = 0; k < n; k++) {
      const brg = (2 * Math.PI * k) / n;
      const d = rad(fn(deg(brg)));
      const lat2 = Math.asin(Math.sin(la) * Math.cos(d) + Math.cos(la) * Math.sin(d) * Math.cos(brg));
      const lng2 =
        lo +
        Math.atan2(Math.sin(brg) * Math.sin(d) * Math.cos(la), Math.cos(d) - Math.sin(la) * Math.sin(lat2));
      pts.push(at(deg(lat2), deg(lng2), alt));
    }
    return pts;
  };
  const fan = (center: THREE.Vector3, ring: THREE.Vector3[], color: number, opacity: number) => {
    const pos = [center.x, center.y, center.z];
    ring.forEach((p) => pos.push(p.x, p.y, p.z));
    const idx: number[] = [];
    for (let k = 0; k < ring.length; k++) idx.push(0, 1 + k, 1 + ((k + 1) % ring.length));
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    const m = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    return new THREE.Mesh(g, m);
  };
  const band = (outer: THREE.Vector3[], inner: THREE.Vector3[], color: number, opacity: number) => {
    const pos: number[] = [];
    [...outer, ...inner].forEach((p) => pos.push(p.x, p.y, p.z));
    const n = outer.length;
    const idx: number[] = [];
    for (let k = 0; k < n; k++) {
      const a = k;
      const b = (k + 1) % n;
      idx.push(a, b, n + a, b, n + b, n + a);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    const m = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    return new THREE.Mesh(g, m);
  };
  const setFire = (f: FireZone | null) => {
    for (const l of labels) if (l.ref.kind === 'request') l.el.style.visibility = f ? 'hidden' : '';
    if (!f) {
      fireGroup.visible = false;
      fireKey = '';
      return;
    }
    fireGroup.visible = true;
    const key = `${Math.round(f.radiusKm * 8)}|${Math.round((f.cloudPct ?? 0) * 10)}|${f.shots.map((s) => s.id).join()}`;
    if (key === fireKey) return;
    fireKey = key;
    for (const c of [...fireGroup.children]) {
      fireGroup.remove(c);
      c.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
    }
    fireHits.length = 0;
    firePulse.length = 0;
    fireHot.length = 0;
    const baseDeg = kmToDeg(Math.max(f.radiusKm, 0.8) * FIRE_VIS);
    const shape = (s: number) => (brg: number) => fireShape(baseDeg, brg) * s;
    const ctr = at(f.lat, f.lng, 0.02);
    const outer = shapePts(f.lat, f.lng, shape(1), 0.021);
    const mid = shapePts(f.lat, f.lng, shape(0.78), 0.022);
    const inner = shapePts(f.lat, f.lng, shape(0.5), 0.023);

    // smoke plume: overlapping puffs that widen and fade downwind
    const smoke = new THREE.Group();
    const wl = (FIRE_WIND * Math.PI) / 180;
    for (let i = 1; i <= 9; i++) {
      const k = i / 9;
      const la = rad(f.lat);
      const d = rad(baseDeg * (0.8 + 5.5 * k));
      const lat2 = Math.asin(Math.sin(la) * Math.cos(d) + Math.cos(la) * Math.sin(d) * Math.cos(wl));
      const lng2 =
        rad(f.lng) +
        Math.atan2(Math.sin(wl) * Math.sin(d) * Math.cos(la), Math.cos(d) - Math.sin(la) * Math.sin(lat2));
      smoke.add(
        discMesh(deg(lat2), deg(lng2), baseDeg * (0.45 + 0.7 * k), 0.03, 0x9aa0a8, 0.22 * (1 - 0.7 * k)).mesh,
      );
    }

    const burned = fan(ctr, outer, 0x2a0d06, 0.7); // burn scar
    const front = band(outer, mid, 0xff4a12, 0.8); // active flame front
    const glow = band(mid, inner, 0xff9d1a, 0.7);
    const core = fan(ctr, inner, 0xffe27a, 0.85);
    fireGroup.add(smoke, burned, front, glow, core, outline(outer, 0xffb347, 1));
    firePulse.push(
      front.material as THREE.MeshBasicMaterial,
      glow.material as THREE.MeshBasicMaterial,
      core.material as THREE.MeshBasicMaterial,
    );

    // incandescent hot spots along the front
    for (let i = 0; i < 14; i++) {
      const brg = i * 25.7 + 7;
      const rr = 0.72 + 0.2 * Math.abs(Math.sin(i * 2.3));
      const la = rad(f.lat);
      const d = rad(fireShape(baseDeg, brg) * rr);
      const b = rad(brg);
      const lat2 = Math.asin(Math.sin(la) * Math.cos(d) + Math.cos(la) * Math.sin(d) * Math.cos(b));
      const lng2 =
        rad(f.lng) +
        Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(la), Math.cos(d) - Math.sin(la) * Math.sin(lat2));
      const hs = discMesh(deg(lat2), deg(lng2), baseDeg * 0.09, 0.024, 0xfff2a8, 0.9).mesh;
      fireGroup.add(hs);
      fireHot.push(hs.material as THREE.MeshBasicMaterial);
    }

    const hit = new THREE.Mesh(
      new THREE.SphereGeometry(Math.max(1.6, (baseDeg * 2 * R_EARTH_KM * Math.PI) / 180 / 63.7)),
      new THREE.MeshBasicMaterial({ visible: false }),
    );
    hit.position.copy(ctr);
    fireGroup.add(hit);
    fireHits.push(burned, front, hit);

    for (const s of f.shots)
      fireGroup.add(
        outline(ringPoints(s.lat, s.lng, kmToDeg((s.sizeKm / 2) * FIRE_VIS), 0.019, 40), COL.teal, 0.9),
      );

    // synthetic cloud patch: thicker cover hides the fire from optical sensors
    const cp = f.cloudPct ?? 0;
    const puffs = Math.round(cp * 9);
    for (let i = 0; i < puffs; i++) {
      const brg = rad(i * 137.5);
      const dist = baseDeg * (i === 0 ? 0 : 0.9 + 0.45 * (i % 4));
      const la = rad(f.lat);
      const d = rad(dist);
      const lat2 = Math.asin(Math.sin(la) * Math.cos(d) + Math.cos(la) * Math.sin(d) * Math.cos(brg));
      const lng2 =
        rad(f.lng) +
        Math.atan2(Math.sin(brg) * Math.sin(d) * Math.cos(la), Math.cos(d) - Math.sin(la) * Math.sin(lat2));
      fireGroup.add(
        discMesh(deg(lat2), deg(lng2), baseDeg * (1.5 + 0.35 * (i % 3)), 0.034, 0xe9e3d3, 0.2 + 0.25 * cp)
          .mesh,
      );
    }
  };

  // ---- wildfire candidates: sensor reach, acquisition footprint, approach cone ----
  interface CandObj {
    c: CandidateSpec;
    target: THREE.LineLoop;
    fill: THREE.Mesh;
    nadir: THREE.LineLoop;
    cone: THREE.LineSegments;
    track: THREE.Line;
    trackT: number;
  }
  const candGroup = new THREE.Group();
  root.add(candGroup);
  let candObjs: CandObj[] = [];
  let candSel: string | null = null;
  const CONE_N = 16;
  const setCandidates = (list: CandidateSpec[] | null, sel: string | null = null) => {
    candSel = sel;
    const key = list ? list.map((c) => c.satId + c.atSec).join() : '';
    if (key === candKey) return;
    candKey = key;
    for (const c of [...candGroup.children]) {
      candGroup.remove(c);
      c.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
    }
    candObjs = (list ?? []).map((c) => {
      const half = kmToDeg((c.swathKm / 2) * FIRE_VIS);
      const target = outline(ringPoints(c.lat, c.lng, half, 0.02, 48), COL.teal, 1);
      const fill = discMesh(c.lat, c.lng, half, 0.018, COL.teal, 0.28).mesh;
      const nadir = new THREE.LineLoop(
        new THREE.BufferGeometry(),
        new THREE.LineBasicMaterial({ color: COL.teal, transparent: true, opacity: 0.8 }),
      );
      nadir.frustumCulled = false;
      const cone = new THREE.LineSegments(
        new THREE.BufferGeometry().setAttribute(
          'position',
          new THREE.Float32BufferAttribute(new Array(CONE_N * 6).fill(0), 3),
        ),
        new THREE.LineBasicMaterial({ color: COL.teal, transparent: true, opacity: 0.85 }),
      );
      cone.frustumCulled = false;
      const track = new THREE.Line(
        new THREE.BufferGeometry(),
        new THREE.LineBasicMaterial({ color: COL.teal, transparent: true, opacity: 0.9 }),
      );
      track.frustumCulled = false;
      for (const o of [target, fill, nadir, cone, track]) {
        o.visible = false;
        candGroup.add(o);
      }
      return { c, target, fill, nadir, cone, track, trackT: -1e9 };
    });
  };
  let candKey = '';
  const updateCandidates = (wrapped: number) => {
    for (const k of candObjs) {
      const so = satObjs.find((s) => s.sat.id === k.c.satId);
      const sel = candSel === k.c.satId;
      const inWin = wrapped >= k.c.startSec - 90 && wrapped <= k.c.endSec + 90;
      const approach = sel && wrapped >= k.c.startSec - 1800 && wrapped <= k.c.endSec + 300;
      const show = !!so && so.group.visible && (sel || inWin);
      k.target.visible = show;
      k.fill.visible = show && inWin;
      k.nadir.visible = show && !!so;
      k.cone.visible = show && (inWin || approach);
      k.track.visible = show && sel;
      if (!show || !so) continue;
      (k.target.material as THREE.LineBasicMaterial).opacity = inWin ? 1 : 0.5;
      const p = propagate(so.sat, wrapped);
      k.nadir.geometry.setFromPoints(
        ringPoints(p.lat, p.lng, kmToDeg((k.c.swathKm / 2) * FIRE_VIS), 0.012, 32),
      );
      if (k.cone.visible) {
        const ring = ringPoints(k.c.lat, k.c.lng, kmToDeg((k.c.swathKm / 2) * FIRE_VIS), 0.02, CONE_N);
        const arr = k.cone.geometry.getAttribute('position') as THREE.BufferAttribute;
        ring.forEach((q, i) => {
          arr.setXYZ(i * 2, so.group.position.x, so.group.position.y, so.group.position.z);
          arr.setXYZ(i * 2 + 1, q.x, q.y, q.z);
        });
        arr.needsUpdate = true;
        (k.cone.material as THREE.LineBasicMaterial).opacity = inWin ? 0.9 : 0.3;
      }
      if (sel && Math.abs(wrapped - k.trackT) > 60) {
        k.trackT = wrapped;
        const pts: THREE.Vector3[] = [];
        for (let dt = -900; dt <= 2700; dt += 45) {
          const q = propagate(so.sat, wrapped + dt);
          pts.push(at(q.lat, q.lng, 0.008));
        }
        k.track.geometry.setFromPoints(pts);
      }
    }
  };

  // ---- orbit rings ----
  const planes = new Map<number, Satellite>();
  for (const s of world.sats) if (!planes.has(s.plane)) planes.set(s.plane, s);
  const ringGroup = new THREE.Group();
  const ringByPlane = new Map<number, THREE.Object3D>();
  root.add(ringGroup);
  const planeColors = constellationData.planeColors.map((c) => new THREE.Color(c));
  for (const [plane, sat] of planes) {
    const pts = orbitRingEci(sat, 180).map((v) => {
      const a = Math.hypot(...v);
      return at(deg(Math.asin(v[2] / a)), deg(Math.atan2(v[1], v[0])), (a - R_EARTH_KM) / R_EARTH_KM);
    });
    const m = new THREE.LineBasicMaterial({ color: planeColors[plane], transparent: true, opacity: 0.45 });
    const line = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(pts), m);
    ringGroup.add(line);
    ringByPlane.set(plane, line);
    register({ kind: 'orbit', id: `plane-${plane}` }, line, [m], [line]);
  }

  // ---- satellites ----
  interface SatObj {
    sat: Satellite;
    group: THREE.Group;
    visual: SatelliteVisual;
    hit: THREE.Mesh;
    halo: THREE.Sprite;
  }
  const satelliteModels = createSatelliteModels();
  const satObjs: SatObj[] = world.sats.map((sat) => {
    const group = new THREE.Group();
    group.name = sat.id;
    const visual = satelliteModels.create(sat.sensor);
    const haloMat = new THREE.SpriteMaterial({
      map: glow,
      color: COL.urgent,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      opacity: 0.24,
    });
    const halo = new THREE.Sprite(haloMat);
    halo.scale.setScalar(11);
    halo.visible = false;
    const hit = new THREE.Mesh(
      new THREE.SphereGeometry(3.8),
      new THREE.MeshBasicMaterial({ visible: false }),
    );
    group.add(visual.object, halo, hit);
    root.add(group);
    register({ kind: 'satellite', id: sat.id }, group, visual.materials, [hit]);
    return { sat, group, visual, hit, halo };
  });

  // ---- missed passes ----
  const missedObjs = world.missed.map((m) => {
    const mat = new THREE.MeshBasicMaterial({
      color: COL.urgent,
      transparent: true,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(new THREE.RingGeometry(1.1, 1.7, 28), mat);
    const p = at(m.lat, m.lng, 0.016);
    mesh.position.copy(p);
    mesh.lookAt(p.clone().multiplyScalar(2));
    const hit = new THREE.Mesh(
      new THREE.SphereGeometry(2.8),
      new THREE.MeshBasicMaterial({ visible: false }),
    );
    mesh.add(hit);
    mesh.visible = false;
    root.add(mesh);
    register({ kind: 'missedPass', id: m.id }, mesh, [mat], [hit]);
    return { m, mesh };
  });

  // ---- downlink beams (pooled) ----
  const BEAM_POOL = 10;
  const beams = Array.from({ length: BEAM_POOL }, () => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(new Array(6).fill(0), 3));
    const m = new THREE.LineDashedMaterial({
      color: COL.optical,
      dashSize: 2.2,
      gapSize: 1.4,
      transparent: true,
    });
    const line = new THREE.Line(g, m);
    line.frustumCulled = false;
    line.visible = false;
    const marker = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: bang, transparent: true, depthWrite: false }),
    );
    marker.scale.setScalar(5);
    marker.visible = false;
    root.add(line, marker);
    pickables.push(line);
    return { line, marker, mat: m };
  });

  // ---- focus mode: camera follow + explicit satellite→station link ----
  let followFn: (() => { lat: number; lng: number; altitude: number } | null) | null = null;
  let pointerDown = false;
  let link: { satId: string; stationId: string; start: number; end: number } | null = null;
  const linkGeo = new THREE.BufferGeometry();
  linkGeo.setAttribute('position', new THREE.Float32BufferAttribute(new Array(6).fill(0), 3));
  const linkLine = new THREE.Line(
    linkGeo,
    new THREE.LineDashedMaterial({ color: 0xffffff, dashSize: 2.2, gapSize: 1.2, transparent: true }),
  );
  linkLine.frustumCulled = false;
  linkLine.visible = false;
  root.add(linkLine);

  // ---- scenario overlays ----
  let overlay: Overlay | null = null;
  const uplinkMat = new THREE.LineDashedMaterial({
    color: COL.station,
    dashSize: 2,
    gapSize: 1.2,
    transparent: true,
  });
  const uplinkLine = new THREE.Line(
    new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(1, 1, 1)]),
    uplinkMat,
  );
  uplinkLine.visible = false;
  uplinkLine.frustumCulled = false;
  const coneMat = new THREE.LineBasicMaterial({ color: COL.urgent, transparent: true, opacity: 0.85 });
  const coneLines = new THREE.LineSegments(
    new THREE.BufferGeometry().setAttribute(
      'position',
      new THREE.Float32BufferAttribute(new Array(16 * 3 * 2).fill(0), 3),
    ),
    coneMat,
  );
  coneLines.visible = false;
  coneLines.frustumCulled = false;
  root.add(uplinkLine, coneLines);

  // ---- selection marker & ground track ----
  const selMarker = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: glow,
      color: 0xffffff,
      transparent: true,
      depthWrite: false,
      depthTest: false,
    }),
  );
  selMarker.scale.setScalar(9);
  selMarker.visible = false;
  root.add(selMarker);
  let selected: ObjRef | null = null;
  const trackMat = new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.55 });
  const trackLine = new THREE.Line(new THREE.BufferGeometry(), trackMat);
  trackLine.visible = false;
  trackLine.frustumCulled = false;
  root.add(trackLine);
  let trackT = -1e9;

  // ---- state ----
  let filters: Filters | null = null;
  let highlight: ObjRef[] | null = null;
  let eligible: Set<string> | null = null;
  let lit: Set<string> | null = null;
  let wildcards: Set<string> = new Set();
  const isLit = (r: ObjRef) => !lit || lit.has(refKey(r)) || wildcards.has(r.kind);
  let curT = 0;

  const posOfSat = (id: string, t: number) => {
    const s = world.sats.find((x) => x.id === id);
    if (!s) return null;
    const p = propagate(s, t);
    return { lat: p.lat, lng: p.lng, alt: p.altRatio };
  };

  const applyDim = () => {
    for (const e of entities.values()) {
      const f = isLit(e.ref) ? 1 : 0.3;
      for (const { m, base } of e.mats) m.opacity = base * f;
    }
    for (const l of labels) l.el.classList.toggle('dim', !isLit(l.ref));
  };

  let satAllowed: (s: Satellite) => boolean = () => true;
  const applySatFilter = (f: SatFilter) => {
    const zoneSats = f.zone === 'all' ? null : new Set((world.accesses[f.zone] ?? []).map((a) => a.satId));
    satAllowed = (s) => (f.plane === 'all' || s.plane === f.plane) && (!zoneSats || zoneSats.has(s.id));
    for (const [plane, line] of ringByPlane) {
      line.visible = f.plane === 'all' || f.plane === plane;
      if (zoneSats && line.visible)
        line.visible = world.sats.some((s) => s.plane === plane && zoneSats.has(s.id));
    }
  };

  const applyFilters = (f: Filters) => {
    filters = f;
    ringGroup.visible = f.orbits;
    wind.object.visible = f.wind;
    cloudSphere.visible = f.clouds;
    for (const [k, e] of entities) {
      if (k.startsWith('footprint:')) e.group.visible = f.footprints;
      if (k.startsWith('request:')) e.group.visible = f.requests;
      if (k.startsWith('cloud:')) e.group.visible = false;
    }
    for (const l of labels) l.el.style.display = l.filter === 'labels' && f.labels ? '' : 'none';
  };

  // ---- picking ----
  const ray = new THREE.Raycaster();
  ray.params.Line = { threshold: 1.4 };
  const ndc = new THREE.Vector2();
  const dom = renderer.domElement;
  const pick = (ev: PointerEvent): ObjRef | null | 'earth' | 'fire' => {
    const r = dom.getBoundingClientRect();
    ndc.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    const earth = new THREE.Sphere(new THREE.Vector3(), R);
    const hitPt = ray.ray.intersectSphere(earth, new THREE.Vector3());
    const earthDist = hitPt ? hitPt.distanceTo(ray.ray.origin) : Infinity;
    const cand = pickables.filter((o) => {
      if (!o.userData.ref) return false;
      for (let v: THREE.Object3D | null = o; v; v = v.parent) if (!v.visible) return false;
      return true;
    });
    if (fireGroup.visible && ray.intersectObjects(fireHits, false).some((h) => h.distance < earthDist + 0.5))
      return 'fire';
    const hits = ray.intersectObjects(cand, false).filter((h) => h.distance < earthDist + 0.5);
    for (const h of hits) {
      const ref = h.object.userData.ref as ObjRef | undefined;
      if (ref && isLit(ref)) return ref;
    }
    return hitPt ? 'earth' : null;
  };
  let down: { x: number; y: number } | null = null;
  dom.addEventListener('pointerdown', (e) => {
    down = { x: e.clientX, y: e.clientY };
    pointerDown = true;
  });
  window.addEventListener('pointerup', () => (pointerDown = false));
  dom.addEventListener('pointerup', (e) => {
    if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5) return;
    down = null;
    const p = pick(e);
    if (p === 'fire') opts.onFirePick?.();
    else opts.onPick(p === 'earth' ? { kind: 'earth', id: 'earth' } : p);
  });
  let hoverPending = false;
  let lastEv: PointerEvent | null = null;
  dom.addEventListener('pointermove', (e) => {
    lastEv = e;
    if (hoverPending || e.buttons) return;
    hoverPending = true;
    requestAnimationFrame(() => {
      hoverPending = false;
      if (!lastEv) return;
      const p = pick(lastEv);
      opts.onHover(p && p !== 'earth' && p !== 'fire' ? p : null, lastEv);
      dom.style.cursor = p && p !== 'earth' ? 'pointer' : '';
    });
  });
  dom.addEventListener('pointerleave', () => opts.onHover(null, null));

  const tmpA = new THREE.Vector3();
  const tmpB = new THREE.Vector3();
  const spacecraftLabel = opts.selectedSatelliteLabel ? document.createElement('button') : null;
  if (spacecraftLabel) {
    spacecraftLabel.type = 'button';
    spacecraftLabel.className = 'globe-label spacecraft-tag';
    spacecraftLabel.hidden = true;
    spacecraftLabel.addEventListener('click', () => {
      if (selected?.kind === 'satellite') opts.onPick(selected);
    });
    host.append(spacecraftLabel);
  }

  const api: GlobeApi = {
    update(tSec, dtReal) {
      curT = tSec;
      const wrapped = tSec % SIM_WRAP_SEC;
      ringGroup.rotation.y = OMEGA_EARTH * tSec;
      if (!opts.reducedMotion) cloudSphere.rotation.y += dtReal * 0.004;

      earthMat.uniforms.viewDir.value.copy(camera.position).normalize();
      stars.update(camera.position);
      spacecraftLight.position.set(camera.position.x - 120, camera.position.y + 180, camera.position.z + 60);
      if (wind.object.visible) wind.update(tSec);

      const f = filters;
      for (const e of entities.values()) {
        if (e.ref.kind !== 'cloud') continue;
        e.group.visible =
          !!f?.clouds &&
          ((selected?.kind === 'cloud' && selected.id === e.ref.id) ||
            !!highlight?.some((ref) => ref.kind === 'cloud' && (ref.id === '*' || ref.id === e.ref.id)));
      }
      const beamList = activeBeams(world, wrapped);
      const urgentSats = new Set<string>();
      for (const so of satObjs) {
        const p = propagate(so.sat, wrapped);
        so.group.position.copy(at(p.lat, p.lng, p.altRatio));
        const next = propagate(so.sat, wrapped + 1);
        orientSatellite(so.visual.object, so.group.position, at(next.lat, next.lng, next.altRatio));
        so.visual.object.scale.setScalar(
          selected?.kind === 'satellite' && selected.id === so.sat.id ? 1.5 : 1,
        );
        so.hit.scale.copy(so.visual.object.scale);
        const isEligible = !!eligible?.has(so.sat.id);
        const vis =
          isEligible ||
          ((f ? (so.sat.sensor === 'radar' ? f.radar : f.optical) : true) && satAllowed(so.sat));
        so.group.visible = vis;
        if (isEligible) {
          const k = 0.5 + 0.5 * Math.sin(((performance.now() % 1600) / 1600) * Math.PI * 2);
          so.visual.object.scale.setScalar(1.6 + 0.3 * k);
        }
        let grey = false;
        if (so.sat.sensor === 'optical' && f?.clouds) grey = isClouded(p.lat, p.lng, world.clouds, wrapped);
        const col = grey ? COL.grey : so.sat.sensor === 'radar' ? COL.radar : COL.optical;
        so.visual.indicator.color.setHex(col);
        const uw = urgentWaiting(world, so.sat.id, wrapped).length > 0;
        const haloMat = so.halo.material as THREE.SpriteMaterial;
        haloMat.color.setHex(isEligible ? COL.teal : COL.urgent);
        haloMat.opacity = isEligible ? 0.75 : 0.24;
        so.halo.scale.setScalar(isEligible ? 26 : 11);
        so.halo.visible = uw || isEligible;
        if (uw) urgentSats.add(so.sat.id);
      }

      // beams
      beams.forEach((b, i) => {
        const bs = beamList[i];
        const so = bs && satObjs.find((s) => s.sat.id === bs.satId);
        const st = bs && world.stations.find((s) => s.id === bs.stationId);
        if (!bs || !so || !st || !so.group.visible) {
          b.line.visible = false;
          b.marker.visible = false;
          return;
        }
        const a = so.group.position;
        const z = at(st.lat, st.lng, 0.01);
        const arr = b.line.geometry.getAttribute('position') as THREE.BufferAttribute;
        arr.setXYZ(0, a.x, a.y, a.z);
        arr.setXYZ(1, z.x, z.y, z.z);
        arr.needsUpdate = true;
        b.line.geometry.computeBoundingSphere();
        b.line.computeLineDistances();
        const dm = b.mat as THREE.LineDashedMaterial & { dashOffset?: number };
        if (!opts.reducedMotion) dm.dashOffset = ((dm.dashOffset ?? 0) - dtReal * 6) % 3.6;
        const ref: ObjRef = { kind: 'beam', id: `${bs.satId}>${bs.stationId}` };
        b.line.userData.ref = ref;
        b.mat.color.setHex(bs.urgent ? COL.urgent : COL.optical);
        b.mat.opacity = isLit(ref) ? 1 : 0.3;
        b.line.visible = true;
        b.marker.visible = bs.flagged;
        if (bs.flagged) b.marker.position.copy(tmpA.copy(a).add(z).multiplyScalar(0.5));
        b.marker.material.opacity = isLit(ref) ? 1 : 0.3;
      });

      // missed passes
      for (const mo of missedObjs) {
        mo.mesh.visible = !!f?.missedPasses && wrapped >= mo.m.timeSec && wrapped <= mo.m.timeSec + 30 * 3600;
      }

      // pulsing request rings
      if (!opts.reducedMotion) {
        const ph = (performance.now() % 1800) / 1800;
        for (const pr of pulseRings) pr.line.scale.setScalar(1);
        const k = 0.5 + 0.5 * Math.sin(ph * Math.PI * 2);
        for (const pr of pulseRings)
          (pr.line.material as THREE.LineBasicMaterial).opacity = pr.base * (0.5 + k * 0.7);
      }

      if (fireGroup.visible) {
        const k = 0.5 + 0.5 * Math.sin(((performance.now() % 1400) / 1400) * Math.PI * 2);
        if (firePulse[0]) firePulse[0].opacity = 0.6 + 0.3 * k;
        if (firePulse[1]) firePulse[1].opacity = 0.5 + 0.4 * (1 - k);
        if (firePulse[2]) firePulse[2].opacity = 0.7 + 0.3 * k;
        const t2 = performance.now() / 260;
        fireHot.forEach((m, i) => (m.opacity = 0.35 + 0.65 * Math.abs(Math.sin(t2 + i * 1.7))));
      }

      updateCandidates(wrapped);

      // overlays
      uplinkLine.visible = false;
      coneLines.visible = false;
      if (overlay?.uplink) {
        const so = satObjs.find((s) => s.sat.id === overlay!.uplink!.satId);
        const st = world.stations.find((s) => s.id === overlay!.uplink!.stationId);
        if (so && st) {
          const g = uplinkLine.geometry;
          const z = at(st.lat, st.lng, 0.01);
          g.setFromPoints([z, so.group.position]);
          uplinkLine.computeLineDistances();
          uplinkLine.visible = true;
        }
      }
      if (overlay?.imaging) {
        const so = satObjs.find((s) => s.sat.id === overlay!.imaging!.satId);
        const rq = world.requests.find((r) => r.id === overlay!.imaging!.requestId);
        if (so && rq) {
          const ring = ringPoints(rq.lat, rq.lng, kmToDeg(rq.radiusKm), 0.014, 16);
          const arr = coneLines.geometry.getAttribute('position') as THREE.BufferAttribute;
          ring.forEach((p, i) => {
            arr.setXYZ(i * 2, so.group.position.x, so.group.position.y, so.group.position.z);
            arr.setXYZ(i * 2 + 1, p.x, p.y, p.z);
          });
          arr.needsUpdate = true;
          coneLines.visible = true;
        }
      }

      // selection marker
      selMarker.visible = false;
      if (spacecraftLabel) spacecraftLabel.hidden = true;
      if (selected) {
        const p = api.posOf(selected);
        if (
          p &&
          (selected.kind !== 'satellite' || satObjs.find((s) => s.sat.id === selected!.id)?.group.visible)
        ) {
          const pos = selected.kind === 'satellite' ? posOfSat(selected.id, wrapped) : null;
          selMarker.position.copy(pos ? at(pos.lat, pos.lng, pos.alt) : at(p.lat, p.lng, 0.02));
          selMarker.material.opacity = selected.kind === 'satellite' ? 0.16 : 1;
          selMarker.visible = true;
          if (spacecraftLabel && selected.kind === 'satellite') {
            const spacecraft = satObjs.find((satellite) => satellite.sat.id === selected!.id)!;
            spacecraft.group.getWorldPosition(tmpA);
            tmpB.copy(tmpA).sub(camera.position);
            const closest = Math.max(0, Math.min(1, -camera.position.dot(tmpB) / tmpB.lengthSq()));
            const unobstructed = tmpB.multiplyScalar(closest).add(camera.position).lengthSq() >= R * R;
            tmpA.project(camera);
            spacecraftLabel.hidden =
              !unobstructed || Math.abs(tmpA.x) > 1 || Math.abs(tmpA.y) > 1 || Math.abs(tmpA.z) > 1;
            spacecraftLabel.style.left = `${((tmpA.x + 1) / 2) * host.clientWidth}px`;
            spacecraftLabel.style.top = `${((1 - tmpA.y) / 2) * host.clientHeight}px`;
          }
        }
      }
      // ground track of the selected satellite
      if (selected?.kind === 'satellite') {
        if (Math.abs(wrapped - trackT) > 120 || !trackLine.visible) {
          trackT = wrapped;
          const sat = world.sats.find((s) => s.id === selected!.id)!;
          trackLine.geometry.setFromPoints(groundTrack(sat, wrapped, 30).map((q) => at(q.lat, q.lng, 0.006)));
          trackLine.visible = true;
        }
      } else trackLine.visible = false;
      // focus mode
      if (link) {
        const so = satObjs.find((s) => s.sat.id === link!.satId);
        const st = world.stations.find((s) => s.id === link!.stationId);
        const on = !!so && !!st && wrapped >= link.start && wrapped <= link.end;
        linkLine.visible = on;
        if (on) {
          const a = so!.group.position;
          const z = at(st!.lat, st!.lng, 0.01);
          const arr = linkGeo.getAttribute('position') as THREE.BufferAttribute;
          arr.setXYZ(0, a.x, a.y, a.z);
          arr.setXYZ(1, z.x, z.y, z.z);
          arr.needsUpdate = true;
          linkGeo.computeBoundingSphere();
          linkLine.computeLineDistances();
        }
      } else linkLine.visible = false;
      if (followFn && !pointerDown) {
        const p = followFn();
        if (p) globe.pointOfView(p, 0);
      }

      void tmpB;
      controls.update();
    },
    applyFilters,
    applySatFilter,
    applyHighlight(refs) {
      highlight = refs;
      if (!refs) {
        lit = null;
        wildcards = new Set();
      } else {
        lit = new Set(refs.filter((r) => r.id !== '*').map(refKey));
        wildcards = new Set(refs.filter((r) => r.id === '*').map((r) => r.kind));
        // a lit satellite also keeps its orbit ring readable
        for (const r of refs)
          if (r.kind === 'satellite' && r.id !== '*') {
            const s = world.sats.find((x) => x.id === r.id);
            if (s) lit.add(refKey({ kind: 'orbit', id: `plane-${s.plane}` }));
          }
      }
      void highlight;
      applyDim();
    },
    setSelected(ref) {
      selected = ref;
      if (spacecraftLabel) {
        spacecraftLabel.textContent = ref?.kind === 'satellite' ? ref.id : '';
        spacecraftLabel.dataset.satellite = ref?.kind === 'satellite' ? ref.id : '';
        spacecraftLabel.setAttribute(
          'aria-label',
          ref?.kind === 'satellite' ? `Selected spacecraft ${ref.id}` : 'Selected spacecraft',
        );
        spacecraftLabel.hidden = ref?.kind !== 'satellite';
      }
      trackLine.visible = false;
    },
    flyTo(refs) {
      const pts: LatLng[] = [];
      for (const r of expandRefs(world, refs)) {
        const p = api.posOf(r);
        if (p) pts.push(p);
      }
      const hasOrbit = refs.some((r) => r.kind === 'orbit' && r.id === '*');
      const tgt = hasOrbit ? PRESETS.global : frameTarget(pts);
      if (tgt) globe.pointOfView(tgt, opts.reducedMotion ? 0 : 1200);
    },
    flyToPoint(p) {
      globe.pointOfView(p, opts.reducedMotion ? 0 : 1200);
    },
    follow(fn) {
      followFn = fn;
    },
    setLink(l) {
      link = l;
    },
    preset(name) {
      globe.pointOfView(PRESETS[name], opts.reducedMotion ? 0 : 1200);
    },
    zoom(factor) {
      const p = globe.pointOfView();
      const altitude = Math.min(6, Math.max(0.15, p.altitude * factor));
      globe.pointOfView({ ...p, altitude }, opts.reducedMotion ? 0 : 350);
    },
    rotate(dLng, dLat) {
      const p = globe.pointOfView();
      const lat = Math.max(-85, Math.min(85, p.lat + dLat));
      globe.pointOfView({ lat, lng: p.lng + dLng, altitude: p.altitude }, opts.reducedMotion ? 0 : 350);
    },
    setAutoRotate(on) {
      controls.autoRotate = on;
      controls.autoRotateSpeed = 0.8;
      return on;
    },
    setOverlay(o) {
      overlay = o;
    },
    setFire,
    setCandidates,
    setEligible(ids) {
      eligible = ids && ids.length ? new Set(ids) : null;
    },
    resize() {
      const w = host.clientWidth;
      const h = host.clientHeight;
      if (w && h) globe.width(w).height(h);
    },
    posOf(ref) {
      switch (ref.kind) {
        case 'hq':
          return world.hq;
        case 'station':
        case 'footprint':
          return world.stations.find((s) => s.id === ref.id) ?? null;
        case 'request':
          return world.requests.find((r) => r.id === ref.id) ?? null;
        case 'cloud':
          return world.clouds.find((c) => c.id === ref.id) ?? null;
        case 'missedPass':
          return world.missed.find((m) => m.id === ref.id) ?? null;
        case 'satellite':
          return posOfSat(ref.id, curT % SIM_WRAP_SEC);
        case 'earth':
          return { lat: 25, lng: 12 };
        case 'beam': {
          const [s] = ref.id.split('>');
          return posOfSat(s, curT % SIM_WRAP_SEC);
        }
        default:
          return null;
      }
    },
    destroy() {
      if (renderTimer !== undefined) clearInterval(renderTimer);
      spacecraftLabel?.remove();
      wind.destroy();
      satelliteModels.destroy();
      stars.destroy();
      spacecraftLight.removeFromParent();
      spacecraftFill.removeFromParent();
      globe._destructor?.();
    },
  };
  void deg;
  return api;
}
