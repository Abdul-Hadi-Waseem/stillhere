// StillHere                                   the background app
// StillHere line [--width N] [--color] [--link]   one line of text
// StillHere status [--color]                  the view for `stillhere status`
// StillHere should-ask                        yes or no, for tests
// StillHere replay                            for tests: reads "awake asleep idle locked" per line, prints the totals
//                                             ("now boot": the app starts; "start time now": count today from time)
import AppKit

let arguments = Array(CommandLine.arguments.dropFirst())
let color = arguments.contains("--color")
switch arguments.first {
case "line":
  let width = arguments.firstIndex(of: "--width").flatMap { arguments.indices.contains($0 + 1) ? Int(arguments[$0 + 1]) : nil } ?? 200
  print(Snapshot.now().line(width: width, color: color, link: arguments.contains("--link")))
case "status": print(Snapshot.now().card(color: color))
case "should-ask": print(Snapshot.now().shouldAsk ? "yes" : "no")
case "replay":
  var meter = Meter(day: Store.day())
  while let line = readLine() {
    let n = line.split(separator: " ").compactMap { Double($0) }
    if line.hasPrefix("start") { meter.start(from: n[0], now: n[1]); continue }
    if n.count == 2 { meter.addShutdown(now: n[0], boot: n[1]) }
    if n.count == 4 { meter.add(awake: n[0], asleep: n[1], idle: n[2], locked: n[3] == 1, limit: Store.config().limit) }
  }
  print("active \(Int(meter.day.active)) idle \(Int(meter.day.idle)) away \(Int(meter.day.away ?? 0)) \(meter.isAway ? "away" : "here")")
default:
  let others = NSRunningApplication.runningApplications(withBundleIdentifier: Bundle.main.bundleIdentifier ?? "").filter { $0 != .current }
  if !others.isEmpty { exit(0) }   // already running
  let app = NSApplication.shared
  let delegate = App()
  app.delegate = delegate
  app.setActivationPolicy(.accessory)
  app.run()
}
