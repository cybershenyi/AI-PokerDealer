import CoreGraphics
import Foundation
import ImageIO
import Security

private func resizedImage(_ source: CGImageSource, width: Int, height: Int, limit: Int) throws
  -> CGImage
{
  let maxDimension = Int(Int32.max)
  guard (0...maxDimension).contains(width), (0...maxDimension).contains(height),
    let info = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
    var w = info[kCGImagePropertyPixelWidth] as? Int, (1...maxDimension).contains(w),
    var h = info[kCGImagePropertyPixelHeight] as? Int, (1...maxDimension).contains(h)
  else { throw CocoaError(.fileReadCorruptFile) }

  let orientation = info[kCGImagePropertyOrientation] as? Int ?? 1
  if (5...8).contains(orientation) { swap(&w, &h) }
  var (outW, outH) = (width, height)
  if limit > 0 {
    outW = w >= h ? min(limit, w) : 0
    outH = w < h ? min(limit, h) : 0
  }
  if outW == 0 && outH == 0 { (outW, outH) = (w, h) }
  if outW == 0 { outW = max(1, (w * outH + h / 2) / h) }
  if outH == 0 { outH = max(1, (h * outW + w / 2) / w) }
  guard outH <= maxDimension / 4, outW <= maxDimension / (4 * outH) else {
    throw CocoaError(.fileReadTooLarge)
  }

  // Decode only as many pixels as needed, accounting for nonuniform target sizes.
  let scale = min(1, max(Double(outW) / Double(w), Double(outH) / Double(h)))
  let image: CGImage?
  if orientation == 1 && scale == 1 {
    image = CGImageSourceCreateImageAtIndex(source, 0, nil)
  } else {
    let options: [CFString: Any] = [
      kCGImageSourceCreateThumbnailFromImageAlways: true,
      kCGImageSourceCreateThumbnailWithTransform: true,
      kCGImageSourceThumbnailMaxPixelSize: Int(ceil(Double(max(w, h)) * scale)),
    ]
    image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary)
  }
  guard let image else { throw CocoaError(.fileReadCorruptFile) }
  if image.width == outW, image.height == outH, image.colorSpace?.model == .rgb { return image }

  let space =
    image.colorSpace?.model == .rgb ? image.colorSpace : CGColorSpace(name: CGColorSpace.sRGB)
  guard let space,
    let context = CGContext(
      data: nil, width: outW, height: outH, bitsPerComponent: 8,
      bytesPerRow: 0, space: space,
      bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
  else { throw CocoaError(.fileReadTooLarge) }
  context.interpolationQuality = .high
  context.draw(image, in: CGRect(x: 0, y: 0, width: outW, height: outH))
  guard let result = context.makeImage() else { throw CocoaError(.fileWriteUnknown) }
  return result
}

func convertPNG(width: Int, height: Int, limit: Int = 0) throws {
  guard let data = try FileHandle.standardInput.readToEnd(),
    let source = CGImageSourceCreateWithData(data as CFData, nil),
    CGImageSourceGetCount(source) > 0
  else { throw CocoaError(.fileReadCorruptFile) }
  let image = try resizedImage(source, width: width, height: height, limit: limit)
  let png = NSMutableData()
  guard let target = CGImageDestinationCreateWithData(png, "public.png" as CFString, 1, nil)
  else { throw CocoaError(.fileWriteUnknown) }
  CGImageDestinationAddImage(target, image, nil)
  guard CGImageDestinationFinalize(target) else { throw CocoaError(.fileWriteUnknown) }
  try FileHandle.standardOutput.write(contentsOf: png as Data)
}

private func secretQuery(_ provider: String) throws -> [CFString: Any] {
  guard !provider.isEmpty else {
    throw NSError(domain: NSOSStatusErrorDomain, code: Int(errSecParam))
  }
  return [
    kSecClass: kSecClassGenericPassword,
    kSecAttrService: "cn.aifapishou.desktop.beta3.native",
    kSecAttrAccount: provider,
  ]
}

private func checkKeychain(_ status: OSStatus) throws {
  guard status == errSecSuccess else {
    throw NSError(domain: NSOSStatusErrorDomain, code: Int(status))
  }
}

func saveSecret(provider: String, value: String) throws {
  var query = try secretQuery(provider)
  if value.isEmpty {
    let status = SecItemDelete(query as CFDictionary)
    if status != errSecItemNotFound { try checkKeychain(status) }
    return
  }
  let bytes = Data(value.utf8)
  let status = SecItemUpdate(query as CFDictionary, [kSecValueData: bytes] as CFDictionary)
  if status == errSecItemNotFound {
    query[kSecValueData] = bytes
    try checkKeychain(SecItemAdd(query as CFDictionary, nil))
  } else {
    try checkKeychain(status)
  }
}

func hasSecret(provider: String) throws -> Bool {
  var query = try secretQuery(provider)
  query[kSecMatchLimit] = kSecMatchLimitOne
  let status = SecItemCopyMatching(query as CFDictionary, nil)
  if status == errSecItemNotFound { return false }
  try checkKeychain(status)
  return true
}

func readSecret(provider: String) throws -> String {
  var query = try secretQuery(provider)
  query[kSecMatchLimit] = kSecMatchLimitOne
  query[kSecReturnData] = true
  var item: CFTypeRef?
  let status = SecItemCopyMatching(query as CFDictionary, &item)
  if status == errSecItemNotFound { return "" }
  try checkKeychain(status)
  guard let data = item as? Data, let value = String(data: data, encoding: .utf8)
  else { throw CocoaError(.fileReadInapplicableStringEncoding) }
  return value
}
