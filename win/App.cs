// The background app: started at login, ticks once a second, keeps today's totals, shows the popup and the tray icon.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

namespace StillHere
{
  sealed class App : ApplicationContext
  {
    Config config = new Config();
    DateTime configDate;
    readonly Meter meter = new Meter(Store.Day());
    Day day { get { return meter.Day; } }
    TrackerState tracker;
    Uptime lastUptime = Uptime.Now();
    long lastKeys, lastClicks;
    int ticks;
    bool ready = true;   // one popup per quiet stretch
    readonly NotifyIcon icon = new NotifyIcon();
    Icon drawn;
    string shown = "";
    readonly ContextMenuStrip menu = new ContextMenuStrip();
    CardItem card;   // while the menu is open
    IntPtr lastFront;
    Popup popup;
    readonly Chime chime = new Chime();
    readonly Control invoker = new Control();
    readonly System.Windows.Forms.Timer timer = new System.Windows.Forms.Timer { Interval = 1000 };

    public static void Run(EventWaitHandle quit, EventWaitHandle open)
    {
      Application.SetUnhandledExceptionMode(UnhandledExceptionMode.CatchException);
      Application.ThreadException += (s, e) => Store.Log("ui: " + e.Exception);
      SetProcessDPIAware();
      Application.EnableVisualStyles();
      Application.SetCompatibleTextRenderingDefault(false);
      Application.Run(new App(quit, open));
    }

    App(EventWaitHandle quit, EventWaitHandle open)
    {
      invoker.CreateControl();
      double boot = Uptime.BootTime();
      double? logon = NativeSystem.LogonTime();
      if (logon.HasValue && logon.Value > boot) boot = logon.Value;
      meter.AddShutdown(Store.Now(), boot);
      KeyCounter.Start();
      menu.Opening += (s, e) => { e.Cancel = false; Style(); Fill(); };
      menu.Closed += (s, e) => { card = null; GiveBackFront(); };
      icon.ContextMenuStrip = menu;
      icon.MouseDown += (s, e) => { if (e.Button == MouseButtons.Right) RememberFront(); };
      icon.MouseUp += (s, e) => { if (e.Button == MouseButtons.Left) ShowMenu(); };
      Tick();
      icon.Visible = true;
      timer.Tick += (s, e) => Tick();
      timer.Start();
      SystemEvents.SessionEnding += (s, e) => OnUI(() => { chime.Restore(); Save(); });
      WatchSignals(quit, open);
    }

    /// `StillHere.exe quit` and stillhere://menu, from other processes.
    void WatchSignals(EventWaitHandle quit, EventWaitHandle open)
    {
      Thread thread = new Thread(() =>
      {
        try
        {
          while (true)
          {
            if (WaitHandle.WaitAny(new WaitHandle[] { quit, open }) == 0) { OnUI(() => Exit(true)); return; }
            OnUI(ShowMenu);
          }
        }
        catch (Exception e) { Store.Log("signals: " + e); }
      }) { IsBackground = true, Name = "Signals" };
      thread.Start();
    }

    void OnUI(Action action)
    {
      if (invoker.InvokeRequired) invoker.BeginInvoke(action); else action();
    }

    void Save()
    {
      meter.Day.Seen = Store.Now();
      Store.Write(day);
    }

    /// `keepSeen` false: you may go on working without Stillhere, so this time is not "away".
    void Exit(bool keepSeen)
    {
      timer.Stop();
      chime.Restore();
      if (keepSeen) Save();
      else { meter.Day.Seen = null; Store.Write(day); }
      icon.Visible = false;
      icon.Dispose();
      TrayIcon.Destroy(drawn);
      if (popup != null) popup.Dispose();
      ExitThread();
    }

    Snapshot Current() { return Snapshot.Now(config, day, tracker); }

    void Tick()
    {
      try { Step(); }
      catch (Exception e) { Store.Log("tick: " + e); }
    }

    void Step()
    {
      if (ticks % 5 == 0)
      {
        ReloadConfig();
        tracker = config.Tracker != null && config.Tracker.App != null ? new TrackerState(config.Tracker.App) : null;
      }
      Snapshot now = Current();
      Count(now);
      KeyCounter.Watch(now.Idle);
      if (ticks % 10 == 0) Save();
      ticks++;

      if (now.Idle < 10) ready = true;
      bool ask = now.ShouldAsk && !meter.IsAway;   // never from a closed laptop
      Phase phase = now.Phase;
      if (ready && ask && phase.Kind == PhaseKind.Urgent)
      {
        ready = false;
        if (popup != null) popup.Dispose();
        popup = new Popup();   // new each time, so it follows a change between light and dark
        popup.ShowCountdown(phase.Left);
        chime.Play(config.Sound);
      }
      else if (popup != null && popup.Visible)
      {
        if (ask && now.Idle >= 2 && phase.Kind == PhaseKind.Urgent) popup.UpdateCountdown(phase.Left); else popup.CloseCountdown();
      }
      ShowTray(now);
      if (card != null) { card.Now = now; card.Invalidate(); }
    }

    void Count(Snapshot now)
    {
      Uptime uptime = Uptime.Now();
      double awake = Math.Max(0, uptime.Awake - lastUptime.Awake);
      double asleep = Math.Max(0, uptime.Total - lastUptime.Total - awake);
      lastUptime = uptime;
      meter.Add(awake, asleep, now.Idle, now.Locked, config.Limit);
      long keys = KeyCounter.Keys, clicks = KeyCounter.Clicks;
      meter.Day.Keys += Math.Max(0, keys - lastKeys);
      meter.Day.Clicks += Math.Max(0, clicks - lastClicks);
      lastKeys = keys;
      lastClicks = clicks;
    }

    void ReloadConfig()
    {
      DateTime date = File.GetLastWriteTimeUtc(Store.ConfigFile);
      if (date == configDate && ticks != 0) return;
      Config next;
      if (Store.TryConfig(out next)) { configDate = date; config = next; }
    }

    // tray icon

    /// Windows shows no text next to a tray icon, so the countdown is in the ring and the tooltip.
    void ShowTray(Snapshot now)
    {
      double share = now.Share;
      Color? color = null;
      string text = null;
      Phase phase = now.Phase;
      switch (phase.Kind)
      {
        case PhaseKind.Soon: share = (double)phase.Left / config.Limit; color = Palette.Soon; text = "idle in " + Formats.Clock(phase.Left); break;
        case PhaseKind.Urgent: share = (double)phase.Left / config.Limit; color = Palette.Urgent; text = "idle in " + Formats.Clock(phase.Left); break;
        case PhaseKind.Idle: share = 0; color = Palette.Urgent; text = "idle now"; break;
      }
      bool off = now.OffUntil != null;
      string tip = "Stillhere: " + (text == null ? "" : text + " · ") + Formats.Duration(now.Day.Active) + " active · " + Formats.Duration(now.Day.Idle) + " idle"
        + (now.AwayText == null ? "" : " · " + now.AwayText + " away") + (off ? " · popup off" : "");
      if (tip.Length > 63) tip = tip.Substring(0, 62) + "…";
      string look = (int)(share * 50) + " " + color + " " + off + " " + Theme.Personalize("SystemUsesLightTheme");
      if (look != shown)   // drawing is the expensive part
      {
        shown = look;
        Icon old = drawn;
        drawn = off ? TrayIcon.BellSlash() : TrayIcon.Ring(share, color, phase.Kind == PhaseKind.Idle);
        icon.Icon = drawn;
        TrayIcon.Destroy(old);
      }
      if (icon.Text != tip) icon.Text = tip;
    }

    // menu

    void RememberFront()
    {
      IntPtr front = GetForegroundWindow();
      uint pid;
      GetWindowThreadProcessId(front, out pid);
      if (pid != (uint)Process.GetCurrentProcess().Id) lastFront = front;
    }

    void Style()
    {
      if (Theme.Personalize("AppsUseLightTheme")) menu.RenderMode = ToolStripRenderMode.ManagerRenderMode;
      else if (!(menu.Renderer is DarkMenu)) menu.Renderer = new DarkMenu();
    }

    void ShowMenu()
    {
      RememberFront();
      MethodInfo show = typeof(NotifyIcon).GetMethod("ShowContextMenu", BindingFlags.Instance | BindingFlags.NonPublic);
      if (show != null) show.Invoke(icon, null);   // the way a right click opens it, so it closes when you click elsewhere
      else menu.Show(Cursor.Position);
    }

    /// After the menu, the app you were in gets the keyboard back.
    void GiveBackFront()
    {
      uint pid;
      GetWindowThreadProcessId(GetForegroundWindow(), out pid);
      if (lastFront != IntPtr.Zero && pid == (uint)Process.GetCurrentProcess().Id) SetForegroundWindow(lastFront);
      lastFront = IntPtr.Zero;
    }

    /// Filled each time it opens.
    void Fill()
    {
      Snapshot now = Current();
      List<ToolStripItem> old = menu.Items.Cast<ToolStripItem>().ToList();
      menu.Items.Clear();
      old.ForEach(item => item.Dispose());
      card = new CardItem(now);
      menu.Items.Add(card);
      menu.Items.Add(new ToolStripSeparator());
      if (now.Tracker != null && now.Tracker.Listens && now.KeyboardText != null) menu.Items.Add(Info(now.KeyboardText));
      if (config.Tracker != null) menu.Items.Add(WhatItSees(now));
      if (now.OffUntil != null)
      {
        double end = now.OffUntil.Value;
        menu.Items.Add(Item("Resume popup" + (double.IsPositiveInfinity(end) ? "" : " (stopped until " + Formats.Time(end) + ")"), false, Store.TurnOn));
      }
      else
      {
        double tomorrow = (DateTime.Today.AddDays(1).ToUniversalTime() - new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc)).TotalSeconds;
        menu.Items.Add(Item("Stop popup", false, () => Store.TurnOff(null)));
        menu.Items.Add(Submenu("Stop for…",
          Item("1 hour", false, () => Store.TurnOff(Store.Now() + 3600)),
          Item("3 hours", false, () => Store.TurnOff(Store.Now() + 3 * 3600)),
          Item("Until tomorrow", false, () => Store.TurnOff(tomorrow))));
      }
      int[] limits = new[] { 120, 180, 300, 600, 1200, config.Limit }.Distinct().OrderBy(n => n).ToArray();
      menu.Items.Add(Submenu("Idle time", limits.Select(limit =>
        Item(limit % 60 == 0 ? limit / 60 + " minutes" : limit + " seconds", limit == config.Limit, () => Change(c => c.Limit = limit))).ToArray()));
      string[][] sounds = { new[] { "speakers", "Speakers, even when muted" }, new[] { "normal", "Wherever sound plays now" }, new[] { "off", "No sound" } };
      menu.Items.Add(Submenu("Sound", sounds.Select(s => Item(s[1], s[0] == config.Sound, () => Change(c => c.Sound = s[0]))).ToArray()));
      menu.Items.Add(new ToolStripSeparator());
      menu.Items.Add(Item("Made with ❤️ by Abdul Hadi Waseem", false, () => Open("https://github.com/Abdul-Hadi-Waseem")));
      menu.Items.Add(Item("Star it on GitHub", false, () => Open("https://github.com/Abdul-Hadi-Waseem/stillhere")));
      menu.Items.Add(new ToolStripSeparator());
      menu.Items.Add(Item("Quit until next login", false, () => Exit(false)));
      foreach (ToolStripMenuItem item in menu.Items.OfType<ToolStripMenuItem>().Where(i => i.HasDropDownItems)) item.DropDown.Renderer = menu.Renderer;
    }

    /// What Windows lets anyone find out, and where to look up the rest. It can't be known what a tracker really records or sends.
    ToolStripMenuItem WhatItSees(Snapshot now)
    {
      List<ToolStripItem> items = new List<ToolStripItem>();
      if (now.KeyboardText != null) { items.Add(Info(now.KeyboardText)); items.Add(new ToolStripSeparator()); }
      items.Add(Info("Only if it is switched on in Windows Settings:"));
      items.Add(Item("Can it take screenshots? Check…", false, () =>
      {
        if (!Open("ms-settings:privacy-graphicscaptureprogrammatic")) Open("ms-settings:privacy");
      }));
      items.Add(new ToolStripSeparator());
      items.Add(Info("Windows does not list which apps read the keyboard."));
      return Submenu("What can my tracker see?", items.ToArray());
    }

    void Change(Action<Config> change)
    {
      change(config);
      Store.Write(config);
      configDate = File.GetLastWriteTimeUtc(Store.ConfigFile);
    }

    static bool Open(string target)
    {
      try { Process.Start(new ProcessStartInfo(target) { UseShellExecute = true }); return true; }
      catch { return false; }
    }

    static ToolStripMenuItem Info(string text) { return new ToolStripMenuItem(text) { Enabled = false }; }

    static ToolStripMenuItem Submenu(string title, params ToolStripItem[] items)
    {
      ToolStripMenuItem item = new ToolStripMenuItem(title);
      item.DropDownItems.AddRange(items);
      return item;
    }

    ToolStripMenuItem Item(string title, bool check, Action run)
    {
      ToolStripMenuItem item = new ToolStripMenuItem(title) { Checked = check };
      item.Click += (s, e) => { run(); if (timer.Enabled) Tick(); };
      return item;
    }

    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr window);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint pid);
  }
}
