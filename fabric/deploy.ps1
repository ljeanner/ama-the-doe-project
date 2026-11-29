[CmdletBinding()]
param(
    [string]$WorkspaceName = 'ama-meridian',
    [string]$CapacityName,
    [string]$LakehouseName = 'lh_meridian',
    [string]$EventhouseName = 'eh_meridian',
    [string]$EventstreamName = 'es_meridian_control',
    [string]$EnvFile
)
# Creates the Fabric items used by the demo through the Fabric REST API.
# Requires: az login in the target tenant, and a Fabric capacity you can assign.
$ErrorActionPreference = 'Stop'
$api = 'https://api.fabric.microsoft.com/v1'
$token = az account get-access-token --resource https://api.fabric.microsoft.com --query accessToken -o tsv
if (-not $token) { throw 'az login is required.' }
$headers = @{ Authorization = "Bearer $token"; 'Content-Type' = 'application/json' }

function Invoke-Fabric($Method, $Path, $Body) {
    $params = @{ Method = $Method; Uri = "$api$Path"; Headers = $headers; ResponseHeadersVariable = 'rh'; StatusCodeVariable = 'sc' }
    if ($Body) { $params.Body = ($Body | ConvertTo-Json -Depth 10) }
    $result = Invoke-RestMethod @params
    if ($sc -eq 202 -and $rh.Location) {
        do { Start-Sleep -Seconds 3; $op = Invoke-RestMethod -Uri $rh.Location[0] -Headers $headers } while ($op.status -in 'NotStarted', 'Running')
        if ($op.status -ne 'Succeeded') { throw "Fabric operation failed: $($op | ConvertTo-Json -Depth 5)" }
        $result = Invoke-RestMethod -Uri "$($rh.Location[0])/result" -Headers $headers
    }
    $result
}

function Get-OrCreateItem($Collection, $Name) {
    $existing = (Invoke-Fabric GET "/workspaces/$script:ws/$Collection").value | Where-Object displayName -eq $Name
    if ($existing) { return $existing }
    Invoke-Fabric POST "/workspaces/$script:ws/$Collection" @{ displayName = $Name }
}

$capacities = (Invoke-Fabric GET '/capacities').value | Where-Object state -eq 'Active'
if (-not $capacities) { throw 'No active Fabric capacity available.' }
$capacity = if ($CapacityName) { $capacities | Where-Object displayName -eq $CapacityName | Select-Object -First 1 } else { $capacities | Select-Object -First 1 }
if (-not $capacity) { throw "Capacity '$CapacityName' not found." }

$workspace = (Invoke-Fabric GET '/workspaces').value | Where-Object displayName -eq $WorkspaceName
if (-not $workspace) { $workspace = Invoke-Fabric POST '/workspaces' @{ displayName = $WorkspaceName; capacityId = $capacity.id } }
$script:ws = $workspace.id

$lakehouse = Get-OrCreateItem 'lakehouses' $LakehouseName
$eventhouse = Get-OrCreateItem 'eventhouses' $EventhouseName
$eventstream = Get-OrCreateItem 'eventstreams' $EventstreamName

# KQL table receiving the events (same columns as the FabricEvent schema in mission-operations).
$eventhouse = Invoke-Fabric GET "/workspaces/$script:ws/eventhouses/$($eventhouse.id)"
$queryUri = $eventhouse.properties.queryServiceUri
$kqlDb = (Invoke-Fabric GET "/workspaces/$script:ws/kqlDatabases").value | Where-Object { $_.properties.parentEventhouseItemId -eq $eventhouse.id } | Select-Object -First 1
$kustoToken = az account get-access-token --resource $queryUri --query accessToken -o tsv
$csl = '.create-merge table events (schemaVersion:string, eventId:string, eventType:string, requestId:string, instanceId:string, source:string, occurredAt:datetime, scenarioAt:string, correlationId:string, traceId:string, callId:string, payloadJson:string, simulated:string)'
Invoke-RestMethod -Method Post -Uri "$queryUri/v1/rest/mgmt" -ContentType 'application/json' `
    -Headers @{ Authorization = "Bearer $kustoToken" } -Body (@{ db = $kqlDb.displayName; csl = $csl } | ConvertTo-Json) | Out-Null

# Eventstream definition: custom endpoint source -> default stream -> Eventhouse + Lakehouse.
$json = @{ type = 'Json'; properties = @{ encoding = 'UTF8' } }
$definition = @{
    sources = @(@{ name = 'mission-operations'; type = 'CustomEndpoint'; properties = @{} })
    streams = @(@{ name = "$EventstreamName-stream"; type = 'DefaultStream'; properties = @{}; inputNodes = @(@{ name = 'mission-operations' }) })
    destinations = @(
        @{ name = 'eventhouse'; type = 'Eventhouse'; inputNodes = @(@{ name = "$EventstreamName-stream" }); properties = @{
            dataIngestionMode = 'ProcessedIngestion'; workspaceId = $script:ws; itemId = $kqlDb.id
            databaseName = $kqlDb.displayName; tableName = 'events'; inputSerialization = $json } }
        @{ name = 'lakehouse'; type = 'Lakehouse'; inputNodes = @(@{ name = "$EventstreamName-stream" }); properties = @{
            workspaceId = $script:ws; itemId = $lakehouse.id; schema = ''; deltaTable = 'events'
            minimumRows = 100000; maximumDurationInSeconds = 120; inputSerialization = $json } }
    )
    operators = @(); compatibilityLevel = '1.0'
}
$payload = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes(($definition | ConvertTo-Json -Depth 12)))
Invoke-Fabric POST "/workspaces/$script:ws/eventstreams/$($eventstream.id)/updateDefinition" @{
    definition = @{ parts = @(@{ path = 'eventstream.json'; payload = $payload; payloadType = 'InlineBase64' }) } } | Out-Null

$topology = Invoke-Fabric GET "/workspaces/$script:ws/eventstreams/$($eventstream.id)/topology"
$sourceId = ($topology.sources | Where-Object name -eq 'mission-operations').id
$sourceUrl = "$api/workspaces/$script:ws/eventstreams/$($eventstream.id)/sources/$sourceId/connection"

if ($EnvFile) { Add-Content -Path $EnvFile -Value "MERIDIAN_FABRIC_EVENTSTREAM_SOURCE_URL=$sourceUrl" }

[pscustomobject]@{
    workspaceId = $script:ws; lakehouseId = $lakehouse.id; eventhouseId = $eventhouse.id; eventstreamId = $eventstream.id
    sourceUrl = $sourceUrl
} | ConvertTo-Json
