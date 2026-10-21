$ErrorActionPreference = 'Stop'
function Get-ImageExecutableHash([string]$Path) {
    $stream = [System.IO.File]::OpenRead($Path)
    $algorithm = [System.Security.Cryptography.SHA256]::Create()
    try { return [System.BitConverter]::ToString($algorithm.ComputeHash($stream)) }
    finally { $algorithm.Dispose(); $stream.Dispose() }
}
$imageRoot = Split-Path -Parent $PSScriptRoot
$repoRoot = Split-Path -Parent (Split-Path -Parent $imageRoot)
Push-Location -LiteralPath $imageRoot
try {
    & npx.cmd --no-install tauri build --no-bundle
    if ($LASTEXITCODE -ne 0) { throw 'Image desktop build failed' }
    $release = Join-Path $imageRoot 'src-tauri/target/release/local-ai-image.exe'
    # Keep the executable path used by the pinned Local AI Image shortcut.
    $destination = Join-Path $repoRoot 'Local-AI-Image.exe'
    if (Test-Path -LiteralPath $destination) {
        $backup = Join-Path $repoRoot ('Local-AI-Image.previous-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '.exe')
        Copy-Item -LiteralPath $destination -Destination $backup
    }
    Copy-Item -LiteralPath $release -Destination $destination -Force
    if ((Get-ImageExecutableHash $release) -ne (Get-ImageExecutableHash $destination)) {
        throw 'Image desktop executable verification failed'
    }
    Write-Host "Updated $destination. Restart Local AI Image from its existing shortcut."
} finally {
    Pop-Location
}
