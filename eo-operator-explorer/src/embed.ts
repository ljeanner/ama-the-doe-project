import './styles/embed.css';
import { createGlobe, webglAvailable, type GlobeApi } from './globe/globe';
import { buildWorld, SIM_WRAP_SEC } from './sim/world';
import { SimClock } from './sim/clock';
import { initialState } from './store';

const host = document.querySelector<HTMLElement>('#globe')!;
const status = document.querySelector<HTMLElement>('#embed-status')!;
const playback = document.querySelector<HTMLButtonElement>('#playback')!;
const time = document.querySelector<HTMLElement>('#simulation-time')!;
const motion = matchMedia('(prefers-reduced-motion: reduce)');
const world = buildWorld();
const clock = new SimClock(SIM_WRAP_SEC);
let globe: GlobeApi | null = null;
let frame = 0;
let last = 0;

function report(state: 'ready' | 'error', message?: string): void {
  if (window.parent !== window)
    window.parent.postMessage({ type: 'eo-explorer-preview', state, message }, location.origin);
}

function updatePlayback(): void {
  playback.textContent = clock.playing ? 'Pause' : 'Play';
  playback.setAttribute('aria-pressed', String(clock.playing));
  time.textContent = clock.playing ? '60×' : 'PAUSED';
}

function animate(now: number): void {
  const dt = last ? Math.min((now - last) / 1000, 0.1) : 0;
  last = now;
  if (!document.hidden && clock.playing) clock.tick(dt);
  globe?.update(clock.tSec, !document.hidden && clock.playing ? dt : 0);
  host.dataset.simulationTime = String(clock.tSec);
  frame = requestAnimationFrame(animate);
}

playback.addEventListener('click', () => {
  clock.toggle();
  updatePlayback();
});
motion.addEventListener('change', () => {
  if (motion.matches) clock.pause();
  updatePlayback();
});
host.addEventListener('keydown', (event) => {
  const rotations: Record<string, [number, number]> = {
    ArrowLeft: [-8, 0],
    ArrowRight: [8, 0],
    ArrowUp: [0, 8],
    ArrowDown: [0, -8],
  };
  const rotation = rotations[event.key];
  if (rotation) globe?.rotate(...rotation);
  else if (event.key === '+' || event.key === '=') globe?.zoom(0.85);
  else if (event.key === '-') globe?.zoom(1.15);
  else return;
  event.preventDefault();
});
const resize = new ResizeObserver(() => globe?.resize());
resize.observe(host);
window.addEventListener(
  'pagehide',
  () => {
    cancelAnimationFrame(frame);
    resize.disconnect();
    globe?.destroy();
  },
  { once: true },
);

try {
  if (!webglAvailable())
    throw new Error('WebGL is unavailable. Open the full Explorer on a compatible device.');
  globe = createGlobe(host, world, {
    reducedMotion: true,
    maxPixelRatio: 1.5,
    frameRateLimit: 30,
    onPick: (ref) => globe?.setSelected(ref),
    onHover: () => {},
  });
  globe.applyFilters({ ...initialState.filters, labels: false, requests: false, missedPasses: false });
  globe.applySatFilter(initialState.satFilter);
  if (motion.matches) clock.pause();
  updatePlayback();
  status.hidden = true;
  frame = requestAnimationFrame(animate);
  report('ready');
} catch (error) {
  console.error('Embedded Explorer failed:', error);
  const message = error instanceof Error ? error.message : 'The constellation preview could not be started.';
  status.textContent = message;
  status.setAttribute('role', 'alert');
  playback.disabled = true;
  report('error', message);
}
