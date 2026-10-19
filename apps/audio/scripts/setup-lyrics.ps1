param([switch]$DownloadModel)
$ErrorActionPreference = 'Stop'
$audioRoot = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $audioRoot
$uvPath = Join-Path $audioRoot 'runtimes/tools/uv.exe'
$env:UV_CACHE_DIR = Join-Path $audioRoot 'runtimes/uv-cache'
if (-not (Test-Path -LiteralPath 'runtimes/lyrics/Scripts/python.exe')) {
    & $uvPath venv --python runtimes/python/cpython-3.12.13-windows-x86_64-none/python.exe runtimes/lyrics
    if ($LASTEXITCODE -ne 0) { throw 'Could not create lyrics environment' }
}
& $uvPath pip sync --python runtimes/lyrics/Scripts/python.exe requirements/lyrics.lock.txt
if ($LASTEXITCODE -ne 0) { throw 'Could not install lyrics dependencies' }
if ($DownloadModel) {
    & runtimes/lyrics/Scripts/python.exe -c "from huggingface_hub import snapshot_download; snapshot_download('Systran/faster-whisper-large-v3', local_dir='runtimes/models/faster-whisper-large-v3')"
    if ($LASTEXITCODE -ne 0) { throw 'Model download failed' }
}
Write-Host 'Lyrics runtime ready. Configure a complete local faster-whisper model directory and restart the lyrics service.'
