import React from 'react';
import type { SystemId } from '../../server/operations';
import { applications } from '../../server/applications';
import { Meta, Status } from './shared';

export function ApplicationScope({ system }: { system: SystemId }) {
  const application = applications.find(item => item.id === system);
  if (!application || application.category === 'view') return null;
  return <section className="application-scope" aria-label="Application scope and data boundaries">
    <div className="scope-summary"><p>{application.description}</p><Status>{application.criticality}</Status></div>
    <details><summary>Data objects, sources & access boundaries</summary>
      <Meta values={[[ 'Target hosting', application.hosting ], ['Who can operate', `${application.role}; authorized application APIs only`], ['Agent responsibility', application.agents]]} />
      <p>{application.boundary}</p>
      <h3>Business objects</h3><div className="object-tags">{application.objects.map(object => <span key={object}>{object}</span>)}</div>
      <h3>Sources & exchanges</h3><p className="fine">Reference adapters only · no live source connections.</p>
      <div className="table-scroll"><table><thead><tr><th>Source / application</th><th>Data exchanged</th><th>Connection</th></tr></thead><tbody>{application.sources.map(source => <tr key={source.name}><td>{source.name}</td><td>{source.data}</td><td>Not connected</td></tr>)}</tbody></table></div>
      <h3>Relationships & lifecycle</h3>{application.relationships.map(relation => <p className="fine" key={relation}>{relation}</p>)}
      {application.targetApi.length > 0 && <details className="target-api"><summary>Target agent-facing API contract</summary><p className="fine">Design contract from the supplied brief, not implemented endpoints. Current MCP is read-only; manual controls use guarded local actions. Administrative provisioning, cancellation and retention workflows are not implemented here.</p>{application.targetApi.map(api => <code key={api}>{api}</code>)}</details>}
    </details>
  </section>;
}
