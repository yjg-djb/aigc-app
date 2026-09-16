$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$catalogRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../../public/experience-catalog-v1'))
$manifest = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'catalog-manifest.json') -Raw | ConvertFrom-Json
$jpegCodec = [Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object MimeType -EQ 'image/jpeg'
$parameters = [Drawing.Imaging.EncoderParameters]::new(1)
$parameters.Param[0] = [Drawing.Imaging.EncoderParameter]::new([Drawing.Imaging.Encoder]::Quality, [long]82)
$receipt = @()
foreach ($asset in $manifest.files) {
  if ($asset.name -notmatch '^(tshirt|pants|ski|ring|necklace|bracelet)-0[1-5]\.png$') { throw 'Unexpected asset' }
  $sourcePath = Join-Path $catalogRoot $asset.name
  if ((Get-FileHash -LiteralPath $sourcePath -Algorithm SHA256).Hash.ToLowerInvariant() -ne $asset.sha256) { throw 'Source image changed' }
  $image = [Drawing.Image]::FromFile($sourcePath)
  $bitmap = [Drawing.Bitmap]::new(960, 960)
  $graphics = [Drawing.Graphics]::FromImage($bitmap)
  try {
    $graphics.InterpolationMode = [Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $graphics.Clear([Drawing.Color]::White)
    $graphics.DrawImage($image, 0, 0, 960, 960)
    $name = $asset.name.Replace('.png', '.mobile-v1.jpg')
    $target = Join-Path $catalogRoot $name
    $bitmap.Save($target, $jpegCodec, $parameters)
    $receipt += @{ name = $name; source = $asset.name; sourceSha256 = $asset.sha256; sourceBytes = $asset.bytes; bytes = (Get-Item -LiteralPath $target).Length; sha256 = (Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash.ToLowerInvariant(); width = 960; height = 960 }
  } finally { $graphics.Dispose(); $bitmap.Dispose(); $image.Dispose() }
}
$parameters.Dispose()
@{ version = 'experience-mobile-images-20260916-v1'; files = $receipt } | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath (Join-Path $PSScriptRoot 'mobile-images-manifest.json') -Encoding utf8NoBOM
@{ files = $receipt.Count; originalBytes = ($receipt | Measure-Object sourceBytes -Sum).Sum; mobileBytes = ($receipt | Measure-Object bytes -Sum).Sum } | ConvertTo-Json
