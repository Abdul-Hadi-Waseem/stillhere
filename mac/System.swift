// What macOS tells any app without asking for a permission: seconds since the last input, how many keys and clicks,
// the app in front, whether the screen is locked, and which programs are running.
import AppKit

enum System {
  static func idleSeconds() -> Double {
    if let fake = Store.env["STILLHERE_FAKE_IDLE"] { return Double(fake) ?? 0 }   // for tests
    return CGEventSource.secondsSinceLastEventType(.hidSystemState, eventType: CGEventType(rawValue: ~0)!)
  }

  static func counts() -> (keys: Int, clicks: Int) {
    func n(_ type: CGEventType) -> Int { Int(CGEventSource.counterForEventType(.hidSystemState, eventType: type)) }
    return (n(.keyDown), n(.leftMouseDown) + n(.rightMouseDown) + n(.otherMouseDown))
  }

  /// The last app in front that was not Stillhere itself: a click in the status line brings Stillhere to the front for a moment.
  private(set) static var lastFront: NSRunningApplication?
  static func frontApp() -> String? {
    if let fake = Store.env["STILLHERE_FAKE_APP"] { return fake }   // for tests
    if let app = NSWorkspace.shared.frontmostApplication, app.bundleIdentifier != Bundle.main.bundleIdentifier { lastFront = app }
    return lastFront?.localizedName
  }

  static func locked() -> Bool {
    (CGSessionCopyCurrentDictionary() as? [String: Any])?["CGSSessionScreenIsLocked"] as? Bool ?? false
  }

  static func path(_ pid: pid_t) -> String? {
    var path = [CChar](repeating: 0, count: 4096)
    return proc_pidpath(pid, &path, UInt32(path.count)) > 0 ? String(cString: path) : nil
  }

  /// True when a program inside the app's folder gets key presses meant for other apps. macOS lists these listeners for
  /// everyone. There are other ways to read keys that are not on this list, so false does not prove that it can't.
  static func listensToKeyboard(_ app: String) -> Bool {
    if let fake = Store.env["STILLHERE_FAKE_LISTENING"] { return fake == "1" }   // for tests
    var count: UInt32 = 0
    guard CGGetEventTapList(0, nil, &count) == .success, count > 0 else { return false }
    var taps = [CGEventTapInformation](repeating: CGEventTapInformation(), count: Int(count))
    guard CGGetEventTapList(count, &taps, &count) == .success else { return false }
    let keys: UInt64 = 1 << CGEventType.keyDown.rawValue | 1 << CGEventType.keyUp.rawValue
    return taps.prefix(Int(count)).contains { tap in
      tap.enabled && tap.eventsOfInterest & keys != 0 && path(tap.tappingProcess)?.hasPrefix(app + "/") == true
    }
  }

  /// True when any program inside the app's folder is running, also for other users and background programs.
  static func running(_ app: String) -> Bool {
    var pids = [pid_t](repeating: 0, count: 8192)
    let count = Int(proc_listallpids(&pids, Int32(pids.count * MemoryLayout<pid_t>.size)))
    return pids.prefix(max(0, count)).contains { path($0)?.hasPrefix(app + "/") == true }
  }
}
