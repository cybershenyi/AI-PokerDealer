import AppKit
let icon = CommandLine.arguments.contains("--beta") ? "beta" : "release"
let src = NSImage(contentsOfFile:"assets/dealer-red-v2.png")!
for size in [16,32,128,256,512] {
 for scale in [1,2] {
 let n = size * scale
 let rep = NSBitmapImageRep(bitmapDataPlanes:nil,pixelsWide:n,pixelsHigh:n,bitsPerSample:8,samplesPerPixel:4,hasAlpha:true,isPlanar:false,colorSpaceName:.deviceRGB,bytesPerRow:0,bitsPerPixel:0)!
 NSGraphicsContext.saveGraphicsState()
 NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep:rep)
 let g = NSGraphicsContext.current!.cgContext
 g.scaleBy(x:CGFloat(n)/1024,y:CGFloat(n)/1024)
 src.draw(in:NSRect(x:66,y:66,width:892,height:892))
 if CommandLine.arguments.contains("--beta") {
   let small = n <= 32
   let box = small ? NSRect(x: 72, y: 40, width: 928, height: 398) : NSRect(x: 380, y: 38, width: 616, height: 252)
   let pill = NSBezierPath(roundedRect: box, xRadius: 76, yRadius: 76)
   NSColor.black.setStroke()
   pill.lineWidth = 26
   pill.stroke()
   NSColor.systemYellow.setFill()
   pill.fill()
   let text = NSAttributedString(string: "BETA", attributes: [
     .font: NSFont.systemFont(ofSize: small ? 294 : 194, weight: .black),
     .foregroundColor: NSColor.black
   ])
   text.draw(at: NSPoint(x: box.midX - text.size().width/2, y: box.midY - text.size().height/2))
 }
 NSGraphicsContext.restoreGraphicsState()
 let name="build/\(icon).iconset/icon_\(size)x\(size)\(scale == 2 ? "@2x" : "").png"
 try rep.representation(using:.png,properties:[:])!.write(to:URL(fileURLWithPath:name))
 }
}
