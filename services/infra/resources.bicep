targetScope = 'resourceGroup'

param environmentName string
param location string
param suffix string
@secure()
param postgresPassword string
@secure()
param mcpBackendKey string
param apimPublisherEmail string
param apimPublisherName string

var tags = {
  'azd-env-name': environmentName
}
var services = [
  { name: 'orbitplanner', database: 'orbitplanner' }
  { name: 'groundlink', database: 'groundlink' }
  { name: 'geofactory', database: 'geofactory' }
  { name: 'missioncontrol', database: 'missioncontrol' }
]
var operations = [
  { name: 'health', method: 'GET', path: '/health' }
  { name: 'openapi', method: 'GET', path: '/openapi.json' }
  { name: 'list-records', method: 'GET', path: '/records' }
  { name: 'create-record', method: 'POST', path: '/records' }
  { name: 'delete-instance-records', method: 'DELETE', path: '/records' }
]

resource registry 'Microsoft.ContainerRegistry/registries@2023-07-01' = {
  name: 'meridian${suffix}'
  location: location
  sku: { name: 'Basic' }
  tags: tags
  properties: { adminUserEnabled: false }
}

resource identity 'Microsoft.ManagedIdentity/userAssignedIdentities@2023-01-31' = {
  name: 'id-meridian-${suffix}'
  location: location
  tags: tags
}

resource registryPull 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(registry.id, identity.id, 'acrpull')
  scope: registry
  properties: {
    principalId: identity.properties.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', '7f951dda-4ed3-4680-a7ca-43fe172d538d')
  }
}

resource logs 'Microsoft.OperationalInsights/workspaces@2023-09-01' = {
  name: 'log-meridian-${suffix}'
  location: location
  tags: tags
  properties: {
    retentionInDays: 30
    sku: { name: 'PerGB2018' }
  }
}

resource appEnvironment 'Microsoft.App/managedEnvironments@2024-03-01' = {
  name: 'cae-meridian-${suffix}'
  location: location
  tags: tags
  properties: {
    appLogsConfiguration: {
      destination: 'log-analytics'
      logAnalyticsConfiguration: {
        customerId: logs.properties.customerId
        sharedKey: logs.listKeys().primarySharedKey
      }
    }
  }
}

resource postgres 'Microsoft.DBforPostgreSQL/flexibleServers@2023-12-01-preview' = {
  name: 'pg-meridian-${suffix}'
  location: location
  tags: tags
  sku: {
    name: 'Standard_B1ms'
    tier: 'Burstable'
  }
  properties: {
    version: '16'
    administratorLogin: 'meridianadmin'
    administratorLoginPassword: postgresPassword
    storage: { storageSizeGB: 32 }
    backup: { backupRetentionDays: 7 }
    highAvailability: { mode: 'Disabled' }
    network: { publicNetworkAccess: 'Enabled' }
  }
}

resource allowAzure 'Microsoft.DBforPostgreSQL/flexibleServers/firewallRules@2023-12-01-preview' = {
  parent: postgres
  name: 'AllowAzureServices'
  properties: {
    startIpAddress: '0.0.0.0'
    endIpAddress: '0.0.0.0'
  }
}

resource databases 'Microsoft.DBforPostgreSQL/flexibleServers/databases@2023-12-01-preview' = [for service in services: {
  parent: postgres
  name: service.database
  properties: {
    charset: 'UTF8'
    collation: 'en_US.utf8'
  }
}]

resource simulator 'Microsoft.App/containerApps@2024-03-01' = {
  name: 'ca-simulator-${suffix}'
  location: location
  tags: union(tags, { 'azd-service-name': 'simulator' })
  identity: {
    type: 'UserAssigned'
    userAssignedIdentities: { '${identity.id}': {} }
  }
  properties: {
    managedEnvironmentId: appEnvironment.id
    configuration: {
      ingress: { external: true, targetPort: 8080, transport: 'auto' }
      registries: [{ server: registry.properties.loginServer, identity: identity.id }]
      secrets: [{ name: 'mcp-backend-key', value: mcpBackendKey }]
    }
    template: {
      containers: [{
        name: 'simulator'
        image: 'mcr.microsoft.com/azuredocs/containerapps-helloworld:latest'
        resources: { cpu: json('0.5'), memory: '1Gi' }
        env: [
          { name: 'SERVICE_ROLE', value: 'simulator' }
          { name: 'MCP_BACKEND_KEY', secretRef: 'mcp-backend-key' }
        ]
      }]
      scale: { minReplicas: 1, maxReplicas: 2 }
    }
  }
  dependsOn: [registryPull]
}

resource apps 'Microsoft.App/containerApps@2024-03-01' = [for service in services: {
  name: 'ca-${service.name}-${suffix}'
  location: location
  tags: union(tags, { 'azd-service-name': service.name })
  identity: {
    type: 'UserAssigned'
    userAssignedIdentities: { '${identity.id}': {} }
  }
  properties: {
    managedEnvironmentId: appEnvironment.id
    configuration: {
      ingress: {
        external: true
        targetPort: 8080
        transport: 'auto'
      }
      registries: [
        {
          server: registry.properties.loginServer
          identity: identity.id
        }
      ]
      secrets: [
        { name: 'postgres-password', value: postgresPassword }
        { name: 'mcp-backend-key', value: mcpBackendKey }
      ]
    }
    template: {
      containers: [
        {
          name: service.name
          image: 'mcr.microsoft.com/azuredocs/containerapps-helloworld:latest'
          resources: { cpu: json('0.5'), memory: '1Gi' }
          env: [
            { name: 'SERVICE_ROLE', value: service.name }
            { name: 'MCP_BACKEND_KEY', secretRef: 'mcp-backend-key' }
            { name: 'PGHOST', value: postgres.properties.fullyQualifiedDomainName }
            { name: 'PGUSER', value: 'meridianadmin' }
            { name: 'PGDATABASE', value: service.database }
            { name: 'PGPASSWORD', secretRef: 'postgres-password' }
            { name: 'PGSSLMODE', value: 'verify-full' }
            { name: 'SIMULATOR_URL', value: 'https://${simulator.properties.configuration.ingress.fqdn}' }
          ]
        }
      ]
      scale: { minReplicas: 1, maxReplicas: 2 }
    }
  }
  dependsOn: [registryPull, databases, allowAzure]
}]

resource apim 'Microsoft.ApiManagement/service@2023-05-01-preview' = {
  name: 'apim-meridian-${suffix}'
  location: location
  tags: tags
  sku: { name: 'Developer', capacity: 1 }
  properties: {
    publisherEmail: apimPublisherEmail
    publisherName: apimPublisherName
  }
}

resource api 'Microsoft.ApiManagement/service/apis@2023-05-01-preview' = [for (service, i) in services: {
  parent: apim
  name: service.name
  properties: {
    displayName: '${service.name} demo API'
    path: service.name
    protocols: ['https']
    serviceUrl: 'https://${apps[i].properties.configuration.ingress.fqdn}'
    subscriptionRequired: true
  }
}]

resource apiOperations 'Microsoft.ApiManagement/service/apis/operations@2023-05-01-preview' = [for i in range(0, length(services) * length(operations)): {
  name: '${apim.name}/${services[i / length(operations)].name}/${operations[i % length(operations)].name}'
  properties: {
    displayName: operations[i % length(operations)].name
    method: operations[i % length(operations)].method
    urlTemplate: operations[i % length(operations)].path
    responses: []
  }
  dependsOn: [api]
}]

resource simulateOperation 'Microsoft.ApiManagement/service/apis/operations@2023-05-01-preview' = {
  name: '${apim.name}/orbitplanner/simulate'
  properties: {
    displayName: 'Simulate without reservation'
    method: 'POST'
    urlTemplate: '/simulate'
    responses: []
  }
  dependsOn: [api]
}

resource missionOpsOperations 'Microsoft.ApiManagement/service/apis/operations@2023-05-01-preview' = [for operation in [
  { name: 'list-flows', method: 'GET', path: '/demo-instances/{instanceId}/flows', item: false }
  { name: 'get-flow', method: 'GET', path: '/demo-instances/{instanceId}/flows/{requestId}', item: true }
  { name: 'put-flow', method: 'PUT', path: '/demo-instances/{instanceId}/flows/{requestId}', item: true }
  { name: 'reset-instance', method: 'DELETE', path: '/demo-instances/{instanceId}/flows', item: false }
]: {
  name: '${apim.name}/missioncontrol/${operation.name}'
  properties: {
    displayName: operation.name
    method: operation.method
    urlTemplate: operation.path
    templateParameters: concat([
      { name: 'instanceId', type: 'string', required: true }
    ], operation.item ? [{ name: 'requestId', type: 'string', required: true }] : [])
    responses: []
  }
  dependsOn: [api]
}]

resource simulatorApi 'Microsoft.ApiManagement/service/apis@2023-05-01-preview' = {
  parent: apim
  name: 'simulator'
  properties: {
    displayName: 'Private and operational systems simulator'
    path: 'simulator'
    protocols: ['https']
    serviceUrl: 'https://${simulator.properties.configuration.ingress.fqdn}'
    subscriptionRequired: true
  }
}

resource simulatorOperations 'Microsoft.ApiManagement/service/apis/operations@2023-05-01-preview' = [for operation in [
  { name: 'health', path: '/health' }
  { name: 'openapi', path: '/openapi.json' }
  { name: 'stations', path: '/stations' }
  { name: 'opportunities', path: '/opportunities' }
]: {
  parent: simulatorApi
  name: operation.name
  properties: {
    displayName: operation.name
    method: 'GET'
    urlTemplate: operation.path
    responses: []
  }
}]

resource starterProduct 'Microsoft.ApiManagement/service/products@2023-05-01-preview' existing = {
  parent: apim
  name: 'starter'
}

resource starterProductPolicy 'Microsoft.ApiManagement/service/products/policies@2023-05-01-preview' = {
  parent: starterProduct
  name: 'policy'
  properties: {
    format: 'rawxml'
    value: '''
      <policies>
        <inbound>
          <base />
          <rate-limit calls="30" renewal-period="60" />
          <quota calls="1000" renewal-period="604800" />
        </inbound>
        <backend><base /></backend>
        <outbound><base /></outbound>
        <on-error><base /></on-error>
      </policies>
      '''
  }
}

resource starterApiLinks 'Microsoft.ApiManagement/service/products/apis@2023-05-01-preview' = [for service in services: {
  parent: starterProduct
  name: service.name
  dependsOn: [api]
}]

resource starterSimulatorLink 'Microsoft.ApiManagement/service/products/apis@2023-05-01-preview' = {
  parent: starterProduct
  name: simulatorApi.name
}

var businessMcpNames = [for service in services: service.name]
var mcpServices = concat(businessMcpNames, ['simulator'])
var mcpApiNames = concat(mcpServices, ['crm'])
var mcpMethods = ['POST', 'GET', 'DELETE']

resource mcpBackends 'Microsoft.App/containerApps@2024-03-01' existing = [for service in mcpServices: {
  name: 'ca-${service}-${suffix}'
}]

resource mcpProduct 'Microsoft.ApiManagement/service/products@2023-05-01-preview' = {
  parent: apim
  name: 'meridian-mcp'
  properties: {
    displayName: 'Meridian MCP demo'
    description: 'Limited synthetic MCP tools, isolated from REST reset and flow APIs.'
    subscriptionRequired: true
    approvalRequired: true
    state: 'published'
  }
}

resource mcpSubscription 'Microsoft.ApiManagement/service/subscriptions@2023-05-01-preview' = {
  parent: apim
  name: 'meridian-mcp-demo'
  properties: {
    displayName: 'Meridian Foundry MCP demo'
    scope: mcpProduct.id
    state: 'active'
    allowTracing: false
  }
}

resource mcpProductPolicy 'Microsoft.ApiManagement/service/products/policies@2023-05-01-preview' = {
  parent: mcpProduct
  name: 'policy'
  properties: {
    format: 'rawxml'
    // Agent evaluations issue many MCP calls; the starter quota (1000/week) was exhausted and Foundry saw tool_user_error.
    value: '''
      <policies>
        <inbound>
          <base />
          <rate-limit calls="300" renewal-period="60" />
          <quota calls="200000" renewal-period="604800" />
        </inbound>
        <backend><base /></backend>
        <outbound><base /></outbound>
        <on-error><base /></on-error>
      </policies>
      '''
  }
}

resource mcpNamedValue 'Microsoft.ApiManagement/service/namedValues@2023-05-01-preview' = {
  parent: apim
  name: 'meridian-mcp-backend-key'
  properties: {
    displayName: 'meridian-mcp-backend-key'
    secret: true
    value: mcpBackendKey
  }
}

resource mcpApis 'Microsoft.ApiManagement/service/apis@2023-05-01-preview' = [for (service, i) in mcpApiNames: {
  parent: apim
  name: 'mcp-${service}'
  properties: {
    displayName: 'Meridian ${service} MCP demo'
    path: 'mcp/${service}'
    protocols: ['https']
    serviceUrl: 'https://${mcpBackends[min(i, length(mcpServices) - 1)].properties.configuration.ingress.fqdn}/mcp${service == 'crm' ? '/crm' : ''}'
    subscriptionRequired: true
  }
  dependsOn: [apps, simulator]
}]

resource mcpOperations 'Microsoft.ApiManagement/service/apis/operations@2023-05-01-preview' = [for i in range(0, length(mcpApiNames) * 3): {
  name: '${apim.name}/mcp-${mcpApiNames[i / 3]}/${toLower(mcpMethods[i % 3])}'
  properties: {
    displayName: '${mcpMethods[i % 3]} stateless MCP'
    method: mcpMethods[i % 3]
    urlTemplate: '/'
    responses: []
  }
  dependsOn: [mcpApis]
}]

resource mcpApiPolicies 'Microsoft.ApiManagement/service/apis/policies@2023-05-01-preview' = [for (service, i) in mcpApiNames: {
  parent: mcpApis[i]
  name: 'policy'
  properties: {
    format: 'rawxml'
    value: '''
      <policies>
        <inbound>
          <base />
          <choose>
            <when condition="@(context.Request.Headers.ContainsKey(&quot;x-meridian-context&quot;))">
              <set-header name="x-meridian-context" exists-action="override"><value>@(context.Request.Headers.GetValueOrDefault("x-meridian-context", ""))</value></set-header>
            </when>
          </choose>
          <choose>
            <when condition="@(context.Request.Headers.ContainsKey(&quot;x-meridian-correlation-id&quot;))">
              <set-header name="x-meridian-correlation-id" exists-action="override"><value>@(context.Request.Headers.GetValueOrDefault("x-meridian-correlation-id", ""))</value></set-header>
            </when>
          </choose>
          <choose>
            <when condition="@(context.Request.Headers.ContainsKey(&quot;traceparent&quot;))">
              <set-header name="traceparent" exists-action="override"><value>@(context.Request.Headers.GetValueOrDefault("traceparent", ""))</value></set-header>
            </when>
          </choose>
          <set-header name="x-meridian-mcp-key" exists-action="override"><value>{{meridian-mcp-backend-key}}</value></set-header>
          <set-header name="x-meridian-mcp-client" exists-action="override"><value>@(context.Subscription.Id)</value></set-header>
          <set-header name="Ocp-Apim-Subscription-Key" exists-action="delete" />
          <rewrite-uri template="/" copy-unmatched-params="false" />
        </inbound>
        <backend><forward-request timeout="15" buffer-response="false" /></backend>
        <outbound><base /></outbound>
        <on-error><base /></on-error>
      </policies>
      '''
  }
  dependsOn: [mcpNamedValue]
}]

resource mcpProductLinks 'Microsoft.ApiManagement/service/products/apis@2023-05-01-preview' = [for (service, i) in mcpApiNames: {
  parent: mcpProduct
  name: mcpApis[i].name
}]

output registryEndpoint string = registry.properties.loginServer
output apimEndpoint string = apim.properties.gatewayUrl
output appFqdns array = [for (service, i) in services: {
  name: service.name
  fqdn: apps[i].properties.configuration.ingress.fqdn
}]
