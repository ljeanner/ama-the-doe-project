import type { GraphQLBackedConnector } from '@microsoft/rayfin-connector-fabric-graphql';
import type { ConnectorConfig } from '@microsoft/rayfin-connectors';
import { MeridianEvents } from './MeridianEvents.js';

export { MeridianEvents } from './MeridianEvents.js';

export const connectorConfig = {
  connector: 'fabric-sqlanalytics',
  operations: ['read'],
  entities: { MeridianEvents },
} as const satisfies ConnectorConfig;

export type MeridiancontrollakehouseSchema = GraphQLBackedConnector<
  { MeridianEvents: typeof MeridianEvents }, typeof connectorConfig
>;
