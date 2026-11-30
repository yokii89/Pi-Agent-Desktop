# 生成无文案的 MUI 侧栏及保留页眉位图；欢迎页与系统标题栏均由运行时原生控件绘制。
# 3x 输出用于高 DPI 缩放；164x314 是 MUI2 侧栏逻辑尺寸。
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Drawing

$artScale = 3
$repoRoot = Split-Path -Parent $PSScriptRoot
$buildDir = Join-Path $repoRoot "build"
$iconPath = Join-Path $buildDir "icon.png"
if (-not (Test-Path $iconPath)) { throw "missing icon master: $iconPath" }

function Draw-Logo($g, $icon, $x, $y, $size) {
  $attributes = New-Object System.Drawing.Imaging.ImageAttributes
  try {
    $attributes.SetWrapMode([System.Drawing.Drawing2D.WrapMode]::TileFlipXY)
    $target = [System.Drawing.Rectangle]::new($x, $y, $size, $size)
    $g.DrawImage($icon, $target, 0, 0, $icon.Width, $icon.Height, [System.Drawing.GraphicsUnit]::Pixel, $attributes)
  } finally { $attributes.Dispose() }
}

function Write-Art([string]$name, $icon, [int]$width, [int]$height, [string]$background,
  [int]$logoX, [int]$logoY, [int]$logoSize) {
  $bitmap = [System.Drawing.Bitmap]::new($width * $artScale, $height * $artScale, [System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
  $g = [System.Drawing.Graphics]::FromImage($bitmap)
  try {
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g.ScaleTransform($artScale, $artScale)
    $g.Clear([System.Drawing.ColorTranslator]::FromHtml($background))
    Draw-Logo $g $icon $logoX $logoY $logoSize
    $bitmap.Save((Join-Path $buildDir $name), [System.Drawing.Imaging.ImageFormat]::Bmp)
    Write-Host "$name => $($bitmap.Width)x$($bitmap.Height)"
  } finally { $g.Dispose(); $bitmap.Dispose() }
}

$icon = [System.Drawing.Image]::FromFile($iconPath)
try {
  Write-Art "installerSidebar.bmp" $icon 164 314 "#F8F7F6" 20 25 54
  Write-Art "installerHeader.bmp" $icon 150 57 "#FFFFFF" 108 12 32
  Write-Art "uninstallerSidebar.bmp" $icon 164 314 "#F8F7F6" 20 25 54
} finally { $icon.Dispose() }
