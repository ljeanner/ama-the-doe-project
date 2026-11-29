import type { ImageMode, Observation } from '../sim/wildfire';

/** Procedural, deterministic illustrative imagery (no real satellite data). */

export const IMG_W = 640;
export const IMG_H = 400;

function hash(x: number, y: number, s: number): number {
  let h = (x * 374761393 + y * 668265263 + s * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}
function vnoise(x: number, y: number, s: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const a = hash(xi, yi, s);
  const b = hash(xi + 1, yi, s);
  const c = hash(xi, yi + 1, s);
  const d = hash(xi + 1, yi + 1, s);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
function fbm(x: number, y: number, s: number, oct = 4): number {
  let amp = 0.5;
  let f = 1;
  let sum = 0;
  for (let i = 0; i < oct; i++) {
    sum += amp * vnoise(x * f, y * f, s + i);
    amp *= 0.5;
    f *= 2;
  }
  return sum;
}
const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

interface Terrain {
  land: Float32Array;
  green: Float32Array;
  wobble: Float32Array;
}
let terrain: Terrain | null = null;
function getTerrain(): Terrain {
  if (terrain) return terrain;
  const n = IMG_W * IMG_H;
  const land = new Float32Array(n);
  const green = new Float32Array(n);
  const wobble = new Float32Array(n);
  for (let y = 0; y < IMG_H; y++)
    for (let x = 0; x < IMG_W; x++) {
      const i = y * IMG_W + x;
      const u = x / IMG_W;
      const v = y / IMG_H;
      const coast = 0.62 + 0.55 * (u - 0.5) - 0.6 * (v - 0.5) + (fbm(u * 5, v * 5, 11) - 0.5) * 0.5;
      land[i] = 1 - smooth(0.62, 0.66, coast + 0.04);
      green[i] = fbm(u * 9, v * 9, 3);
      wobble[i] = fbm(u * 6 + 4, v * 6 + 9, 21);
    }
  terrain = { land, green, wobble };
  return terrain;
}

export const MODE_LABEL: Record<ImageMode, string> = {
  optical: 'True colour',
  thermal: 'Thermal / SWIR',
  sar: 'Radar (SAR)',
};

export function drawObservation(canvas: HTMLCanvasElement, obs: Observation, mode: ImageMode): void {
  canvas.width = IMG_W;
  canvas.height = IMG_H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const img = ctx.createImageData(IMG_W, IMG_H);
  const d = img.data;
  const T = getTerrain();
  const pxPerKm = IMG_W / (obs.swathKm * 1.6);
  const r = obs.fireRadiusKm * pxPerKm;
  const cx = IMG_W * 0.46;
  const cy = IMG_H * 0.46;
  const wind = 0.35; // radians, towards the south-east
  const cw = Math.cos(wind);
  const sw = Math.sin(wind);
  const seed = obs.id.length + Math.round(obs.atSec / 600);

  for (let y = 0; y < IMG_H; y++)
    for (let x = 0; x < IMG_W; x++) {
      const i = y * IMG_W + x;
      const land = T.land[i];
      const g = T.green[i];
      const dx = x - cx;
      const dy = y - cy;
      const along = dx * cw + dy * sw;
      const across = -dx * sw + dy * cw;
      const dn = r > 0.5 ? Math.hypot(along / (1.35 * r), across / (0.8 * r)) - (T.wobble[i] - 0.5) * 0.5 : 9;
      const burned = land > 0.5 && dn < 0.88 ? 1 : 0;
      const downwind = Math.min(1, Math.max(0, 0.5 + along / (2.4 * Math.max(r, 1))));
      const front =
        land > 0.5 ? smooth(0.78, 0.92, dn) * (1 - smooth(0.95, 1.08, dn)) * (0.3 + 0.7 * downwind) : 0;
      let R = 0;
      let G = 0;
      let B = 0;
      if (mode === 'optical') {
        if (land < 0.5) {
          const w = 0.55 + 0.25 * fbm(x / 60, y / 60, 7);
          R = 16 * w;
          G = 52 * w + 20;
          B = 96 * w + 40;
        } else {
          const dry = fbm(x / 90, y / 90, 5);
          R = 70 + 70 * dry + 40 * (1 - g);
          G = 92 + 60 * g;
          B = 52 + 30 * dry;
        }
        if (burned) {
          const c = 22 + 22 * hash(x, y, seed);
          R = c + 8;
          G = c;
          B = c - 4;
        }
        R += front * 255;
        G += front * 140;
        B += front * 30;
        // smoke plume drifting downwind
        const sx = along / Math.max(r, 20);
        const sy = across / Math.max(r, 20);
        const plume =
          Math.exp(-(sy * sy) / (0.9 + 0.25 * Math.max(sx, 0))) * smooth(-0.6, 0.6, sx) * Math.min(1, r / 40);
        const smokeAmt = Math.min(0.82, plume * (0.55 + 0.5 * fbm(x / 40, y / 40, 17)));
        R += (200 - R) * smokeAmt;
        G += (198 - G) * smokeAmt;
        B += (196 - B) * smokeAmt;
      } else if (mode === 'thermal') {
        const base = land < 0.5 ? 6 : 14 + 20 * g;
        R = base + 10;
        G = base * 0.5;
        B = base * 1.4 + 16;
        if (burned) {
          const e = 0.35 + 0.35 * fbm(x / 25, y / 25, 29);
          R = 90 + 120 * e;
          G = 20 + 40 * e;
          B = 10;
        }
        const hot = Math.min(1, front * 1.25);
        R = R + (255 - R) * hot;
        G = G + (230 - G) * hot * hot;
        B = B + (150 - B) * hot * hot * hot;
      } else {
        const speckle = -Math.log(Math.max(1e-4, hash(x, y, seed + 5))) * 0.55;
        let amp = land < 0.5 ? 0.05 : 0.22 + 0.3 * g + 0.12 * fbm(x / 20, y / 20, 13);
        if (burned) amp *= 0.55;
        amp += front * 0.1;
        const v = Math.min(255, Math.pow(Math.min(1.2, amp * (0.4 + speckle)), 0.75) * 255);
        R = G = B = v;
      }
      if (mode !== 'sar' && obs.cloudPct > 0.05) {
        const c = obs.cloudPct;
        const n =
          fbm(x / 70, y / 70, 31 + seed) + 0.3 * c * Math.exp(-(dx * dx + dy * dy) / (IMG_H * IMG_H * 0.18));
        const cl = smooth(0.78 - 0.55 * c, 0.9 - 0.55 * c, n) * 0.96;
        const w = 218 + 30 * fbm(x / 25, y / 25, 41);
        R += (w - R) * cl;
        G += (w - G) * cl;
        B += (w + 4 - B) * cl;
      }
      const o = i * 4;
      d[o] = Math.min(255, Math.max(0, R));
      d[o + 1] = Math.min(255, Math.max(0, G));
      d[o + 2] = Math.min(255, Math.max(0, B));
      d[o + 3] = 255;
    }
  ctx.putImageData(img, 0, 0);

  // scale bar + north arrow
  ctx.fillStyle = 'rgba(0,0,0,0.55)';
  ctx.fillRect(14, IMG_H - 34, 120, 22);
  const bar = 5 * pxPerKm;
  ctx.fillStyle = '#fff';
  ctx.fillRect(22, IMG_H - 22, bar, 3);
  ctx.font = '11px system-ui, sans-serif';
  ctx.fillText('5 km', 30 + bar, IMG_H - 18);
  ctx.fillStyle = 'rgba(0,0,0,0.55)';
  ctx.fillRect(IMG_W - 34, 12, 22, 30);
  ctx.fillStyle = '#fff';
  ctx.fillText('N', IMG_W - 27, 36);
  ctx.beginPath();
  ctx.moveTo(IMG_W - 23, 15);
  ctx.lineTo(IMG_W - 19, 24);
  ctx.lineTo(IMG_W - 27, 24);
  ctx.fill();

  ctx.font = '600 11px system-ui, sans-serif';
  ctx.fillStyle = 'rgba(0,0,0,0.55)';
  ctx.fillRect(14, 12, 112, 20);
  ctx.fillStyle = '#fff';
  ctx.fillText('SIMULATED IMAGE', 22, 26);
  if (mode !== 'sar') {
    const txt = `Cloud cover ${Math.round(obs.cloudPct * 100)}%`;
    const w = ctx.measureText(txt).width + 16;
    ctx.fillStyle = 'rgba(0,0,0,0.55)';
    ctx.fillRect(IMG_W - 50 - w, IMG_H - 34, w, 22);
    ctx.fillStyle = '#fff';
    ctx.fillText(txt, IMG_W - 42 - w, IMG_H - 19);
  }
}
