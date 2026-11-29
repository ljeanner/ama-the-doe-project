import { useState } from 'react';
import { AlertTriangle, ArrowLeft, Download, ExternalLink, MessageSquare, Printer } from 'lucide-react';
import { canApprove, countdown, entitled, pendingDecision, stageFlags, type Doe, type Req, type Role, type Source, type Stage } from './doe-data';
import { Confidence, Pill, requestStatus, riskLabel, stageStatus, Time, tone, waitingText } from './ui';

export interface Local { decision: 'approved' | 'rejected'; at: string; comment: string }

export function auditRecord(doe: Doe, req: Req, role: Role) {
  return {
    exportedAt: new Date().toISOString(), exportedByRole: role, request: req, stages: doe.stages.get(req.requestId) ?? [], humanDecisions: doe.decisions.get(req.requestId) ?? [],
    planHistory: doe.plans.get(req.requestId) ?? [], impact: doe.impacts.get(req.requestId) ?? [],
    calibration: 'Share of High-confidence stages accepted without any human change is checked monthly against the target agreed with the business.',
  };
}
export function download(name: string, data: unknown) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  const a = document.createElement('a'); a.href = url; a.download = name; a.click(); URL.revokeObjectURL(url);
}

function SourceItem({ s }: { s: Source }) {
  return (
    <li className="rounded-md border border-border p-200 text-300">
      <div className="flex flex-wrap items-center gap-200">
        <Pill color="slate">{s.type}</Pill>
        {s.link ? <a href={s.link} target="_blank" rel="noreferrer" className="font-semibold underline">{s.title}</a> : <span className="font-semibold">{s.title}</span>}
        {s.flags.includes('unconfirmed') && <Pill color="amber"><AlertTriangle aria-hidden="true" className="icon-size-200" />Not confirmed by the system</Pill>}
        {s.flags.includes('outdated') && <Pill color="amber"><AlertTriangle aria-hidden="true" className="icon-size-200" />Outdated source</Pill>}
      </div>
      <p className="mt-100 text-200 text-muted-foreground">
        {s.ref && <><span className="font-mono">{s.ref}</span> · </>}{s.version && <>{s.version} · </>}{s.where && <>{s.where} · </>}{s.asOf && <>data as of <Time iso={s.asOf} /></>}
      </p>
    </li>
  );
}

function StageBlock({ stage, children }: { stage: Stage; children?: React.ReactNode }) {
  const st = stageStatus[stage.status]; const flags = stageFlags(stage);
  const idle = stage.status === 'not_started';
  return (
    <li className="relative pl-600">
      <span aria-hidden="true" className={`absolute left-0 top-200 size-300 rounded-full ${idle ? 'bg-border' : 'bg-primary'}`} />
      <article aria-label={stage.title} className={`rounded-lg border border-border bg-card p-400 ${idle ? 'opacity-80' : ''}`}>
        <header className="flex flex-wrap items-center justify-between gap-200">
          <div><h3 className="font-heading text-400 font-semibold">{stage.title}</h3><p className="text-200 text-muted-foreground">{stage.agent}</p></div>
          <div className="flex items-center gap-200">
            <Pill color={st.color}>{st.label}</Pill>
            {!idle && stage.status !== 'skipped' && <Confidence level={stage.confidence} reasons={stage.confidenceReasons} />}
          </div>
        </header>
        <p className="mt-300 text-300">{stage.summary}</p>
        {stage.issues.length > 0 && <ul className="mt-200 space-y-100">{stage.issues.map(i => <li key={i} className={`flex items-start gap-200 rounded-md px-200 py-100 text-300 ${tone.amber}`}><AlertTriangle aria-hidden="true" className="icon-size-300 mt-[2px] shrink-0" />{i}</li>)}</ul>}
        {stage.decision && !idle && <p className="mt-300 text-300"><strong>Decision:</strong> {stage.decision}. <strong>Why:</strong> {stage.reason}</p>}
        {flags.includes('Unsupported decision') && <p className={`mt-200 inline-flex items-center gap-100 rounded-md px-200 py-100 text-300 ${tone.red}`}><AlertTriangle aria-hidden="true" className="icon-size-300" />Unsupported decision: no source is cited.</p>}
        {stage.people.length > 0 && <ul className="mt-300 space-y-100 text-300">{stage.people.map(p => <li key={p.name + p.at}><strong>{p.name}</strong>, {p.role}: {p.action} (<Time iso={p.at} />)</li>)}</ul>}
        {stage.actions.length > 0 && <ul className="mt-300 list-disc space-y-100 pl-400 text-300 text-muted-foreground">{stage.actions.map(a => <li key={a}>{a}</li>)}</ul>}
        {children}
        {stage.sources.length > 0 && <details className="mt-300"><summary className="cursor-pointer text-300 font-semibold">Sources ({stage.sources.length})</summary><ul className="mt-200 space-y-200">{stage.sources.map(s => <SourceItem key={s.title + s.ref} s={s} />)}</ul></details>}
        <p className="mt-300 text-200 text-muted-foreground">{idle ? 'Not started yet.' : <>Started <Time iso={stage.start} />{stage.end ? <> · ended <Time iso={stage.end} /></> : ' · still open'}</>}</p>
      </article>
    </li>
  );
}

export function Journey({ doe, req, role, ownCustomer, local, onBack, onOpen, onDecide, onExport }: {
  doe: Doe; req: Req; role: Role; ownCustomer: string; local?: Local; onBack: () => void; onOpen: (id: string) => void;
  onDecide: (id: string, decision: 'approved' | 'rejected', comment: string) => void; onExport: (id: string, kind: string) => void;
}) {
  const stages = doe.stages.get(req.requestId) ?? [];
  const plans = doe.plans.get(req.requestId) ?? []; const impacts = doe.impacts.get(req.requestId) ?? [];
  const pending = local ? undefined : pendingDecision(doe.decisions.get(req.requestId));
  const [comment, setComment] = useState('');
  const left = countdown(req.deadline, req.asOf);
  const asked = encodeURIComponent(`Tell me about request ${req.requestId} (${req.title}).`);
  const btn = 'inline-flex items-center gap-100 rounded-md border border-border bg-card px-300 py-200 text-300 hover:bg-muted';

  return (
    <div className="space-y-400">
      <button type="button" onClick={onBack} className={`${btn} print:hidden`}><ArrowLeft aria-hidden="true" className="icon-size-300" />All requests</button>
      <header className="rounded-lg border border-border bg-card p-400">
        <div className="flex flex-wrap items-start justify-between gap-300">
          <div>
            <p className="font-mono text-200 text-muted-foreground">{req.requestId}</p>
            <h2 className="font-heading text-500 font-semibold">{req.title}</h2>
            <p className="mt-100 text-300">{req.customer} · {req.sla} SLA · {req.sensor} · {req.product} · {req.area}</p>
          </div>
          <div className="flex flex-wrap items-center gap-200">
            <Pill color={requestStatus[req.status].color}>{requestStatus[req.status].label}</Pill>
            <Pill color={riskLabel[req.slaRisk].color}>{riskLabel[req.slaRisk].label}</Pill>
            <Confidence level={req.confidence} reasons={stages.filter(s => s.confidence === req.confidence && s.status !== 'not_started').flatMap(s => [s.confidenceReasons.track, s.confidenceReasons.evidence, s.confidenceReasons.clarity].filter(x => x.level === req.confidence))} label={`${req.confidence} confidence`} />
          </div>
        </div>
        <p className="mt-300 text-400">{req.outcome}</p>
        <p className="mt-100 text-300 text-muted-foreground">Deadline <Time iso={req.deadline} />{left && <> · <strong className="text-amber-700 dark:text-amber-300">{left}</strong></>} · Waiting for: {waitingText(req)}</p>
      </header>

      <div className="flex flex-wrap gap-200 print:hidden">
        <a className={btn} href={`https://teams.microsoft.com/l/chat/0/0?message=${asked}`} target="_blank" rel="noreferrer"><MessageSquare aria-hidden="true" className="icon-size-300" />Ask about this request</a>
        <button type="button" className={btn} onClick={() => { download(`${req.requestId}-audit.json`, auditRecord(doe, req, role)); onExport(req.requestId, 'JSON'); }}><Download aria-hidden="true" className="icon-size-300" />Export audit record (JSON)</button>
        <button type="button" className={btn} onClick={() => { onExport(req.requestId, 'PDF'); window.print(); }}><Printer aria-hidden="true" className="icon-size-300" />Export audit record (PDF)</button>
        <a className="ml-auto self-center text-200 text-muted-foreground underline" href={req.traceUrl} target="_blank" rel="noreferrer">Technical trace <ExternalLink aria-hidden="true" className="inline icon-size-200" /></a>
      </div>

      <div className="grid gap-400 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <ol className="space-y-300 border-l border-border" aria-label="Request journey">
          {stages.map(s => (
            <StageBlock key={s.key} stage={s}>
              {s.key === 'approval' && (pending || local) && (
                <div className="mt-300 rounded-md border border-border bg-muted/40 p-300 text-300 print:hidden">
                  {local ? <p><strong>{local.decision === 'approved' ? 'Approved' : 'Rejected'}</strong> as {role} at <Time iso={local.at} />. Demo mode: recorded in this session only, not sent to the Planning API.{local.comment && <> Comment: {local.comment}</>}</p> : pending && <>
                    <p><strong>What changes:</strong> {pending.before} → {pending.after}</p>
                    {pending.cutoff && <p>Uplink cut-off: <Time iso={pending.cutoff} /></p>}
                    {canApprove(role) ? <div className="mt-200 space-y-200">
                      <label className="block">Comment (optional)<input className="mt-100 w-full rounded-md border border-border bg-card px-300 py-200" value={comment} onChange={e => setComment(e.target.value)} /></label>
                      <div className="flex gap-200">
                        <button type="button" className="rounded-md bg-primary px-400 py-200 font-semibold text-primary-foreground" onClick={() => onDecide(req.requestId, 'approved', comment)}>Approve</button>
                        <button type="button" className={btn} onClick={() => onDecide(req.requestId, 'rejected', comment)}>Reject</button>
                      </div>
                    </div> : <p className="mt-200 text-muted-foreground">Only a mission supervisor can approve or reject this plan.</p>}
                  </>}
                </div>
              )}
            </StageBlock>
          ))}
        </ol>

        <aside aria-label="Impact and plan history" className="space-y-400">
          <section className="rounded-lg border border-border bg-card p-400">
            <h3 className="font-heading text-300 font-semibold">Impact on other requests</h3>
            {impacts.length === 0 ? <p className="mt-200 text-300 text-muted-foreground">No other request was moved or postponed because of this one.</p> :
              <ul className="mt-200 space-y-200 text-300">{impacts.map(i => entitled(role, ownCustomer, i.otherCustomer)
                ? <li key={i.otherId}><button type="button" className="font-mono underline" onClick={() => onOpen(i.otherId)}>{i.otherId}</button> ({i.otherCustomer}): {i.text}</li>
                : <li key={i.otherId}>A higher-priority request was affected.</li>)}</ul>}
          </section>
          <section className="rounded-lg border border-border bg-card p-400">
            <h3 className="font-heading text-300 font-semibold">Plan history</h3>
            {plans.length === 0 ? <p className="mt-200 text-300 text-muted-foreground">No plan yet. Waiting for the planning cycle.</p> :
              <ol className="mt-200 space-y-200 text-300">{plans.map(p => <li key={p.version}><strong>{p.version}</strong> · <Time iso={p.at} /><br />{p.summary}: {p.changes}</li>)}</ol>}
          </section>
        </aside>
      </div>
    </div>
  );
}
