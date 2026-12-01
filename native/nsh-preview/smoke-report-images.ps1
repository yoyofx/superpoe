# Loaded by smoke.ps1 -ReportImageTest on a Windows desktop.
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Runtime.WindowsRuntime
Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @'
using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
public static class ReportSmokePixels {
    [DllImport("user32.dll")]
    public static extern uint GetClipboardSequenceNumber();
    public static string Hash(Image source) {
        using (var bitmap = new Bitmap(source.Width, source.Height, PixelFormat.Format24bppRgb)) {
            using (var graphics = Graphics.FromImage(bitmap)) {
                graphics.DrawImageUnscaled(source, 0, 0);
            }
            var data = bitmap.LockBits(new Rectangle(0, 0, bitmap.Width, bitmap.Height), ImageLockMode.ReadOnly, bitmap.PixelFormat);
            try {
                var bytes = new byte[data.Stride * bitmap.Height];
                Marshal.Copy(data.Scan0, bytes, 0, bytes.Length);
                using (var sha = SHA256.Create()) return BitConverter.ToString(sha.ComputeHash(bytes)).Replace("-", "");
            } finally { bitmap.UnlockBits(data); }
        }
    }
}
'@

$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType=WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType=WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType=WindowsRuntime]
$null = [Windows.Globalization.Language, Windows.Globalization, ContentType=WindowsRuntime]
$ocr = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage([Windows.Globalization.Language]::new('en-US'))
if (!$ocr) { $ocr = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages() }
if (!$ocr) { throw 'An installed Windows OCR language pack is required for report image smoke' }
$asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.IsGenericMethod -and $_.GetParameters().Length -eq 1 -and
        $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation' + [char]96 + '1'
} | Select-Object -First 1

function Read-WinRt($Operation, [Type]$ResultType) {
    $task = $asTask.MakeGenericMethod($ResultType).Invoke($null, @($Operation))
    $task.GetAwaiter().GetResult()
}

function Read-ReportText($Path) {
    $file = Read-WinRt ([Windows.Storage.StorageFile]::GetFileFromPathAsync($Path)) ([Windows.Storage.StorageFile])
    $stream = Read-WinRt ($file.OpenReadAsync()) ([Windows.Storage.Streams.IRandomAccessStreamWithContentType, Windows.Storage.Streams, ContentType=WindowsRuntime])
    try {
        $decoder = Read-WinRt ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
        $bitmap = Read-WinRt ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap, Windows.Graphics.Imaging, ContentType=WindowsRuntime])
        try { (Read-WinRt ($ocr.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult, Windows.Foundation, ContentType=WindowsRuntime])).Text }
        finally { $bitmap.Dispose() }
    } finally { $stream.Dispose() }
}

function Test-ReportText($Image, $Path, [string[]]$RequiredText) {
    # Read the entire raster in overlapping tiles within the Windows OCR size limit.
    $tilePath = Join-Path $tmp 'report-ocr-tile.png'
    $tileHeight = [Math]::Min(1800, [int][Windows.Media.Ocr.OcrEngine]::MaxImageDimension)
    $text = for ($y = 0; $y -lt $Image.Height; $y += $tileHeight - 64) {
        $tile = [Drawing.Bitmap]::new($Image.Width, [Math]::Min($tileHeight, $Image.Height - $y))
        try {
            $graphics = [Drawing.Graphics]::FromImage($tile)
            try { $graphics.DrawImageUnscaled($Image, 0, -$y) } finally { $graphics.Dispose() }
            $tile.Save($tilePath, [Drawing.Imaging.ImageFormat]::Png)
            Read-ReportText $tilePath
        } finally { $tile.Dispose() }
    }
    $transcript = $text -join [Environment]::NewLine
    $transcript | Set-Content -Encoding UTF8 ([IO.Path]::ChangeExtension($Path, '.ocr.txt'))
    $normalized = $transcript.Normalize([Text.NormalizationForm]::FormKC) -replace '\s+', ''
    foreach ($required in $RequiredText) {
        if ($normalized.IndexOf(($required -replace '\s+', ''), [StringComparison]::OrdinalIgnoreCase) -lt 0) {
            throw "Report '$Path' did not render '$required'; see the OCR transcript in $tmp"
        }
    }
}

function Test-ReportImage($Path, [string[]]$RequiredText) {
    Press 'Save report PNG'
    Dialog-Path $Path
    Expect-Text 'Report PNG saved.'
    $saved = [Drawing.Bitmap]::new($Path)
    try {
        Test-ReportText $saved $Path $RequiredText
        $hash = [ReportSmokePixels]::Hash($saved)
        Write-Host ('{0}: {1}x{2}; pixel SHA-256 {3}; OCR confirmed {4}.' -f
            [IO.Path]::GetFileName($Path), $saved.Width, $saved.Height, $hash, ($RequiredText -join ', '))
        $sequence = [ReportSmokePixels]::GetClipboardSequenceNumber()
        Press 'Copy report image'
        $status = Wait-For 'clipboard copy outcome' {
            if (Find-Name 'Report image copied.') { 'Report image copied.' }
            else { $window.FindAll($descendants, $all) | ForEach-Object Current | Where-Object Name -like 'Could not *clipboard*' | Select-Object -First 1 -ExpandProperty Name }
        }
        if ($status -ne 'Report image copied.') { return $status }
        if ($sequence -eq [ReportSmokePixels]::GetClipboardSequenceNumber()) { throw 'Copy did not update the clipboard' }
        $pasted = [Windows.Forms.Clipboard]::GetImage()
        if (!$pasted) { throw 'A native Windows consumer could not paste the report as an image' }
        try {
            if ($saved.Width -ne $pasted.Width -or $saved.Height -ne $pasted.Height -or $hash -ne [ReportSmokePixels]::Hash($pasted)) {
                throw 'Pasted image pixels differ from the exported PNG'
            }
            $pasted.Save([IO.Path]::ChangeExtension($Path, '.pasted.png'), [Drawing.Imaging.ImageFormat]::Png)
            Write-Host 'Native Windows clipboard consumer pasted the same pixels as the PNG.'
        } finally { $pasted.Dispose() }
    } finally { $saved.Dispose() }
}
