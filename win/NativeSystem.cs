// What Windows tells any program without asking for a permission: seconds since the last input, the app in front, whether
// the screen is locked, and which programs are running.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Text;

namespace StillHere
{
  static class NativeSystem
  {
    public static double IdleSeconds()
    {
      string fake = Environment.GetEnvironmentVariable("STILLHERE_FAKE_IDLE");   // for tests
      if (fake != null)
      {
        double value;
        return double.TryParse(fake, NumberStyles.Float, CultureInfo.InvariantCulture, out value) ? value : 0;
      }
      LASTINPUTINFO info = new LASTINPUTINFO { cbSize = (uint)Marshal.SizeOf(typeof(LASTINPUTINFO)) };
      if (!GetLastInputInfo(ref info)) return 0;
      return unchecked((uint)Environment.TickCount - info.dwTime) / 1e3;   // both wrap after 49 days
    }

    /// The last app in front that was not Stillhere itself: a click in the status line or the tray brings Stillhere to the front.
    public static IntPtr LastFrontWindow { get; private set; }
    static string lastFront;
    static readonly Dictionary<string, string> names = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);

    public static string FrontApp()
    {
      string fake = Environment.GetEnvironmentVariable("STILLHERE_FAKE_APP");   // for tests
      if (fake != null) return fake;
      IntPtr window = GetForegroundWindow();
      uint pid = ProcessOf(window);
      if (pid != 0 && pid != (uint)Process.GetCurrentProcess().Id)
      {
        string path = PathOf(pid);
        if (path != null && path.EndsWith("\\ApplicationFrameHost.exe", StringComparison.OrdinalIgnoreCase)) path = StoreAppPath(window, pid) ?? path;
        string name = path == null ? null : NameOf(path);
        if (name != null) { lastFront = name; LastFrontWindow = window; }
      }
      return lastFront;
    }

    /// Store apps run inside a frame window that belongs to ApplicationFrameHost; the app itself is a child window.
    static string StoreAppPath(IntPtr frame, uint framePid)
    {
      string found = null;
      EnumChildWindows(frame, (child, _) =>
      {
        uint pid = ProcessOf(child);
        if (pid != 0 && pid != framePid) { found = PathOf(pid); return false; }
        return true;
      }, IntPtr.Zero);
      return found;
    }

    static string NameOf(string path)
    {
      string name;
      if (names.TryGetValue(path, out name)) return name;
      try { name = FileVersionInfo.GetVersionInfo(path).FileDescription; } catch { }
      if (string.IsNullOrWhiteSpace(name)) name = System.IO.Path.GetFileNameWithoutExtension(path);
      names[path] = name.Trim();
      return names[path];
    }

    static uint ProcessOf(IntPtr window)
    {
      uint pid = 0;
      if (window != IntPtr.Zero) GetWindowThreadProcessId(window, out pid);
      return pid;
    }

    public static string PathOf(uint pid)
    {
      IntPtr process = OpenProcess(0x1000, false, pid);   // PROCESS_QUERY_LIMITED_INFORMATION, which works for most elevated programs too
      if (process == IntPtr.Zero) return null;
      try
      {
        StringBuilder path = new StringBuilder(1024);
        int size = path.Capacity;
        return QueryFullProcessImageName(process, 0, path, ref size) ? path.ToString(0, size) : null;
      }
      finally { CloseHandle(process); }
    }

    /// Asks Windows for the lock state of this session. When it can't tell, it says unlocked, so the popup is never lost by mistake.
    public static bool Locked()
    {
      IntPtr buffer;
      int bytes;
      if (!WTSQuerySessionInformation(IntPtr.Zero, -1, 25, out buffer, out bytes)) return false;   // WTS_CURRENT_SESSION, WTSSessionInfoEx
      try
      {
        if (bytes < 20 || Marshal.ReadInt32(buffer, 0) != 1) return false;   // Level 1
        int flags = Marshal.ReadInt32(buffer, 16);
        bool win7 = Environment.OSVersion.Version < new Version(6, 2);   // Windows 7 swapped the two values
        return flags == (win7 ? 1 : 0);   // WTS_SESSIONSTATE_LOCK
      }
      finally { WTSFreeMemory(buffer); }
    }

    /// Windows has no list of programs that read the keyboard, so this is only ever true in tests.
    public static bool ListensToKeyboard(string app)
    {
      return Environment.GetEnvironmentVariable("STILLHERE_FAKE_LISTENING") == "1";
    }

    /// True when any program inside the app's folder is running, also for other users and background services.
    public static bool Running(string app)
    {
      string prefix = app.TrimEnd('\\', '/') + "\\";
      List<string> hidden = new List<string>();
      foreach (Process process in Process.GetProcesses())
      {
        try
        {
          string path = process.Id == 0 ? null : PathOf((uint)process.Id);
          if (path != null && path.StartsWith(prefix, StringComparison.OrdinalIgnoreCase)) return true;
          if (path == null) hidden.Add(process.ProcessName);
        }
        catch { }
        finally { process.Dispose(); }
      }
      if (hidden.Count == 0) return false;
      HashSet<string> programs = ProgramsIn(app);
      return hidden.Exists(programs.Contains);
    }

    static readonly Dictionary<string, KeyValuePair<DateTime, HashSet<string>>> programsIn = new Dictionary<string, KeyValuePair<DateTime, HashSet<string>>>(StringComparer.OrdinalIgnoreCase);

    static HashSet<string> ProgramsIn(string app)
    {
      KeyValuePair<DateTime, HashSet<string>> cached;
      if (programsIn.TryGetValue(app, out cached) && DateTime.UtcNow - cached.Key < TimeSpan.FromMinutes(5)) return cached.Value;
      HashSet<string> found = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
      Stack<string> folders = new Stack<string>();
      folders.Push(app);
      int files = 0;
      while (folders.Count > 0 && files < 500)
      {
        string folder = folders.Pop();
        try
        {
          foreach (string file in System.IO.Directory.EnumerateFiles(folder, "*.exe"))
          {
            found.Add(System.IO.Path.GetFileNameWithoutExtension(file));
            if (++files >= 500) break;
          }
          foreach (string child in System.IO.Directory.EnumerateDirectories(folder)) folders.Push(child);
        }
        catch { }
      }
      programsIn[app] = new KeyValuePair<DateTime, HashSet<string>>(DateTime.UtcNow, found);
      return found;
    }

    const int LogonTimeOffset = 200;

    public static double? LogonTime()
    {
      IntPtr buffer;
      int bytes;
      if (!WTSQuerySessionInformation(IntPtr.Zero, -1, 24, out buffer, out bytes)) return null;
      try
      {
        if (bytes < 208) return null;
        long logon = Marshal.ReadInt64(buffer, LogonTimeOffset);
        if (logon <= 0) return null;
        return (logon - 116444736000000000L) / 1e7;
      }
      finally { WTSFreeMemory(buffer); }
    }

    [StructLayout(LayoutKind.Sequential)] struct LASTINPUTINFO { public uint cbSize; public uint dwTime; }
    delegate bool EnumWindowsProc(IntPtr window, IntPtr param);

    [DllImport("user32.dll")] static extern bool GetLastInputInfo(ref LASTINPUTINFO info);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint pid);
    [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr parent, EnumWindowsProc callback, IntPtr param);
    [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool QueryFullProcessImageName(IntPtr process, int flags, StringBuilder path, ref int size);
    [DllImport("wtsapi32.dll", CharSet = CharSet.Unicode)] static extern bool WTSQuerySessionInformation(IntPtr server, int session, int infoClass, out IntPtr buffer, out int bytes);
    [DllImport("wtsapi32.dll")] static extern void WTSFreeMemory(IntPtr memory);
  }
}
