export type SnapshotRow = {
  eventId?: string | null;
  requestId?: string | null;
  instanceId?: string | null;
  occurredAt?: string | null;
  scenarioAt?: string | null;
  payloadJson?: string | null;
};

export type RequestSnapshot = {
  eventId: string;
  requestId: string;
  instanceId: string;
  occurredAt: string;
  scenarioAt: string;
  customerId: string;
  status: string;
  area: string;
  product: string;
  revision: number;
};

export function latestRequests(rows: SnapshotRow[]): RequestSnapshot[] {
  const seen = new Set<string>();
  const latest = new Map<string, RequestSnapshot>();
  for (const row of rows) {
    if (!row.eventId || !row.requestId || !row.instanceId || !row.occurredAt || !row.payloadJson || Number.isNaN(Date.parse(row.occurredAt))) {
      throw new Error('Un événement de demande est incomplet.');
    }
    if (seen.has(row.eventId)) continue;
    seen.add(row.eventId);
    const body: unknown = JSON.parse(row.payloadJson);
    if (!body || typeof body !== 'object') throw new Error('Une projection de demande est invalide.');
    const item = body as Record<string, unknown>;
    if (item.requestId !== row.requestId || typeof item.customerId !== 'string' || typeof item.status !== 'string' ||
      typeof item.area !== 'string' || typeof item.product !== 'string' || typeof item.revision !== 'number' || !Number.isInteger(item.revision)) {
      throw new Error('Une projection de demande est incohérente.');
    }
    const snapshot: RequestSnapshot = {
      eventId: row.eventId, requestId: row.requestId, instanceId: row.instanceId,
      occurredAt: row.occurredAt, scenarioAt: row.scenarioAt ?? '',
      customerId: item.customerId, status: item.status, area: item.area, product: item.product, revision: item.revision,
    };
    const key = JSON.stringify([snapshot.instanceId, snapshot.requestId]);
    const current = latest.get(key);
    if (!current || Date.parse(snapshot.occurredAt) > Date.parse(current.occurredAt) ||
      (snapshot.occurredAt === current.occurredAt && snapshot.revision > current.revision)) latest.set(key, snapshot);
  }
  return [...latest.values()];
}
