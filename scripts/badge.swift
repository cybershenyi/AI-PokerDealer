import AppKit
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
 NSGraphicsContext.restoreGraphicsState()
 let name="build/release.iconset/icon_\(size)x\(size)\(scale == 2 ? "@2x" : "").png"
 try rep.representation(using:.png,properties:[:])!.write(to:URL(fileURLWithPath:name))
 }
}
