import AppKit
import Foundation

let destination = URL(fileURLWithPath: CommandLine.arguments[1])
try FileManager.default.createDirectory(at: destination, withIntermediateDirectories: true)
func render(_ pixels: Int, to url: URL) throws {
    let bitmap = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: pixels, pixelsHigh: pixels, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: bitmap)
    NSGraphicsContext.current!.cgContext.scaleBy(x: CGFloat(pixels) / 1024, y: CGFloat(pixels) / 1024)
    let background = NSBezierPath(roundedRect: NSRect(x: 56, y: 56, width: 912, height: 912), xRadius: 210, yRadius: 210)
    NSGradient(starting: NSColor(red: 0.06, green: 0.14, blue: 0.29, alpha: 1), ending: NSColor(red: 0.08, green: 0.47, blue: 0.65, alpha: 1))!.draw(in: background, angle: 55)
    NSColor(red: 0.36, green: 0.75, blue: 0.94, alpha: 1).setFill()
    NSBezierPath(roundedRect: NSRect(x: 205, y: 630, width: 250, height: 135), xRadius: 38, yRadius: 38).fill()
    NSBezierPath(roundedRect: NSRect(x: 205, y: 270, width: 615, height: 430), xRadius: 56, yRadius: 56).fill()
    NSColor.white.setStroke()
    let arrows = NSBezierPath(); arrows.lineWidth = 42; arrows.lineCapStyle = .round; arrows.lineJoinStyle = .round
    arrows.move(to: NSPoint(x: 340, y: 555)); arrows.line(to: NSPoint(x: 682, y: 555)); arrows.move(to: NSPoint(x: 605, y: 632)); arrows.line(to: NSPoint(x: 682, y: 555)); arrows.line(to: NSPoint(x: 605, y: 478))
    arrows.move(to: NSPoint(x: 682, y: 408)); arrows.line(to: NSPoint(x: 340, y: 408)); arrows.move(to: NSPoint(x: 417, y: 485)); arrows.line(to: NSPoint(x: 340, y: 408)); arrows.line(to: NSPoint(x: 417, y: 331)); arrows.stroke()
    NSGraphicsContext.restoreGraphicsState()
    try bitmap.representation(using: .png, properties: [:])!.write(to: url)
}
for size in [16, 32, 128, 256, 512] {
    try render(size, to: destination.appendingPathComponent("icon_\(size)x\(size).png"))
    try render(size * 2, to: destination.appendingPathComponent("icon_\(size)x\(size)@2x.png"))
}
