import { execFile } from 'node:child_process'
import { join } from 'node:path'
// Fixed local program. Image bytes only go through standard input, never into command text.
const script = String.raw`
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null=[Windows.Media.Ocr.OcrEngine,Windows.Foundation,ContentType=WindowsRuntime]
$null=[Windows.Graphics.Imaging.BitmapDecoder,Windows.Foundation,ContentType=WindowsRuntime]
$null=[Windows.Storage.Streams.InMemoryRandomAccessStream,Windows.Foundation,ContentType=WindowsRuntime]
$asTask=[System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {$_.Name -eq 'AsTask' -and $_.IsGenericMethod -and $_.GetParameters().Count -eq 1 -and $_.GetGenericArguments().Count -eq 1} | Select-Object -First 1
function Get-AsyncValue($op,$type){
 $task=$asTask.MakeGenericMethod($type).Invoke($null,@($op))
 $task.GetAwaiter().GetResult()
}
$stream=New-Object Windows.Storage.Streams.InMemoryRandomAccessStream
$writer=[System.IO.WindowsRuntimeStreamExtensions]::AsStreamForWrite($stream)
[Console]::OpenStandardInput().CopyTo($writer)
$writer.Flush()
$stream.Seek(0)
$decoder=Get-AsyncValue ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
$bitmap=Get-AsyncValue ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
$engine=[Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
$result=Get-AsyncValue ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
foreach($line in $result.Lines){[Console]::WriteLine($line.Text)}
`
let running = false
export async function recognizeScreenshot(data: Uint8Array) {
  if (
    process.platform !== 'win32' ||
    running ||
    !(data instanceof Uint8Array) ||
    data.length < 24 ||
    data.length > 12_000_000
  )
    throw new Error('OCR unavailable')
  const bytes = Buffer.from(data)
  if (bytes.readUInt32BE(0) !== 0x89504e47 || bytes.readUInt32BE(16) > 3200 || bytes.readUInt32BE(20) > 3200)
    throw new Error('Invalid image')
  running = true
  try {
    return await new Promise<string>((resolve, reject) => {
      const proc = execFile(
        join(process.env.SystemRoot || 'C:/Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe'),
        ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')],
        { windowsHide: true, timeout: 16000, maxBuffer: 131072, encoding: 'utf8' },
        (err, stdout) => (err ? reject(new Error('OCR unavailable')) : resolve(stdout.trim().slice(0, 16000))),
      )
      proc.stdin?.on('error', () => {})
      proc.stdin?.end(bytes)
    })
  } finally {
    running = false
  }
}
