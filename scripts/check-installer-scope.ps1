param([string]$MakeNsis = "", [switch]$IncludeProgress)

$ErrorActionPreference = "Stop"
$repoRoot = Split-Path -Parent $PSScriptRoot
$outputDir = Join-Path $repoRoot "build\installer\.generated"

if (-not $MakeNsis) {
  $cacheRoot = $env:ELECTRON_BUILDER_CACHE
  if (-not $cacheRoot) { $cacheRoot = Join-Path $env:LOCALAPPDATA "electron-builder\Cache" }
  $versions = Get-ChildItem -LiteralPath $cacheRoot -Directory -Filter "nsis-*" -ErrorAction SilentlyContinue
  $MakeNsis = $versions | ForEach-Object {
    Get-ChildItem -LiteralPath $_.FullName -Recurse -File -Filter "makensis.exe"
  } | Where-Object { $_.Directory.Name -eq "Bin" } | Select-Object -First 1 -ExpandProperty FullName
}
if (-not $MakeNsis -or -not (Test-Path -LiteralPath $MakeNsis)) {
  throw "NSIS compiler not found. Run pnpm dist to populate the builder cache, or pass -MakeNsis <path>."
}

New-Item -ItemType Directory -Path $outputDir -Force | Out-Null
& $MakeNsis -WX -V2 -INPUTCHARSET UTF8 (Join-Path $repoRoot "build\installer\scope.test.nsi")
if ($LASTEXITCODE -ne 0) { throw "Failed to compile the uninstall scope regression fixture." }

$report = Join-Path $outputDir "scope-test.log"
Remove-Item -LiteralPath $report -Force -ErrorAction SilentlyContinue
$process = Start-Process -FilePath (Join-Path $outputDir "scope-test.exe") -Wait -PassThru
if (Test-Path -LiteralPath $report) { Get-Content -LiteralPath $report }
if ($process.ExitCode -ne 0) { throw "Uninstall scope regression failed (exit code $($process.ExitCode))." }
if (-not (Test-Path -LiteralPath $report)) { throw "The uninstall scope fixture did not produce a report." }

if ($IncludeProgress) {
  & (Join-Path $PSScriptRoot "build-installer-helper.ps1")
  & $MakeNsis -WX -V2 -INPUTCHARSET UTF8 (Join-Path $repoRoot "build\installer\progress.test.nsi")
  if ($LASTEXITCODE -ne 0) { throw "Failed to compile the upgrade progress preview." }

  $preview = Start-Process -FilePath (Join-Path $outputDir "progress-test.exe") -PassThru
  if (-not $preview.WaitForExit(15000)) { throw "Upgrade progress preview did not close." }
  if ($preview.ExitCode -ne 0) { throw "Upgrade progress regression failed (exit code $($preview.ExitCode))." }
  Write-Host "PASS upgrade directly to progress, status and details"
}
