import AppKit
import Foundation

struct ElevationCell: Decodable {
    let x: Int
    let y: Int
    let height: Double
}

struct Position: Decodable { let x: Int; let y: Int }
struct SurfaceVisual: Decodable { let color: String?; let opacity: Double? }
struct Surface: Decodable { let cells: [Position]; let visual: SurfaceVisual }
struct Prop: Decodable { let gridPosition: Position }

struct RenderConfig: Decodable {
    let mode: String // "grid" | "preview"
    let imagePath: String
    let outDir: String
    let prefix: String
    let cols: Int
    let rows: Int
    let slices: Int
    let elevations: [ElevationCell]?
    let surfaces: [Surface]?
    let props: [Prop]?
}

guard CommandLine.arguments.count >= 2 else {
    fputs("Usage: render-overlay.swift <config.json>\n", stderr)
    exit(1)
}

let configUrl = URL(fileURLWithPath: CommandLine.arguments[1])
let configData = try Data(contentsOf: configUrl)
let config = try JSONDecoder().decode(RenderConfig.self, from: configData)

guard let nsImg = NSImage(contentsOfFile: config.imagePath),
      let cgImg = nsImg.cgImage(forProposedRect: nil, context: nil, hints: nil) else {
    fputs("无法读取地图图片：\(config.imagePath)\n", stderr)
    exit(1)
}

let w = cgImg.width
let h = cgImg.height
let cols = config.cols
let rows = config.rows

let rep = NSBitmapImageRep(
    bitmapDataPlanes: nil,
    pixelsWide: w,
    pixelsHigh: h,
    bitsPerSample: 8,
    samplesPerPixel: 4,
    hasAlpha: true,
    isPlanar: false,
    colorSpaceName: .deviceRGB,
    bytesPerRow: 0,
    bitsPerPixel: 0
)!

NSGraphicsContext.saveGraphicsState()
let ctx = NSGraphicsContext(bitmapImageRep: rep)!
NSGraphicsContext.current = ctx
let cg = ctx.cgContext

cg.draw(cgImg, in: CGRect(x: 0, y: 0, width: w, height: h))
cg.translateBy(x: 0, y: CGFloat(h))
cg.scaleBy(x: 1, y: -1)

let cw = CGFloat(w) / CGFloat(cols)
let ch = CGFloat(h) / CGFloat(rows)
let cellMin = min(cw, ch)

func fillColorForHeight(_ val: Double) -> NSColor {
    if val > 0 {
        let clamped = min(val, 5.0)
        switch clamped {
        case ..<1.5: return NSColor(red: 0.90, green: 0.78, blue: 0.32, alpha: 0.36)
        case ..<2.5: return NSColor(red: 0.92, green: 0.56, blue: 0.22, alpha: 0.44)
        case ..<3.5: return NSColor(red: 0.88, green: 0.34, blue: 0.18, alpha: 0.50)
        case ..<4.5: return NSColor(red: 0.78, green: 0.18, blue: 0.18, alpha: 0.54)
        default:     return NSColor(red: 0.62, green: 0.10, blue: 0.26, alpha: 0.60)
        }
    }
    let absVal = min(abs(val), 5.0)
    switch absVal {
    case ..<1.5: return NSColor(red: 0.30, green: 0.74, blue: 0.86, alpha: 0.38)
    case ..<2.5: return NSColor(red: 0.22, green: 0.54, blue: 0.84, alpha: 0.46)
    default:     return NSColor(red: 0.18, green: 0.34, blue: 0.74, alpha: 0.54)
    }
}

func formatHeight(_ val: Double) -> String {
    if val.rounded() == val {
        return String(format: "%.0f", val)
    }
    return String(val)
}

func drawText(_ text: NSString, at point: CGPoint, attrs: [NSAttributedString.Key: Any]) {
    cg.saveGState()
    cg.translateBy(x: point.x, y: point.y + text.size(withAttributes: attrs).height)
    cg.scaleBy(x: 1, y: -1)
    text.draw(at: .zero, withAttributes: attrs)
    cg.restoreGState()
}

func drawBadge(_ text: String, at pt: CGPoint, attrs: [NSAttributedString.Key: Any]) {
    let ns = text as NSString
    let sz = ns.size(withAttributes: attrs)
    cg.setFillColor(NSColor(white: 0, alpha: 0.68).cgColor)
    cg.fill(CGRect(x: pt.x - 1, y: pt.y - 1, width: sz.width + 3, height: sz.height + 1))
    drawText(ns, at: pt, attrs: attrs)
}

if config.mode == "preview" {
    var grid = Array(repeating: Array(repeating: 0.0, count: cols), count: rows)
    for cell in config.elevations ?? [] {
        if cell.x >= 0 && cell.x < cols && cell.y >= 0 && cell.y < rows {
            grid[cell.y][cell.x] = cell.height
        }
    }

    let numAttrs: [NSAttributedString.Key: Any] = [
        .font: NSFont.boldSystemFont(ofSize: max(10, min(15, cellMin * 0.38))),
        .foregroundColor: NSColor(white: 1.0, alpha: 0.94),
    ]

    // 淡网格底线
    for x in 0...cols {
        let px = CGFloat(x) * cw
        cg.setStrokeColor(NSColor(white: 1, alpha: x % 5 == 0 ? 0.35 : 0.15).cgColor)
        cg.setLineWidth(x % 5 == 0 ? 1.2 : 0.6)
        cg.move(to: CGPoint(x: px, y: 0))
        cg.addLine(to: CGPoint(x: px, y: CGFloat(h)))
        cg.strokePath()
    }
    for y in 0...rows {
        let py = CGFloat(y) * ch
        cg.setStrokeColor(NSColor(white: 1, alpha: y % 5 == 0 ? 0.35 : 0.15).cgColor)
        cg.setLineWidth(y % 5 == 0 ? 1.2 : 0.6)
        cg.move(to: CGPoint(x: 0, y: py))
        cg.addLine(to: CGPoint(x: CGFloat(w), y: py))
        cg.strokePath()
    }

    for y in 0..<rows {
        for x in 0..<cols {
            let v = grid[y][x]
            let rect = CGRect(x: CGFloat(x) * cw, y: CGFloat(y) * ch, width: cw, height: ch)
            if v != 0 {
                cg.setFillColor(fillColorForHeight(v).cgColor)
                cg.fill(rect)
                let label = formatHeight(v) as NSString
                let sz = label.size(withAttributes: numAttrs)
                drawText(label,
                    at: CGPoint(x: rect.midX - sz.width / 2, y: rect.midY - sz.height / 2),
                    attrs: numAttrs
                )
            }
            let edges = [
                (x + 1, y, CGPoint(x: rect.maxX, y: rect.minY), CGPoint(x: rect.maxX, y: rect.maxY)),
                (x, y + 1, CGPoint(x: rect.minX, y: rect.maxY), CGPoint(x: rect.maxX, y: rect.maxY)),
            ]
            for (nx, ny, p1, p2) in edges where nx < cols && ny < rows {
                let diff = abs(v - grid[ny][nx])
                if diff > 1 {
                    cg.setStrokeColor(NSColor(red: 1.0, green: 0.16, blue: 0.16, alpha: 0.96).cgColor)
                    cg.setLineWidth(max(2.2, cellMin * 0.085))
                    cg.move(to: p1); cg.addLine(to: p2); cg.strokePath()
                } else if diff > 0 {
                    cg.setStrokeColor(NSColor(red: 1.0, green: 0.95, blue: 0.45, alpha: 0.88).cgColor)
                    cg.setLineWidth(max(1.2, cellMin * 0.042))
                    cg.move(to: p1); cg.addLine(to: p2); cg.strokePath()
                }
            }
        }
    }
    let markerAttrs: [NSAttributedString.Key: Any] = [
        .font: NSFont.boldSystemFont(ofSize: max(8, min(16, cellMin * 0.28))),
        .foregroundColor: NSColor.white,
    ]
    var surfaceLabels: [Int: [String]] = [:]
    var propLabels: [Int: [String]] = [:]
    for (index, surface) in (config.surfaces ?? []).enumerated() {
        let hex = surface.visual.color?.trimmingCharacters(in: CharacterSet(charactersIn: "#")) ?? ""
        let rgb = hex.count == 6 ? UInt32(hex, radix: 16) ?? 0xe08b3b : 0xe08b3b
        let color = NSColor(red: CGFloat((rgb >> 16) & 255) / 255, green: CGFloat((rgb >> 8) & 255) / 255,
                            blue: CGFloat(rgb & 255) / 255, alpha: surface.visual.opacity ?? 0.45)
        cg.setFillColor(color.cgColor)
        for cell in surface.cells {
            cg.fill(CGRect(x: CGFloat(cell.x)*cw, y: CGFloat(cell.y)*ch, width: cw, height: ch))
            surfaceLabels[cell.y * cols + cell.x, default: []].append("S\(index+1)")
        }
    }
    for (index, prop) in (config.props ?? []).enumerated() {
        let cell = prop.gridPosition
        propLabels[cell.y * cols + cell.x, default: []].append("P\(index+1)")
    }
    func drawMarkers(_ markers: [Int: [String]], offset: CGFloat) {
        for (key, labels) in markers {
            let point = CGPoint(x: CGFloat(key % cols) * cw + 2, y: (CGFloat(key / cols) + offset) * ch)
            drawBadge(labels.joined(separator: "/"), at: point, attrs: markerAttrs)
        }
    }
    drawMarkers(surfaceLabels, offset: 0.12)
    drawMarkers(propLabels, offset: 0.54)

} else {
    for x in 0...cols {
        let px = CGFloat(x) * cw
        let major = (x % 5 == 0)
        cg.setStrokeColor(major ? NSColor(red: 1, green: 0.9, blue: 0.12, alpha: 0.86).cgColor : NSColor(white: 1, alpha: 0.46).cgColor)
        cg.setLineWidth(major ? 2.4 : 1.0)
        cg.move(to: CGPoint(x: px, y: 0))
        cg.addLine(to: CGPoint(x: px, y: CGFloat(h)))
        cg.strokePath()
    }
    for y in 0...rows {
        let py = CGFloat(y) * ch
        let major = (y % 5 == 0)
        cg.setStrokeColor(major ? NSColor(red: 1, green: 0.9, blue: 0.12, alpha: 0.86).cgColor : NSColor(white: 1, alpha: 0.46).cgColor)
        cg.setLineWidth(major ? 2.4 : 1.0)
        cg.move(to: CGPoint(x: 0, y: py))
        cg.addLine(to: CGPoint(x: CGFloat(w), y: py))
        cg.strokePath()
    }
}

let edgeAttrs: [NSAttributedString.Key: Any] = [
    .font: NSFont.boldSystemFont(ofSize: max(10, min(14, cellMin * 0.34))),
    .foregroundColor: config.mode == "preview"
        ? NSColor(red: 0.42, green: 1.0, blue: 1.0, alpha: 1.0)
        : NSColor(red: 1.0, green: 0.95, blue: 0.3, alpha: 1.0),
]
let midAttrs: [NSAttributedString.Key: Any] = [
    .font: NSFont.boldSystemFont(ofSize: max(9, min(12, cellMin * 0.28))),
    .foregroundColor: NSColor(white: 1.0, alpha: 0.9),
]

let midRow = rows / 2
let midCol = cols / 2
for x in 0..<cols {
    let px = CGFloat(x) * cw + 2
    drawBadge("\(x)", at: CGPoint(x: px, y: 2), attrs: edgeAttrs)
    drawBadge("\(x)", at: CGPoint(x: px, y: CGFloat(h) - min(ch * 0.65, 18)), attrs: edgeAttrs)
    if config.mode == "grid" && rows >= 24 {
        drawBadge("\(x)", at: CGPoint(x: px, y: CGFloat(midRow) * ch + 2), attrs: midAttrs)
    }
}
for y in 0..<rows {
    let py = CGFloat(y) * ch + 2
    drawBadge("\(y)", at: CGPoint(x: 2, y: py), attrs: edgeAttrs)
    drawBadge("\(y)", at: CGPoint(x: CGFloat(w) - min(cw * 0.78, 22), y: py), attrs: edgeAttrs)
    if config.mode == "grid" && cols >= 20 {
        drawBadge("\(y)", at: CGPoint(x: CGFloat(midCol) * cw + 2, y: py), attrs: midAttrs)
    }
}

NSGraphicsContext.restoreGraphicsState()

let fm = FileManager.default
try fm.createDirectory(atPath: config.outDir, withIntermediateDirectories: true)

func saveBitmap(_ bitmap: NSBitmapImageRep, to path: String) throws {
    guard let png = bitmap.representation(using: .png, properties: [:]) else {
        throw NSError(domain: "render-overlay", code: 2, userInfo: [NSLocalizedDescriptionKey: "PNG 编码失败"])
    }
    try png.write(to: URL(fileURLWithPath: path))
}

let fullCG = rep.cgImage!
let fullPath = "\(config.outDir)/\(config.prefix)-full.png"
try saveBitmap(rep, to: fullPath)
var writtenPaths = [fullPath]

let sliceCount = max(1, config.slices)
if sliceCount > 1 {
    let overlapRows = 2
    let baseRowsPerSlice = Int(ceil(Double(rows) / Double(sliceCount)))
    for i in 0..<sliceCount {
        let startRow = max(0, i * baseRowsPerSlice - (i > 0 ? overlapRows / 2 : 0))
        let endRow = min(rows, (i + 1) * baseRowsPerSlice + (i < sliceCount - 1 ? overlapRows / 2 : 0))
        let yPx = Int(round(CGFloat(startRow) * ch))
        let hPx = min(h - yPx, Int(round(CGFloat(endRow - startRow) * ch)))
        if hPx > 0, let cropped = fullCG.cropping(to: CGRect(x: 0, y: yPx, width: w, height: hPx)) {
            let partPath = "\(config.outDir)/\(config.prefix)-part-\(i + 1)-y\(startRow)-y\(endRow - 1).png"
            try saveBitmap(NSBitmapImageRep(cgImage: cropped), to: partPath)
            writtenPaths.append(partPath)
        }
    }
}

for path in writtenPaths {
    print(path)
}
