param([string]$OutputDirectory = '')
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
if (-not $OutputDirectory) {
    $OutputDirectory = Join-Path (Split-Path $PSScriptRoot -Parent) 'data\karaoke-recovery'
}
$editCondition = New-Object System.Windows.Automation.PropertyCondition(
    [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
    [System.Windows.Automation.ControlType]::Edit)
$candidates = @()
foreach ($process in Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and ($_.ProcessName -like 'Local-AI-Service*' -or $_.MainWindowTitle -like '*Local AI*') }) {
    $window = [System.Windows.Automation.AutomationElement]::FromHandle($process.MainWindowHandle)
    $edits = $window.FindAll([System.Windows.Automation.TreeScope]::Descendants, $editCondition)
    if (@($edits | Where-Object { $_.Current.Name -match '^第\s*\d+\s*行开始$' }).Count -gt 0) {
        $candidates += [PSCustomObject]@{ Window = $window; Process = $process }
    }
}
if ($candidates.Count -ne 1) {
    throw '无法唯一定位歌词编辑窗口。请保持编辑弹窗打开，并只保留一个正在编辑歌词的音乐程序窗口。没有关闭或修改任何窗口。'
}
$selected = $candidates[0]
# Expanding details only exposes controls; no timing values are written.
$elements = $selected.Window.FindAll([System.Windows.Automation.TreeScope]::Descendants,
    [System.Windows.Automation.Condition]::TrueCondition)
$expanded = 0
foreach ($element in $elements) {
    if ($element.Current.Name -notlike '*微调字词*') { continue }
    $pattern = $null
    if ($element.TryGetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern, [ref]$pattern)) {
        if ($pattern.Current.ExpandCollapseState -eq [System.Windows.Automation.ExpandCollapseState]::Collapsed) {
            $pattern.Expand(); $expanded++
        }
    }
}
$edits = $selected.Window.FindAll([System.Windows.Automation.TreeScope]::Descendants, $editCondition)
$fields = @()
foreach ($element in $edits) {
    $name = $element.Current.Name
    if ($name -notmatch '^第\s*\d+\s*行(?:开始|结束)$| · (?:开始|结束)$') { continue }
    $pattern = $null
    if ($element.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$pattern)) {
        $fields += [PSCustomObject]@{ name = $name; value = $pattern.Current.Value }
    }
}
if (-not $fields.Count) { throw '没有读到时间框，未修改窗口；请继续保持弹窗打开。' }
New-Item -ItemType Directory -Force -Path $OutputDirectory | Out-Null
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss-fff'
$target = Join-Path $OutputDirectory ('karaoke-window-' + $stamp + '.json')
$record = [ordered]@{
    version = 1; captured_at = (Get-Date).ToString('o'); source = 'Windows UI Automation, read-only timing snapshot'
    window_title = $selected.Process.MainWindowTitle; fields = $fields
}
$record | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $target -Encoding UTF8
$check = Get-Content -LiteralPath $target -Raw -Encoding UTF8 | ConvertFrom-Json
if ($check.fields.Count -ne $fields.Count) { throw '备份回读数量不一致，请保持弹窗打开。' }
$lineFields = @($fields | Where-Object { $_.name -match '^第\s*\d+\s*行' }).Count
$wordFields = $fields.Count - $lineFields
Write-Output ('已备份：' + $target)
Write-Output ('行时间框：' + $lineFields + '；字词时间框：' + $wordFields + '；展开字词区域：' + $expanded)
Write-Output '请先不要关闭弹窗。这是当前可访问字段的快照，须核对完整性后再恢复或重启。'
