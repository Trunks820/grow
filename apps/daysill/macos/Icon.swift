// Use the same moon and mountain motif as the Windows application.
import AppKit
let target = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
func render(_ n: Int, _ scale: Int) throws {
    let pixels = n * scale
    guard let bitmap = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: pixels, pixelsHigh: pixels,
        bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
        colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0),
        let context = NSGraphicsContext(bitmapImageRep: bitmap) else { exit(1) }
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = context
    let cg = context.cgContext
    let factor = CGFloat(pixels) / 144
    cg.scaleBy(x: factor, y: factor)
    cg.translateBy(x: 8, y: 8)
    let box = NSBezierPath(roundedRect: NSRect(x:4,y:4,width:120,height:120), xRadius:28,yRadius:28)
    let purple = NSColor(srgbRed: 0.31, green: 0.24, blue: 0.65, alpha: 1)
    let violet = NSColor(srgbRed: 0.64, green: 0.51, blue: 0.96, alpha: 1)
    NSGradient(starting: purple, ending: violet)?.draw(in: box, angle: 53)
    cg.saveGState()
    cg.addEllipse(in: CGRect(x:66,y:69,width:38,height:38))
    cg.clip()
    cg.addRect(CGRect(x:0,y:0,width:128,height:128))
    cg.addEllipse(in: CGRect(x:76,y:77,width:36,height:36))
    cg.setFillColor(NSColor(srgbRed:1,green:0.96,blue:0.73,alpha:1).cgColor)
    cg.drawPath(using:.eoFill)
    cg.restoreGState()
    cg.setStrokeColor(NSColor.white.cgColor)
    cg.setLineWidth(10); cg.setLineJoin(.round); cg.setLineCap(.round)
    cg.addLines(between: [CGPoint(x:23,y:64),CGPoint(x:49,y:38),CGPoint(x:65,y:54),CGPoint(x:79,y:41),CGPoint(x:105,y:67)])
    cg.strokePath()
    NSGraphicsContext.restoreGraphicsState()
    guard let image = bitmap.representation(using:.png, properties:[:]) else { exit(1) }
    let name = "icon_\(n)x\(n)" + (scale == 2 ? "@2x" : "") + ".png"
    try image.write(to: target.appendingPathComponent(name))
}
for n in [16,32,128,256,512] {
    try render(n,1)
    try render(n,2)
}
