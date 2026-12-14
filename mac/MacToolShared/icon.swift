import AppKit
let dir = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
let clipboard = CommandLine.arguments[2] == "ClipHarbor"
try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
for size in [16,32,64,128,256,512,1024] {
    let image = NSImage(size: NSSize(width: size, height: size)); image.lockFocus(); let s=CGFloat(size)
    let bg = NSBezierPath(roundedRect: NSRect(x: s*0.04,y: s*0.04,width: s*0.92,height: s*0.92), xRadius: s*0.22,yRadius: s*0.22)
    let ink = clipboard ? NSColor(calibratedRed: 0.22,green: 0.36,blue: 0.52,alpha: 1) : NSColor(calibratedRed: 0.28,green: 0.38,blue: 0.29,alpha: 1)
    ink.setFill(); bg.fill(); NSColor(calibratedRed: 0.92,green: 0.93,blue: 0.85,alpha: 1).setFill()
    if clipboard {
        NSBezierPath(roundedRect: NSRect(x:s*0.26,y:s*0.20,width:s*0.48,height:s*0.62), xRadius:s*0.05,yRadius:s*0.05).fill()
        ink.setFill(); NSBezierPath(roundedRect:NSRect(x:s*0.39,y:s*0.74,width:s*0.22,height:s*0.10),xRadius:s*0.025,yRadius:s*0.025).fill()
        for y in [0.34,0.47,0.60] { NSBezierPath(roundedRect:NSRect(x:s*0.35,y:s*y,width:s*0.30,height:s*0.04),xRadius:s*0.02,yRadius:s*0.02).fill() }
    } else {
        for y in [0.24,0.43,0.62] {
            NSColor(calibratedRed:0.92,green:0.93,blue:0.85,alpha:1).setFill(); NSBezierPath(roundedRect:NSRect(x:s*0.22,y:s*y,width:s*0.56,height:s*0.14),xRadius:s*0.035,yRadius:s*0.035).fill()
            ink.setFill(); NSBezierPath(ovalIn:NSRect(x:s*0.65,y:s*(y+0.045),width:s*0.05,height:s*0.05)).fill()
        }
    }
    image.unlockFocus(); let rep=NSBitmapImageRep(data:image.tiffRepresentation!)!; let data=rep.representation(using:.png,properties:[:])!
    if size<=512 { try data.write(to:dir.appendingPathComponent("icon_\(size)x\(size).png")) }
    if size>=32 { let half=size/2; try data.write(to:dir.appendingPathComponent("icon_\(half)x\(half)@2x.png")) }
}
