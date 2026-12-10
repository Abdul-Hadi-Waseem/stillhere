// The situation right now, and how it is written in the Claude Code status line, the terminal and the tray.
using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Text;

namespace StillHere
{
  enum PhaseKind { Active, Soon, Urgent, Idle, TrackerStopped }

  struct Phase
  {
    public PhaseKind Kind;
    public int Left;   // seconds, for Soon and Urgent
    public Phase(PhaseKind kind, int left) { Kind = kind; Left = left; }
  }

  sealed class TrackerState
  {
    public bool Running, Listens;
    public TrackerState(string app)
    {
      Running = NativeSystem.Running(app);
      Listens = Running && NativeSystem.ListensToKeyboard(app);
    }
  }

  sealed class Snapshot
  {
    public Config Config;
    public Day Day;
    public double? OffUntil;
    public double Idle;
    public bool Locked;
    public string Front;
    public TrackerState Tracker;   // null: no tracker chosen, or its folder could not be found

    public const int WarnBefore = 25;

    public bool? TrackerRunning { get { return Tracker == null ? (bool?)null : Tracker.Running; } }

    public static Snapshot Now()
    {
      Config config = Store.Config();
      return Now(config, Store.Day(), config.Tracker != null && config.Tracker.App != null ? new TrackerState(config.Tracker.App) : null);
    }

    public static Snapshot Now(Config config, Day day, TrackerState tracker)
    {
      return new Snapshot
      {
        Config = config, Day = day, OffUntil = Store.OffUntil(), Idle = NativeSystem.IdleSeconds(),
        Locked = NativeSystem.Locked(), Front = NativeSystem.FrontApp(), Tracker = tracker,
      };
    }

    public Phase Phase
    {
      get
      {
        if (TrackerRunning == false) return new Phase(PhaseKind.TrackerStopped, 0);
        int left = Config.Limit - (int)Idle;
        if (left <= 0) return new Phase(PhaseKind.Idle, 0);
        if (left <= WarnBefore) return new Phase(PhaseKind.Urgent, left);
        return new Phase(left <= Math.Min(Config.Limit * 3 / 4, 120) ? PhaseKind.Soon : PhaseKind.Active, left);
      }
    }

    public bool ShouldAsk { get { return Phase.Kind == PhaseKind.Urgent && OffUntil == null && !Locked; } }

    /// Rounded, but 100% only when there was no idle time at all.
    public string Percent { get { return (Share >= 1 ? 100 : Math.Min(99, Formats.Round(Share * 100))).ToString(CultureInfo.InvariantCulture) + "%"; } }
    public double Share { get { return Day.Active + Day.Idle > 0 ? Day.Active / (Day.Active + Day.Idle) : 1; } }

    sealed class Part
    {
      public string Text;
      public Style Style;
      public Part(string text, Style style) { Text = text; Style = style; }
    }

    static List<Part> P(params Part[] parts) { return new List<Part>(parts); }

    List<Part> Bar(double share, Style full, Style rest)
    {
      // a little idle time must stay visible, and so must a little active time
      int filled = share >= 1 ? 10 : share <= 0 ? 0 : Math.Min(9, Math.Max(1, Formats.Round(share * 10)));
      return P(new Part(new string('▰', filled), full), new Part(new string('▱', 10 - filled), rest));
    }
    List<Part> DayBar { get { return Bar(Share, Style.Green, Style.Amber); } }

    List<Part> TrackerPart(string name)
    {
      if (Tracker == null) return P(new Part(name, Style.Gray));   // its folder was not found, so on or off is unknown
      if (!Tracker.Running) return P(new Part("○ " + name + " off", Style.Amber));
      List<Part> parts = P(new Part("● ", Style.Green), new Part(name + " on", Style.Gray));
      if (Tracker.Listens) parts.Add(new Part(" ⚠ listens to your keyboard", Style.Amber));
      return parts;
    }

    List<Part> Warning(bool withBar)
    {
      Phase phase = Phase;
      Style style;
      switch (phase.Kind)
      {
        case PhaseKind.Soon: style = Style.Amber; break;
        case PhaseKind.Urgent: style = Style.Red; break;
        case PhaseKind.Idle: return P(new Part("💤 idle now", Style.Red));
        default: return null;
      }
      List<Part> parts = P(new Part("⏳ idle in " + Formats.Clock(phase.Left), style));
      if (withBar)
      {
        parts.Add(new Part(" ", Style.Plain));
        parts.AddRange(Bar((double)phase.Left / Config.Limit, style, Style.Faint));
      }
      return parts;
    }

    List<Part> Today(bool withBar)
    {
      if (Day.Active + Day.Idle < 60 && Day.Since.HasValue) return P(new Part("counting" + SinceText, Style.Gray));
      List<Part> parts = new List<Part>();
      if (withBar) { parts.AddRange(DayBar); parts.Add(new Part(" ", Style.Plain)); }
      parts.Add(new Part(Percent + " active", Style.Green));
      parts.Add(new Part(" (" + Formats.Duration(Day.Active) + "), ", Style.Gray));
      parts.Add(new Part(Formats.Duration(Day.Idle) + " idle", Day.Idle >= 60 ? Style.Amber : Style.Gray));
      if (AwayText != null) { parts.Add(new Part(", ", Style.Gray)); parts.Add(new Part(AwayText + " away", Style.Red)); }
      return parts;
    }

    /// One line. Calm while all is well, amber then red when idle is near. Drops the least important parts to fit `width`.
    /// With `link`, the bell and "menu" can be clicked.
    public string Line(int width, bool color, bool link)
    {
      Painter paint = new Painter(color);
      string name = Config.Tracker == null ? null : Formats.Clean(Config.Tracker.Name);
      List<Part> named = name == null ? null : TrackerPart(name);
      List<Part> unnamed = name == null ? null : TrackerPart(Formats.Columns(name) > 7 ? "tracker" : name);
      List<Part> app = Front == null ? null : P(new Part(Formats.Clean(Front), Style.Plain));
      List<Part> labelledApp = Front == null ? null : P(new Part("app in front: ", Style.Gray), new Part(Formats.Clean(Front), Style.Plain));
      List<Part> activeOnly = P(new Part(Percent + " active", Style.Green));
      List<Part> bell = P(OffUntil == null ? new Part("🔔 popup on", Style.Gray) : new Part("🔕 popup off", Style.Amber));
      List<Part> menu = link ? P(new Part("☰ menu", Style.Gray)) : null;
      bool near = Warning(false) != null;
      List<Part> brand = P(new Part("StillHere", Style.Brand));
      List<Part>[][] versions =
      {
        new[] { brand, named, labelledApp, Warning(true), Today(!near), bell, menu },
        new[] { brand, named, app, Warning(true), Today(!near), bell, menu },
        new[] { brand, unnamed, app, Warning(true), Today(!near), bell, menu },
        new[] { brand, unnamed, app, Warning(true), near ? null : Today(false), bell, menu },
        new[] { brand, unnamed, app, Warning(false), near ? null : activeOnly, bell, menu },
        new[] { brand, unnamed, Warning(false), near ? null : activeOnly, bell, menu },
        new[] { brand, Warning(false) ?? activeOnly, bell, menu },
        new[] { brand, Warning(false) ?? activeOnly, bell },
        new[] { Warning(false) ?? activeOnly, bell },
      };
      List<List<Part>>[] fitting = versions.Select(v => v.Where(g => g != null).ToList()).ToArray();
      List<List<Part>> groups = fitting.FirstOrDefault(g => Size(g) <= width) ?? fitting[fitting.Length - 1];
      return string.Join(paint.Paint(Style.Faint, " │ "), groups.Select(parts =>
      {
        string text = string.Concat(parts.Where(p => p.Text.Length > 0).Select(p => paint.Paint(p.Style, p.Text)));
        if (!link || parts.Count == 0) return text;
        string first = parts[0].Text;
        string target = first == bell[0].Text ? "toggle" : first == menu[0].Text ? "menu" : null;
        return target == null ? text : "\u001b]8;;stillhere://" + target + "\u0007" + text + "\u001b]8;;\u0007";
      }));
    }

    static int Size(List<List<Part>> groups)
    {
      return groups.Sum(g => g.Sum(p => Formats.Columns(p.Text))) + 3 * (groups.Count - 1);
    }

    public string TrackerText
    {
      get
      {
        if (Config.Tracker == null) return null;
        bool? running = TrackerRunning;
        return Formats.Clean(Config.Tracker.Name, 40) + (running == null ? "" : running.Value ? " is running" : " is not running");
      }
    }
    /// Windows does not list who reads the keyboard, so there is nothing to say unless a test fakes it.
    public string KeyboardText
    {
      get
      {
        if (Tracker == null || Environment.GetEnvironmentVariable("STILLHERE_FAKE_LISTENING") == null) return null;
        return Tracker.Listens ? "⚠ Listening to your keyboard" : "Keyboard: not listening right now";
      }
    }
    public string SinceText { get { return Day.Since.HasValue ? " since " + Formats.Time(Day.Since.Value) : ""; } }
    /// null until there is a minute of it.
    public string AwayText { get { return Day.Away.HasValue && Day.Away.Value >= 60 ? Formats.Duration(Day.Away.Value) : null; } }
    public string TodayText
    {
      get
      {
        return Formats.Duration(Day.Active) + " active · " + Formats.Duration(Day.Idle) + " idle"
          + (AwayText == null ? "" : " · " + AwayText + " away") + SinceText;
      }
    }
    public string InputText { get { return Formats.Number(Day.Keys) + " keys · " + Formats.Number(Day.Clicks) + " clicks"; } }

    /// The view for `stillhere status`.
    public string Card(bool color)
    {
      Painter paint = new Painter(color);
      string popup;
      if (OffUntil != null) popup = "🔕 off" + (double.IsPositiveInfinity(OffUntil.Value) ? "" : " until " + Formats.Time(OffUntil.Value));
      else popup = "🔔 on, after " + Formats.Clock(Config.Limit - WarnBefore) + " without input";
      bool? running = TrackerRunning;
      string dot = running == null ? "" : running.Value ? paint.Paint(Style.Green, "● ") : paint.Paint(Style.Amber, "○ ");
      List<string> head = new List<string>();
      if (TrackerText != null) head.Add(dot + TrackerText);
      if (Front != null) head.Add(paint.Paint(Style.Gray, "app in front: ") + Formats.Clean(Front, 40));
      Func<string, string, string> row = (label, value) => "  " + paint.Paint(Style.Gray, label.PadRight(9)) + value;
      List<string> lines = new List<string> { "", "  " + string.Join("    ", head), "" };
      if (KeyboardText != null) lines.Add(row("Tracker", KeyboardText));
      string bar = string.Concat(DayBar.Where(p => p.Text.Length > 0).Select(p => paint.Paint(p.Style, p.Text)));
      lines.Add(row("Today", bar + "  " + Percent + " active"));
      lines.Add(row("", TodayText));
      lines.Add(row("Input", InputText));
      lines.Add(row("Popup", popup));
      lines.Add("");
      return string.Join("\n", lines);
    }
  }

  enum Style { Plain, Brand, Gray, Faint, Green, Amber, Red }

  struct Painter
  {
    readonly bool on;
    public Painter(bool on) { this.on = on; }
    public string Paint(Style style, string text) { return on ? "\u001b[" + Code(style) + "m" + text + "\u001b[0m" : text; }
    static string Code(Style style)
    {
      switch (style)
      {
        case Style.Brand: return "1;38;5;79";
        case Style.Gray: return "38;5;245";
        case Style.Faint: return "38;5;240";
        case Style.Green: return "38;5;78";
        case Style.Amber: return "38;5;215";
        case Style.Red: return "1;38;5;203";
        default: return "39";
      }
    }
  }

  static class Formats
  {
    public static int Round(double x) { return (int)Math.Round(x, MidpointRounding.AwayFromZero); }

    public static string Clock(int seconds) { return (seconds / 60).ToString(CultureInfo.InvariantCulture) + ":" + (seconds % 60).ToString("00", CultureInfo.InvariantCulture); }

    public static string Duration(double seconds)
    {
      int minutes = (int)seconds / 60;
      return minutes >= 60
        ? (minutes / 60).ToString(CultureInfo.InvariantCulture) + "h" + (minutes % 60).ToString("00", CultureInfo.InvariantCulture) + "m"
        : minutes.ToString(CultureInfo.InvariantCulture) + "m";
    }

    public static string Number(long n) { return n.ToString("N0", CultureInfo.CurrentCulture); }

    public static DateTime Local(double seconds) { return new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc).AddSeconds(seconds).ToLocalTime(); }

    public static string Time(double seconds)
    {
      DateTime date = Local(seconds);
      return date.Date == DateTime.Today ? date.ToString("t", CultureInfo.CurrentCulture) : date.ToString("g", CultureInfo.CurrentCulture);
    }

    /// App names come from other programs, so control characters are removed before they reach a terminal.
    public static string Clean(string text, int max = 24)
    {
      StringBuilder safe = new StringBuilder();
      for (int i = 0; i < text.Length; i++)
      {
        UnicodeCategory category = CharUnicodeInfo.GetUnicodeCategory(text, i);
        bool pair = char.IsHighSurrogate(text[i]) && i + 1 < text.Length && char.IsLowSurrogate(text[i + 1]);
        if (category != UnicodeCategory.Control && category != UnicodeCategory.Format) safe.Append(text, i, pair ? 2 : 1);
        if (pair) i++;
      }
      StringInfo info = new StringInfo(safe.ToString());
      return info.LengthInTextElements > max ? info.SubstringByTextElements(0, max - 1) + "…" : info.String;
    }

    /// Columns in a terminal: emoji and East Asian characters take two.
    public static int Columns(string text)
    {
      int sum = 0;
      for (int i = 0; i < text.Length; i++)
      {
        int c = text[i];
        if (char.IsHighSurrogate(text[i]) && i + 1 < text.Length && char.IsLowSurrogate(text[i + 1])) c = char.ConvertToUtf32(text[i], text[++i]);
        bool wide = (c >= 0x1100 && c <= 0x115F) || (c >= 0x2E80 && c <= 0xA4CF) || (c >= 0xAC00 && c <= 0xD7A3)
          || (c >= 0xF900 && c <= 0xFAFF) || (c >= 0xFF00 && c <= 0xFF60) || c >= 0x1F300 || c == 0x23F3;
        sum += wide ? 2 : 1;
      }
      return sum;
    }
  }
}
