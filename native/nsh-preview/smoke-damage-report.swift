// Verify the actual PNG's text and raster layout without launching AppKit.
import CoreGraphics
import CryptoKit
import Foundation
import ImageIO
import Vision

struct Check: Decodable {
    let row: Int
    let text: String
}

struct Reference: Decodable {
    let rowCount: Int
    let checks: [Check]
}

struct InkBand {
    let top: Int
    var bottom: Int
    var left: Int
    var right: Int
}

func fail(_ message: String) -> Never {
    FileHandle.standardError.write(Data((message + "\n").utf8))
    exit(1)
}

func comparableText(_ text: String) -> String {
    let compact = text.lowercased().filter { !$0.isWhitespace }
    // Ignore typography and OCR punctuation, preserving decimal points between digits.
    return compact.replacingOccurrences(of: #"(?<!\d)\.|\.(?!\d)"#, with: "", options: .regularExpression)
        .filter { $0.isLetter || $0.isNumber || $0 == "." }
}

guard CommandLine.arguments.count == 2 else { fail("Usage: swift smoke-damage-report.swift OUTPUT_DIRECTORY") }
let directory = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
let png = directory.appendingPathComponent("damage-report.png")
let reference = try JSONDecoder().decode(Reference.self,
    from: Data(contentsOf: directory.appendingPathComponent("damage-report-reference.json")))
guard let source = CGImageSourceCreateWithURL(png as CFURL, nil),
    CGImageSourceGetCount(source) == 1, CGImageSourceGetStatus(source) == .statusComplete,
    let image = CGImageSourceCreateImageAtIndex(source, 0, nil), image.width == 1200 else {
    fail("Could not decode a complete 1200-pixel report PNG")
}
let width = image.width
let height = image.height
guard let gray = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8,
    bytesPerRow: width, space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue),
    let data = gray.data else { fail("Could not read report raster") }
gray.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
let pixels = data.assumingMemoryBound(to: UInt8.self)
var bands: [InkBand] = []
for y in 0..<height {
    var left = width
    var right = -1
    for x in 0..<width where pixels[y * width + x] < 220 {
        left = min(left, x)
        right = x
    }
    if right < 0 { continue }
    if let last = bands.indices.last, y - bands[last].bottom <= 4 {
        bands[last].bottom = y
        bands[last].left = min(bands[last].left, left)
        bands[last].right = max(bands[last].right, right)
    } else {
        bands.append(InkBand(top: y, bottom: y, left: left, right: right))
    }
}
guard bands.count == reference.rowCount, let first = bands.first, let last = bands.last else {
    fail("Expected \(reference.rowCount) rows with ink, found \(bands.count)")
}
let bottomMargin = height - last.bottom - 1
guard first.top >= 38, bottomMargin >= 38, bands.allSatisfy({ $0.left >= 38 && $0.right < width - 38 }) else {
    fail("Report ink extends outside the expected margins")
}

var observations: [[String: Any]] = []
for check in reference.checks {
    let band = bands[check.row]
    let top = check.row > 0 ? max(band.top - 6, bands[check.row - 1].bottom + 1) : band.top - 6
    let bottom = check.row + 1 < bands.count ? min(band.bottom + 6, bands[check.row + 1].top - 1) : band.bottom + 6
    guard let crop = image.cropping(to: CGRect(x: band.left - 8, y: top,
        width: band.right - band.left + 17, height: bottom - top + 1)) else {
        fail("Could not crop row \(check.row)")
    }
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    request.recognitionLanguages = ["en-US"]
    request.usesLanguageCorrection = false
    try VNImageRequestHandler(cgImage: crop).perform([request])
    let text = (request.results ?? []).sorted { $0.boundingBox.minX < $1.boundingBox.minX }
        .compactMap { $0.topCandidates(1).first?.string }.joined(separator: " ")
    guard comparableText(text) == comparableText(check.text) else {
        fail("OCR row \(check.row): expected [\(check.text)], got [\(text)]")
    }
    observations.append(["expected": check.text, "ocr": text, "topPx": band.top, "bottomPxInclusive": band.bottom])
}

let bytes = try Data(contentsOf: png)
let digest = SHA256.hash(data: bytes).map { String(format: "%02x", $0) }.joined()
let evidence: [String: Any] = [
    "width": width, "height": height, "rowsWithInk": bands.count, "bottomBlankPixels": bottomMargin,
    "bytes": bytes.count, "sha256": digest, "ocr": "Apple Vision en-US", "checkedRows": observations,
]
try JSONSerialization.data(withJSONObject: evidence, options: [.prettyPrinted, .sortedKeys])
    .write(to: directory.appendingPathComponent("damage-report-image-verification.json"), options: .withoutOverwriting)
print("PASS report raster and Vision OCR: \(observations.count) checked text rows, \(bands.count) rows with ink, \(bottomMargin) px below final line")
