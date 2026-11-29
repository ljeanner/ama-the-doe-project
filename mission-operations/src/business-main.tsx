import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { SystemId } from '../server/operations';
import type { OperationsSnapshot, PortalData } from '../server/service';
import { Customer } from './workspaces/Customer';
import { Tasking } from './workspaces/Tasking';
import { Planning } from './workspaces/Planning';
import { Control } from './workspaces/Control';
import { Ground } from './workspaces/Ground';
import { Production } from './workspaces/Production';
import { Delivery } from './workspaces/Delivery';
import { Home, Overview, Workbench } from './workspaces/Overview';
import { Card, Status, Tabs, day, href, isActive, spaces, time, type Act } from './workspaces/shared';
import { AppBacklog, TicketPanel } from './workspaces/AppBacklog';
import { ScenarioClock, type ClockAction } from './workspaces/ScenarioClock';
import { SimpleOperations } from './workspaces/SimpleOperations';
import { applications } from '../server/applications';
import { ApplicationScope } from './workspaces/ApplicationScope';
import { DemoApiPanel } from './workspaces/DemoApiPanel';
import { AgentPanel } from './workspaces/AgentPanel';
import './business.css';

type Space = SystemId | 'home' | 'workbench';
function route() {
  const [raw, query] = location.hash.slice(1).split('?');
  const aliases: Record<string, Space> = { request: 'portal', overview: 'occ', delivery: 'production', planning: 'planner', constellation: 'planner', downlink: 'ground', processing: 'production', data: 'workbench', emergency: 'tasking' };
  const space: Space = spaces.some(space => space.id === raw) || ['home', 'workbench', 'occ'].includes(raw) ? raw as Space : aliases[raw] ?? 'portal';
  const params = new URLSearchParams(query);
  const view = space === 'production' && (raw === 'delivery' || params.get('view') === 'delivery') ? 'delivery' : space === 'production' && params.get('view') === 'catalogue' ? 'catalogue' : space === 'tasking' && params.get('view') === 'detail' ? 'detail' : ['planner', 'ground', 'control', 'production'].includes(space) && params.get('view') === 'detail' ? 'detail' : 'workflow';
  return { space, view, request: params.get('request') ?? params.get('order') ?? 'AR-1842' };
}
async function api<T>(url: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const response = await fetch(url, { signal, ...(body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) });
  if (!response.ok) {
    const data = await response.json() as { error?: string };
    throw new Error(data.error ?? `Request failed (${response.status}).`);
  }
  return response.json() as Promise<T>;
}
function App() {
  const [navigation, setNavigation] = useState(route);
  const [data, setData] = useState<OperationsSnapshot | null>(null);
  const [portal, setPortal] = useState<PortalData | null>(null);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [advanced, setAdvanced] = useState(false);
  const mutation = useRef(false);
  const customer = navigation.space === 'portal';
  useEffect(() => {
    const handler = () => { setNavigation(route()); setAdvanced(false); setMessage(''); setError(''); };
    addEventListener('hashchange', handler);
    return () => removeEventListener('hashchange', handler);
  }, []);
  const acceptSnapshot = useCallback((value: OperationsSnapshot) => setData(current => !current || value.state.revision >= current.state.revision ? value : current), []);
  const acceptPortal = useCallback((value: PortalData) => setPortal(current => !current || value.revision >= current.revision ? value : current), []);
  useEffect(() => {
    const controller = new AbortController();
    let fetching = false;
    if (customer) setData(null);
    else setPortal(null);
    const load = async () => {
      if (fetching || mutation.current) return;
      fetching = true;
      try {
        if (customer) acceptPortal(await api<PortalData>('/api/customer', undefined, controller.signal));
        else acceptSnapshot(await api<OperationsSnapshot>('/api/snapshot', undefined, controller.signal));
      } catch (error) {
        if (!controller.signal.aborted) setError(error instanceof Error ? error.message : 'Operational data could not be loaded.');
      } finally { fetching = false; }
    };
    void load();
    const timer = setInterval(() => void load(), 1000);
    return () => { controller.abort(); clearInterval(timer); };
  }, [customer, acceptSnapshot, acceptPortal]);
  const act: Act = async action => {
    if (mutation.current) return;
    const revision = customer ? portal?.revision : data?.state.revision;
    if (!revision) { setError('Load the current request before making a change.'); return; }
    mutation.current = true; setBusy(true); setError(''); setMessage('');
    try {
      if (customer) acceptPortal(await api<PortalData>('/api/customer/action', { ...action, revision }));
      else acceptSnapshot(await api<OperationsSnapshot>('/api/action', { ...action, revision }));
      setMessage('Operational record updated.');
    } catch (error) {
      setError(error instanceof Error ? error.message : 'The operation could not be confirmed.');
      try {
        if (customer) acceptPortal(await api<PortalData>('/api/customer'));
        else acceptSnapshot(await api<OperationsSnapshot>('/api/snapshot'));
      } catch (refreshError) {
        setError(previous => `${previous} Refresh also failed: ${refreshError instanceof Error ? refreshError.message : 'service unavailable'}`);
      }
    } finally { mutation.current = false; setBusy(false); }
  };
  const clockAct = async (action: ClockAction) => {
    if (mutation.current) return;
    const revision = customer ? portal?.revision : data?.state.revision;
    if (!revision) { setError('Load the operational clock before changing it.'); return; }
    mutation.current = true; setBusy(true); setError(''); setMessage('');
    try {
      await api('/api/scenario/control', { ...action, revision });
      if (action.action === 'reset') {
        setData(null);
        setPortal(null);
        acceptPortal(await api<PortalData>('/api/customer'));
        location.hash = href('portal', 'AR-1842');
      } else if (customer) acceptPortal(await api<PortalData>('/api/customer'));
      else acceptSnapshot(await api<OperationsSnapshot>('/api/snapshot'));
      setMessage(action.action === 'reset' ? 'Scenario reset. The clock will start when the customer sends the request.' : 'Operational clock updated.');
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Clock control could not be confirmed.');
      try {
        if (customer) acceptPortal(await api<PortalData>('/api/customer'));
        else acceptSnapshot(await api<OperationsSnapshot>('/api/snapshot'));
      } catch (refreshError) { setError(previous => `${previous} Refresh also failed: ${refreshError instanceof Error ? refreshError.message : 'service unavailable'}`); }
    } finally { mutation.current = false; setBusy(false); }
  };
  const current = applications.find(space => space.id === navigation.space);
  const clock = customer ? portal?.clock : data?.state.clock;
  const ready = customer ? !!portal : !!data;
  const props = data ? { data, act, busy, selectedId: navigation.request } : null;
  const surface = navigation.space === 'production' && navigation.view === 'delivery' ? 'delivery' : navigation.space === 'tasking' || navigation.space === 'planner' || navigation.space === 'control' || navigation.space === 'ground' || navigation.space === 'production' ? navigation.space : null;
  const safeRequest = customer && portal && !portal.orders.some(order => order.id === navigation.request) ? portal.request.id : navigation.request;
  useEffect(() => { document.title = `${current?.app ?? 'EO Operations'} · ${current?.name ?? 'Application directory'}`; }, [current]);
  return <div className={`si-shell workspace-${navigation.space} ${customer ? 'customer-theme' : 'operator-theme'}`} data-workspace={navigation.space} data-view={navigation.view}>
    <aside className="si-sidebar"><a className="si-brand" href="#home"><span>EO</span><div>MISSION SERVICES<small>OPERATIONS APPLICATIONS</small></div></a><p className="nav-caption">CUSTOMER & INTAKE / FOUR CORE APPS</p><nav aria-label="Business workspaces">{spaces.map(space => <a key={space.id} aria-label={`${space.app} ${space.name}`} title={space.name} href={href(space.id, space.id === 'portal' && portal && !portal.orders.some(order => order.id === navigation.request) ? 'AR-1842' : safeRequest)} className={navigation.space === space.id ? 'active' : ''} aria-current={navigation.space === space.id ? 'page' : undefined}><span className="nav-code">{space.code}</span><span>{space.app}<small>{space.name}</small></span></a>)}</nav><div className="sidebar-bottom"><a href={href('occ', safeRequest)}>Operations overview</a><a href={href('home', safeRequest)}>Application directory</a><a href={href('workbench', safeRequest)}>Demo settings</a></div></aside>
    <div className="si-main"><header className="app-header"><div className="app-identity"><span className="app-monogram">{current?.code ?? 'EO'}</span><div><strong>{current?.app ?? 'EO Operations'}</strong><small>{current?.name ?? 'Shared operations services'}</small></div></div><div className="header-account"><span>{current?.role ?? 'Operations Services'}<small>{customer ? 'Customer account' : 'Rome · Operations Center'}</small></span><b>{time(clock, true)}<small>{day(clock)} · UTC</small></b></div><label className="compact-app-switch">Application<select value={navigation.space} onChange={event => { location.hash = href(event.target.value, safeRequest); }} aria-label="Switch application">{spaces.map(space => <option value={space.id} key={space.id}>{space.name}</option>)}<option value="occ">Operations overview</option><option value="home">Application directory</option><option value="workbench">Demo settings</option></select></label></header>
      <div className="context-bar"><span>{customer ? 'Customer request' : 'Selected customer request'}</span>{customer && portal ? <select aria-label="Working request" value={safeRequest} onChange={event => { location.hash = href(navigation.space, event.target.value); }}>{portal.orders.map(order => <option key={order.id} value={order.id}>{order.id} · {order.title}</option>)}</select> : data ? <select aria-label="Working request" value={navigation.request} onChange={event => { location.hash = href(navigation.space, event.target.value); }}>{!data.business.records.some(order => order.id === navigation.request) && <option value={navigation.request}>Unknown request · {navigation.request}</option>}{data.business.records.map(order => <option key={order.id} value={order.id}>{order.id} · {order.title}</option>)}</select> : <span>Loading…</span>}<Status>{customer ? portal?.status : data?.business.records.find(order => order.id === navigation.request)?.status}</Status>{!customer && data && <small>Revision {data.state.revision} · plan v{data.state.planVersion}</small>}</div>
      <main aria-busy={busy}>{error && <div className="error-banner" role="alert">{error}</div>}{message && <div className="success-banner" role="status">{message}</div>}{!ready && <div className="loading">{error ? 'Data unavailable. Retrying…' : 'Loading operational records…'}</div>}
        {navigation.space === 'workbench' && (customer ? portal : data?.scenarioClock) && <ScenarioClock data={(customer ? portal : data?.scenarioClock)!} busy={busy} act={clockAct} />}
        {customer && portal && safeRequest !== navigation.request && <div className="info-strip" role="alert">The selected request is not available in this customer account. Showing {portal.request.id}.</div>}
        {customer && portal && <Customer data={portal} selectedId={safeRequest} act={act} busy={busy} />}
        
        {props && navigation.space === 'production' && <Tabs value={navigation.view === 'detail' ? 'workflow' : navigation.view} tabs={[{ id: 'workflow', label: 'Processing & quality' }, { id: 'catalogue', label: 'Image product catalogue' }, { id: 'delivery', label: 'Publication & delivery' }]} onChange={view => { location.hash = `${href('production', safeRequest)}&view=${view}`; }} />}
        {props && navigation.space === 'production' && navigation.view === 'catalogue' && <Delivery key={`catalogue-${navigation.request}`} {...props} catalogueOnly />}
        {props && surface && navigation.view !== 'catalogue' && <>{!advanced && (() => {
          const gated = surface === 'planner' || surface === 'ground' || surface === 'control' || surface === 'production';
          if (gated && navigation.view !== 'detail') return <AppBacklog data={props.data} surface={surface} />;
          if (surface === 'tasking' && navigation.view === 'detail') return <><TicketPanel data={props.data} surface="tasking" id={navigation.request} /><SimpleOperations key={`${surface}-${navigation.request}`} surface={surface} detail {...props} /></>;
          if (gated) {
            const queue = props.data.workflow.items.find(item => item.id === navigation.request)?.queues[surface];
            const actionable = !!queue && queue.bucket !== 'upcoming' && isActive(props);
            return <><TicketPanel data={props.data} surface={surface} id={navigation.request} />{actionable && <SimpleOperations key={`${surface}-${navigation.request}`} surface={surface} {...props} />}</>;
          }
          return <SimpleOperations key={`${surface}-${navigation.request}`} surface={surface} {...props} />;
        })()}<details className="technical-workspace" open={advanced} onToggle={event => setAdvanced(event.currentTarget.open)}><summary>Technical details & advanced controls</summary>{advanced && <>
          {surface === 'tasking' && <Tasking {...props} />}
          {surface === 'planner' && <Planning {...props} />}
          {surface === 'control' && <Control {...props} />}
          {surface === 'ground' && <Ground {...props} />}
          {surface === 'production' && <Production {...props} />}
          {surface === 'delivery' && <Delivery {...props} />}
        </>}</details></>}
        {props && navigation.space === 'occ' && <><Overview {...props} /><AgentPanel key={props.selectedId} {...props} /></>}
        {props && navigation.space === 'home' && <Home data={props.data} />}
        {props && navigation.space === 'workbench' && <><Workbench {...props} /><DemoApiPanel /><Card title="Application scopes & data boundaries"><div className="padded">{applications.filter(a => a.category !== 'view').map(a => <ApplicationScope key={a.id} system={a.id} />)}</div></Card></>}
      </main><footer className="app-footer"><span>{current?.name ?? 'EO Operations'} · {customer ? 'Customer services' : 'Mission Services / Rome'}</span><span>{day(clock)} · All times UTC</span></footer>
    </div>
  </div>;
}
createRoot(document.getElementById('root')!).render(<App />);
