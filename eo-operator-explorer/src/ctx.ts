import type { GlobeApi } from './globe/globe';
import type { ScenarioPlan } from './sim/scenario';
import type { SimClock } from './sim/clock';
import type { World } from './sim/world';
import type { ObjRef, Store } from './store';

export interface Ctx {
  world: World;
  clock: SimClock;
  store: Store;
  scenario: ScenarioPlan;
  globe: GlobeApi | null;
  /** Select an object / term. `emphasise` fades everything not linked to it. */
  select(ref: ObjRef | null, opts?: { emphasise?: boolean; fly?: boolean }): void;
  /** Simulation time wrapped to the data horizon. */
  simT(): number;
  reducedMotion: boolean;
}

export const $ = <T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode = document): T =>
  root.querySelector(sel) as T;

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string> = {},
  html = '',
): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (html) e.innerHTML = html;
  return e;
}
