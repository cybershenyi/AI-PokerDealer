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
 let w:CGFloat = n <= 32 ? 700 : 450
 let box = NSRect(x:980-w,y:40,width:w,height:w*0.39)
 NSColor(calibratedRed:1,green:0.77,blue:0.15,alpha:1).setFill()
 NSBezierPath(roundedRect:box,xRadius:57,yRadius:57).fill()
 let attrs:[NSAttributedString.Key:Any] = [.font:NSFont.systemFont(ofSize:w*0.30,weight:.black),.foregroundColor:NSColor.black]
 let t = "BETA" as NSString
 let sz=t.size(withAttributes:attrs)
 t.draw(at:NSPoint(x:box.midX-sz.width/2,y:box.midY-sz.height/2),withAttributes:attrs)
 NSGraphicsContext.restoreGraphicsState()
 let name="build/beta.iconset/icon_\(size)x\(size)\(scale == 2 ? "@2x" : "").png"
 try rep.representation(using:.png,properties:[:])!.write(to:URL(fileURLWithPath:name))
 }
}
