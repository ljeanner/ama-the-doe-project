[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$ResourceGroup,
    [string]$SharePointSite
)
# Points config.json at the resources deployed by ../services (azd up) in the given resource group.
# Foundry, AI Search and Application Insights are created later by `run.ps1 infrastructure`.
$ErrorActionPreference = 'Stop'
$path = Join-Path $PSScriptRoot 'config.json'
$config = Get-Content $path -Raw | ConvertFrom-Json

$subscription = az account show --query id -o tsv
$apim = az apim list -g $ResourceGroup --query "[0].{n:name,u:gatewayUrl}" -o json | ConvertFrom-Json
$workspace = az monitor log-analytics workspace list -g $ResourceGroup --query "[0].name" -o tsv
if (-not $apim -or -not $workspace) { throw "APIM or Log Analytics not found in $ResourceGroup. Run azd up in ../services first." }
$suffix = $apim.n -replace '^apim-meridian-', ''
$oldOrigin = $config.apim_origin

$config.subscription_id = $subscription
$config.resource_group = $ResourceGroup
$config.account_name = "aif-ama-$suffix"
$config.search_name = "srch-ama-$suffix"
$config.insights_name = "appi-ama-$suffix"
$config.log_workspace_name = $workspace
$config.apim_service_name = $apim.n
$config.apim_origin = $apim.u.TrimEnd('/')
foreach ($c in $config.business_connections) { $c.url = $c.url.Replace($oldOrigin, $config.apim_origin) }
foreach ($s in $config.iq_mcp_sources) { $s.url = $s.url.Replace($oldOrigin, $config.apim_origin) }

if ($SharePointSite) {
    $config.sharepoint_enabled = $true
    $config.sharepoint_site = $SharePointSite
} else {
    $config.sharepoint_enabled = $false
}

$config | ConvertTo-Json -Depth 10 | Set-Content $path -Encoding utf8
"config.json updated for $ResourceGroup (APIM $($apim.n), Foundry aif-ama-$suffix, SharePoint enabled: $($config.sharepoint_enabled))"
