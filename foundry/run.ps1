param(
    [Parameter(Mandatory = $true, Position = 0)]
    [ValidateSet('infrastructure', 'model', 'connections', 'knowledge', 'seed-sharepoint', 'agents', 'verify', 'evaluate', 'grade', 'compare', 'verify-sources', 'verify-correlation', 'agent-eval')]
    [string] $Command,
    [string[]] $Case,
    [guid] $Run,
    [switch] $Chain
)
$ErrorActionPreference = 'Stop'
$arguments = @($Command, '--root', $PSScriptRoot)
foreach ($caseId in $Case) {
    $arguments += @('--case', $caseId)
}
if ($PSBoundParameters.ContainsKey('Run')) {
    $arguments += @('--run', $Run.ToString())
}
if ($Chain) {
    $arguments += '--chain'
}
if (Test-Path -LiteralPath "$PSScriptRoot\.sdk-packages") {
    $runtime = Join-Path $env:ProgramFiles 'Microsoft SDKs\Azure\CLI2\python.exe'
    if (-not (Test-Path -LiteralPath $runtime)) {
        throw 'Isolated SDK packages require the x64 Azure CLI Python runtime on this workstation.'
    }
    & $runtime -c 'import sys; from pathlib import Path; root=Path(sys.argv.pop(1)); sys.path[:0]=[str(root/".sdk-packages"),str(root/"src")]; from meridian_foundry.cli import main; main()' $PSScriptRoot @arguments
} else {
    & "$PSScriptRoot\.venv\Scripts\python.exe" -m meridian_foundry.cli @arguments
}
exit $LASTEXITCODE
