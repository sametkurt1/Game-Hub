Add-Type -AssemblyName System.Drawing

$assetsDir = Join-Path $PSScriptRoot "..\assets"
if (-not (Test-Path $assetsDir)) {
    New-Item -ItemType Directory -Path $assetsDir -Force | Out-Null
}

$pngPath = Join-Path $assetsDir "icon.png"
$icoPath = Join-Path $assetsDir "icon.ico"

# 256x256 High-Res Icon
$size = 256
$bmp = New-Object System.Drawing.Bitmap($size, $size)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
$g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
$g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality

# Background: Rounded rectangle with deep dark gaming gradient
$rect = New-Object System.Drawing.Rectangle(12, 12, 232, 232)
$brushBg = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
    (New-Object System.Drawing.Point(0, 0)),
    (New-Object System.Drawing.Point($size, $size)),
    ([System.Drawing.Color]::FromArgb(255, 18, 20, 32)),
    ([System.Drawing.Color]::FromArgb(255, 12, 13, 20))
)

# Outer glow / border
$penBorder = New-Object System.Drawing.Pen(
    ([System.Drawing.Color]::FromArgb(200, 139, 92, 246)), # Violet-500
    6
)

# Rounded rectangle path
$path = New-Object System.Drawing.Drawing2D.GraphicsPath
$radius = 48
$d = $radius * 2
$path.AddArc($rect.X, $rect.Y, $d, $d, 180, 90)
$path.AddArc($rect.Right - $d, $rect.Y, $d, $d, 270, 90)
$path.AddArc($rect.Right - $d, $rect.Bottom - $d, $d, $d, 0, 90)
$path.AddArc($rect.X, $rect.Bottom - $d, $d, $d, 90, 90)
$path.CloseFigure()

$g.FillPath($brushBg, $path)
$g.DrawPath($penBorder, $path)

# Draw Game Controller silhouette with vibrant gradient (Purple to Cyan)
$brushController = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
    (New-Object System.Drawing.Point(50, 70)),
    (New-Object System.Drawing.Point(200, 190)),
    ([System.Drawing.Color]::FromArgb(255, 168, 85, 247)), # Purple-500
    ([System.Drawing.Color]::FromArgb(255, 6, 182, 212))   # Cyan-500
)

# Controller body path
$cPath = New-Object System.Drawing.Drawing2D.GraphicsPath
# Controller grip left, center bridge, grip right
$cPath.AddArc(56, 110, 48, 70, 90, 180) # left grip
$cPath.AddArc(76, 92, 104, 34, 180, 180) # top bridge
$cPath.AddArc(152, 110, 48, 70, 270, 180) # right grip
$cPath.AddArc(132, 138, 44, 40, 0, 90)
$cPath.AddArc(80, 138, 44, 40, 90, 90)
$cPath.CloseFigure()

$g.FillPath($brushController, $cPath)

# D-Pad (Left side) - White/Light Slate
$brushWhite = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(240, 255, 255, 255))
$dpadPen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(240, 255, 255, 255), 7)
$dpadPen.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
$dpadPen.EndCap = [System.Drawing.Drawing2D.LineCap]::Round

$g.DrawLine($dpadPen, 86, 130, 86, 148)
$g.DrawLine($dpadPen, 77, 139, 95, 139)

# Action Buttons (Right side - A, B, X, Y dots)
$brushDot = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 255, 255, 255))
$g.FillEllipse($brushDot, 168, 128, 7, 7) # top
$g.FillEllipse($brushDot, 160, 136, 7, 7) # left
$g.FillEllipse($brushDot, 176, 136, 7, 7) # right
$g.FillEllipse($brushDot, 168, 144, 7, 7) # bottom

# Center glowing Play Triangle in a circle
$brushGlow = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 255, 255, 255))
$g.FillEllipse($brushGlow, 122, 128, 14, 14)
$brushInnerPlay = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 99, 102, 241))
$trianglePoints = @(
    (New-Object System.Drawing.Point(127, 132)),
    (New-Object System.Drawing.Point(127, 138)),
    (New-Object System.Drawing.Point(133, 135))
)
$g.FillPolygon($brushInnerPlay, $trianglePoints)

# Clean up graphics
$g.Dispose()

# Save PNG
$bmp.Save($pngPath, [System.Drawing.Imaging.ImageFormat]::Png)
Write-Output "Created PNG at: $pngPath"

# Save ICO
# Multi-resolution ICO generator
$hIcon = $bmp.GetHicon()
$icon = [System.Drawing.Icon]::FromHandle($hIcon)
$fileStream = [System.IO.File]::Create($icoPath)
$icon.Save($fileStream)
$fileStream.Close()
$fileStream.Dispose()
$icon.Dispose()
$bmp.Dispose()

Write-Output "Created ICO at: $icoPath"
