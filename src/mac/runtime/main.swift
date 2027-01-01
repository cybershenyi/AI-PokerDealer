import CryptoKit
import Foundation
import ImageIO
import JavaScriptCore

// The helper owns a single JSContext. Only the main queue enters it, including
// network replies, child process completions and socket notifications.
signal(SIGPIPE, SIG_IGN)
umask(0o077)
let js = JSContext()!
let fm = FileManager.default
let root = Bundle.main.executableURL!.resolvingSymlinksInPath().deletingLastPathComponent()
  .deletingLastPathComponent().appendingPathComponent("Resources")
let env = ProcessInfo.processInfo.environment
let home = env["DEALER_QA"] ?? NSHomeDirectory()
func fail(_ text: String) -> NSError {
  NSError(domain: "Dealer", code: 1, userInfo: [NSLocalizedDescriptionKey: text])
}
func sysError() -> NSError { NSError(domain: NSPOSIXErrorDomain, code: Int(errno)) }
func bytes(_ v: JSValue) throws -> Data {
  if v.isUndefined || v.isNull { return Data() }
  let ctx = js.jsGlobalContextRef
  let obj = JSValueToObject(ctx, v.jsValueRef, nil)
  let n = JSObjectGetTypedArrayByteLength(ctx, obj, nil)
  if n == 0 { return Data() }
  let offset = JSObjectGetTypedArrayByteOffset(ctx, obj, nil)
  guard let p = JSObjectGetTypedArrayBytesPtr(ctx, obj, nil) else { throw fail("无效字节数据") }
  return Data(bytes: p.advanced(by: offset), count: n)
}
func blob(_ d: Data) -> JSValue {
  let p = malloc(max(1, d.count))!
  d.copyBytes(to: p.assumingMemoryBound(to: UInt8.self), count: d.count)
  let obj = JSObjectMakeTypedArrayWithBytesNoCopy(
    js.jsGlobalContextRef, kJSTypedArrayTypeUint8Array, p, d.count, { ptr, _ in free(ptr) }, nil,
    nil)
  return JSValue(jsValueRef: obj, in: js)
}
func event(_ id: Int, _ type: String, _ data: Any = NSNull()) {
  js.objectForKeyedSubscript("receive")?.call(withArguments: [id, type, data])
}
func png(_ image: CGImage) throws -> Data {
  let out = NSMutableData()
  guard let dest = CGImageDestinationCreateWithData(out, "public.png" as CFString, 1, nil) else {
    throw fail("PNG")
  }
  CGImageDestinationAddImage(dest, image, nil)
  guard CGImageDestinationFinalize(dest) else { throw fail("PNG") }
  return out as Data
}
func imageOp(_ op: String, _ a: [String], _ input: Data) throws -> Any {
  let space = CGColorSpace(name: CGColorSpace.sRGB)!
  if op == "encode" {
    let alpha: CGImageAlphaInfo = a[2] == "2" ? .noneSkipLast : .last
    guard let w = Int(a[0]), let h = Int(a[1]), w > 0, h > 0, w <= 65536, h <= 65536,
      w * h * 4 == input.count,
      let provider = CGDataProvider(data: input as CFData),
      let image = CGImage(
        width: w, height: h, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: w * 4,
        space: space, bitmapInfo: CGBitmapInfo(rawValue: alpha.rawValue),
        provider: provider, decode: nil, shouldInterpolate: false, intent: .defaultIntent)
    else { throw fail("无效图像") }
    return blob(try png(image))
  }
  guard let src = CGImageSourceCreateWithData(input as CFData, nil),
    let info = CGImageSourceCopyPropertiesAtIndex(src, 0, nil) as? [CFString: Any],
    let w = info[kCGImagePropertyPixelWidth] as? Int,
    let h = info[kCGImagePropertyPixelHeight] as? Int,
    w > 0, h > 0, w <= 65536, h <= 65536, w * h <= 134_217_728
  else { throw fail("无法打开图像") }
  let image = try resizedImage(src, width: 0, height: 0, limit: Int(a.first ?? "") ?? 0)
  if op == "preview" { return blob(try png(image)) }
  let width = image.width
  let height = image.height
  var pixels = Data(count: width * height * 4)
  try pixels.withUnsafeMutableBytes { (b: UnsafeMutableRawBufferPointer) in
    guard
      let c = CGContext(
        data: b.baseAddress, width: width, height: height, bitsPerComponent: 8,
        bytesPerRow: width * 4, space: space,
        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
    else { throw fail("解码失败") }
    c.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
    for i in stride(from: 0, to: b.count, by: 4) {
      let alpha = Int(b[i + 3])
      if alpha > 0 && alpha < 255 {
        for k in i...i + 2 { b[k] = UInt8(clamping: (Int(b[k]) * 255 + alpha / 2) / alpha) }
      }
    }
  }
  return [width, height, blob(pixels)] as [Any]
}
var timers = [Int: DispatchWorkItem]()
var watchers = [Int: DispatchSourceFileSystemObject]()
func native(_ op: String, _ a: [String], _ v: JSValue) throws -> Any {
  let f = a.first ?? ""
  let id = Int(f) ?? 0
  guard !a.contains(where: { $0.contains("\0") && op != "utf8" }) else { throw fail("无效参数") }
  switch op {
  case "module":
    guard f.hasPrefix("src/main/") || f == "src/mac/host.js" || f == "package.json",
      !f.contains("..")
    else { throw fail("无效模块") }
    return try String(contentsOf: root.appendingPathComponent(f), encoding: .utf8)
  case "utf8": return blob(Data(f.utf8))
  case "string": return String(decoding: try bytes(v), as: UTF8.self)
  case "base64": return try bytes(v).base64EncodedString()
  case "unbase":
    guard let d = Data(base64Encoded: f, options: .ignoreUnknownCharacters) else {
      throw fail("Base64")
    }
    return blob(d)
  case "hash": return SHA256.hash(data: try bytes(v)).map { String(format: "%02x", $0) }.joined()
  case "uuid": return UUID().uuidString.lowercased()
  case "random": return blob(Data((0..<id).map { _ in UInt8.random(in: 0...255) }))
  case "encode", "decode", "preview": return try imageOp(op, a, bytes(v))
  case "url":
    guard let u = URLComponents(string: f), let host = u.host, let scheme = u.scheme else {
      throw fail("无效地址")
    }
    let port = u.port.map { ":" + String($0) } ?? ""
    let values: [String] = [
      scheme.lowercased() + ":", host.lowercased(), port, u.user ?? "", u.password ?? "",
      u.percentEncodedPath, u.percentEncodedQuery ?? "", u.percentEncodedFragment ?? "",
    ]
    return values
  case "exists": return fm.fileExists(atPath: f)
  case "list": return try fm.contentsOfDirectory(atPath: f)
  case "real":
    guard let ptr = realpath(f, nil) else { throw sysError() }
    defer { free(ptr) }
    return String(cString: ptr)
  case "stat":
    var s = stat()
    guard lstat(f, &s) == 0 else { throw sysError() }
    return [
      "mode": Int(s.st_mode), "uid": Int(s.st_uid), "nlink": Int(s.st_nlink),
      "size": Int(s.st_size),
    ]
  case "access": guard access(f, Int32(a[1]) ?? 0) == 0 else { throw sysError() }
  case "read":
    guard access(f, F_OK) == 0 else { throw sysError() }
    let d = try Data(contentsOf: URL(fileURLWithPath: f))
    if a[1] == "text" { return String(decoding: d, as: UTF8.self) }
    return blob(d)
  case "write":
    let d = v.isString ? Data(v.toString().utf8) : try bytes(v)
    try d.write(to: URL(fileURLWithPath: f), options: a[1] == "wx" ? .withoutOverwriting : [])
  case "copy":
    guard
      copyfile(f, a[1], nil, copyfile_flags_t(COPYFILE_DATA | (a[2] == "1" ? COPYFILE_EXCL : 0)))
        == 0
    else { throw sysError() }
  case "rename": guard rename(f, a[1]) == 0 else { throw sysError() }
  case "rm":
    if a[1] == "tree" { try fm.removeItem(atPath: f) } else if unlink(f) != 0 { throw sysError() }
  case "mkdir":
    try fm.createDirectory(
      atPath: f, withIntermediateDirectories: a[1] == "1", attributes: [.posixPermissions: 0o700])
  case "temp":
    let p = f + UUID().uuidString
    guard mkdir(p, 0o700) == 0 else { throw sysError() }
    return p
  case "watch":
    let fd = open(a[1], O_EVTONLY | O_CLOEXEC)
    guard fd >= 0 else { throw sysError() }
    let source = DispatchSource.makeFileSystemObjectSource(
      fileDescriptor: fd, eventMask: [.write, .rename, .delete], queue: .main)
    let selection = URL(fileURLWithPath: a[1]).appendingPathComponent("selection.txt").path
    func revision() -> [NSObject] {
      guard let attrs = try? fm.attributesOfItem(atPath: selection) else { return [] }
      return [FileAttributeKey.systemFileNumber, .modificationDate, .size].compactMap { attrs[$0] as? NSObject }
    }
    var previous = revision()
    source.setEventHandler {
      let current = revision()
      guard current != previous else { return }
      previous = current
      event(id, "change")
    }
    source.setCancelHandler { close(fd) }
    watchers[id] = source
    source.resume()
  case "timer":
    let item = DispatchWorkItem {
      timers[id] = nil
      event(id, "timer")
    }
    timers[id] = item
    DispatchQueue.main.asyncAfter(deadline: .now() + Double(a[1])! / 1000, execute: item)
  case "cancel":
    timers.removeValue(forKey: id)?.cancel()
    watchers.removeValue(forKey: id)?.cancel()
    requests.removeValue(forKey: id)?.cancel()
  case "exec": return try execute(a)
  case "run":
    DispatchQueue.global().async {
      do {
        let result = try execute(Array(a.dropFirst()))
        DispatchQueue.main.async { event(id, "done", result) }
      } catch {
        let msg = error.localizedDescription
        DispatchQueue.main.async { event(id, "error", msg) }
      }
    }
  case "fetch": try request(id, a, bytes(v))
  case "exit": exit(Int32(id))
  default: return try stream(op, a)
  }
  return NSNull()
}
js.exceptionHandler = { _, e in
  fputs("Runtime: \(e?.toString() ?? "") \(e?.forProperty("stack")?.toString() ?? "")\n", stderr)
  exit(2)
}
let invoke: @convention(block) (String, [String], JSValue) -> Any = { op, args, value in
  do { return try native(op, args, value) } catch {
    var e = error as NSError
    if let inner = e.userInfo[NSUnderlyingErrorKey] as? NSError { e = inner }
    return [
      "nativeError": e.domain == NSPOSIXErrorDomain && e.code == 2 ? "ENOENT: " + e.localizedDescription : e.localizedDescription,
      "code": e.domain == NSPOSIXErrorDomain
        ? [2: "ENOENT", 17: "EEXIST", 13: "EACCES", 61: "ECONNREFUSED"][e.code] ?? "EIO" : "EIO",
    ]
  }
}
js.setObject(invoke, forKeyedSubscript: "nativeCall" as NSString)
js.setObject(
  [
    "home": home, "env": env, "temp": NSTemporaryDirectory(), "uid": Int(getuid()),
    "root": root.path, "relay": CommandLine.arguments.contains("--mcp-stdio"),
  ] as [String: Any], forKeyedSubscript: "config" as NSString)
let script = root.appendingPathComponent("src/mac/runtime.js")
js.evaluateScript(try String(contentsOf: script, encoding: .utf8), withSourceURL: script)
dispatchMain()
