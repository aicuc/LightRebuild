import AppKit
let folder = URL(fileURLWithPath:CommandLine.arguments[1])
try FileManager.default.createDirectory(at:folder,withIntermediateDirectories:true)
for n in [16,32,128,256,512] {
 for scale in [1,2] {
    let s=CGFloat(n*scale)
    let bitmap=NSBitmapImageRep(bitmapDataPlanes:nil,pixelsWide:Int(s),pixelsHigh:Int(s),
        bitsPerSample:8,samplesPerPixel:4,hasAlpha:true,isPlanar:false,
        colorSpaceName:.deviceRGB,bytesPerRow:0,bitsPerPixel:0)!
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current=NSGraphicsContext(bitmapImageRep:bitmap)
    NSColor(calibratedRed:0.07,green:0.38,blue:0.54,alpha:1).setFill()
    NSBezierPath(roundedRect:NSRect(x:s*0.055,y:s*0.055,width:s*0.89,height:s*0.89),xRadius:s*0.21,yRadius:s*0.21).fill()
    NSColor.white.setStroke()
    let ring=NSBezierPath(ovalIn:NSRect(x:s*0.18,y:s*0.18,width:s*0.64,height:s*0.64));ring.lineWidth=s*0.038;ring.stroke()
    for sign:CGFloat in [1,-1] {
        let tip=NSBezierPath()
        tip.move(to:NSPoint(x:s*(0.5+sign*0.18),y:s*(0.5+sign*0.18)))
        tip.line(to:NSPoint(x:s*0.43,y:s*0.57));tip.line(to:NSPoint(x:s*0.57,y:s*0.43));tip.close()
        (sign>0 ? NSColor.systemOrange:NSColor.white).setFill();tip.fill()
    }
    NSGraphicsContext.restoreGraphicsState()
    let data=bitmap.representation(using:.png,properties:[:])!
    let name="icon_\(n)x\(n)"+(scale==2 ? "@2x":"")+".png"
    try data.write(to:folder.appendingPathComponent(name))
 }
}
