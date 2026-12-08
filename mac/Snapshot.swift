// The situation right now, and how it is written in the Claude Code status line, the terminal and the menu bar.
import Foundation

struct Snapshot {
  var config: Config, day: Day, offUntil: Date?
  var idle: Double, locked: Bool, front: String?
  var tracker: TrackerState?   // nil: no tracker chosen, or its app could not be found

  struct TrackerState {
    var running: Bool, listens: Bool
    init(app: String) { running = System.running(app); listens = running && System.listensToKeyboard(app) }
  }
  var trackerRunning: Bool? { tracker?.running }

  static func now(config: Config = Store.config(), day: Day = Store.day()) -> Snapshot {
    now(config: config, day: day, tracker: config.tracker?.app.map(TrackerState.init))
  }
  static func now(config: Config, day: Day, tracker: TrackerState?) -> Snapshot {
    Snapshot(config: config, day: day, offUntil: Store.offUntil(), idle: System.idleSeconds(), locked: System.locked(),
             front: System.frontApp(), tracker: tracker)
  }

  enum Phase: Equatable { case active, soon(Int), urgent(Int), idle, trackerStopped }
  static let warnBefore = 25
  var phase: Phase {
    if trackerRunning == false { return .trackerStopped }
    let left = config.limit - Int(idle)
    if left <= 0 { return .idle }
    if left <= Snapshot.warnBefore { return .urgent(left) }
    return left <= min(config.limit * 3 / 4, 120) ? .soon(left) : .active
  }
  var shouldAsk: Bool {
    guard case .urgent = phase else { return false }
    return offUntil == nil && !locked
  }

  /// Rounded, but 100% only when there was no idle time at all.
  var percent: String { "\(share >= 1 ? 100 : min(99, Int((share * 100).rounded())))%" }
  var share: Double { day.active + day.idle > 0 ? day.active / (day.active + day.idle) : 1 }
}

func clock(_ seconds: Int) -> String { String(format: "%d:%02d", seconds / 60, seconds % 60) }
func duration(_ seconds: Double) -> String {
  let minutes = Int(seconds) / 60
  return minutes >= 60 ? String(format: "%dh%02dm", minutes / 60, minutes % 60) : "\(minutes)m"
}
func number(_ n: Int) -> String { NumberFormatter.localizedString(from: NSNumber(value: n), number: .decimal) }
func time(_ date: Date) -> String { DateFormatter.localizedString(from: date, dateStyle: Calendar.current.isDateInToday(date) ? .none : .short, timeStyle: .short) }
/// App names come from other programs, so control characters are removed before they reach a terminal.
func clean(_ text: String, max length: Int = 24) -> String {
  let safe = String(String.UnicodeScalarView(text.unicodeScalars.filter { !CharacterSet.controlCharacters.contains($0) }))
  return safe.count > length ? safe.prefix(length - 1) + "…" : safe
}

/// Columns in a terminal: emoji and East Asian characters take two.
func columns(_ text: String) -> Int {
  text.unicodeScalars.reduce(0) { sum, c in
    let wide = (0x1100...0x115F).contains(c.value) || (0x2E80...0xA4CF).contains(c.value) || (0xAC00...0xD7A3).contains(c.value)
      || (0xF900...0xFAFF).contains(c.value) || (0xFF00...0xFF60).contains(c.value) || c.value >= 0x1F300 || c.value == 0x23F3
    return sum + (wide ? 2 : 1)
  }
}

struct Painter {
  var on: Bool
  enum Style: String { case text = "39", brand = "1;38;5;79", gray = "38;5;245", faint = "38;5;240", green = "38;5;78", amber = "38;5;215", red = "1;38;5;203" }
  func callAsFunction(_ style: Style, _ text: String) -> String { on ? "\u{1b}[\(style.rawValue)m\(text)\u{1b}[0m" : text }
}

extension Snapshot {
  private struct Part { var text: String, style: Painter.Style }

  private func bar(_ share: Double, _ full: Painter.Style, _ rest: Painter.Style) -> [Part] {
    // a little idle time must stay visible, and so must a little active time
    let filled = share >= 1 ? 10 : share <= 0 ? 0 : min(9, max(1, Int((share * 10).rounded())))
    return [Part(text: String(repeating: "▰", count: filled), style: full), Part(text: String(repeating: "▱", count: 10 - filled), style: rest)]
  }
  private var dayBar: [Part] { bar(share, .green, .amber) }

  /// One line. Calm while all is well, amber then red when idle is near. Drops the least important parts to fit `width`.
  /// With `link`, the bell and "menu" can be clicked.
  func line(width: Int, color: Bool, link: Bool) -> String {
    let paint = Painter(on: color)
    let space = Part(text: " ", style: .text)

    func trackerPart(_ name: String) -> [Part] {
      guard let state = tracker else { return [Part(text: name, style: .gray)] }   // its app was not found, so on or off is unknown
      if !state.running { return [Part(text: "○ \(name) off", style: .amber)] }
      return [Part(text: "● ", style: .green), Part(text: "\(name) on", style: .gray)]
        + (state.listens ? [Part(text: " ⚠ listens to your keyboard", style: .amber)] : [])
    }
    let name = config.tracker.map { clean($0.name) }
    let named = name.map(trackerPart), unnamed = name.map { trackerPart(columns($0) > 7 ? "tracker" : $0) }
    let appName = front.map { Part(text: clean($0), style: .text) }
    let app = appName.map { [$0] }, labelledApp = appName.map { [Part(text: "app in front: ", style: .gray), $0] }

    func warning(withBar: Bool) -> [Part]? {
      func left(_ seconds: Int, _ style: Painter.Style) -> [Part] {
        [Part(text: "⏳ idle in \(clock(seconds))", style: style)] + (withBar ? [space] + bar(Double(seconds) / Double(config.limit), style, .faint) : [])
      }
      switch phase {
      case .active, .trackerStopped: return nil
      case .soon(let seconds): return left(seconds, .amber)
      case .urgent(let seconds): return left(seconds, .red)
      case .idle: return [Part(text: "💤 idle now", style: .red)]
      }
    }
    let justStarted = day.active + day.idle < 60 && day.since != nil
    func today(withBar: Bool) -> [Part] {
      if justStarted { return [Part(text: "counting\(sinceText)", style: .gray)] }
      return (withBar ? dayBar + [space] : [])
        + [Part(text: "\(percent) active", style: .green), Part(text: " (\(duration(day.active))), ", style: .gray),
           Part(text: "\(duration(day.idle)) idle", style: day.idle >= 60 ? .amber : .gray)]
        + (awayText.map { [Part(text: ", ", style: .gray), Part(text: "\($0) away", style: .red)] } ?? [])
    }
    let activeOnly = [Part(text: "\(percent) active", style: .green)]

    let bell = [Part(text: offUntil == nil ? "🔔 popup on" : "🔕 popup off", style: offUntil == nil ? .gray : .amber)]
    let menu: [Part]? = link ? [Part(text: "☰ menu", style: .gray)] : nil
    let near = warning(withBar: false) != nil
    let brand = [Part(text: "StillHere", style: .brand)]
    let versions: [[[Part]?]] = [
      [brand, named, labelledApp, warning(withBar: true), today(withBar: !near), bell, menu],
      [brand, named, app, warning(withBar: true), today(withBar: !near), bell, menu],
      [brand, unnamed, app, warning(withBar: true), today(withBar: !near), bell, menu],
      [brand, unnamed, app, warning(withBar: true), near ? nil : today(withBar: false), bell, menu],
      [brand, unnamed, app, warning(withBar: false), near ? nil : activeOnly, bell, menu],
      [brand, unnamed, warning(withBar: false), near ? nil : activeOnly, bell, menu],
      [brand, warning(withBar: false) ?? activeOnly, bell, menu],
      [brand, warning(withBar: false) ?? activeOnly, bell],
      [warning(withBar: false) ?? activeOnly, bell],
    ]
    func size(_ groups: [[Part]]) -> Int { groups.reduce(0) { $0 + $1.reduce(0) { $0 + columns($1.text) } } + 3 * (groups.count - 1) }
    let fitting = versions.map { $0.compactMap { $0 } }
    let groups = fitting.first { size($0) <= width } ?? fitting.last!
    return groups.map { parts in
      let text = parts.filter { !$0.text.isEmpty }.map { paint($0.style, $0.text) }.joined()
      guard link, let first = parts.first?.text else { return text }
      let target = first == bell[0].text ? "toggle" : first == menu?[0].text ? "menu" : nil
      return target.map { "\u{1b}]8;;stillhere://\($0)\u{07}\(text)\u{1b}]8;;\u{07}" } ?? text
    }.joined(separator: paint(.faint, " │ "))
  }

  var trackerText: String? {
    config.tracker.map { t in clean(t.name, max: 40) + (trackerRunning.map { $0 ? " is running" : " is not running" } ?? "") }
  }
  var keyboardText: String? { tracker.map { $0.listens ? "⚠ Listening to your keyboard" : "Keyboard: not listening right now" } }
  var sinceText: String { day.since.map { " since \(time(Date(timeIntervalSince1970: $0)))" } ?? "" }
  /// nil until there is a minute of it.
  var awayText: String? { day.away.flatMap { $0 >= 60 ? duration($0) : nil } }
  var todayText: String { "\(duration(day.active)) active · \(duration(day.idle)) idle\(awayText.map { " · \($0) away" } ?? "")\(sinceText)" }
  var inputText: String { "\(number(day.keys)) keys · \(number(day.clicks)) clicks" }

  /// The view for `stillhere status`.
  func card(color: Bool) -> String {
    let paint = Painter(on: color)
    let popup: String
    if let end = offUntil { popup = "🔕 off" + (end == .distantFuture ? "" : " until \(time(end))") }
    else { popup = "🔔 on, after \(clock(config.limit - Snapshot.warnBefore)) without input" }
    let dot = trackerRunning.map { $0 ? paint(.green, "● ") : paint(.amber, "○ ") } ?? ""
    let head = [trackerText.map { dot + $0 }, front.map { paint(.gray, "app in front: ") + clean($0, max: 40) }].compactMap { $0 }
    func row(_ label: String, _ value: String) -> String { "  " + paint(.gray, label.padding(toLength: 9, withPad: " ", startingAt: 0)) + value }
    return (["", "  " + head.joined(separator: "    "), ""] + (keyboardText.map { [row("Tracker", $0)] } ?? [])
      + [row("Today", dayBar.filter { !$0.text.isEmpty }.map { paint($0.style, $0.text) }.joined() + "  " + percent + " active"), row("", todayText), row("Input", inputText), row("Popup", popup), ""])
      .joined(separator: "\n")
  }
}
