// Counts key presses and mouse clicks for today's totals. Only the number goes up: which key it was is never looked at.
// Windows has no counter like macOS, so it uses low-level hooks, on their own thread so a busy app never slows down your input.
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Threading;

namespace StillHere
{
  static class KeyCounter
  {
    const uint Rehook = 0x8000 + 1;
    const int KeyInjected = 0x10, MouseInjected = 0x01;
    static long keys, clicks;
    static readonly HookProc keyboard = OnKeyboard, mouse = OnMouse;   // kept, or the collector frees them while Windows still calls them
    static IntPtr keyHook, mouseHook;
    static volatile uint thread;
    static long seenTotal = -1;
    static double inputSince = -1;

    public static long Keys { get { return Interlocked.Read(ref keys); } }
    public static long Clicks { get { return Interlocked.Read(ref clicks); } }

    public static void Start()
    {
      Thread listener = new Thread(Listen) { IsBackground = true, Name = "KeyCounter" };
      listener.Start();
    }

    public static void Watch(double idle)
    {
      double now = Uptime.Now().Total;
      long total = Keys + Clicks;
      if (total != seenTotal) { seenTotal = total; inputSince = -1; return; }
      if (idle >= 60) return;
      if (inputSince < 0) { inputSince = now; return; }
      if (now - inputSince < 180 || thread == 0) return;
      inputSince = -1;
      PostThreadMessage(thread, Rehook, IntPtr.Zero, IntPtr.Zero);
    }

    static void Listen()
    {
      try
      {
        MSG message;
        PeekMessage(out message, IntPtr.Zero, 0, 0, 0);
        thread = GetCurrentThreadId();
        Hook();
        while (GetMessage(out message, IntPtr.Zero, 0, 0) > 0)   // the hooks are called from this loop
          if (message.message == Rehook) { Unhook(); Hook(); }
        Unhook();
      }
      catch (Exception e) { Store.Log("key counter: " + e); }
    }

    static void Hook()
    {
      IntPtr module = GetModuleHandle(Process.GetCurrentProcess().MainModule.ModuleName);
      keyHook = SetWindowsHookEx(13, keyboard, module, 0);   // WH_KEYBOARD_LL
      if (keyHook == IntPtr.Zero) Store.Log("keyboard hook failed, error " + Marshal.GetLastWin32Error());
      mouseHook = SetWindowsHookEx(14, mouse, module, 0);    // WH_MOUSE_LL
      if (mouseHook == IntPtr.Zero) Store.Log("mouse hook failed, error " + Marshal.GetLastWin32Error());
    }

    static void Unhook()
    {
      if (keyHook != IntPtr.Zero) UnhookWindowsHookEx(keyHook);
      if (mouseHook != IntPtr.Zero) UnhookWindowsHookEx(mouseHook);
      keyHook = mouseHook = IntPtr.Zero;
    }

    static IntPtr OnKeyboard(int code, IntPtr message, IntPtr data)
    {
      int m = message.ToInt32();
      if (code >= 0 && (m == 0x100 || m == 0x104) && (Marshal.ReadInt32(data, 8) & KeyInjected) == 0) Interlocked.Increment(ref keys);   // WM_KEYDOWN, WM_SYSKEYDOWN
      return CallNextHookEx(IntPtr.Zero, code, message, data);
    }

    static IntPtr OnMouse(int code, IntPtr message, IntPtr data)
    {
      int m = message.ToInt32();
      if (code >= 0 && (m == 0x201 || m == 0x204 || m == 0x207 || m == 0x20B) && (Marshal.ReadInt32(data, 12) & MouseInjected) == 0) Interlocked.Increment(ref clicks);   // left, right, middle, X button down
      return CallNextHookEx(IntPtr.Zero, code, message, data);
    }

    delegate IntPtr HookProc(int code, IntPtr message, IntPtr data);
    [StructLayout(LayoutKind.Sequential)] struct MSG { public IntPtr hwnd; public uint message; public IntPtr wParam, lParam; public uint time; public int x, y; }

    [DllImport("user32.dll", SetLastError = true)] static extern IntPtr SetWindowsHookEx(int id, HookProc proc, IntPtr module, uint thread);
    [DllImport("user32.dll")] static extern bool UnhookWindowsHookEx(IntPtr hook);
    [DllImport("user32.dll")] static extern IntPtr CallNextHookEx(IntPtr hook, int code, IntPtr message, IntPtr data);
    [DllImport("user32.dll")] static extern int GetMessage(out MSG message, IntPtr window, uint min, uint max);
    [DllImport("user32.dll")] static extern bool PeekMessage(out MSG message, IntPtr window, uint min, uint max, uint remove);
    [DllImport("user32.dll")] static extern bool PostThreadMessage(uint thread, uint message, IntPtr wParam, IntPtr lParam);
    [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern IntPtr GetModuleHandle(string name);
  }
}
