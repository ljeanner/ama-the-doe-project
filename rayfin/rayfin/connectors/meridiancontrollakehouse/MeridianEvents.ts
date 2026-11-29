import { entity, date, int, text, role } from '@microsoft/rayfin-core';
import { Source } from '@microsoft/rayfin-connectors';

@role('authenticated', ['read'])
@entity()
export class MeridianEvents extends Source({ schema: 'dbo', table: 'meridian_events', primaryKey: [] }) {
  @text({ optional: true, max: 8000 }) correlationId?: string;
  @text({ optional: true, max: 8000 }) instanceId?: string;
  @text({ optional: true, max: 8000 }) simulated?: string;
  @text({ optional: true, max: 8000 }) traceId?: string;
  @text({ optional: true, max: 8000 }) requestId?: string;
  @text({ optional: true, max: 8000 }) source?: string;
  @text({ optional: true, max: 8000 }) eventType?: string;
  @text({ optional: true, max: 8000 }) scenarioAt?: string;
  @text({ optional: true, max: 8000 }) payloadJson?: string;
  @text({ optional: true, max: 8000 }) schemaVersion?: string;
  @text({ optional: true, max: 8000 }) eventId?: string;
  @text({ optional: true, max: 8000 }) callId?: string;
  @text({ optional: true, max: 8000 }) occurredAt?: string;
  @date({ optional: true, column: 'EventProcessedUtcTime' }) eventProcessedUtcTime?: Date;
  @int({ optional: true, column: 'PartitionId' }) partitionId?: number;
  @date({ optional: true, column: 'EventEnqueuedUtcTime' }) eventEnqueuedUtcTime?: Date;
}
