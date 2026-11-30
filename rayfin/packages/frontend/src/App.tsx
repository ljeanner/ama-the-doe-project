import { useCallback, useEffect, useMemo, useState } from 'react';
import { ClipboardCheck, FileSearch, FlaskConical, ListChecks, Moon, Sun } from 'lucide-react';
import { useTheme } from './hooks/theme.context';
import { getRayfinClient } from './lib/rayfin-client';
import { buildDoe, DOE_EVENT_TYPES, entitled, ROLES, type Role, type Row } from './doe-data';
import { Requests } from './Requests';
import { Journey, type Local } from './Journey';
import { Approvals, Audit } from './Approvals';
import { Evals, EVAL_EVENT_TYPES, type EvalRow } from './Evals';

type View = 'requests' | 'approvals' | 'audit' | 'evals';
const nav: { id: View; label: string; icon: typeof ListChecks }[] = [
  { id: 'requests', label: 'Requests', icon: ListChecks }, { id: 'approvals', label: 'Approvals', icon: ClipboardCheck }, { id: 'audit', label: 'Audit', icon: FileSearch },
  { id: 'evals', label: 'Agent evals', icon: FlaskConical },
];

function App() {
  const { isDark, toggleTheme } = useTheme();
  const [rows, setRows] = useState<Row[]>([]);
  const [evalRows, setEvalRows] = useState<EvalRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [view, setView] = useState<View>('requests');
  const [openId, setOpenId] = useState<string | null>(null);
  const [role, setRole] = useState<Role>('Mission supervisor');
  const [local, setLocal] = useState<Record<string, Local>>({});
  const [log, setLog] = useState<string[]>([]);

  const load = useCallback(async () => {
    try {
      const client = await getRayfinClient();
      const data = await client.connectors.meridiancontrollakehouse.MeridianEvents
        .select(['eventId', 'eventType', 'requestId', 'instanceId', 'occurredAt', 'callId', 'payloadJson'])
        .where({ eventType: { in: DOE_EVENT_TYPES } }).orderBy({ occurredAt: 'desc' }).first(2000).execute();
      setRows(data as Row[]); setError(false);
      const evals = await client.connectors.meridiancontrollakehouse.MeridianEvents
        .select(['eventId', 'eventType', 'requestId', 'occurredAt', 'callId', 'correlationId', 'traceId', 'payloadJson'])
        .where({ eventType: { in: EVAL_EVENT_TYPES } }).orderBy({ occurredAt: 'desc' }).first(500).execute();
      setEvalRows(evals as EvalRow[]);
    } catch (reason) {
      console.error('Unable to read the Doe records.', reason); setError(true);
    } finally { setLoading(false); }
  }, []);
  useEffect(() => {
    const initial = window.setTimeout(() => void load(), 0);
    const timer = window.setInterval(() => void load(), 60_000);
    return () => { window.clearTimeout(initial); window.clearInterval(timer); };
  }, [load]);

  const doe = useMemo(() => buildDoe(rows), [rows]);
  const ownCustomer = useMemo(() => doe.requests.find(r => r.requestId === 'AR-1842')?.customer ?? '', [doe]);
  const requests = useMemo(() => doe.requests.filter(r => entitled(role, ownCustomer, r.customer)), [doe, role, ownCustomer]);
  const open = requests.find(r => r.requestId === openId);
  const record = (text: string) => setLog(l => [`${new Date().toISOString().slice(11, 19)} UTC · ${role} · ${text}`, ...l]);
  const openRequest = (id: string) => { setOpenId(id); setView('requests'); record(`viewed audit record ${id}`); };
  const asOf = doe.requests[0]?.asOf;

  return (
    <div className="flex h-screen bg-background font-base text-foreground">
      <nav aria-label="Main" className="flex w-48 shrink-0 flex-col gap-100 border-r border-border bg-card p-300 print:hidden">
        {nav.map(n => {
          const Icon = n.icon; const on = view === n.id;
          return <button key={n.id} type="button" aria-current={on ? 'page' : undefined} onClick={() => { setView(n.id); setOpenId(null); }}
            className={`flex items-center gap-200 rounded-md px-300 py-200 text-left text-300 ${on ? 'bg-primary font-semibold text-primary-foreground' : 'hover:bg-muted'}`}><Icon aria-hidden="true" className="icon-size-300" />{n.label}</button>;
        })}
      </nav>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex flex-wrap items-center justify-between gap-300 border-b border-border bg-card px-600 py-300 print:border-0">
          <div className="flex items-center gap-300">
            <h1 className="font-heading text-400 font-semibold">Doe Control Tower</h1>
            <span className="rounded-full border border-border px-200 py-100 text-200 text-muted-foreground">Meridian</span>
          </div>
          <div className="flex items-center gap-300 print:hidden">
            {asOf && <span className="text-200 text-muted-foreground">Data as of {new Date(asOf).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' })} UTC</span>}
            <label className="flex items-center gap-100 text-300">Viewing as
              <select className="rounded-md border border-border bg-card px-200 py-100" value={role} onChange={e => { setRole(e.target.value as Role); setOpenId(null); }}>{ROLES.map(r => <option key={r}>{r}</option>)}</select></label>
            <button type="button" onClick={toggleTheme} aria-label={isDark ? 'Switch to light theme' : 'Switch to dark theme'} className="rounded-md border border-border p-200">
              {isDark ? <Sun aria-hidden="true" className="icon-size-300" /> : <Moon aria-hidden="true" className="icon-size-300" />}</button>
          </div>
        </header>
        <main className="min-h-0 flex-1 overflow-auto p-600">
          {loading ? <p role="status" className="text-muted-foreground">Loading requests…</p>
            : error ? <p role="alert" className="rounded-md border border-border bg-card p-400">The Doe records could not be read. Retrying every minute.</p>
            : view === 'evals' ? <Evals rows={evalRows} />
            : doe.requests.length === 0 ? <p className="rounded-md border border-border bg-card p-600 text-center text-muted-foreground">No request recorded yet. Waiting for the planning cycle.</p>
            : view === 'approvals' ? <Approvals doe={doe} requests={requests} local={local} onOpen={openRequest} />
            : view === 'audit' ? <Audit doe={doe} requests={requests} role={role} log={log} onExport={(ids, kind) => record(`exported ${ids.length} audit record(s) as ${kind}`)} />
            : open ? <Journey doe={doe} req={open} role={role} ownCustomer={ownCustomer} local={local[open.requestId]} onBack={() => setOpenId(null)} onOpen={openRequest}
                onDecide={(id, decision, comment) => { setLocal(l => ({ ...l, [id]: { decision, comment, at: new Date().toISOString() } })); record(`${decision} the plan of ${id}`); }}
                onExport={(id, kind) => record(`exported audit record ${id} as ${kind}`)} />
            : <Requests doe={doe} requests={requests} onOpen={openRequest} />}
        </main>
      </div>
    </div>
  );
}

export default App;
