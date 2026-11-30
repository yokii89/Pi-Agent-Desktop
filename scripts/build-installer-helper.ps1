$ErrorActionPreference = "Stop"

$repoRoot = Split-Path -Parent $PSScriptRoot
$source = Join-Path $repoRoot "build\installer\titlebar.cpp"
$moduleDefinition = Join-Path $repoRoot "build\installer\titlebar.def"
$outputDir = Join-Path $repoRoot "build\installer\.generated"
$outputDll = Join-Path $outputDir "PiDeskTitleBar.dll"
$vswhere = Join-Path ${env:ProgramFiles(x86)} "Microsoft Visual Studio\Installer\vswhere.exe"

if (-not (Test-Path $source)) { throw "Missing titlebar source: $source" }
if (-not (Test-Path $moduleDefinition)) { throw "Missing module definition: $moduleDefinition" }
if (-not (Test-Path $vswhere)) { throw "Visual Studio vswhere.exe is required to build the installer titlebar helper." }

$installationPath = & $vswhere -all -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
if ($LASTEXITCODE -ne 0 -or -not $installationPath) {
  throw "Visual Studio C++ x86 build tools are required to build the NSIS titlebar helper."
}

$vcvars = Join-Path $installationPath "VC\Auxiliary\Build\vcvarsall.bat"
if (-not (Test-Path $vcvars)) { throw "Missing Visual Studio environment setup: $vcvars" }
New-Item -ItemType Directory -Path $outputDir -Force | Out-Null

# Keep repository paths in native Unicode arguments rather than an ASCII batch file.
$environmentLines = & $env:ComSpec /d /c "call `"$vcvars`" x86 >nul && set"
if ($LASTEXITCODE -ne 0) { throw "Failed to initialize the Visual Studio x86 build environment." }
foreach ($line in $environmentLines) {
  $separator = $line.IndexOf('=')
  if ($separator -gt 0) {
    [Environment]::SetEnvironmentVariable($line.Substring(0, $separator), $line.Substring($separator + 1), "Process")
  }
}

$compilerArguments = @(
  "/nologo", "/W4", "/WX", "/O2", "/MT", "/LD", "/EHsc", "/std:c++17", "/utf-8",
  "/D_WIN32_WINNT=0x0601", "/DWINVER=0x0601",
  "/Fo$($outputDir.Replace('\', '/'))/", "/Fe:$outputDll",
  $source, "$repoRoot\build\installer\wizard.cpp", "$repoRoot\build\installer\controls.cpp",
  "/link", "/DEF:$moduleDefinition", "/MACHINE:X86", "comctl32.lib", "user32.lib", "gdi32.lib", "shell32.lib"
)
& cl.exe @compilerArguments
if ($LASTEXITCODE -ne 0) { throw "MSVC failed to build the NSIS titlebar helper (exit code $LASTEXITCODE)." }

$exportLines = & dumpbin.exe /nologo /headers /exports $outputDll
if ($LASTEXITCODE -ne 0) { throw "Failed to inspect the NSIS titlebar helper (exit code $LASTEXITCODE)." }
$exports = $exportLines -join "`n"
Set-Content -Path (Join-Path $outputDir "titlebar-exports.txt") -Value $exports -Encoding ASCII
if ($exports -notmatch '14C machine \(x86\)' -or
    $exports -notmatch '(?m)^\s+\d+\s+[0-9A-F]+\s+[0-9A-F]+\s+PiDeskTitleBarAttach\b' -or
    $exports -notmatch '(?m)^\s+\d+\s+[0-9A-F]+\s+[0-9A-F]+\s+PiDeskWizardAttach\b') {
  throw "The NSIS helper must be an x86 DLL exporting PiDeskTitleBarAttach and PiDeskWizardAttach."
}

Write-Host "Built $outputDll (x86, caption and wizard layout)"
