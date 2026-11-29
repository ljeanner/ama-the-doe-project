import type { Speed } from './sim/clock';

export type ViewId = 'business' | 'today';
export type ObjectKind =
  | 'earth'
  | 'hq'
  | 'station'
  | 'satellite'
  | 'orbit'
  | 'footprint'
  | 'beam'
  | 'cloud'
  | 'request'
  | 'missedPass'
  | 'processStep'
  | 'painPoint'
  | 'regulation'
  | 'stake'
  | 'term'
  | 'puzzle';

export interface ObjRef {
  kind: ObjectKind;
  id: string;
}

export interface Filters {
  radar: boolean;
  optical: boolean;
  orbits: boolean;
  footprints: boolean;
  clouds: boolean;
  wind: boolean;
  labels: boolean;
  requests: boolean;
  missedPasses: boolean;
}

/** Which satellites are shown: by orbital plane (constellation) and by observed zone. */
export interface SatFilter {
  plane: 'all' | number;
  zone: 'all' | string;
}

export interface AppState {
  view: ViewId;
  selected: ObjRef | null;
  hovered: ObjRef | null;
  /** objects emphasised on the globe (others fade to 30%); null = no emphasis */
  highlight: ObjRef[] | null;
  sim: { speed: Speed; playing: boolean };
  filters: Filters;
  satFilter: SatFilter;
  scenario: { status: 'idle' | 'running' | 'paused' | 'done'; stepIndex: number };
  drawerOpen: boolean;
  aboutOpen: boolean;
}

type Listener = (s: AppState, prev: AppState) => void;

export class Store {
  state: AppState;
  private listeners = new Set<Listener>();

  constructor(initial: AppState) {
    this.state = initial;
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  set(patch: Partial<AppState>): void {
    const prev = this.state;
    this.state = { ...prev, ...patch };
    this.listeners.forEach((l) => l(this.state, prev));
  }

  setSatFilter(patch: Partial<SatFilter>): void {
    this.set({ satFilter: { ...this.state.satFilter, ...patch } });
  }

  setFilter(key: keyof Filters, value: boolean): void {
    this.set({ filters: { ...this.state.filters, [key]: value } });
  }
}

export const sameRef = (a: ObjRef | null, b: ObjRef | null): boolean =>
  a === b || (!!a && !!b && a.kind === b.kind && a.id === b.id);

export const initialState: AppState = {
  view: 'business',
  selected: null,
  hovered: null,
  highlight: null,
  sim: { speed: 60, playing: true },
  filters: {
    radar: true,
    optical: true,
    orbits: true,
    footprints: false,
    clouds: true,
    wind: false,
    labels: true,
    requests: false,
    missedPasses: false,
  },
  satFilter: { plane: 'all', zone: 'all' },
  scenario: { status: 'idle', stepIndex: -1 },
  drawerOpen: true,
  aboutOpen: false,
};
