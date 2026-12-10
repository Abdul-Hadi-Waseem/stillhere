// How the popup, the card in the menu and the tray icon look.
using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Text;
using System.Runtime.InteropServices;
using System.Windows.Forms;
using Microsoft.Win32;

namespace StillHere
{
  static class Palette
  {
    public static readonly Color Active = Color.FromArgb(51, 199, 140);
    public static readonly Color Soon = Color.FromArgb(250, 176, 56);
    public static readonly Color Urgent = Color.FromArgb(245, 102, 92);
  }

  /// Light or dark, as chosen in Windows Settings > Personalization > Colors.
  sealed class Theme
  {
    public Color Background, Text, Secondary;

    public static Theme Current()
    {
      return Personalize("AppsUseLightTheme")
        ? new Theme { Background = Color.FromArgb(249, 249, 249), Text = Color.FromArgb(26, 26, 26), Secondary = Color.FromArgb(96, 96, 96) }
        : new Theme { Background = Color.FromArgb(43, 43, 43), Text = Color.FromArgb(242, 242, 242), Secondary = Color.FromArgb(170, 170, 170) };
    }

    /// The taskbar can be dark while apps are light, so the tray icon asks separately.
    public static bool Personalize(string name)
    {
      try
      {
        using (RegistryKey key = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize"))
          return !(key != null && key.GetValue(name) is int && (int)key.GetValue(name) == 0);
      }
      catch { return true; }
    }
  }

  static class TrayIcon
  {
    /// A ring that shows today's active share in green, or empties in amber and red while idle comes near.
    public static Icon Ring(double share, Color? color, bool idle)
    {
      bool light = Theme.Personalize("SystemUsesLightTheme");
      Color ink = Readable(color ?? Palette.Active, light);
      if (idle) share = 1;
      return Draw((g, s) =>
      {
        RectangleF circle = new RectangleF(s * 2.5f / 16, s * 2.5f / 16, s * 11f / 16, s * 11f / 16);
        float line = s * 2.5f / 16;
        using (Pen track = new Pen(light ? Color.FromArgb(120, 120, 120) : Color.FromArgb(160, 160, 160), line)) g.DrawEllipse(track, circle);
        if (idle) using (Brush dot = new SolidBrush(ink)) g.FillEllipse(dot, s * 5.5f / 16, s * 5.5f / 16, s * 5f / 16, s * 5f / 16);
        if (share > 0.01)
          using (Pen arc = new Pen(ink, line) { StartCap = LineCap.Round, EndCap = LineCap.Round })
            if (share >= 0.9999) g.DrawEllipse(arc, circle); else g.DrawArc(arc, circle, -90, (float)(360 * share));
      });
    }

    /// A bell with a line through it: the popup is off.
    public static Icon BellSlash()
    {
      Color ink = Plain();
      return Draw((g, s) =>
      {
        float u = s / 16f;
        using (GraphicsPath bell = new GraphicsPath())
        {
          bell.AddArc(4.5f * u, 2f * u, 7f * u, 7f * u, 180, 180);
          bell.AddLine(11.5f * u, 5.5f * u, 12f * u, 10f * u);
          bell.AddLine(13.5f * u, 11.5f * u, 2.5f * u, 11.5f * u);
          bell.AddLine(4f * u, 10f * u, 4.5f * u, 5.5f * u);
          bell.CloseFigure();
          using (Brush brush = new SolidBrush(ink)) g.FillPath(brush, bell);
          using (Brush brush = new SolidBrush(ink)) g.FillEllipse(brush, 6.6f * u, 12.2f * u, 2.8f * u, 2.8f * u);
        }
        g.CompositingMode = CompositingMode.SourceCopy;
        using (Pen gap = new Pen(Color.Transparent, 3.5f * u)) g.DrawLine(gap, 2f * u, 1.5f * u, 14.5f * u, 14f * u);
        g.CompositingMode = CompositingMode.SourceOver;
        using (Pen slash = new Pen(ink, 1.5f * u) { StartCap = LineCap.Round, EndCap = LineCap.Round }) g.DrawLine(slash, 2f * u, 1.5f * u, 14.5f * u, 14f * u);
      });
    }

    static Color Readable(Color color, bool light)
    {
      if (!light) return color;
      if (color == Palette.Active) return Color.FromArgb(0, 135, 90);
      if (color == Palette.Soon) return Color.FromArgb(196, 120, 0);
      if (color == Palette.Urgent) return Color.FromArgb(215, 55, 45);
      return color;
    }

    static Color Plain() { return Theme.Personalize("SystemUsesLightTheme") ? Color.Black : Color.White; }

    static Icon Draw(Action<Graphics, int> paint)
    {
      int size = SystemInformation.SmallIconSize.Width;
      using (Bitmap bitmap = new Bitmap(size, size))
      {
        using (Graphics g = Graphics.FromImage(bitmap))
        {
          g.SmoothingMode = SmoothingMode.AntiAlias;
          g.Clear(Color.Transparent);
          paint(g, size);
        }
        return Icon.FromHandle(bitmap.GetHicon());   // the caller frees it with Destroy
      }
    }

    public static void Destroy(Icon icon)
    {
      if (icon == null) return;
      IntPtr handle = icon.Handle;
      icon.Dispose();
      DestroyIcon(handle);
    }

    [DllImport("user32.dll")] static extern bool DestroyIcon(IntPtr icon);
  }

  /// The card at the top of the menu: today's time, input, and the app in front. Redrawn every second while the menu is open.
  sealed class CardItem : ToolStripItem
  {
    Snapshot now;
    readonly float scale;
    readonly Font nameFont, badgeFont, amountFont, smallFont;
    readonly Theme dark;

    public Snapshot Now
    {
      get { return now; }
      set { now = value; AccessibleName = Describe(value); }
    }

    static string Describe(Snapshot now)
    {
      string text = (now.Config.Tracker != null ? Formats.Clean(now.Config.Tracker.Name, 30) : "Stillhere")
        + ". Active " + Formats.Duration(now.Day.Active) + ", " + now.Percent + ". Idle " + Formats.Duration(now.Day.Idle) + "."
        + (now.AwayText == null ? "" : " Away " + now.AwayText + ".")
        + " " + Formats.Number(now.Day.Keys) + " keys, " + Formats.Number(now.Day.Clicks) + " clicks.";
      if (now.Front != null) text += " App in front: " + Formats.Clean(now.Front) + ".";
      return text;
    }

    public CardItem(Snapshot now)
    {
      AccessibleRole = AccessibleRole.StaticText;
      Now = now;
      if (!Theme.Personalize("AppsUseLightTheme")) dark = Theme.Current();
      using (Graphics g = Graphics.FromHwnd(IntPtr.Zero)) scale = g.DpiX / 96f;
      nameFont = new Font("Segoe UI Semibold", 13 * scale, GraphicsUnit.Pixel);
      badgeFont = new Font("Segoe UI Semibold", 11 * scale, GraphicsUnit.Pixel);
      amountFont = new Font("Segoe UI Semibold", 22 * scale, GraphicsUnit.Pixel);
      smallFont = new Font("Segoe UI", 11 * scale, GraphicsUnit.Pixel);
      AutoSize = false;
      Size = new Size(S(290), Render(null));
    }

    public override bool CanSelect { get { return false; } }
    public override Size GetPreferredSize(Size constrainingSize) { return new Size(S(290), Render(null)); }

    protected override void Dispose(bool disposing)
    {
      if (disposing) { nameFont.Dispose(); badgeFont.Dispose(); amountFont.Dispose(); smallFont.Dispose(); }
      base.Dispose(disposing);
    }

    int S(float value) { return (int)Math.Round(value * scale); }

    protected override void OnPaint(PaintEventArgs e)
    {
      e.Graphics.SmoothingMode = SmoothingMode.AntiAlias;
      e.Graphics.TextRenderingHint = TextRenderingHint.ClearTypeGridFit;
      Render(e.Graphics);
    }

    const TextFormatFlags Flags = TextFormatFlags.NoPadding | TextFormatFlags.SingleLine | TextFormatFlags.EndEllipsis;

    /// Lays the card out, and draws it when there is something to draw on. Returns its height.
    int Render(Graphics g)
    {
      Color text = dark != null ? dark.Text : SystemColors.MenuText, secondary = dark != null ? DarkMenu.Disabled : SystemColors.GrayText;
      Color back = dark != null ? dark.Background : ProfessionalColors.ToolStripDropDownBackground;
      int x = S(14), right = Width - S(14), y = S(10);
      if (g != null) using (Brush brush = new SolidBrush(back)) g.FillRectangle(brush, 0, 0, Width, Height);

      string badgeText;
      Color badgeColor;
      Phase phase = Now.Phase;
      switch (phase.Kind)
      {
        case PhaseKind.Active: badgeText = "active"; badgeColor = Palette.Active; break;
        case PhaseKind.Soon: case PhaseKind.Urgent: badgeText = "idle in " + Formats.Clock(phase.Left); badgeColor = Palette.Soon; break;
        case PhaseKind.Idle: badgeText = "idle"; badgeColor = Palette.Urgent; break;
        default: badgeText = "tracker off"; badgeColor = SystemColors.GrayText; break;
      }
      Size badge = Measure(badgeText, badgeFont);
      badge = new Size(badge.Width + S(16), badge.Height + S(4));
      int row = Math.Max(Measure("Ag", nameFont).Height, badge.Height);
      if (g != null)
      {
        string name = Now.Config.Tracker != null ? Formats.Clean(Now.Config.Tracker.Name, 30) : "Stillhere";
        Rectangle box = new Rectangle(right - badge.Width, y + (row - badge.Height) / 2, badge.Width, badge.Height);
        TextRenderer.DrawText(g, name, nameFont, new Rectangle(x, y, box.Left - x - S(8), row), text, Flags | TextFormatFlags.VerticalCenter);
        using (GraphicsPath path = Popup.Rounded(box, box.Height / 2))
        using (Brush brush = new SolidBrush(Color.FromArgb(71, badgeColor))) g.FillPath(brush, path);
        TextRenderer.DrawText(g, badgeText, badgeFont, box, text, Flags | TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter);
      }
      y += row + S(12);

      string[][] amounts = Now.AwayText == null
        ? new[] { new[] { Formats.Duration(Now.Day.Active), "active · " + Now.Percent }, new[] { Formats.Duration(Now.Day.Idle), "idle" } }
        : new[] { new[] { Formats.Duration(Now.Day.Active), "active · " + Now.Percent }, new[] { Formats.Duration(Now.Day.Idle), "idle" }, new[] { Now.AwayText, "away" } };
      Color[] dots = { Palette.Active, Palette.Soon, Palette.Urgent };
      int valueHeight = Measure("0", amountFont).Height, labelHeight = Measure("Ag", smallFont).Height;
      if (g != null)
      {
        int column = (right - x) / amounts.Length;
        for (int i = 0; i < amounts.Length; i++)
        {
          int left = x + i * column;
          TextRenderer.DrawText(g, amounts[i][0], amountFont, new Rectangle(left, y, column, valueHeight), text, Flags);
          int labelTop = y + valueHeight + S(1);
          using (Brush brush = new SolidBrush(dots[i])) g.FillEllipse(brush, left, labelTop + (labelHeight - S(6)) / 2f, S(6), S(6));
          TextRenderer.DrawText(g, amounts[i][1], smallFont, new Rectangle(left + S(11), labelTop, column - S(11), labelHeight), secondary, Flags);
        }
      }
      y += valueHeight + S(1) + labelHeight + S(12);

      if (g != null) DrawSplitBar(g, new Rectangle(x, y, right - x, S(6)), Now.Share);
      y += S(6) + S(12);

      if (g != null)
      {
        string keys = Formats.Number(Now.Day.Keys) + " keys";
        TextRenderer.DrawText(g, keys, smallFont, new Point(x, y), text, Flags);
        TextRenderer.DrawText(g, Formats.Number(Now.Day.Clicks) + " clicks", smallFont, new Point(x + Measure(keys, smallFont).Width + S(14), y), text, Flags);
      }
      y += labelHeight;
      if (Now.Front != null)
      {
        if (g != null) TextRenderer.DrawText(g, "App in front: " + Formats.Clean(Now.Front), smallFont, new Rectangle(x, y + S(5), right - x, labelHeight), text, Flags);
        y += S(5) + labelHeight;
      }
      if (Now.SinceText.Length > 0)
      {
        if (g != null) TextRenderer.DrawText(g, "Counting" + Now.SinceText, smallFont, new Rectangle(x, y + S(12), right - x, labelHeight), secondary, Flags);
        y += S(12) + labelHeight;
      }
      return y + S(10);
    }

    /// Active time in green, idle time in amber, as parts of one bar.
    void DrawSplitBar(Graphics g, Rectangle bar, double share)
    {
      int gap = S(2);
      int green = share >= 1 ? bar.Width : share <= 0 ? 0 : Math.Max(S(6), (int)((bar.Width - gap) * share) - S(6));
      if (green > 0) using (GraphicsPath p = Popup.Rounded(new Rectangle(bar.X, bar.Y, green, bar.Height), bar.Height / 2)) using (Brush b = new SolidBrush(Palette.Active)) g.FillPath(b, p);
      if (share < 1)
      {
        int start = green > 0 ? bar.X + green + gap : bar.X;
        using (GraphicsPath p = Popup.Rounded(new Rectangle(start, bar.Y, bar.Right - start, bar.Height), bar.Height / 2)) using (Brush b = new SolidBrush(Palette.Soon)) g.FillPath(b, p);
      }
    }

    static Size Measure(string text, Font font) { return TextRenderer.MeasureText(text, font, new Size(int.MaxValue, int.MaxValue), Flags); }
  }

  sealed class DarkMenu : ToolStripProfessionalRenderer
  {
    public static readonly Color Background = Color.FromArgb(0x2B, 0x2B, 0x2B), Hover = Color.FromArgb(0x3A, 0x3A, 0x3A);
    public static readonly Color Line = Color.FromArgb(0x45, 0x45, 0x45), Disabled = Color.FromArgb(0x9A, 0x9A, 0x9A);

    public DarkMenu() : base(new Colors()) { RoundedEdges = false; }

    protected override void OnRenderItemText(ToolStripItemTextRenderEventArgs e)
    {
      e.TextColor = e.Item.Enabled ? Color.White : Disabled;
      base.OnRenderItemText(e);
    }

    protected override void OnRenderArrow(ToolStripArrowRenderEventArgs e)
    {
      e.ArrowColor = e.Item == null || e.Item.Enabled ? Color.White : Disabled;
      base.OnRenderArrow(e);
    }

    protected override void OnRenderItemCheck(ToolStripItemImageRenderEventArgs e)
    {
      Rectangle box = e.ImageRectangle;
      Graphics g = e.Graphics;
      SmoothingMode smoothing = g.SmoothingMode;
      g.SmoothingMode = SmoothingMode.AntiAlias;
      using (Brush brush = new SolidBrush(Hover)) g.FillRectangle(brush, box);
      float w = box.Width, h = box.Height;
      using (Pen pen = new Pen(Color.White, Math.Max(1.5f, w / 9f)) { StartCap = LineCap.Round, EndCap = LineCap.Round, LineJoin = LineJoin.Round })
        g.DrawLines(pen, new[] {
          new PointF(box.Left + w * 0.22f, box.Top + h * 0.52f),
          new PointF(box.Left + w * 0.42f, box.Top + h * 0.72f),
          new PointF(box.Left + w * 0.78f, box.Top + h * 0.3f) });
      g.SmoothingMode = smoothing;
    }

    sealed class Colors : ProfessionalColorTable
    {
      public Colors() { UseSystemColors = false; }
      public override Color ToolStripDropDownBackground { get { return Background; } }
      public override Color ImageMarginGradientBegin { get { return Background; } }
      public override Color ImageMarginGradientMiddle { get { return Background; } }
      public override Color ImageMarginGradientEnd { get { return Background; } }
      public override Color MenuBorder { get { return Line; } }
      public override Color MenuItemBorder { get { return Hover; } }
      public override Color MenuItemSelected { get { return Hover; } }
      public override Color MenuItemSelectedGradientBegin { get { return Hover; } }
      public override Color MenuItemSelectedGradientEnd { get { return Hover; } }
      public override Color MenuItemPressedGradientBegin { get { return Hover; } }
      public override Color MenuItemPressedGradientMiddle { get { return Hover; } }
      public override Color MenuItemPressedGradientEnd { get { return Hover; } }
      public override Color SeparatorDark { get { return Line; } }
      public override Color SeparatorLight { get { return Background; } }
      public override Color CheckBackground { get { return Hover; } }
      public override Color CheckSelectedBackground { get { return Hover; } }
      public override Color CheckPressedBackground { get { return Hover; } }
    }
  }
}
