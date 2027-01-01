import AppKit

let resources = Bundle.main.resourceURL!
let executable = Bundle.main.executableURL!
let helper = executable.deletingLastPathComponent().appendingPathComponent("dealer-core")

// All processes use the signed runtime inside this bundle. Never evaluate a
// caller-supplied script or take module search paths from a client.
func cleanEnvironment() -> [String: String] {
  var env = ProcessInfo.processInfo.environment
  for key in env.keys where key.hasPrefix("NODE_") || key.hasPrefix("ELECTRON_") {
    env.removeValue(forKey: key)
  }
  #if TEST_UI
    env["HOME"] = env["DEALER_QA"]!
    env["CODEX_HOME"] = env["DEALER_QA"]!
  #endif
  env["DEALER_APP"] = executable.path
  return env
}
func relay() -> Never {
  let argv = [
    helper.path, "--mcp-stdio",
  ]
  let args = argv.map { strdup($0) } + [nil]
  let env = cleanEnvironment().map { strdup("\($0.key)=\($0.value)") } + [nil]
  execve(helper.path, args, env)
  exit(1)
}

typealias Message = [String: Any]
final class Backend {
  private let input = Pipe(), output = Pipe(), task = Process()
  private let writer = DispatchQueue(label: "dealer.write")
  private var next = 0
  private var waiting = [Int: (Any?, String?) -> Void]()
  var message: (String, Any?, Int?) -> Void = { _, _, _ in }
  var exitHandler: () -> Void = {}
  func start() throws {
    task.executableURL = helper
    task.currentDirectoryURL = resources
    task.environment = cleanEnvironment()
    task.standardInput = input
    task.standardOutput = output
    task.standardError = FileHandle.standardError
    // AppKit waits for terminateLater in modalPanel mode. The quit reply,
    // confirmation dialog and backend failure must all reach that nested loop.
    task.terminationHandler = { [weak self] _ in
      RunLoop.main.perform(inModes: [.default, .modalPanel, .eventTracking]) {
        guard let self else { return }
        for reply in self.waiting.values { reply(nil, "服务已停止") }
        self.waiting.removeAll()
        self.exitHandler()
      }
    }
    try task.run()
    DispatchQueue.global(qos: .userInitiated).async { [weak self, output] in
      let pipe = output.fileHandleForReading
      var pending = Data()
      while true {
        let bytes = pipe.availableData
        guard !bytes.isEmpty else { break }
        var begin = bytes.startIndex
        for offset in bytes.indices where bytes[offset] == 10 {
          pending.append(bytes[begin..<offset])
          if let packet = try? JSONSerialization.jsonObject(with: pending) as? Message,
            let op = packet["op"] as? String
          {
            RunLoop.main.perform(inModes: [.default, .modalPanel, .eventTracking]) {
              let id = packet["id"] as? Int
              let data = packet["data"]
              if op == "result", let id, let result = data as? Message {
                self?.waiting.removeValue(forKey: id)?(result["value"], result["error"] as? String)
              } else {
                self?.message(op, data, id)
              }
            }
          }
          pending.removeAll(keepingCapacity: false)
          begin = offset + 1
        }
        pending.append(bytes[begin...])
      }
    }
  }
  func send(_ data: Message) {
    writer.async { [input] in
      guard var bytes = try? JSONSerialization.data(withJSONObject: data) else { return }
      bytes.append(10)
      try? input.fileHandleForWriting.write(contentsOf: bytes)
    }
  }
  func invoke(_ channel: String, _ args: [Any], reply: @escaping (Any?, String?) -> Void) {
    next += 1
    waiting[next] = reply
    send(["type": "call", "channel": channel, "args": args, "id": next])
  }
  func stop() {
    writer.sync { try? input.fileHandleForWriting.close() }
    if task.isRunning { task.terminate() }
  }
}
