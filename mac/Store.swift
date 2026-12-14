// What is saved in ~/.stillhere: the answers from setup, today's totals, and whether the popup is off.
// Only totals are kept (today's, every 5 minutes). No app names, no days before today, nothing about what was typed.
import Foundation

struct Tracker: Codable { var name: String; var app: String? }   // app: its folder, when it could be found

struct Config: Codable {
  var limit = 120            // seconds without input until you count as idle
  var sound = "speakers"     // speakers, normal or off
  var tracker: Tracker?
  var use: String?, version: String?   // only for the installer, kept when the menu saves
}

struct Day: Codable {
  var date = Day.today()
  var active = 0.0, idle = 0.0   // seconds
  var keys = 0, clicks = 0
  var away: Double?    // seconds; missing in files from before 1.4.1, so it must stay optional
  var seen: Double?    // the last save (seconds since 1970), to find out how long the Mac was shut down
  var since: Double?   // when counting began: on the first day, or the time chosen in "Count today from" (seconds since 1970)
  var marks: [[Double]]?   // every 5 minutes: [time, active, idle, away, keys, clicks], see Meter.start
  static func today() -> String {
    let d = Calendar.current.dateComponents([.year, .month, .day], from: Date())
    return String(format: "%04d-%02d-%02d", d.year!, d.month!, d.day!)
  }
}

enum Store {
  static let env = ProcessInfo.processInfo.environment
  static let dir = URL(fileURLWithPath: env["STILLHERE_DIR"] ?? NSHomeDirectory() + "/.stillhere")
  static let configFile = dir.appendingPathComponent("config.json")
  static let dayFile = dir.appendingPathComponent("today.json")
  static let offFile = dir.appendingPathComponent("off")   // holds the time it ends (seconds since 1970), 0 = no end

  static func read<T: Decodable>(_ file: URL) -> T? { (try? Data(contentsOf: file)).flatMap { try? JSONDecoder().decode(T.self, from: $0) } }
  static func write<T: Encodable>(_ value: T, _ file: URL) {
    if let data = try? JSONEncoder().encode(value) { try? data.write(to: file, options: .atomic) }
  }
  static func config() -> Config { read(configFile) ?? Config() }
  static func day() -> Day {
    guard let saved: Day = read(dayFile) else { return Day(since: Date().timeIntervalSince1970) }
    return saved.date == Day.today() ? saved : Day()
  }

  /// nil = popup on, .distantFuture = off until turned on.
  static func offUntil() -> Date? {
    guard let text = try? String(contentsOf: offFile, encoding: .utf8) else { return nil }
    let end = TimeInterval(text.trimmingCharacters(in: .whitespacesAndNewlines)) ?? 0
    if end == 0 { return .distantFuture }
    return end > Date().timeIntervalSince1970 ? Date(timeIntervalSince1970: end) : nil
  }
  static func turnOff(until end: Date?) { try? String(Int(end?.timeIntervalSince1970 ?? 0)).write(to: offFile, atomically: true, encoding: .utf8) }
  static func turnOn() { try? FileManager.default.removeItem(at: offFile) }
}
