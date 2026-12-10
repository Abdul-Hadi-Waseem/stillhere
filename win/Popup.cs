// The "Still here?" window. It floats above other apps without becoming the app in front. Any real input closes it, because
// then you are back. It never creates input itself.
using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Text;
using System.Runtime.InteropServices;
using System.Windows.Forms;

namespace StillHere
{
  sealed class Popup : Form
  {
    const int PopupWidth = 250, Pad = 22, RingSize = 84, RingLine = 7, Gap = 16, Radius = 20;
    const string Title = "Still here?", Hint = "Move the mouse or press any key to stay active.", Button = "I’m here";
    readonly float scale;
    readonly Font numberFont, titleFont, hintFont, buttonFont;
    readonly Theme theme = Theme.Current();
    Rectangle ring, title, hint, button;
    bool hover;
    int left = Snapshot.WarnBefore;
    readonly Timer fade = new Timer { Interval = 15 };
    int alpha;

    public Popup()
    {
      using (Graphics g = Graphics.FromHwnd(IntPtr.Zero)) scale = g.DpiX / 96f;
      numberFont = new Font("Segoe UI Semibold", 30 * scale, GraphicsUnit.Pixel);
      titleFont = new Font("Segoe UI Semibold", 19 * scale, GraphicsUnit.Pixel);
      hintFont = new Font("Segoe UI", 12 * scale, GraphicsUnit.Pixel);
      buttonFont = new Font("Segoe UI Semibold", 13 * scale, GraphicsUnit.Pixel);
      FormBorderStyle = FormBorderStyle.None;
      StartPosition = FormStartPosition.Manual;
      ShowInTaskbar = false;
      Text = Title;
      BackColor = theme.Background;
      DoubleBuffered = true;
      Arrange();
      fade.Tick += (s, e) => { Fade(alpha + 20); if (alpha >= 255) fade.Stop(); };
    }

    int S(float value) { return (int)Math.Round(value * scale); }

    void Arrange()
    {
      int width = S(PopupWidth), inner = width - 2 * S(Pad), y = S(Pad);
      ring = new Rectangle((width - S(RingSize)) / 2, y, S(RingSize), S(RingSize));
      y = ring.Bottom + S(Gap);
      Size titleSize = TextRenderer.MeasureText(Title, titleFont);
      title = new Rectangle(S(Pad), y, inner, titleSize.Height);
      y = title.Bottom + S(4);
      Size hintSize = TextRenderer.MeasureText(Hint, hintFont, new Size(inner, 0), TextFormatFlags.WordBreak | TextFormatFlags.HorizontalCenter);
      hint = new Rectangle(S(Pad), y, inner, hintSize.Height);
      y = hint.Bottom + S(Gap);
      button = new Rectangle(S(Pad), y, inner, TextRenderer.MeasureText(Button, buttonFont).Height + S(16));
      ClientSize = new Size(width, button.Bottom + S(Pad));
    }

    /// Shown without taking the keyboard from the app you are in, and without a taskbar button.
    protected override bool ShowWithoutActivation { get { return true; } }
    protected override CreateParams CreateParams
    {
      get
      {
        CreateParams p = base.CreateParams;
        p.ExStyle |= 0x08000000 | 0x80 | 0x8 | 0x80000;   // WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_EX_TOPMOST, WS_EX_LAYERED
        p.ClassStyle |= 0x20000;                // CS_DROPSHADOW
        return p;
      }
    }
    protected override void WndProc(ref Message m)
    {
      if (m.Msg == 0x21) { m.Result = (IntPtr)3; return; }   // WM_MOUSEACTIVATE: MA_NOACTIVATE, so a click does not take the focus
      base.WndProc(ref m);
    }

    protected override void OnHandleCreated(EventArgs e)
    {
      base.OnHandleCreated(e);
      int round = 2;   // DWMWCP_ROUND, Windows 11
      if (DwmSetWindowAttribute(Handle, 33, ref round, sizeof(int)) != 0)
        using (GraphicsPath path = Rounded(new Rectangle(Point.Empty, ClientSize), S(Radius))) Region = new Region(path);
    }

    public void ShowCountdown(int secondsLeft)
    {
      UpdateCountdown(secondsLeft);
      Rectangle screen = Screen.FromPoint(Cursor.Position).WorkingArea;
      Location = new Point(screen.Left + (screen.Width - Width) / 2, screen.Top + (screen.Height - Height) / 2);
      Fade(0);
      if (!Visible) Show();
      SetWindowPos(Handle, new IntPtr(-1), 0, 0, 0, 0, 0x1 | 0x2 | 0x10 | 0x40);   // HWND_TOPMOST, no size, no move, no activate, show
      fade.Start();
    }

    /// Set directly: with the Opacity property the window ended up hidden.
    void Fade(int value)
    {
      alpha = Math.Min(255, value);
      SetLayeredWindowAttributes(Handle, 0, (byte)alpha, 2);   // LWA_ALPHA
    }

    public void UpdateCountdown(int secondsLeft)
    {
      if (left == secondsLeft) return;
      left = secondsLeft;
      Invalidate();
    }

    public void CloseCountdown()
    {
      fade.Stop();
      Hide();
    }

    protected override void OnPaint(PaintEventArgs e)
    {
      Graphics g = e.Graphics;
      g.SmoothingMode = SmoothingMode.AntiAlias;
      g.TextRenderingHint = TextRenderingHint.ClearTypeGridFit;
      Color color = left > 10 ? Palette.Soon : Palette.Urgent;
      RectangleF circle = RectangleF.Inflate(ring, -S(RingLine) / 2f, -S(RingLine) / 2f);
      using (Pen track = new Pen(Color.FromArgb(46, color), S(RingLine))) g.DrawEllipse(track, circle);
      float sweep = 360f * Math.Max(0, Math.Min(left, Snapshot.WarnBefore)) / Snapshot.WarnBefore;
      using (Pen arc = new Pen(color, S(RingLine)) { StartCap = LineCap.Round, EndCap = LineCap.Round })
        if (sweep > 0) g.DrawArc(arc, circle, -90, sweep);
      TextRenderer.DrawText(g, left.ToString(), numberFont, ring, theme.Text, TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter);
      TextRenderer.DrawText(g, Title, titleFont, title, theme.Text, TextFormatFlags.HorizontalCenter);
      TextRenderer.DrawText(g, Hint, hintFont, hint, theme.Secondary, TextFormatFlags.HorizontalCenter | TextFormatFlags.WordBreak);
      Color fill = hover ? ControlPaint.Light(Palette.Active, 0.25f) : Palette.Active;
      using (GraphicsPath path = Rounded(button, S(9)))
      using (Brush brush = new SolidBrush(fill)) g.FillPath(brush, path);
      TextRenderer.DrawText(g, Button, buttonFont, button, Color.FromArgb(217, 0, 0, 0), fill, TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter);
    }

    protected override void OnMouseMove(MouseEventArgs e)
    {
      bool over = button.Contains(e.Location);
      if (over != hover) { hover = over; Cursor = over ? Cursors.Hand : Cursors.Default; Invalidate(button); }
    }
    protected override void OnMouseLeave(EventArgs e)
    {
      if (hover) { hover = false; Cursor = Cursors.Default; Invalidate(button); }
    }
    protected override void OnMouseUp(MouseEventArgs e)
    {
      if (e.Button == MouseButtons.Left && button.Contains(e.Location)) CloseCountdown();
    }

    protected override void Dispose(bool disposing)
    {
      if (disposing) { fade.Dispose(); numberFont.Dispose(); titleFont.Dispose(); hintFont.Dispose(); buttonFont.Dispose(); }
      base.Dispose(disposing);
    }

    public static GraphicsPath Rounded(Rectangle box, int radius)
    {
      GraphicsPath path = new GraphicsPath();
      int d = Math.Min(2 * radius, Math.Min(box.Width, box.Height));
      if (d <= 0) { path.AddRectangle(box); return path; }
      path.AddArc(box.Left, box.Top, d, d, 180, 90);
      path.AddArc(box.Right - d, box.Top, d, d, 270, 90);
      path.AddArc(box.Right - d, box.Bottom - d, d, d, 0, 90);
      path.AddArc(box.Left, box.Bottom - d, d, d, 90, 90);
      path.CloseFigure();
      return path;
    }

    [DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(IntPtr window, int attribute, ref int value, int size);
    [DllImport("user32.dll")] static extern bool SetLayeredWindowAttributes(IntPtr window, uint key, byte alpha, uint flags);
    [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr window, IntPtr after, int x, int y, int cx, int cy, uint flags);
  }
}
