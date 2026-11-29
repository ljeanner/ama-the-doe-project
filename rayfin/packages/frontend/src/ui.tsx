import { useState, type ReactNode } from 'react';
import type { Level, Req, Reason, Stage, StageStatus } from './doe-data';

export const tone = {
  green: 'bg-emerald-100 text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-200',
  blue: 'bg-sky-100 text-sky-900 dark:bg-sky-900/40 dark:text-sky-200',
  amber: 'bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-200',
  red: 'bg-red-100 text-red-900 dark:bg-red-900/40 dark:text-red-200',
  slate: 'bg-slate-100 text-slate-800 dark:bg-slate-700/50 dark:text-slate-200',
};

export const fmt = (iso: string) => iso ? new Date(iso).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' }) + ' UTC' : '';
export function Time({ iso }: { iso: string }) {
  if (!iso) return <span>—</span>;
  return <time dateTime={iso} title={`Local time: ${new Date(iso).toLocaleString()}`}>{fmt(iso)}</time>;
}

export function Pill({ color, children }: { color: keyof typeof tone; children: ReactNode }) {
  return <span className={`inline-flex items-center gap-100 whitespace-nowrap rounded-full px-200 py-100 text-200 font-semibold ${tone[color]}`}>{children}</span>;
}

export const requestStatus: Record<Req['status'], { label: string; color: keyof typeof tone }> = {
  needs_approval: { label: 'Needs approval', color: 'amber' }, on_hold: { label: 'On hold', color: 'amber' }, ready: { label: 'Ready', color: 'green' }, delivered: { label: 'Delivered', color: 'green' },
};
export const stageStatus: Record<StageStatus, { label: string; color: keyof typeof tone }> = {
  done: { label: 'Done', color: 'green' }, in_progress: { label: 'In progress', color: 'blue' }, waiting: { label: 'Waiting for a person', color: 'amber' },
  blocked: { label: 'Blocked', color: 'red' }, skipped: { label: 'Skipped', color: 'slate' }, not_started: { label: 'Not started', color: 'slate' },
};
export const riskLabel: Record<Req['slaRisk'], { label: string; color: keyof typeof tone }> = {
  on_track: { label: 'On track', color: 'green' }, at_risk: { label: 'At risk', color: 'amber' }, breached: { label: 'Breached', color: 'red' }, met: { label: 'Met', color: 'green' },
};

const glyph: Record<Level, string> = { High: '●', Medium: '◐', Low: '○' };
export function Confidence({ level, reasons, label }: { level: Level; reasons?: Stage['confidenceReasons'] | Reason[]; label?: string }) {
  const [open, setOpen] = useState(false);
  const list = reasons ? (Array.isArray(reasons) ? reasons : [reasons.track, reasons.evidence, reasons.clarity]) : [];
  return (
    <span className="relative inline-block">
      <button type="button" aria-expanded={open} disabled={!list.length} onClick={() => setOpen(!open)}
        className="inline-flex items-center gap-100 rounded-full border border-border bg-card px-200 py-100 text-200 font-semibold disabled:cursor-default">
        <span aria-hidden="true">{glyph[level]}</span>{label ?? level}<span className="sr-only"> confidence</span>
      </button>
      {open && <div role="note" className="absolute left-0 z-10 mt-100 w-[22rem] rounded-md border border-border bg-card p-300 text-300 font-normal shadow-lg">
        <ul className="space-y-200">{list.map(r => <li key={r.text}><span aria-hidden="true">{glyph[r.level]}</span> <strong>{r.level}</strong>: {r.text}</li>)}</ul>
        <p className="mt-200 text-200 text-muted-foreground">The weakest of the three checks decides the level.</p>
      </div>}
    </span>
  );
}

export const waitingText = (r: Req) => r.waitingKind === 'none' ? 'Nothing' : r.waitingKind === 'person' ? `Person: ${r.waitingFor}` : `Agent: ${r.waitingFor}`;
