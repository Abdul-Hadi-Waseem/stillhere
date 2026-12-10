// StillHere.exe                                   the background app
// StillHere.exe line [--width N] [--color] [--link]   one line of text
// StillHere.exe status [--color]                  the view for `stillhere status`
// StillHere.exe should-ask                        yes or no, for tests
// StillHere.exe replay                            for tests: reads "awake asleep idle locked" per line, prints the totals
// StillHere.exe running                           yes when the background app runs for this folder
// StillHere.exe quit                              stops the background app, waits up to 5 s
// StillHere.exe open <url>                        what stillhere://toggle and stillhere://menu run
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading;

namespace StillHere
{
  static class Program
  {
    static Mutex instance;   // held while the app runs; a static field, so it is never collected

    /// One app per data folder, so tests with their own folder never meet the real one.
    public static readonly string Name = "Local\\stillhere-" + Hash(Store.Dir.TrimEnd('\\', '/').ToLowerInvariant());
    public static string QuitEvent { get { return Name + "-quit"; } }
    public static string MenuEvent { get { return Name + "-menu"; } }

    [STAThread]
    static int Main(string[] args)
    {
      SetErrorMode(0x0001 | 0x0002);
      AppDomain.CurrentDomain.UnhandledException += (s, e) => { Store.Log("unhandled: " + e.ExceptionObject); Environment.Exit(1); };
      try { return Run(args.ToList()); }
      catch (Exception e) { Store.Log((args.Length > 0 ? args[0] : "app") + ": " + e); return 1; }
    }

    static int Run(List<string> arguments)
    {
      bool color = arguments.Contains("--color");
      switch (arguments.Count > 0 ? arguments[0] : "")
      {
        case "line":
          int width = 200;
          int at = arguments.IndexOf("--width");
          if (at >= 0 && at + 1 < arguments.Count && !int.TryParse(arguments[at + 1], NumberStyles.Integer, CultureInfo.InvariantCulture, out width)) width = 200;
          Print(Snapshot.Now().Line(width, color, arguments.Contains("--link")));
          return 0;
        case "status": Print(Snapshot.Now().Card(color)); return 0;
        case "should-ask": Print(Snapshot.Now().ShouldAsk ? "yes" : "no"); return 0;
        case "replay": Replay(); return 0;
        case "running": Print(Running() ? "yes" : "no"); return 0;
        case "quit": Quit(); return 0;
        case "open": Open(arguments.Count > 1 ? arguments[1] : ""); return 0;
        default:
          instance = new Mutex(false, Name);
          try
          {
            if (!instance.WaitOne(0)) return 0;   // already running
          }
          catch (AbandonedMutexException) { }   // the last one crashed
          // made before anything else, so `quit` works as soon as `running` says yes
          App.Run(new EventWaitHandle(false, EventResetMode.AutoReset, QuitEvent), new EventWaitHandle(false, EventResetMode.AutoReset, MenuEvent));
          instance.ReleaseMutex();
          return 0;
      }
    }

    static void Replay()
    {
      Meter meter = new Meter(Store.Day());
      int limit = Store.Config().Limit;
      using (StreamReader input = new StreamReader(Console.OpenStandardInput(), new UTF8Encoding(false)))
      {
        string line;
        while ((line = input.ReadLine()) != null)
        {
          List<double> n = new List<double>();
          foreach (string word in line.Split(new[] { ' ' }, StringSplitOptions.RemoveEmptyEntries))
          {
            double value;
            if (double.TryParse(word, NumberStyles.Float, CultureInfo.InvariantCulture, out value)) n.Add(value);
          }
          if (n.Count == 2) meter.AddShutdown(n[0], n[1]);
          if (n.Count == 4) meter.Add(n[0], n[1], n[2], n[3] == 1, limit);
        }
      }
      Day day = meter.Day;
      Print(string.Format(CultureInfo.InvariantCulture, "active {0} idle {1} away {2} {3}",
        (long)day.Active, (long)day.Idle, (long)(day.Away ?? 0), meter.IsAway ? "away" : "here"));
    }

    static bool Running()
    {
      Mutex mutex;
      if (!Mutex.TryOpenExisting(Name, out mutex)) return false;
      mutex.Dispose();
      return true;
    }

    static void Quit()
    {
      bool sent = false;
      for (int i = 0; i < 50 && Running(); i++)
      {
        EventWaitHandle quit;
        if (!sent && EventWaitHandle.TryOpenExisting(QuitEvent, out quit)) using (quit) sent = quit.Set();
        Thread.Sleep(100);
      }
    }

    /// Clicks in the Claude Code status line: the bell opens stillhere://toggle, the rest stillhere://menu.
    static void Open(string url)
    {
      string host = url;
      Uri uri;
      if (Uri.TryCreate(url, UriKind.Absolute, out uri)) host = uri.Host;
      switch (host.ToLowerInvariant())
      {
        case "toggle":
          if (Store.OffUntil() == null) Store.TurnOff(null); else Store.TurnOn();
          if (!Running()) StartApp();
          break;
        case "menu":
          AllowSetForegroundWindow(-1);   // this process came from a click, so it may hand the front to the app's menu
          EventWaitHandle menu = null;
          if (!EventWaitHandle.TryOpenExisting(MenuEvent, out menu) && StartApp())
            for (int i = 0; i < 30 && !EventWaitHandle.TryOpenExisting(MenuEvent, out menu); i++) Thread.Sleep(100);
          if (menu != null) using (menu) menu.Set();
          break;
      }
    }

    static bool StartApp()
    {
      try
      {
        Process.Start(new ProcessStartInfo(Process.GetCurrentProcess().MainModule.FileName) { UseShellExecute = true });
        return true;
      }
      catch (Exception e) { Store.Log("start: " + e); return false; }
    }

    static string Hash(string text)
    {
      using (SHA1 sha = SHA1.Create())
      {
        byte[] bytes = sha.ComputeHash(Encoding.UTF8.GetBytes(text));
        return string.Concat(bytes.Select(b => b.ToString("x2", CultureInfo.InvariantCulture))).Substring(0, 12);
      }
    }

    /// A windows program has no console of its own: it borrows the caller's, or writes to the pipe it was given.
    static void Print(string text)
    {
      text += "\n";
      AttachConsole(-1);
      IntPtr handle = GetStdHandle(-11);
      uint written, mode;
      if (handle != IntPtr.Zero && handle != new IntPtr(-1) && GetFileType(handle) == 2 && GetConsoleMode(handle, out mode))
      {
        SetConsoleMode(handle, mode | 0x4);   // ENABLE_VIRTUAL_TERMINAL_PROCESSING, for the colours; put back after
        bool done = WriteConsoleW(handle, text, (uint)text.Length, out written, IntPtr.Zero);   // UTF-16 shows emoji without changing the code page
        SetConsoleMode(handle, mode);
        if (done) return;
      }
      try
      {
        using (Stream stdout = Console.OpenStandardOutput())
        {
          byte[] bytes = new UTF8Encoding(false).GetBytes(text);
          stdout.Write(bytes, 0, bytes.Length);
        }
      }
      catch { }
    }

    [DllImport("kernel32.dll")] static extern bool AttachConsole(int pid);
    [DllImport("kernel32.dll")] static extern IntPtr GetStdHandle(int which);
    [DllImport("kernel32.dll")] static extern int GetFileType(IntPtr handle);
    [DllImport("kernel32.dll")] static extern bool GetConsoleMode(IntPtr console, out uint mode);
    [DllImport("kernel32.dll")] static extern bool SetConsoleMode(IntPtr console, uint mode);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool WriteConsoleW(IntPtr console, string text, uint length, out uint written, IntPtr reserved);
    [DllImport("user32.dll")] static extern bool AllowSetForegroundWindow(int pid);
    [DllImport("kernel32.dll")] static extern uint SetErrorMode(uint mode);
  }
}
