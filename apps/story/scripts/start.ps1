param(
    [string]$BindAddress = $(if ($env:LOCAL_AI_HOST) { $env:LOCAL_AI_HOST } else { '127.0.0.1' }),
    [int]$Port = 19878
)

$ErrorActionPreference = 'Stop'
$storyRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$workspaceRoot = (Resolve-Path (Join-Path $storyRoot '../..')).Path
$storyPython = Join-Path $workspaceRoot 'runtimes/image/Scripts/python.exe'
& $storyPython (Join-Path $storyRoot 'server/run.py') --data-dir (Join-Path $workspaceRoot 'data/story') --host $BindAddress --port $Port
