import { useCallback, useEffect, useMemo, useState } from 'react';
import { Activity, CircleAlert, Moon, Satellite, Sun, Users } from 'lucide-react';
import { useTheme } from './hooks/theme.context';
import { getRayfinClient } from './lib/rayfin-client';
import { latestRequests, type RequestSnapshot } from './request-snapshots';
import { latestAgentEvents, type AgentEvent } from './agent-events';

function App() {
  const { isDark, toggleTheme } = useTheme();
  const [requests, setRequests] = useState<RequestSnapshot[]>([]);
  const [agentEvents, setAgentEvents] = useState<AgentEvent[]>([]);
  const [instance, setInstance] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [loadedAt, setLoadedAt] = useState<string | null>(null);
  const [limited, setLimited] = useState(false);
  const [agentLimited, setAgentLimited] = useState(false);
  const load = useCallback(async () => {
    try {
      const client = await getRayfinClient();
      const rows = await client.connectors.meridiancontrollakehouse.MeridianEvents
        .select(['eventId', 'requestId', 'instanceId', 'occurredAt', 'scenarioAt', 'payloadJson'])
        .where({ eventType: { eq: 'request.snapshot' } })
        .orderBy({ occurredAt: 'desc' }).first(1000).execute();
      const agentRows = await client.connectors.meridiancontrollakehouse.MeridianEvents
        .select(['eventId', 'eventType', 'requestId', 'instanceId', 'occurredAt', 'callId', 'payloadJson'])
        .where({ eventType: { in: ['agent.started', 'agent.result', 'agent.error'] } })
        .orderBy({ occurredAt: 'desc' }).first(500).execute();
      setRequests(latestRequests(rows));
      setAgentEvents(latestAgentEvents(agentRows));
      setLimited(rows.length === 1000);
      setAgentLimited(agentRows.length === 500);
      setLoadedAt(new Date().toISOString());
      setError(false);
    } catch (reason) {
      console.error('Lecture des demandes Fabric impossible.', reason);
      setError(true);
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    const initial = window.setTimeout(() => void load(), 0);
    const timer = window.setInterval(() => void load(), 30_000);
    return () => { window.clearTimeout(initial); window.clearInterval(timer); };
  }, [load]);
  const instances = useMemo(() => [...new Set([...requests.map(request => request.instanceId), ...agentEvents.map(event => event.instanceId)])].sort(), [requests, agentEvents]);
  const selected = useMemo(() => requests.filter(request => request.instanceId === instance)
    .sort((a, b) => a.requestId.localeCompare(b.requestId)), [instance, requests]);

  return (
    <div className="min-h-full bg-background font-base text-foreground">
      <header className="border-b border-border bg-card">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-400 px-600 py-500">
          <div className="flex items-center gap-300">
            <Satellite aria-hidden="true" className="icon-size-400 text-primary" />
            <div>
              <p className="font-heading text-400 font-semibold">Meridian Control</p>
              <p className="text-200 text-muted-foreground">Démonstration · lecture seule</p>
            </div>
          </div>
          <button
            type="button"
            onClick={toggleTheme}
            aria-label={isDark ? 'Activer le thème clair' : 'Activer le thème sombre'}
            className="rounded-md border border-border p-200 text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            {isDark ? <Sun aria-hidden="true" className="icon-size-300" /> : <Moon aria-hidden="true" className="icon-size-300" />}
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-600 py-800">
        <div className="mb-800 flex flex-wrap items-end justify-between gap-400">
          <div>
            <p className="mb-200 text-200 font-semibold uppercase tracking-widest text-primary">Centre de contrôle</p>
            <h1 className="font-heading text-hero-800 font-semibold leading-hero-800">Demandes et activité des agents</h1>
            <p className="mt-300 max-w-3xl text-300 leading-300 text-muted-foreground">
              Suivez les étapes métier, les explications des agents et les points nécessitant une intervention humaine.
            </p>
          </div>
          <span className="rounded-full border border-border bg-card px-300 py-200 text-200 font-semibold">{error ? 'Lecture indisponible' : loading ? 'Connexion…' : 'Lakehouse · lecture seule'}</span>
        </div>

        <div role="status" className="mb-600 flex gap-300 rounded-lg border border-border bg-secondary p-500">
          <CircleAlert aria-hidden="true" className="icon-size-300 shrink-0 text-primary" />
          <p className="text-300 leading-300">
            Données synthétiques. Les états et appels manuels d’agents proviennent de Mission Operations. Les décisions humaines ne sont pas raccordées.
          </p>
        </div>

        <div className="grid gap-500 lg:grid-cols-3">
          <section aria-labelledby="requests-title" className="rounded-lg border border-border bg-card p-600 lg:col-span-2">
            <div className="flex items-center gap-300">
              <Activity aria-hidden="true" className="icon-size-300 text-primary" />
              <h2 id="requests-title" className="font-heading text-500 font-semibold">Demandes client</h2>
            </div>
            {loading && <p role="status" className="mt-600 text-300">Lecture des événements Fabric…</p>}
            {error && <p role="alert" className="mt-600 text-300">Lecture impossible. Vérifiez la connexion et les droits Fabric, puis réessayez.</p>}
            {!loading && !error && <>
              <div className="mt-500 flex flex-wrap items-center gap-300">
                <label htmlFor="instance" className="text-300">Instance de démonstration</label>
                <select id="instance" value={instance} onChange={event => setInstance(event.target.value)} className="rounded-md border border-border bg-background p-200 text-300">
                  <option value="">Choisir une instance</option>
                  {instances.map(id => <option key={id} value={id}>{id}</option>)}
                </select>
                <button type="button" onClick={() => void load()} className="rounded-md border border-border p-200 text-300">Actualiser</button>
              </div>
              <p className="mt-300 text-200 text-muted-foreground">Lecture {loadedAt ? new Date(loadedAt).toLocaleString('fr-FR') : 'en attente'} · actualisation toutes les 30 s. La réception dans Fabric peut être différée.</p>
              {limited && <p role="status" className="mt-300 text-300">Limite de 1 000 événements récents atteinte : certaines demandes peuvent manquer.</p>}
              {!instances.length && <p className="mt-600 text-300">Aucune projection de demande reçue.</p>}
              {instances.length > 0 && !instance && <p className="mt-600 text-300">Choisissez une instance pour séparer les démonstrations et les tests.</p>}
              {instance && selected.length === 0 && <p className="mt-600 text-300">Aucune demande dans les événements récents de cette instance.</p>}
              {selected.length > 0 && <div className="mt-500 overflow-x-auto"><table className="w-full text-left text-300">
                <thead><tr className="border-b border-border"><th className="p-200">Demande</th><th className="p-200">Client</th><th className="p-200">Étape</th><th className="p-200">Zone / produit</th><th className="p-200">Observée</th></tr></thead>
                <tbody>{selected.map(request => <tr key={request.requestId} className="border-b border-border">
                  <td className="p-200 font-semibold">{request.requestId}</td><td className="p-200">{request.customerId}</td><td className="p-200">{request.status}</td>
                  <td className="p-200">{request.area} · {request.product}</td><td className="p-200">{new Date(request.occurredAt).toLocaleString('fr-FR')}</td>
                </tr>)}</tbody>
              </table></div>}
            </>}
          </section>
          <section aria-labelledby="attention-title" className="rounded-lg border border-border bg-card p-600">
            <div className="flex items-center gap-300">
              <Users aria-hidden="true" className="icon-size-300 text-primary" />
              <h2 id="attention-title" className="font-heading text-500 font-semibold">Attention humaine</h2>
            </div>
            <p className="mt-600 text-300 leading-300 text-muted-foreground">
              Aucune décision humaine vérifiable n’est raccordée.
            </p>
            {!error && instance && agentEvents.filter(event => event.instanceId === instance && event.eventType === 'agent.result' && ['human_review', 'needs_input', 'blocked'].includes(event.status)).map(event =>
              <p key={event.callId} className="mt-300 text-300">{event.requestId} · {event.agent} signale « {event.status} » ; revue et décision non observées.</p>
            )}
          </section>
          <section aria-labelledby="activity-title" className="rounded-lg border border-border bg-card p-600 lg:col-span-3">
            <h2 id="activity-title" className="font-heading text-500 font-semibold">Chronologie des agents</h2>
            <p className="mt-300 text-300 leading-300 text-muted-foreground">
              Résultats déclarés par les agents, pas raisonnement interne ni preuve d’action métier. Les revues humaines restent non observées.
            </p>
            {agentLimited && <p role="status" className="mt-300 text-300">Limite de 500 événements récents atteinte : l’historique affiché peut être incomplet.</p>}
            {!error && instance && agentEvents.filter(event => event.instanceId === instance).length === 0 && <p className="mt-400 text-300">Aucun appel agent reçu pour cette instance.</p>}
            {!error && instance && agentEvents.filter(event => event.instanceId === instance).map(event => <article key={event.callId} className="mt-400 rounded-md border border-border p-400">
              <p className="font-semibold">{event.agent} · {event.requestId}</p>
              <p className="mt-200 text-200 text-muted-foreground">{new Date(event.occurredAt).toLocaleString('fr-FR')} · {event.eventType === 'agent.started' ? 'Démarré, résultat non confirmé' : event.eventType === 'agent.error' ? `Échec : ${event.status}` : `Statut déclaré : ${event.status}`}</p>
              {event.summary && <p className="mt-300 text-300">{event.summary}</p>}
              {event.evidence.length > 0 && <div className="mt-300 text-300"><strong>Éléments cités</strong><ul className="list-disc pl-500">{event.evidence.map((item, index) => <li key={index}>{item}</li>)}</ul></div>}
              {event.actions.length > 0 && <div className="mt-300 text-300"><strong>Actions décrites par l’agent</strong><ul className="list-disc pl-500">{event.actions.map((item, index) => <li key={index}>{item}</li>)}</ul></div>}
              {event.missingCapabilities.length > 0 && <div className="mt-300 text-300"><strong>Limites signalées</strong><ul className="list-disc pl-500">{event.missingCapabilities.map((item, index) => <li key={index}>{item}</li>)}</ul></div>}
              {event.sourceUrls.length > 0 && <p className="mt-200 break-all text-200 text-muted-foreground">Sources : {event.sourceUrls.join(' · ')}</p>}
              {event.truncated && <p className="mt-200 text-200">Extrait limité du résultat.</p>}
            </article>)}
          </section>
        </div>
      </main>
    </div>
  );
}

export default App;
