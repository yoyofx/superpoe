param([Parameter(Mandatory)][string]$Root, [switch]$BeamEdit, [switch]$IconEdit, [switch]$TextColorEdit, [switch]$BorderColorEdit, [switch]$BackgroundColorEdit)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

if ($BackgroundColorEdit) {
    function Measure-LabelFill($Path) {
        $image = New-Object Drawing.Bitmap($Path)
        try {
            $red = $green = $blue = 0
            # Sample the label interior above the text and to the side of the beam, clear of the border.
            for ($y = 40; $y -lt 44; $y++) {
                for ($x = 84; $x -lt 98; $x++) {
                    $p = $image.GetPixel($x, $y)
                    $red += $p.R
                    $green += $p.G
                    $blue += $p.B
                }
            }
            return @{ red = [Math]::Round($red / 56, 1); green = [Math]::Round($green / 56, 1); blue = [Math]::Round($blue / 56, 1) }
        } finally { $image.Dispose() }
    }

    $results = [ordered]@{}
    $samples = 'opaque', 'translucent', 'transparent', 'default'
    foreach ($runtime in 'electron', 'nsh') {
        $scenes = [ordered]@{}
        foreach ($sample in $samples) {
            $scenes[$sample] = Measure-LabelFill (Join-Path $Root "$runtime-drop-background-$sample.png")
        }
        $opaqueContrast = $scenes.opaque.green - $scenes.transparent.green
        $tintedContrast = $scenes.translucent.green - $scenes.transparent.green
        $scenes.observedAlpha = if ($opaqueContrast -gt 0) { $tintedContrast / $opaqueContrast } else { 0 }
        $scenes.defaultTransmission = if ($scenes.transparent.green -gt 0) { $scenes.default.green / $scenes.transparent.green } else { 0 }
        $results[$runtime] = $scenes
    }
    $results | ConvertTo-Json -Depth 4 | Set-Content -Encoding UTF8 -LiteralPath (Join-Path $Root 'background-color-pixel-verification.json')
    foreach ($runtime in 'electron', 'nsh') {
        $scenes = $results[$runtime]
        if ([Math]::Abs($scenes.opaque.red - 64) -gt 5 -or [Math]::Abs($scenes.opaque.green - 255) -gt 5 -or
            [Math]::Abs($scenes.opaque.blue - 64) -gt 5 -or [Math]::Abs($scenes.observedAlpha - 112 / 255) -gt 0.04 -or
            [Math]::Abs($scenes.defaultTransmission - 0.3) -gt 0.06) {
            throw "$runtime label fill did not reflect RGB, opacity or the default backdrop. Evidence: $Root"
        }
    }
    Write-Output 'PASS Windows Electron / NSH background pixels: edited RGB, translucency, fully transparent, default backdrop'
    return
}

if ($BorderColorEdit) {
    function Measure-LabelBorder($Path, $ProbeY) {
        $image = New-Object Drawing.Bitmap($Path)
        $probeX = 90 # Inside the horizontal border and outside the light beam.
        $peakGreen = 0
        $peakY = 33
        $counts = @{ longestGreenRow = 0 }
        try {
            # Scan the straight section of the label border, away from its rounded corners.
            for ($y = 33; $y -lt 81; $y++) {
                $green = 0
                for ($x = 68; $x -lt 192; $x++) {
                    $p = $image.GetPixel($x, $y)
                    if ($p.G -ge 75 -and $p.G -gt $p.R * 1.4 -and $p.G -gt $p.B * 1.4) {
                        $green++
                        if ($x -eq $probeX -and $p.G -gt $peakGreen) {
                            $peakGreen = $p.G
                            $peakY = $y
                        }
                    }
                }
                $counts.longestGreenRow = [Math]::Max($counts.longestGreenRow, $green)
            }
            $counts.probeY = if ($null -eq $ProbeY) { $peakY } else { $ProbeY }
            $counts.probeGreen = [int]$image.GetPixel($probeX, $counts.probeY).G
            return $counts
        } finally { $image.Dispose() }
    }

    $results = [ordered]@{}
    $samples = 'opaque', 'translucent', 'transparent', 'default'
    foreach ($runtime in 'electron', 'nsh') {
        $scenes = [ordered]@{}
        $probeY = $null
        foreach ($sample in $samples) {
            $scenes[$sample] = Measure-LabelBorder (Join-Path $Root "$runtime-drop-border-$sample.png") $probeY
            $probeY = $scenes.opaque.probeY
        }
        $results[$runtime] = $scenes
        $opaqueContrast = $scenes.opaque.probeGreen - $scenes.transparent.probeGreen
        $translucentContrast = $scenes.translucent.probeGreen - $scenes.transparent.probeGreen
        # Normalize by the opaque stroke to cancel fractional pixel coverage in each renderer.
        $scenes.observedAlpha = if ($opaqueContrast -gt 0) { $translucentContrast / $opaqueContrast } else { 0 }
    }
    $results | ConvertTo-Json -Depth 4 | Set-Content -Encoding UTF8 -LiteralPath (Join-Path $Root 'border-color-pixel-verification.json')
    foreach ($runtime in 'electron', 'nsh') {
        $scenes = $results[$runtime]
        if ($scenes.opaque.longestGreenRow -lt 80 -or $scenes.translucent.longestGreenRow -lt 80 -or
            [Math]::Abs($scenes.observedAlpha - 112 / 255) -gt 0.04 -or
            $scenes.transparent.longestGreenRow -gt 3 -or $scenes.default.longestGreenRow -gt 3) {
            throw "$runtime drop label border did not reflect the RGB, opacity or cleared state. Evidence: $Root"
        }
    }
    Write-Output 'PASS Windows Electron / NSH border pixels: edited RGB, translucency, fully transparent, cleared'
    return
}

if ($TextColorEdit) {
    function Measure-LabelText($Path) {
        $image = New-Object Drawing.Bitmap($Path)
        $counts = @{ magenta = 0; magentaPeakRed = 0; gray = 0 }
        try {
            # The center label is above the minimap icon and below the Temp marker.
            for ($y = 36; $y -lt 76; $y++) {
                for ($x = 72; $x -lt 188; $x++) {
                    $p = $image.GetPixel($x, $y)
                    if ($p.R -ge 90 -and $p.R -gt $p.G * 1.6 -and $p.B -gt $p.G * 1.6) {
                        $counts.magenta++
                        $counts.magentaPeakRed = [Math]::Max($counts.magentaPeakRed, $p.R)
                    }
                    if ($p.G -ge 150 -and [Math]::Abs($p.R - $p.G) -le 10 -and [Math]::Abs($p.G - $p.B) -le 10) { $counts.gray++ }
                }
            }
            return $counts
        } finally { $image.Dispose() }
    }

    $results = [ordered]@{}
    $samples = 'opaque', 'translucent', 'transparent', 'default'
    foreach ($runtime in 'electron', 'nsh') {
        $scenes = [ordered]@{}
        foreach ($sample in $samples) {
            $scenes[$sample] = Measure-LabelText (Join-Path $Root "$runtime-drop-text-$sample.png")
        }
        $results[$runtime] = $scenes
    }
    $results | ConvertTo-Json -Depth 4 | Set-Content -Encoding UTF8 -LiteralPath (Join-Path $Root 'text-color-pixel-verification.json')
    foreach ($runtime in 'electron', 'nsh') {
        $scenes = $results[$runtime]
        if ($scenes.opaque.magenta -lt 50 -or $scenes.opaque.magentaPeakRed -lt 220 -or
            $scenes.translucent.magenta -lt 30 -or $scenes.translucent.magentaPeakRed -gt 175 -or
            $scenes.transparent.magenta -ne 0 -or $scenes.transparent.gray -ne 0 -or
            $scenes.default.gray -lt 50 -or $scenes.default.magenta -gt $scenes.default.gray * 0.05) {
            throw "$runtime drop label did not reflect the text RGB, opacity or cleared state. Evidence: $Root"
        }
    }
    foreach ($sample in 'opaque', 'translucent') {
        if ([Math]::Abs($results.nsh[$sample].magentaPeakRed - $results.electron[$sample].magentaPeakRed) -gt 15) {
            throw "Windows drop label opacity differs for $sample. Evidence: $Root"
        }
    }
    Write-Output 'PASS Windows Electron / NSH label pixels: edited RGB, translucency, fully transparent text, restored default'
    return
}

if ($IconEdit) {
    function Measure-GreenIcon($Path) {
        $image = New-Object Drawing.Bitmap($Path)
        $left = $image.Width
        $top = $image.Height
        $right = 0
        $bottom = 0
        $pixels = 0
        try {
            for ($y = 88; $y -lt $image.Height - 2; $y++) {
                for ($x = 103; $x -lt 157; $x++) {
                    $p = $image.GetPixel($x, $y)
                    if ($p.G -ge 155 -and $p.G -gt $p.R * 1.55 -and $p.G -gt $p.B * 1.55) {
                        $pixels++
                        $left = [Math]::Min($left, $x)
                        $top = [Math]::Min($top, $y)
                        $right = [Math]::Max($right, $x)
                        $bottom = [Math]::Max($bottom, $y)
                    }
                }
            }
        } finally { $image.Dispose() }
        if (!$pixels) { return @{ area = 0; width = 0; height = 0; coverage = 0 } }
        $width = $right - $left + 1
        $height = $bottom - $top + 1
        return @{ area = $pixels; width = $width; height = $height; coverage = [Math]::Round($pixels / ($width * $height), 3) }
    }

    $results = [ordered]@{}
    $samples = 'color', 'shape', 'large', 'small', 'default'
    foreach ($runtime in 'electron', 'nsh') {
        $scenes = [ordered]@{}
        foreach ($sample in $samples) {
            $scenes[$sample] = Measure-GreenIcon (Join-Path $Root "$runtime-drop-icon-$sample.png")
        }
        $results[$runtime] = $scenes
    }
    $results | ConvertTo-Json -Depth 4 | Set-Content -Encoding UTF8 -LiteralPath (Join-Path $Root 'icon-pixel-verification.json')
    foreach ($runtime in 'electron', 'nsh') {
        $scenes = $results[$runtime]
        if ($scenes.color.area -lt 80 -or $scenes.color.coverage -gt 0.72 -or $scenes.shape.coverage -lt 0.8 -or
            $scenes.large.width -lt $scenes.shape.width + 3 -or $scenes.shape.width -lt $scenes.small.width + 3 -or
            $scenes.small.area -lt 60 -or $scenes.default.area -ne 0) {
            throw "$runtime icon color, silhouette, size or cleared state did not match. Evidence: $Root"
        }
    }
    foreach ($sample in $samples) {
        if ([Math]::Abs($results.nsh[$sample].width - $results.electron[$sample].width) -gt 2 -or
            [Math]::Abs($results.nsh[$sample].height - $results.electron[$sample].height) -gt 2) {
            throw "Windows icon bounds differ for $sample. Evidence: $Root"
        }
    }
    Write-Output 'PASS Windows Electron / NSH icon pixels: green star and square, three sizes, no icon after clearing'
    return
}

if ($BeamEdit) {
    function Count-Orange($Image, $X, $Y, $Width, $Height, $MinRed) {
        $count = 0
        for ($row = $Y; $row -lt $Y + $Height; $row++) {
            for ($column = $X; $column -lt $X + $Width; $column++) {
                $pixel = $Image.GetPixel($column, $row)
                if ($pixel.R -ge $MinRed -and $pixel.R -gt $pixel.G * 1.3 -and $pixel.G -gt $pixel.B * 1.4) { $count++ }
            }
        }
        $count
    }
    $results = [ordered]@{}
    foreach ($runtime in 'electron', 'nsh') {
        $scenes = [ordered]@{}
        foreach ($mode in 'temporary', 'persistent', 'default') {
            $image = New-Object Drawing.Bitmap((Join-Path $Root "$runtime-drop-beam-$mode.png"))
            try {
                $scenes[$mode] = @{
                    orangeBeam = Count-Orange $image 110 19 40 15 65
                    orangeMarker = Count-Orange $image 157 4 51 23 120
                }
            } finally { $image.Dispose() }
        }
        $results[$runtime] = $scenes
    }
    $results | ConvertTo-Json -Depth 4 | Set-Content -Encoding UTF8 -LiteralPath (Join-Path $Root 'beam-pixel-verification.json')
    foreach ($runtime in 'electron', 'nsh') {
        $scenes = $results[$runtime]
        if ($scenes.temporary.orangeBeam -lt 30 -or $scenes.persistent.orangeBeam -lt 30 -or $scenes.default.orangeBeam -gt 5 -or
            $scenes.temporary.orangeMarker -lt 5 -or $scenes.persistent.orangeMarker -gt 2 -or $scenes.default.orangeMarker -gt 2) {
            throw "$runtime beam color or Temp marker did not match the draft. Evidence: $Root"
        }
    }
    Write-Output 'PASS Windows Electron / NSH beam pixels: edited orange beam, Temp marker only in temporary mode, default after clearing'
    return
}

function Measure-Scene($File) {
    $image = New-Object Drawing.Bitmap((Join-Path $Root $File))
    $counts = [ordered]@{ cyanBeam = 0; purpleIcon = 0; borderRow = 0; labelBackground = 0; labelText = 0; textHeight = 0; beamLight = 0 }
    $textTop = $image.Height
    $textBottom = 0
    try {
        for ($y = 2; $y -lt $image.Height - 2; $y++) {
            $borderPixels = 0
            for ($x = 10; $x -lt $image.Width - 10; $x++) {
                $p = $image.GetPixel($x, $y)
                if ($x -ge 110 -and $x -lt 150 -and $y -ge 19 -and $y -le 33) {
                    $counts.beamLight += $p.G + $p.B
                    if ($p.G -gt 63 -and $p.R -lt $p.G * 0.65 -and $p.B -gt $p.G * 0.85) { $counts.cyanBeam++ }
                }
                if ($y -gt 87 -and $p.B -gt 140 -and $p.R -gt 90 -and $p.B -gt $p.G * 1.4) { $counts.purpleIcon++ }
                if ($y -lt 83 -and $p.R -ge 130 -and $p.G -ge 50 -and $p.R -gt $p.G * 1.45 -and $p.R -gt $p.B * 1.4) { $borderPixels++ }
                if ($y -gt 32 -and $y -lt 75 -and $p.B -gt 65 -and $p.R -lt 65 -and $p.B -gt $p.G * 1.45) { $counts.labelBackground++ }
                if ($y -gt 32 -and $y -lt 75 -and $p.R -gt 190 -and $p.G -gt 175 -and $p.B -gt 110 -and $p.R -gt $p.B * 1.18) {
                    $counts.labelText++
                    $textTop = [Math]::Min($textTop, $y)
                    $textBottom = [Math]::Max($textBottom, $y)
                }
            }
            $counts.borderRow = [Math]::Max($counts.borderRow, $borderPixels)
        }
        if ($counts.labelText) { $counts.textHeight = $textBottom - $textTop + 1 }
        return $counts
    } finally { $image.Dispose() }
}

$results = [ordered]@{}
foreach ($runtime in 'electron', 'nsh') {
    $scenes = [ordered]@{}
    foreach ($scene in 'styled', 'edited', 'defaults') { $scenes[$scene] = Measure-Scene "$runtime-drop-$scene.png" }
    $results[$runtime] = $scenes
}
$reference = Get-Content -LiteralPath (Join-Path $Root 'electron-drop-reference.json') -Raw | ConvertFrom-Json
$lights = 1..5 | ForEach-Object { (Measure-Scene "nsh-drop-pulse-$_.png").beamLight } | Measure-Object -Minimum -Maximum
$results.nativeBeamLight = @{ min = $lights.Minimum; max = $lights.Maximum; motionEnabled = $reference.styled.pulse }
$results | ConvertTo-Json -Depth 5 | Set-Content -Encoding UTF8 -LiteralPath (Join-Path $Root 'drop-pixel-verification.json')
foreach ($runtime in 'electron', 'nsh') {
    $scenes = $results[$runtime]
    foreach ($scene in 'styled', 'edited') {
        $colors = $scenes[$scene]
        if ($colors.cyanBeam -lt 30 -or $colors.purpleIcon -lt 25 -or $colors.borderRow -lt 55 -or
            $colors.labelBackground -lt 250 -or $colors.labelText -lt 40) { throw "$runtime $scene missed a visible effect. Evidence: $Root" }
    }
    if ($scenes.styled.textHeight -le $scenes.edited.textHeight + 2) { throw "$runtime font edit was not visibly smaller. Evidence: $Root" }
    if ($scenes.defaults.cyanBeam -ne 0 -or $scenes.defaults.purpleIcon -ne 0 -or $scenes.defaults.borderRow -gt 20 -or
        $scenes.defaults.beamLight -lt 18000) { throw "$runtime did not restore the warm default scene. Evidence: $Root" }
}
if ($reference.styled.pulse -and ($lights.Maximum - $lights.Minimum) -lt 3000) { throw "NSH beam did not pulse. Evidence: $Root" }
if (!$reference.styled.pulse -and $lights.Maximum -ne $lights.Minimum) { throw "NSH beam animated with reduced motion. Evidence: $Root" }
Write-Output 'PASS Windows Electron / NSH scene pixels: cyan beam, purple icon, label text, border and background, font edit, warm default and motion preference'
