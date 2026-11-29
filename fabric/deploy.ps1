[CmdletBinding()]
param(
    [string]$WorkspaceName = 'ama-meridian',
    [string]$CapacityName,
    [string]$LakehouseName = 'lh_meridian',
    [string]$EventhouseName = 'eh_meridian',
    [string]$EventstreamName = 'es_meridian_control'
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

[pscustomobject]@{
    workspaceId = $script:ws; lakehouseId = $lakehouse.id; eventhouseId = $eventhouse.id; eventstreamId = $eventstream.id
    nextStep = 'Add a Custom endpoint source to the Eventstream, route it to the Eventhouse and Lakehouse, then set MERIDIAN_FABRIC_EVENTSTREAM_SOURCE_URL.'
    sourceUrlTemplate = "$api/workspaces/$script:ws/eventstreams/$($eventstream.id)/sources/<sourceId>/connection"
} | ConvertTo-Json
