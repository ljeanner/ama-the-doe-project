import { useMemo, useState } from 'react';
import { countdown, riskRank, STAGE_ORDER, type Doe, type Req } from './doe-data';
import { Confidence, Pill, requestStatus, riskLabel, Time, waitingText } from './ui';

type Quick = 'approval' | 'risk' | 'low' | 'compliance' | 'hold';
const quick: { id: Quick; label: string; test: (r: Req) => boolean }[] = [
  { id: 'approval', label: 'Needs approval', test: r => r.status === 'needs_approval' },
  { id: 'risk', label: 'At risk', test: r => r.slaRisk === 'at_risk' || r.slaRisk === 'breached' },
  { id: 'low', label: 'Low confidence', test: r => r.confidence === 'Low' },
  { id: 'compliance', label: 'Compliance review', test: r => r.compliance },
  { id: 'hold', label: 'On hold', test: r => r.status === 'on_hold' },
];
const stageTitle: Record<string, string> = { intake: 'Intake & compliance', priority: 'Priority', plan: 'Acquisition plan', approval: 'Approval', downlink: 'Downlink & processing', delivery: 'Delivery' };
export const stageName = (key: string) => stageTitle[key] ?? key;

export function Requests({ doe, requests, onOpen }: { doe: Doe; requests: Req[]; onOpen: (id: string) => void }) {
  const [active, setActive] = useState<Quick[]>([]);
  const [customer, setCustomer] = useState(''); const [stage, setStage] = useState(''); const [from, setFrom] = useState(''); const [to, setTo] = useState(''); const [query, setQuery] = useState('');
  const customers = useMemo(() => [...new Set(requests.map(r => r.customer))].sort(), [requests]);
  const visible = useMemo(() => requests.filter(r =>
    active.every(id => quick.find(q => q.id === id)!.test(r)) && (!customer || r.customer === customer) && (!stage || r.stage === stage)
    && (!from || r.deadline.slice(0, 10) >= from) && (!to || r.deadline.slice(0, 10) <= to)
    && (!query || `${r.requestId} ${r.title} ${r.customer} ${r.area}`.toLowerCase().includes(query.toLowerCase()))
  ).sort((a, b) => riskRank[a.slaRisk] - riskRank[b.slaRisk] || a.deadline.localeCompare(b.deadline)), [requests, active, customer, stage, from, to, query]);
  const field = 'rounded-md border border-border bg-card px-300 py-200 text-300';

  return (
    <section aria-label="Requests" className="space-y-400">
      <div className="flex flex-wrap items-center gap-200">
        {quick.map(q => {
          const on = active.includes(q.id);
          return <button key={q.id} type="button" aria-pressed={on} onClick={() => setActive(on ? active.filter(a => a !== q.id) : [...active, q.id])}
            className={`rounded-full border px-300 py-100 text-300 ${on ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-card'}`}>
            {q.label} <span className="font-semibold">{requests.filter(q.test).length}</span></button>;
        })}
      </div>
      <div className="flex flex-wrap gap-200">
        <input className={`${field} w-64`} type="search" placeholder="Search request, customer or area" aria-label="Search" value={query} onChange={e => setQuery(e.target.value)} />
        <select className={field} aria-label="Customer" value={customer} onChange={e => setCustomer(e.target.value)}><option value="">All customers</option>{customers.map(c => <option key={c}>{c}</option>)}</select>
        <select className={field} aria-label="Stage" value={stage} onChange={e => setStage(e.target.value)}><option value="">All stages</option>{STAGE_ORDER.map(s => <option key={s} value={s}>{stageName(s)}</option>)}</select>
        <label className="flex items-center gap-100 text-300">Deadline from <input className={field} type="date" value={from} onChange={e => setFrom(e.target.value)} /></label>
        <label className="flex items-center gap-100 text-300">to <input className={field} type="date" value={to} onChange={e => setTo(e.target.value)} /></label>
      </div>
      <div className="overflow-x-auto rounded-lg border border-border bg-card">
        <table className="w-full text-left text-300">
          <thead className="border-b border-border text-200 uppercase tracking-wide text-muted-foreground">
            <tr>{['Status', 'Request', 'Customer', 'SLA class', 'Current stage', 'Deadline', 'SLA risk', 'Confidence', 'Waiting for'].map(h => <th key={h} scope="col" className="px-300 py-200 font-semibold">{h}</th>)}</tr>
          </thead>
          <tbody>
            {visible.map(r => {
              const left = countdown(r.deadline, r.asOf);
              return (
                <tr key={r.requestId} className="border-b border-border last:border-0 hover:bg-muted/50">
                  <td className="px-300 py-200"><Pill color={requestStatus[r.status].color}>{requestStatus[r.status].label}</Pill></td>
                  <td className="px-300 py-200"><button type="button" onClick={() => onOpen(r.requestId)} className="text-left font-semibold underline-offset-2 hover:underline">
                    <span className="font-mono text-200 font-normal text-muted-foreground">{r.requestId}</span><br />{r.title}</button></td>
                  <td className="px-300 py-200">{r.customer}</td>
                  <td className="px-300 py-200">{r.sla}</td>
                  <td className="px-300 py-200">{stageName(r.stage)}</td>
                  <td className="px-300 py-200"><Time iso={r.deadline} />{left && <div className="text-200 font-semibold text-amber-700 dark:text-amber-300">{left}</div>}</td>
                  <td className="px-300 py-200"><Pill color={riskLabel[r.slaRisk].color}>{riskLabel[r.slaRisk].label}</Pill></td>
                  <td className="px-300 py-200"><Confidence level={r.confidence} reasons={(doe.stages.get(r.requestId) ?? []).filter(s => s.confidence === r.confidence && s.status !== 'not_started').slice(0, 1).flatMap(s => [s.confidenceReasons.track, s.confidenceReasons.evidence, s.confidenceReasons.clarity].filter(x => x.level === r.confidence))} /></td>
                  <td className="px-300 py-200">{waitingText(r)}</td>
                </tr>
              );
            })}
            {visible.length === 0 && <tr><td colSpan={9} className="px-300 py-600 text-center text-muted-foreground">No request matches these filters.</td></tr>}
          </tbody>
        </table>
      </div>
    </section>
  );
}
