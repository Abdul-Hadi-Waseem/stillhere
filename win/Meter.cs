// Adds up today's time. Every second is exactly one of:
//   active  there was input within the idle limit
//   idle    the PC was on and unlocked, but there was no input for longer than that
//   away    the screen was locked, or the PC was asleep (lid closed) or shut down
// A sleeping PC wakes itself for a few seconds every now and then. That is still away: it ends when someone unlocks the
// screen or touches something. Away only counts after the first activity of the day, so the night is not in it.
using System;
using System.Runtime.InteropServices;

namespace StillHere
{
  sealed class Meter
  {
    public Day Day;
    public bool IsAway { get; private set; }
    bool wasLocked;

    public Meter(Day day) { Day = day; }

    /// `awake` and `asleep`: seconds since the last call. `idle`: seconds since the last input.
    public void Add(double awake, double asleep, double idle, bool locked, int limit)
    {
      if (Day.Date != Day.Today()) Day = new Day();
      bool wasAway = IsAway;
      if (locked) IsAway = true;
      else if (wasLocked) IsAway = false;   // someone unlocked it
      else if (asleep > 1) IsAway = true;
      else if (idle < 2) IsAway = false;
      wasLocked = locked;

      if (IsAway || wasAway) AddAway(asleep + awake);
      else if (idle >= limit) Day.Idle += awake;
      else Day.Active += awake;
    }

    /// At the start of the app: the PC was shut down since the last save. If only the app was stopped, nobody knows what happened.
    public void AddShutdown(double now, double boot)
    {
      if (Day.Seen.HasValue && boot > Day.Seen.Value && now > Day.Seen.Value) AddAway(now - Day.Seen.Value);
      Day.Seen = now;
    }

    void AddAway(double seconds)
    {
      if (Day.Active > 0) Day.Away = (Day.Away ?? 0) + seconds;
    }
  }

  /// Seconds since Windows started, with and without the time it was asleep. Changing the clock does not affect them.
  struct Uptime
  {
    public double Total, Awake;

    public static Uptime Now()
    {
      ulong unbiased;
      QueryUnbiasedInterruptTime(out unbiased);
      return new Uptime { Total = GetTickCount64() / 1e3, Awake = unbiased / 1e7 };
    }

    /// With Fast Startup, "Shut down" hibernates the kernel, so this is the last real restart.
    public static double BootTime() { return Store.Now() - GetTickCount64() / 1e3; }

    [DllImport("kernel32.dll")] static extern ulong GetTickCount64();
    [DllImport("kernel32.dll")] static extern bool QueryUnbiasedInterruptTime(out ulong time);
  }
}
