// What is saved in %USERPROFILE%\.stillhere: the answers from setup, today's totals, and whether the popup is off.
// Only totals are kept. No app names, no history, nothing about what was typed.
using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;

namespace StillHere
{
  sealed class Tracker
  {
    public string Name = "";
    public string App;   // its folder, when it could be found
  }

  sealed class Config
  {
    public int Limit = 120;            // seconds without input until you count as idle
    public string Sound = "speakers";  // speakers, normal or off
    public Tracker Tracker;
    public Dictionary<string, object> Raw = new Dictionary<string, object>();   // keeps keys this app does not use when the menu saves
  }

  sealed class Day
  {
    public string Date = Today();
    public double Active, Idle;   // seconds
    public long Keys, Clicks;
    public double? Away;    // seconds; missing in files from before 1.4.1
    public double? Seen;    // the last save (seconds since 1970), to find out how long the PC was shut down
    public double? Since;   // when counting began, on the first day only (seconds since 1970)

    public static string Today() { return DateTime.Now.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture); }
  }

  static class Store
  {
    public static readonly string Dir = FindDir();
    public static readonly string ConfigFile = Path.Combine(Dir, "config.json");
    public static readonly string DayFile = Path.Combine(Dir, "today.json");
    public static readonly string OffFile = Path.Combine(Dir, "off");   // holds the time it ends (seconds since 1970), 0 = no end

    static string FindDir()
    {
      string dir = Environment.GetEnvironmentVariable("STILLHERE_DIR");
      if (string.IsNullOrEmpty(dir)) dir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".stillhere");
      return Path.GetFullPath(dir);
    }

    public static double Now() { return (DateTime.UtcNow - new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc)).TotalSeconds; }

    public static void Log(string message)
    {
      try
      {
        string file = Path.Combine(Dir, "error.log");
        if (!Directory.Exists(Dir)) return;
        FileInfo info = new FileInfo(file);
        if (info.Exists && info.Length > 64 * 1024) File.Delete(file);
        string line = DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss", CultureInfo.InvariantCulture) + " " + message.Replace("\r", "").Replace("\n", " | ");
        if (line.Length > 2000) line = line.Substring(0, 2000);
        File.AppendAllText(file, line + "\n", new UTF8Encoding(false));
      }
      catch { }
    }

    static string ReadText(string file)
    {
      using (FileStream stream = new FileStream(file, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))
      using (StreamReader reader = new StreamReader(stream, Encoding.UTF8))
        return reader.ReadToEnd();
    }

    static Dictionary<string, object> Read(string file)
    {
      try { return new JavaScriptSerializer().DeserializeObject(ReadText(file)) as Dictionary<string, object>; }
      catch { return null; }
    }

    static bool Retry(Func<bool> action)
    {
      for (int i = 0; i < 5; i++)
      {
        try { if (action()) return true; } catch { }
        if (i < 4) Thread.Sleep(20);
      }
      return false;
    }

    static void Replace(string temp, string file)
    {
      if (!Retry(() => MoveFileEx(temp, file, 1 | 8))) try { File.Delete(temp); } catch { }   // MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH
    }

    static void Write(Dictionary<string, object> value, string file)
    {
      try
      {
        string temp = file + ".tmp";
        File.WriteAllText(temp, new JavaScriptSerializer().Serialize(value), new UTF8Encoding(false));
        Replace(temp, file);
      }
      catch { }
    }

    static double? Number(Dictionary<string, object> d, string key)
    {
      object v;
      if (!d.TryGetValue(key, out v) || v == null) return null;
      try { return Convert.ToDouble(v, CultureInfo.InvariantCulture); } catch { return null; }
    }

    static string Text(Dictionary<string, object> d, string key)
    {
      object v;
      return d.TryGetValue(key, out v) ? v as string : null;
    }

    public static Config Config()
    {
      Config config;
      return TryConfig(out config) ? config : new Config();
    }

    public static bool TryConfig(out Config config)
    {
      config = new Config();
      if (!File.Exists(ConfigFile)) return true;
      Dictionary<string, object> raw = Read(ConfigFile);
      if (raw == null) return false;
      config.Raw = raw;
      double? limit = Number(raw, "limit");
      if (limit.HasValue) config.Limit = (int)limit.Value;
      string sound = Text(raw, "sound");
      if (sound != null) config.Sound = sound;
      object t;
      Dictionary<string, object> tracker = raw.TryGetValue("tracker", out t) ? t as Dictionary<string, object> : null;
      if (tracker != null && Text(tracker, "name") != null)
        config.Tracker = new Tracker { Name = Text(tracker, "name"), App = Text(tracker, "app") };
      return true;
    }

    public static void Write(Config config)
    {
      config.Raw["limit"] = config.Limit;
      config.Raw["sound"] = config.Sound;
      Write(config.Raw, ConfigFile);
    }

    public static Day Day()
    {
      Dictionary<string, object> raw = Read(DayFile);
      if (raw == null) return new Day { Since = Now() };
      if (Text(raw, "date") != StillHere.Day.Today()) return new Day();
      return new Day
      {
        Active = Number(raw, "active") ?? 0, Idle = Number(raw, "idle") ?? 0,
        Keys = (long)(Number(raw, "keys") ?? 0), Clicks = (long)(Number(raw, "clicks") ?? 0),
        Away = Number(raw, "away"), Seen = Number(raw, "seen"), Since = Number(raw, "since"),
      };
    }

    public static void Write(Day day)
    {
      Dictionary<string, object> d = new Dictionary<string, object>();
      d["date"] = day.Date;
      d["active"] = day.Active;
      d["idle"] = day.Idle;
      d["keys"] = day.Keys;
      d["clicks"] = day.Clicks;
      if (day.Away.HasValue) d["away"] = day.Away.Value;
      if (day.Seen.HasValue) d["seen"] = day.Seen.Value;
      if (day.Since.HasValue) d["since"] = day.Since.Value;
      Write(d, DayFile);
    }

    /// null = popup on, PositiveInfinity = off until turned on, otherwise when it ends (seconds since 1970).
    public static double? OffUntil()
    {
      string text;
      try { text = ReadText(OffFile); } catch { return null; }
      double end;
      if (!double.TryParse(text.Trim(), NumberStyles.Float, CultureInfo.InvariantCulture, out end)) end = 0;
      if (end == 0) return double.PositiveInfinity;
      return end > Now() ? (double?)end : null;
    }

    public static void TurnOff(double? end)
    {
      try
      {
        string temp = OffFile + ".tmp";
        File.WriteAllText(temp, ((long)(end ?? 0)).ToString(CultureInfo.InvariantCulture), new UTF8Encoding(false));
        Replace(temp, OffFile);
      }
      catch { }
    }

    public static void TurnOn() { Retry(() => { File.Delete(OffFile); return true; }); }

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern bool MoveFileEx(string from, string to, int flags);
  }
}
