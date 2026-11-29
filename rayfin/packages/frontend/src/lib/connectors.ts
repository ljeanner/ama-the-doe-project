// #region rayfin:app-owned — copied verbatim by the Rayfin CLI; edit freely.
//-----------------------------------------------------------------------
// <copyright company="Microsoft Corporation">
//        Copyright (c) Microsoft Corporation.  All rights reserved.
//        Licensed under the MIT license. See LICENSE file in the project root for full license information.
// </copyright>
//-----------------------------------------------------------------------

import type {
  ConnectorConfigs,
  ConnectorsRuntime,
} from '@microsoft/rayfin-connectors';
import {
  connectorConfig as meridianControlConfig,
  type MeridiancontrollakehouseSchema,
} from '../../../../rayfin/connectors/meridiancontrollakehouse/schema';
// #endregion rayfin:app-owned

export type AppConnectorsSchema = { meridiancontrollakehouse: MeridiancontrollakehouseSchema };

export const connectorConfigs = {
  meridiancontrollakehouse: meridianControlConfig,
} satisfies ConnectorConfigs<AppConnectorsSchema>;

export const connectorRuntimes: ConnectorsRuntime = {};
