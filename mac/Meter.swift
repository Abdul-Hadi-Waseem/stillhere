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

  /// At the start of the app: the Mac was shut down since the last save. If only the app was stopped, nobody knows what happened.
  mutating func addShutdown(now: Double, boot: Double) {
    if let seen = day.seen, boot > seen, now > seen { addAway(now - seen) }
    day.seen = now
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
