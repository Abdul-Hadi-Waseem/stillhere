// Adds up today's time. Every second is exactly one of:
//   active  there was input within the idle limit
//   idle    the Mac was on and unlocked, but there was no input for longer than that
//   away    the screen was locked, or the Mac was asleep (lid closed) or shut down
// A sleeping Mac wakes itself for a few seconds every now and then. That is still away: it ends when someone unlocks the
// screen or touches something. Away only counts after the first activity of the day, so the night is not in it.
import Foundation

struct Meter {
  var day: Day
  private(set) var isAway = false
  private var wasLocked = false

  init(day: Day) { self.day = day }

  /// `awake` and `asleep`: seconds since the last call. `idle`: seconds since the last input.
  mutating func add(awake: Double, asleep: Double, idle: Double, locked: Bool, limit: Int) {
    if day.date != Day.today() { day = Day() }
    let wasAway = isAway
    if locked { isAway = true }
    else if wasLocked { isAway = false }   // someone unlocked it
    else if asleep > 1 { isAway = true }
    else if idle < 2 { isAway = false }
    wasLocked = locked

    if isAway || wasAway { addAway(asleep + awake) }
    else if idle >= Double(limit) { day.idle += awake }
    else { day.active += awake }
  }

  /// At the start of the app: since the last save the Mac was shut down, or you were logged out. "Quit until next login" clears
  /// `seen`, so that time is not counted.
  mutating func addShutdown(now: Double, boot: Double) {
    if let seen = day.seen, now > seen { addAway(now - seen) }
    day.seen = now
  }

  /// Today's totals every 5 minutes, so that counting can start again from an earlier time.
  mutating func mark(now: Double) {
    if let last = day.marks?.last?.first, now - last < 300 { return }
    day.marks = (day.marks ?? []) + [totals(at: now)]
  }
  private func totals(at time: Double) -> [Double] {
    [time, day.active, day.idle, day.away ?? 0, Double(day.keys), Double(day.clicks)].map { $0.rounded() }
  }

  /// Counts today as if it began at `start`, for when your tracker started later than Stillhere. What came before is taken
  /// off. Between two marks it is shared out evenly.
  mutating func start(from start: Double, now: Double) {
    let marks = (day.marks ?? []) + [totals(at: now)], start = min(start, now)
    var base = [Double](repeating: 0, count: 6)   // nothing was counted before the first mark
    if let next = marks.firstIndex(where: { $0[0] > start }), next > 0 {
      let (a, b) = (marks[next - 1], marks[next]), share = (start - a[0]) / (b[0] - a[0])
      base = zip(a, b).map { $0 + ($1 - $0) * share }
    } else if marks.last![0] <= start {
      base = marks.last!
    }
    let minus = { (value: Double, i: Int) in max(0, value - base[i]) }
    day.active = minus(day.active, 1)
    day.idle = minus(day.idle, 2)
    day.away = minus(day.away ?? 0, 3)
    day.keys = Int(minus(Double(day.keys), 4))
    day.clicks = Int(minus(Double(day.clicks), 5))
    day.marks = [[start, 0, 0, 0, 0, 0]] + marks.dropLast().filter { $0[0] > start }.map { m in m.indices.map { $0 == 0 ? m[0] : minus(m[$0], $0) } }
    day.since = start
  }

  private mutating func addAway(_ seconds: Double) {
    if day.active > 0 { day.away = (day.away ?? 0) + seconds }
  }
}

/// Seconds since the Mac started, with and without the time it was asleep. Changing the clock does not affect them.
struct Uptime {
  let total = Double(clock_gettime_nsec_np(CLOCK_MONOTONIC_RAW)) / 1e9
  let awake = Double(clock_gettime_nsec_np(CLOCK_UPTIME_RAW)) / 1e9
  static func bootTime() -> Double {
    var time = timeval(), size = MemoryLayout<timeval>.size
    return sysctlbyname("kern.boottime", &time, &size, nil, 0) == 0 ? Double(time.tv_sec) : 0
  }
}
