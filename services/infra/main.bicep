targetScope = 'subscription'

@minLength(1)
@maxLength(35)
param environmentName string
param location string

@secure()
@minLength(8)
param postgresPassword string

@secure()
@minLength(32)
param mcpBackendKey string

@description('Email address of the APIM administrator.')
param apimPublisherEmail string
param apimPublisherName string = 'Meridian Demo'

var suffix = uniqueString(subscription().id, environmentName, location)
var resourceGroupName = 'rg-${environmentName}'

resource resourceGroup 'Microsoft.Resources/resourceGroups@2024-03-01' = {
  name: resourceGroupName
  location: location
  tags: {
    'azd-env-name': environmentName
  }
}

module resources './resources.bicep' = {
  name: 'meridian-${suffix}'
  scope: resourceGroup
  params: {
    environmentName: environmentName
    location: location
    suffix: suffix
    postgresPassword: postgresPassword
    mcpBackendKey: mcpBackendKey
    apimPublisherEmail: apimPublisherEmail
    apimPublisherName: apimPublisherName
  }
}

output AZURE_LOCATION string = location
output AZURE_RESOURCE_GROUP string = resourceGroup.name
output AZURE_CONTAINER_REGISTRY_ENDPOINT string = resources.outputs.registryEndpoint
output AZURE_API_MANAGEMENT_ENDPOINT string = resources.outputs.apimEndpoint
