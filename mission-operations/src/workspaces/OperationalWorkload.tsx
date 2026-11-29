import React, { useState } from 'react';
import { Status, dateTime, href, type WorkspaceProps } from './shared';
import type { SystemId } from '../../server/operations';

export function OperationalWorkload({ data, selectedId, surface }: Pick<WorkspaceProps, 'data' | 'selectedId'> & { surface: SystemId }) {
  const [query, setQuery] = useState('');
  const [stage, setStage] = useState('');
  const records = data.business.records.filter(record => {
    if (surface === 'planner') return ['Ready for planning', 'Planning in progress', 'Scheduled', 'Awaiting plan approval', 'Plan approved'].includes(record.status);
    if (surface === 'control') return ['Scheduled', 'Awaiting plan approval', 'Plan approved', 'Checks completed', 'Command plan approved', 'Released for execution', 'Upload acknowledged', 'Imagery onboard'].includes(record.status);
    if (surface === 'ground') return !!record.passId && !record.deliveredAt;
    if (surface === 'production') return !!record.rawId && !record.deliveredAt;
    if (surface === 'delivery') return !!record.productId;
    return true;
  });
  const customerName = (id: string) => data.reference.customers.find(customer => customer.id === id)?.name ?? id;
  const rows = records.filter(record => (!stage || record.status === stage) && `${record.id} ${record.title} ${record.area} ${customerName(record.customerId)} ${record.satelliteId ?? ''}`.toLowerCase().includes(query.toLowerCase()))
    .sort((a, b) => Number(b.id === selectedId) - Number(a.id === selectedId) || Date.parse(b.submittedAt ?? data.scenarioClock.resetAt) - Date.parse(a.submittedAt ?? data.scenarioClock.resetAt) || a.id.localeCompare(b.id));
  const waiting = data.business.records.filter(record => ['Draft', 'Awaiting validation'].includes(record.status)).length;
  return <details className="workload-panel" open={surface === 'tasking'} aria-label="Parallel operational workload">
    <summary>Parallel requests · {data.business.records.length} total · {records.length} in this workspace · {waiting} awaiting intake</summary>
    <div className="padded">
      <p className="fine">Attica AR-1842 is the pilotable mission. Other requests are read-only reference workflow records as of 14 Jul 2026 · 14:00 UTC; already queued jobs follow their recorded slots. Opening a record does not change its priority or cancel its commitments.</p>
      <div className="toolbar">
        <input aria-label="Search parallel requests" placeholder="Request, customer, area or satellite" value={query} onChange={event => setQuery(event.target.value)} />
        <select aria-label="Filter parallel request stage" value={stage} onChange={event => setStage(event.target.value)}><option value="">All stages</option>{[...new Set(records.map(record => record.status))].sort().map(status => <option key={status}>{status}</option>)}</select>
      </div>
      <div className="table-scroll"><table><thead><tr><th>Request / customer</th><th>Priority / stage</th><th>Resources</th><th>Delivery deadline UTC</th></tr></thead><tbody>
        {rows.slice(0, 8).map(record => <tr key={record.id} className={record.id === selectedId ? 'selected-row' : ''}>
          <td><a href={href(surface, record.id)}>{record.id}</a> · {record.title}<span className="cell-sub">{customerName(record.customerId)} · {record.area}</span></td>
          <td><Status tone={record.priority === 'High' ? 'warn' : ''}>{record.priority}</Status><span className="cell-sub">{record.status}</span></td>
          <td>{record.satelliteId ?? 'No satellite assigned'}<span className="cell-sub">{record.passId ?? 'No ground allocation'}{record.jobId ? ` · ${record.jobId}` : ''}</span></td>
          <td>{dateTime(record.deadline)}</td>
        </tr>)}
      </tbody></table></div>
      <p className="fine">{rows.length ? `Showing ${Math.min(rows.length, 8)} of ${rows.length} matching requests, most recent first with the selected request pinned. Use search or stage filters to narrow the list.` : 'No requests match these filters.'}</p>
    </div>
  </details>;
}
