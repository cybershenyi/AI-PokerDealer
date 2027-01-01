import Foundation

func execute(_ a: [String]) throws -> [String: Any] {
  let task = Process()
  let out = Pipe()
  let err = Pipe()
  let allowed = [
    "/usr/bin/codesign", "/usr/bin/ditto", "/usr/bin/security", "/usr/bin/open",
    "/usr/bin/osascript", "/usr/libexec/PlistBuddy",
    "/Applications/Codex.app/Contents/Resources/codex",
    "/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex",
    "/usr/local/bin/codex", "/opt/homebrew/bin/codex", home + "/.local/lib/codex/codex",
  ]
  guard
    allowed.contains(a[0])
      || allowed.filter({ $0.hasPrefix("/Applications/") }).contains(where: { home + $0 == a[0] })
  else { throw fail("不支持的工具") }
  task.executableURL = URL(fileURLWithPath: a[0])
  task.arguments = Array(a.dropFirst(3))
  task.standardInput = FileHandle.nullDevice
  task.standardOutput = out
  task.standardError = err
  if !a[2].isEmpty { task.currentDirectoryURL = URL(fileURLWithPath: a[2]) }
  try task.run()
  let timeout = DispatchWorkItem { if task.isRunning { task.terminate() } }
  DispatchQueue.global().asyncAfter(
    deadline: .now() + (Double(a[1]) ?? 15000) / 1000, execute: timeout)
  let group = DispatchGroup()
  final class Result { var data = Data() }
  let result = Result()
  group.enter()
  DispatchQueue.global().async {
    result.data = err.fileHandleForReading.readDataToEndOfFile()
    group.leave()
  }
  let data = out.fileHandleForReading.readDataToEndOfFile()
  task.waitUntilExit()
  timeout.cancel()
  group.wait()
  return [
    "status": Int(task.terminationStatus), "stdout": String(decoding: data, as: UTF8.self),
    "stderr": String(decoding: result.data, as: UTF8.self),
  ]
}

final class NoRedirect: NSObject, URLSessionTaskDelegate {
  func urlSession(
    _ session: URLSession, task: URLSessionTask,
    willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
    completionHandler: @escaping (URLRequest?) -> Void
  ) { completionHandler(nil) }
}
var requests = [Int: URLSessionTask]()
let session: URLSession = {
  let config = URLSessionConfiguration.ephemeral
  config.urlCache = nil
  config.httpShouldSetCookies = false
  config.urlCredentialStorage = nil
  config.timeoutIntervalForRequest = 600
  config.timeoutIntervalForResource = 600
  return URLSession(configuration: config, delegate: NoRedirect(), delegateQueue: nil)
}()
func request(_ id: Int, _ a: [String], _ body: Data) throws {
  guard let url = URL(string: a[1]), url.scheme?.lowercased() == "https", url.host != nil,
    url.user == nil, url.password == nil
  else { throw fail("需要 HTTPS 地址") }
  var req = URLRequest(url: url)
  req.httpMethod = a[2]
  req.allHTTPHeaderFields = try JSONDecoder().decode([String: String].self, from: Data(a[3].utf8))
  if !body.isEmpty { req.httpBody = body }
  let task = session.dataTask(with: req) { data, response, error in
    DispatchQueue.main.async {
      guard requests.removeValue(forKey: id) != nil else { return }
      guard let http = response as? HTTPURLResponse, let data, error == nil else {
        event(id, "error", error?.localizedDescription ?? "网络错误")
        return
      }
      event(id, "done", [http.statusCode, blob(data)] as [Any])
    }
  }
  requests[id] = task
  task.resume()
}

final class Peer {
  let fd: Int32
  let queue = DispatchQueue(label: "dealer.output")
  init(_ fd: Int32) {
    self.fd = fd
    _ = fcntl(fd, F_SETFD, FD_CLOEXEC)
  }
  deinit { close(fd) }
  private var pendingBytes = 0
  func writeLine(_ text: String) {
    let count = text.utf8.count
    guard pendingBytes + count <= 16 * 1024 * 1024 else {
      shutdown(fd, SHUT_RDWR)
      return
    }
    pendingBytes += count
    queue.async { [self] in
      defer { DispatchQueue.main.async { self.pendingBytes -= count } }
      let d = Data(text.utf8)
      d.withUnsafeBytes { b in
        var pos = 0
        while pos < b.count {
          let n = write(fd, b.baseAddress!.advanced(by: pos), b.count - pos)
          if n < 0 && errno == EINTR { continue }
          if n <= 0 { break }
          pos += n
        }
      }
    }
  }
}
var peers = [Int: Peer]()
var listeners = [Int: DispatchSourceRead]()
var nextPeer = -1
func readLines(_ id: Int, _ peer: Peer) {
  DispatchQueue.global().async {
    var buffer = [UInt8](repeating: 0, count: 65536)
    var partial = Data()
    while true {
      let n = read(peer.fd, &buffer, 65536)
      if n < 0 && errno == EINTR { continue }
      if n <= 0 { break }
      var start = 0
      for i in 0..<n where buffer[i] == 10 {
        partial.append(contentsOf: buffer[start...i])
        let line = String(decoding: partial, as: UTF8.self)
        DispatchQueue.main.sync { if peers[id] === peer { event(id, "data", line) } }
        partial.removeAll(keepingCapacity: true)
        start = i + 1
      }
      partial.append(contentsOf: buffer[start..<n])
      if id != 0 && partial.count > 8_388_608 { break }
    }
    DispatchQueue.main.async { if peers[id] === peer { event(id, "end") } }
  }
}
func stream(_ op: String, _ a: [String]) throws -> Any {
  let id = Int(a[0])!
  switch op {
  case "stdin":
    let peer = Peer(STDIN_FILENO)
    peers[0] = peer
    readLines(0, peer)
  case "send":
    if id == 0 {
      try FileHandle.standardOutput.write(contentsOf: Data(a[1].utf8))
    } else {
      peers[id]?.writeLine(a[1])
    }
  case "close":
    listeners.removeValue(forKey: id)?.cancel()
    if let peer = peers.removeValue(forKey: id) {
      peer.queue.async { shutdown(peer.fd, SHUT_RDWR) }
    }
  case "listen", "connect":
    var addr = sockaddr_un()
    addr.sun_family = sa_family_t(AF_UNIX)
    addr.sun_len = UInt8(MemoryLayout<sockaddr_un>.size)
    let path = a[1].utf8CString
    guard path.count <= MemoryLayout.size(ofValue: addr.sun_path) else { throw fail("连接路径过长") }
    withUnsafeMutableBytes(of: &addr.sun_path) { b in path.withUnsafeBytes { b.copyBytes(from: $0) }
    }
    let fd = socket(AF_UNIX, SOCK_STREAM, 0)
    guard fd >= 0 else { throw sysError() }
    let peer = Peer(fd)
    let rc = withUnsafePointer(to: &addr) { p in
      p.withMemoryRebound(to: sockaddr.self, capacity: 1) {
        op == "listen"
          ? bind(fd, $0, socklen_t($0.pointee.sa_len))
          : connect(fd, $0, socklen_t($0.pointee.sa_len))
      }
    }
    guard rc == 0 else { throw sysError() }
    if op == "listen" {
      guard listen(fd, 24) == 0 else { throw sysError() }
      _ = fcntl(fd, F_SETFL, O_NONBLOCK)
      let s = DispatchSource.makeReadSource(fileDescriptor: fd, queue: .main)
      s.setEventHandler {
        let client = accept(fd, nil, nil)
        guard client >= 0 else { return }
        guard peers.count <= 25 else {
          close(client)
          return
        }
        _ = fcntl(client, F_SETFL, 0)
        let key = nextPeer
        nextPeer -= 1
        let connection = Peer(client)
        peers[key] = connection
        event(id, "accept", key)
        readLines(key, connection)
      }
      listeners[id] = s
      s.resume()
    } else {
      readLines(id, peer)
    }
    peers[id] = peer
  default: throw fail("未知操作 " + op)
  }
  return NSNull()
}
