import { useMemo, useState } from 'react';
import { Download } from 'lucide-react';
import { pendingDecision, type Doe, type Req } from './doe-data';
import { auditRecord, download, type Local } from './Journey';
import { Confidence, Pill, Time } from './ui';
import { stageName } from './Requests';
import type { Role } from './doe-data';

export function Approvals({ doe, requests, local, onOpen }: { doe: Doe; requests: Req[]; local: Record<string, Local>; onOpen: (id: string) => void }) {
  const items = requests.map(r => ({ r, d: pendingDecision(doe.decisions.get(r.requestId)) })).filter(x => x.d && x.d.stage === 'approval' && !local[x.r.requestId]);
  if (items.length === 0) return <p className="rounded-lg border border-border bg-card p-600 text-center text-muted-foreground">No plan is waiting for a person right now.</p>;
  return (
    <section aria-label="Approvals" className="space-y-300">
      {items.map(({ r, d }) => {
        const upstream = (doe.stages.get(r.requestId) ?? []).filter(s => ['intake', 'priority', 'plan'].includes(s.key));
        const minutes = d?.cutoff ? Math.round((new Date(d.cutoff).getTime() - new Date(r.asOf).getTime()) / 60000) : 0;
        return (
          <article key={r.requestId} className="rounded-lg border border-border bg-card p-400">
            <div className="flex flex-wrap items-start justify-between gap-300">
              <div><p className="font-mono text-200 text-muted-foreground">{r.requestId} · plan {d?.planVersion}</p><h3 className="font-heading text-400 font-semibold">{r.title}</h3><p className="text-300">{r.customer} · {r.sla} SLA</p></div>
              <Pill color="amber">{minutes > 0 ? `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')} min before uplink cut-off` : 'Cut-off passed'}</Pill>
            </div>
            <p className="mt-300 text-300"><strong>What changes:</strong> {d?.before} → {d?.after}</p>
            <div className="mt-200 flex flex-wrap items-center gap-200 text-300">Confidence of the stages behind this plan:
              {upstream.map(s => <span key={s.key} className="inline-flex items-center gap-100">{stageName(s.key)} <Confidence level={s.confidence} reasons={s.confidenceReasons} /></span>)}</div>
            <button type="button" onClick={() => onOpen(r.requestId)} className="mt-300 rounded-md bg-primary px-400 py-200 text-300 font-semibold text-primary-foreground">Open request journey</button>
          </article>
        );
      })}
    </section>
  );
}

export function Audit({ doe, requests, role, log, onExport }: { doe: Doe; requests: Req[]; role: Role; log: string[]; onExport: (ids: string[], kind: string) => void }) {
  const [query, setQuery] = useState(''); const [stage, setStage] = useState(''); const [outcome, setOutcome] = useState(''); const [verdict, setVerdict] = useState(''); const [approver, setApprover] = useState(''); const [from, setFrom] = useState(''); const [to, setTo] = useState('');
  const rows = useMemo(() => requests.map(r => {
    const stages = doe.stages.get(r.requestId) ?? [];
    const verdictText = stages.flatMap(s => s.sources).find(s => s.type === 'Deterministic verdict')?.title ?? '';
    const people = [...new Set([...(doe.decisions.get(r.requestId) ?? []).filter(d => d.who).map(d => d.who), ...stages.flatMap(s => s.people.map(p => p.name))])];
    return { r, verdict: /AMBER/.test(verdictText) ? 'AMBER' : /GREEN/.test(verdictText) ? 'GREEN' : 'None', people };
  }).filter(({ r, verdict: v, people }) =>
    (!query || `${r.requestId} ${r.title} ${r.customer}`.toLowerCase().includes(query.toLowerCase())) && (!stage || r.stage === stage) && (!outcome || r.status === outcome)
    && (!verdict || v === verdict) && (!approver || people.some(p => p.toLowerCase().includes(approver.toLowerCase())))
    && (!from || r.submittedAt.slice(0, 10) >= from) && (!to || r.submittedAt.slice(0, 10) <= to)), [doe, requests, query, stage, outcome, verdict, approver, from, to]);
  const field = 'rounded-md border border-border bg-card px-300 py-200 text-300';
  const exportRows = () => { download('audit-records.json', rows.map(x => auditRecord(doe, x.r, role))); onExport(rows.map(x => x.r.requestId), 'JSON'); };

  return (
    <section aria-label="Audit" className="space-y-400">
      <p className="text-300 text-muted-foreground">Records are read-only and append-only: a correction is a new record. Every view and export is logged.</p>
      <div className="flex flex-wrap gap-200">
        <input className={`${field} w-56`} type="search" aria-label="Search" placeholder="Request or customer" value={query} onChange={e => setQuery(e.target.value)} />
        <select className={field} aria-label="Stage" value={stage} onChange={e => setStage(e.target.value)}><option value="">All stages</option>{['intake', 'priority', 'plan', 'approval', 'downlink', 'delivery'].map(s => <option key={s} value={s}>{stageName(s)}</option>)}</select>
        <select className={field} aria-label="Outcome" value={outcome} onChange={e => setOutcome(e.target.value)}><option value="">All outcomes</option><option value="delivered">Delivered</option><option value="ready">Ready</option><option value="needs_approval">Needs approval</option><option value="on_hold">On hold</option></select>
        <select className={field} aria-label="Compliance verdict" value={verdict} onChange={e => setVerdict(e.target.value)}><option value="">All verdicts</option><option>GREEN</option><option>AMBER</option></select>
        <input className={field} aria-label="Approver" placeholder="Approver" value={approver} onChange={e => setApprover(e.target.value)} />
        <label className="flex items-center gap-100 text-300">Submitted from <input className={field} type="date" value={from} onChange={e => setFrom(e.target.value)} /></label>
        <label className="flex items-center gap-100 text-300">to <input className={field} type="date" value={to} onChange={e => setTo(e.target.value)} /></label>
        <button type="button" onClick={exportRows} disabled={!rows.length} className={`${field} ml-auto inline-flex items-center gap-100`}><Download aria-hidden="true" className="icon-size-300" />Export {rows.length} record{rows.length === 1 ? '' : 's'} (JSON)</button>
      </div>
      <div className="overflow-x-auto rounded-lg border border-border bg-card">
        <table className="w-full text-left text-300">
          <thead className="border-b border-border text-200 uppercase tracking-wide text-muted-foreground"><tr>{['Request', 'Customer', 'Outcome', 'Compliance verdict', 'Approvers', 'Submitted', 'Confidence'].map(h => <th key={h} scope="col" className="px-300 py-200">{h}</th>)}</tr></thead>
          <tbody>{rows.map(({ r, verdict: v, people }) => (
            <tr key={r.requestId} className="border-b border-border last:border-0">
              <td className="px-300 py-200"><span className="font-mono text-200 text-muted-foreground">{r.requestId}</span><br />{r.title}</td><td className="px-300 py-200">{r.customer}</td>
              <td className="px-300 py-200">{r.outcome}</td><td className="px-300 py-200">{v}</td><td className="px-300 py-200">{people.join(', ') || '—'}</td>
              <td className="px-300 py-200"><Time iso={r.submittedAt} /></td><td className="px-300 py-200"><Confidence level={r.confidence} /></td>
            </tr>))}
            {rows.length === 0 && <tr><td colSpan={7} className="px-300 py-600 text-center text-muted-foreground">No audit record matches this search.</td></tr>}</tbody>
        </table>
      </div>
      <details className="rounded-lg border border-border bg-card p-300 text-300"><summary className="cursor-pointer font-semibold">Access log, this session ({log.length})</summary>
        {log.length === 0 ? <p className="mt-200 text-muted-foreground">No view or export yet.</p> : <ul className="mt-200 space-y-100">{log.map((l, i) => <li key={i}>{l}</li>)}</ul>}</details>
    </section>
  );
}
