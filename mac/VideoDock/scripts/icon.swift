import AppKit
let dir = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
for size in [16,32,64,128,256,512,1024] {
    let image = NSImage(size: NSSize(width: size,height: size))
    image.lockFocus()
    let s = CGFloat(size)
    let bg = NSBezierPath(roundedRect: NSRect(x:s*0.04,y:s*0.04,width:s*0.92,height:s*0.92), xRadius:s*0.22,yRadius:s*0.22)
    NSColor(calibratedRed:0.16,green:0.35,blue:0.32,alpha:1).setFill(); bg.fill()
    let plate = NSBezierPath(roundedRect: NSRect(x:s*0.20,y:s*0.26,width:s*0.60,height:s*0.48),xRadius:s*0.08,yRadius:s*0.08)
    NSColor(calibratedRed:0.90,green:0.93,blue:0.80,alpha:1).setFill(); plate.fill()
    let play = NSBezierPath(); play.move(to:NSPoint(x:s*0.43,y:s*0.39)); play.line(to:NSPoint(x:s*0.43,y:s*0.62)); play.line(to:NSPoint(x:s*0.62,y:s*0.505)); play.close()
    NSColor(calibratedRed:0.16,green:0.35,blue:0.32,alpha:1).setFill(); play.fill()
    image.unlockFocus()
    let rep = NSBitmapImageRep(data:image.tiffRepresentation!)!
    let data = rep.representation(using:.png,properties:[:])!
    if size<=512 { try data.write(to:dir.appendingPathComponent("icon_\(size)x\(size).png")) }
    if size>=32 { let half=size/2; try data.write(to:dir.appendingPathComponent("icon_\(half)x\(half)@2x.png")) }
}
