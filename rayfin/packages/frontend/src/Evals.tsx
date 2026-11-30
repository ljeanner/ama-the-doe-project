import { useMemo } from 'react';
import { Pill, Time } from './ui';

export interface EvalRow { eventId: string; eventType: string; requestId: string; occurredAt: string; callId?: string; correlationId?: string; traceId?: string; payloadJson: string }
interface Judge { score?: number; reason?: string }
interface EvalCase {
  eventId: string; occurredAt: string; correlationId: string; traceId: string; conversationId: string; case: string; kind: string; agent: string; version?: string;
  passed: boolean; status: string; chainStep: number | null; runId: string; latencySeconds?: number; toolCalls: string[]; knowledgeBaseCalls?: number;
  decision: { passed?: boolean; failed: string[] }; reasoning: Judge; adherence: Judge; summary?: string;
}
export const EVAL_EVENT_TYPES = ['eval.case'];
const FOUNDRY_TRACING = 'https://ai.azure.com/resource/tracing?wsid=' + encodeURIComponent('/subscriptions/c268e9e4-d5f8-4c82-bf63-19746f3957b9/resourceGroups/rg-ama-doe-test/providers/Microsoft.CognitiveServices/accounts/aif-ama-bpz7w37weprgs/projects/meridian-agents') + '&tid=7ba2f961-e4d9-4537-ab4d-08b4e62b8cd2';

export const parseEvals = (rows: EvalRow[]): EvalCase[] => {
  const unique = [...new Map(rows.map(row => [row.eventId, row])).values()];
  const out: EvalCase[] = [];
  for (const row of unique) {
    try {
      const p = JSON.parse(row.payloadJson);
      out.push({ ...p, eventId: row.eventId, occurredAt: row.occurredAt, correlationId: row.correlationId ?? '', traceId: row.traceId ?? '', conversationId: p.conversationId ?? row.callId ?? '', chainStep: p.chainStep ?? null,
        toolCalls: p.toolCalls ?? [], decision: p.decision ?? { failed: [] }, reasoning: p.reasoning ?? {}, adherence: p.adherence ?? {} });
    } catch { /* ignore malformed record */ }
  }
  return out.sort((a, b) => b.occurredAt.localeCompare(a.occurredAt));
};

const score = (j: Judge) => j.score === undefined ? '—' : `${j.score}/5`;

export function Evals({ rows }: { rows: EvalRow[] }) {
  const cases = useMemo(() => parseEvals(rows), [rows]);
  const runs = useMemo(() => {
    const map = new Map<string, EvalCase[]>();
    for (const c of cases) map.set(c.runId, [...(map.get(c.runId) ?? []), c]);
    return [...map.entries()].map(([runId, list]) => ({ runId, list: list.sort((a, b) => (a.chainStep ?? 0) - (b.chainStep ?? 0) || a.case.localeCompare(b.case)) }))
      .sort((a, b) => b.list[0].occurredAt.localeCompare(a.list[0].occurredAt));
  }, [cases]);
  if (cases.length === 0) return <p className="rounded-md border border-border bg-card p-600 text-center text-muted-foreground">No agent evaluation recorded yet. Run <code>agent-eval</code> then <code>emit-eval.ts</code>.</p>;
  const passed = cases.filter(c => c.passed).length;

  return (
    <section aria-label="Agent evaluations" className="space-y-500">
      <p className="text-300 text-muted-foreground">Each case runs the real Foundry agent through APIM, Container Apps and PostgreSQL, then is judged against a ground truth. {passed}/{cases.length} cases passed across {runs.length} run(s). LLM judge scores vary between runs.</p>
      {runs.map(({ runId, list }) => {
        const chain = list.some(c => c.chainStep !== null);
        return (
          <div key={runId} className="rounded-md border border-border bg-card">
            <div className="flex flex-wrap items-center gap-300 border-b border-border px-400 py-300">
              <h2 className="font-heading text-300 font-semibold">{chain ? 'Chained scenario' : 'Evaluation run'}</h2>
              <Pill color={list.every(c => c.passed) ? 'green' : 'amber'}>{list.filter(c => c.passed).length}/{list.length} passed</Pill>
              <span className="text-200 text-muted-foreground">run {runId.slice(0, 8)} · <Time iso={list[0].occurredAt} />{chain ? ` · shared correlation ${list[0].correlationId.slice(0, 8)}` : ''}</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-300">
                <thead className="text-200 text-muted-foreground"><tr>{[chain ? 'Step' : '', 'Agent', 'Case', 'Result', 'Agent status', 'Decision', 'Reasoning', 'Adherence', 'Tools', 'Foundry conversation'].map(h => <th key={h} className="px-300 py-200 font-medium">{h}</th>)}</tr></thead>
                <tbody>{list.map(c => (
                  <tr key={c.eventId} className="border-t border-border align-top" title={c.summary}>
                    <td className="px-300 py-200">{chain ? c.chainStep : ''}</td>
                    <td className="px-300 py-200">{c.agent}</td>
                    <td className="px-300 py-200">{c.case}<div className="text-200 text-muted-foreground">{c.kind}</div></td>
                    <td className="px-300 py-200"><Pill color={c.passed ? 'green' : 'red'}>{c.passed ? 'Pass' : 'Fail'}</Pill></td>
                    <td className="px-300 py-200">{c.status}</td>
                    <td className="px-300 py-200">{c.decision.passed ? 'Correct' : <span title={c.decision.failed.join(', ')}>Wrong: {c.decision.failed.join(', ')}</span>}</td>
                    <td className="px-300 py-200" title={c.reasoning.reason}>{score(c.reasoning)}</td>
                    <td className="px-300 py-200" title={c.adherence.reason}>{score(c.adherence)}</td>
                    <td className="px-300 py-200 text-200">{[...new Set(c.toolCalls)].join(', ') || '—'}</td>
                    <td className="px-300 py-200 font-mono text-200"><a href={FOUNDRY_TRACING} target="_blank" rel="noreferrer" className="underline" title={`Open Foundry Tracing, then filter on ${c.conversationId}`} onClick={() => void navigator.clipboard?.writeText(c.conversationId)}>{c.conversationId.slice(0, 22)}…</a></td>
                  </tr>))}</tbody>
              </table>
            </div>
          </div>
        );
      })}
    </section>
  );
}
