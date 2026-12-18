// The main window: the page of your server, the icon next to the clock, notifications, and files from Explorer.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Net;
using System.Runtime.InteropServices;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using Microsoft.Win32;

namespace PrintBench {
  class MainWindow : Form {
    const string Models = @"\.(3mf|gcode|stl|step|stp|obj)$";
    readonly Memory memory = new Memory(); readonly JavaScriptSerializer js = new JavaScriptSerializer { MaxJsonLength = int.MaxValue };
    readonly WebView2 web = new WebView2 { Dock = DockStyle.Fill, DefaultBackgroundColor = Look.Dark }; readonly ConnectView connect = new ConnectView { Visible = false };
    readonly Panel lost = new Panel { Dock = DockStyle.Fill, BackColor = Look.Dark, Visible = false }; readonly Label why = Look.Label("", 11, Look.Dim, false, 520);
    readonly NotifyIcon tray = new NotifyIcon(); readonly System.Windows.Forms.Timer again = new System.Windows.Forms.Timer { Interval = 5000 };
    readonly Helper helper; readonly List<string> toSend; string server, goTo, balloonGo; bool quitting, begun, hidden, pageUp, sending; Rectangle normal;

    public MainWindow(bool startHidden, List<string> files) {
      hidden = startHidden; toSend = files; server = ConnectView.Tidy(memory["server"]);
      AutoScaleDimensions = new SizeF(96, 96); AutoScaleMode = AutoScaleMode.Dpi;
      Text = Program.Name; Icon = Program.Logo(32); BackColor = Look.Dark; MinimumSize = new Size(380, 480); Place();
      var mid = new FlowLayoutPanel { FlowDirection = FlowDirection.TopDown, AutoSize = true, WrapContents = false }; var row = new FlowLayoutPanel { AutoSize = true };
      Button retry = Look.Button("Try again", true), other = Look.Button("Connect to another server", false); retry.Click += (s, e) => Open(); other.Click += (s, e) => Choose(); row.Controls.AddRange(new Control[] { retry, other });
      mid.Controls.AddRange(new Control[] { Look.Label("Can't reach Print Bench", 18, Look.Ink, true, 520), why, row }); lost.Controls.Add(mid);
      EventHandler middle = (s, e) => mid.Location = new Point(Math.Max(20, (lost.Width - mid.Width) / 2), Math.Max(20, (lost.Height - mid.Height) / 2)); lost.Resize += middle; mid.SizeChanged += middle;
      Controls.AddRange(new Control[] { web, connect, lost });
      helper = new Helper(memory, this); helper.Changed += () => { if (pageUp) State(null); };
      connect.Chosen += url => { if (url != server) { if (memory["helper"] != null) helper.Off(); pageUp = false; } server = url; memory["server"] = url; Open(); }; connect.Cancelled += () => Only(web);
      again.Tick += (s, e) => { if (lost.Visible || !Visible) Open(); };
      Tray(); SystemEvents.PowerModeChanged += Woke;
    }
    void Woke(object s, PowerModeChangedEventArgs e) { if (e.Mode == PowerModes.Resume && IsHandleCreated) BeginInvoke(new Action(() => { if (again.Enabled) Open(); })); }
    void Only(Control c) { foreach (var x in new Control[] { web, connect, lost }) x.Visible = x == c; again.Enabled = c == lost; if (c == web) web.Focus(); }

    // ---- the window
    void Place() {
      StartPosition = FormStartPosition.CenterScreen; Size = new Size(1280, 860);
      var b = (memory["window"] ?? "").Split(','); int x, y, w, h;
      if (b.Length != 5 || !int.TryParse(b[0], out x) || !int.TryParse(b[1], out y) || !int.TryParse(b[2], out w) || !int.TryParse(b[3], out h) || w < 380 || h < 400) return;
      var r = new Rectangle(x, y, w, h); // only where a screen still is
      if (!Screen.AllScreens.Any(s => { var i = Rectangle.Intersect(s.WorkingArea, r); return i.Width > 120 && i.Height > 80; })) return;
      StartPosition = FormStartPosition.Manual; Bounds = r; if (b[4] == "max") WindowState = FormWindowState.Maximized;
    }
    void Remember() { var r = WindowState == FormWindowState.Normal ? Bounds : RestoreBounds; memory["window"] = r.X + "," + r.Y + "," + r.Width + "," + r.Height + "," + (WindowState == FormWindowState.Maximized ? "max" : ""); }
    /// <summary>Started with Windows: everything runs, but the window stays away until it is asked for.</summary>
    protected override void SetVisibleCore(bool v) {
      if (hidden && v) { hidden = false; v = false; BeginInvoke(new Action(Begin)); }
      base.SetVisibleCore(v);
    }
    protected override void OnLoad(EventArgs e) { base.OnLoad(e); Begin(); }
    async void Begin() {
      if (begun) return; begun = true; Look.Title(this, true);
      try {
        CoreWebView2Environment.SetLoaderDllFolderPath(Program.Loader());
        await web.EnsureCoreWebView2Async(await CoreWebView2Environment.CreateAsync(null, Path.Combine(Program.Home, "web"), null));
      } catch (WebView2RuntimeNotFoundException) {
        if (MessageBox.Show("Print Bench needs Microsoft Edge WebView2, which comes with Windows 11 but is missing here. Open Microsoft's page to get it?", Program.Name, MessageBoxButtons.YesNo) == DialogResult.Yes) Process.Start("https://developer.microsoft.com/microsoft-edge/webview2/");
        Quit(); return;
      } catch (Exception x) { MessageBox.Show("Print Bench could not open its page: " + x.Message, Program.Name); Quit(); return; }
      var c = web.CoreWebView2; c.Settings.IsStatusBarEnabled = false; c.Settings.UserAgent += " PrintBenchApp/" + Program.Version;
      await c.AddScriptToExecuteOnDocumentCreatedAsync("if (window === top) window.PrintBenchWin = true;");
      c.NavigationStarting += (s, e) => { if (Elsewhere(e.Uri)) { e.Cancel = true; Outside(e.Uri); } else if (!e.Uri.Contains("#") || !pageUp) pageUp = false; };
      c.NewWindowRequested += (s, e) => { e.Handled = true; Outside(e.Uri); };
      c.NavigationCompleted += (s, e) => {
        if (e.IsSuccess) { if (!connect.Visible) Only(web); return; }
        if (e.WebErrorStatus == CoreWebView2WebErrorStatus.OperationCanceled || connect.Visible) return;
        pageUp = false; why.Text = server + " does not answer. Check that the server is on and, away from home, that Tailscale is connected. This tries again by itself."; Only(lost);
      };
      c.ProcessFailed += (s, e) => BeginInvoke(new Action(() => { if (e.ProcessFailedKind == CoreWebView2ProcessFailedKind.BrowserProcessExited) { quitting = true; Application.Restart(); } else if (e.ProcessFailedKind == CoreWebView2ProcessFailedKind.RenderProcessExited) c.Reload(); }));
      c.PermissionRequested += (s, e) => { if (e.PermissionKind != CoreWebView2PermissionKind.ClipboardRead) e.State = CoreWebView2PermissionState.Deny; };
      c.WebMessageReceived += (s, e) => { if (!Elsewhere(e.Source)) Heard(e.WebMessageAsJson); };
      c.ContainsFullScreenElementChanged += (s, e) => {
        if (c.ContainsFullScreenElement) { normal = Bounds; FormBorderStyle = FormBorderStyle.None; Bounds = Screen.FromControl(this).Bounds; } else { FormBorderStyle = FormBorderStyle.Sizable; if (normal.Width > 0) Bounds = normal; }
      };
      helper.Start(); if (server == null) Choose(); else Open();
    }
    void Open() { if (server == null || web.CoreWebView2 == null) return; if (connect.Visible) Only(web); web.CoreWebView2.Navigate(server + "/" + (goTo != null ? "#" + goTo : "")); goTo = null; }
    /// <summary>Only your own server is shown in here. Other addresses open in the browser, and a slicer's own links ask first.</summary>
    bool Elsewhere(string uri) {
      Uri u; if (uri == "about:blank" || (server != null && uri.StartsWith("blob:" + server + "/"))) return false;
      if (!Uri.TryCreate(uri, UriKind.Absolute, out u)) return true;
      return u.Scheme == "http" || u.Scheme == "https" ? u.GetLeftPart(UriPartial.Authority) != server : u.Scheme == "file" || u.Scheme == "data" || u.Scheme == "blob";
    }
    static void Outside(string uri) { Uri u; if (Uri.TryCreate(uri, UriKind.Absolute, out u) && (u.Scheme == "http" || u.Scheme == "https")) try { Process.Start(u.AbsoluteUri); } catch (Exception) { /* no browser */ } }
    void Choose() {
      string guess = server; // the desktop helper may know the address already
      if (guess == null) try { object v; if (js.Deserialize<Dictionary<string, object>>(File.ReadAllText(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".print-bench", "desktop.json"))).TryGetValue("url", out v)) guess = ConnectView.Tidy(v as string); } catch (Exception) { /* no helper */ }
      Only(connect); ShowUp(); connect.Open(guess, server != null && pageUp);
    }
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr w);
    void ShowUp() { hidden = false; Show(); if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal; Activate(); SetForegroundWindow(Handle); }
    protected override void OnFormClosing(FormClosingEventArgs e) {
      Remember();
      if (!quitting && e.CloseReason == CloseReason.UserClosing && server != null) {
        e.Cancel = true; Hide();
        if (memory["toldTray"] == null) { memory["toldTray"] = "yes"; Balloon("Print Bench keeps running", "It stays next to the clock for your alerts. Right-click its icon there to quit.", null); }
        return;
      }
      helper.Stop(); tray.Visible = false; SystemEvents.PowerModeChanged -= Woke; base.OnFormClosing(e);
    }
    void Quit() { quitting = true; Close(); Application.Exit(); }
    /// <summary>What a second start of the app was asked to do.</summary>
    public void Asked(string[] what) {
      foreach (var w in what) if (w == "quit") { Quit(); return; } else if (w.StartsWith("send\t")) toSend.Add(w.Substring(5));
      ShowUp(); SendFiles();
    }

    // ---- next to the clock
    void Tray() {
      var m = new ContextMenuStrip(); Action<string, string> page = (t, g) => m.Items.Add(t, null, (s, e) => Go(g));
      var open = m.Items.Add("Open Print Bench", null, (s, e) => ShowUp()); open.Font = new Font(open.Font, FontStyle.Bold);
      page("Printers", "printers"); page("Cameras", "cameras"); page("Queue", "queue"); page("Filament", "filament"); m.Items.Add(new ToolStripSeparator());
      m.Items.Add("Send files…", null, (s, e) => { using (var d = new OpenFileDialog { Multiselect = true, Title = "Send to Print Bench", Filter = "Sliced files and models|*.3mf;*.gcode;*.stl;*.step;*.stp;*.obj" }) if (d.ShowDialog() == DialogResult.OK) { toSend.AddRange(d.FileNames); ShowUp(); SendFiles(); } });
      var start = new ToolStripMenuItem("Start with Windows", null, (s, e) => { Program.StartWithWindows = !Program.StartWithWindows; if (pageUp) State(null); }); m.Items.Add(start);
      m.Items.Add("Connect to another server…", null, (s, e) => Choose()); m.Items.Add(new ToolStripSeparator()); m.Items.Add("Quit", null, (s, e) => Quit());
      m.Opening += (s, e) => { start.Checked = Program.StartWithWindows; start.Enabled = Program.Installed; };
      tray.Icon = Program.Logo(16); tray.Text = Program.Name; tray.ContextMenuStrip = m; tray.Visible = true;
      tray.MouseClick += (s, e) => { if (e.Button == MouseButtons.Left) ShowUp(); }; tray.BalloonTipClicked += (s, e) => { if (balloonGo != null) Go(balloonGo); else ShowUp(); };
    }
    void Go(string where) { ShowUp(); if (pageUp) { if (connect.Visible) Only(web); Event("go", where); } else { goTo = where; Open(); } }
    static string Cut(string t, int n) { t = t ?? ""; return t.Length > n ? t.Substring(0, n - 1) + "…" : t; }
    void Balloon(string title, string text, string go) { balloonGo = go; tray.ShowBalloonTip(10000, Cut(title, 63), string.IsNullOrEmpty(text) ? " " : Cut(text, 255), ToolTipIcon.None); }

    // ---- talking with the page, see public/native.js
    void Event(string name, object detail) { if (web.CoreWebView2 != null) web.CoreWebView2.ExecuteScriptAsync("dispatchEvent(new CustomEvent('native-" + name + "', { detail: " + js.Serialize(detail) + " }))"); }
    static Dictionary<string, object> Map(params object[] kv) { var m = new Dictionary<string, object>(); for (int i = 0; i < kv.Length; i += 2) m[(string)kv[i]] = kv[i + 1]; return m; }
    void State(string error) {
      object alerts = null; try { alerts = js.DeserializeObject(memory["alerts"] ?? "null"); } catch (Exception) { /* chosen again */ }
      var s = Map("version", Program.Version, "server", server, "pc", Environment.MachineName, "alerts", alerts, "start", Program.StartWithWindows, "helper", helper.State); if (error != null) s["error"] = error;
      Event("state", s);
    }
    static string Str(Dictionary<string, object> m, string k) { object v; return m.TryGetValue(k, out v) && v != null ? v.ToString() : ""; }
    static bool Yes(Dictionary<string, object> m, string k) { object v; return m.TryGetValue(k, out v) && v is bool && (bool)v; }
    void Heard(string json) {
      var m = js.DeserializeObject(json) as Dictionary<string, object>; if (m == null) return;
      try {
        switch (Str(m, "do")) {
          case "hello": pageUp = true; State(null); SendFiles(); break;
          case "alerts": memory["alerts"] = m.ContainsKey("set") && m["set"] != null ? js.Serialize(m["set"]) : null; State(null); break;
          case "alert": // Windows has no notification without a sound here, so the ones that should be silent stay away
            if (!Yes(m, "silent")) { var id = Str(m, "printerId"); Balloon(Str(m, "title"), Str(m, "body"), id != "" ? "printer/" + id : Str(m, "kind") == "ask" ? "queue" : "home"); }
            break;
          case "progress": Text = Str(m, "title") == "" ? Program.Name : Str(m, "title"); tray.Text = Cut(Text, 63); Taskbar.Show(Handle, Convert.ToInt32(m["value"]), Yes(m, "held")); break;
          case "start": if (!Program.Installed) throw new Exception("Install the app first: open the downloaded file and choose Install."); Program.StartWithWindows = Yes(m, "on"); State(null); break;
          case "server": Choose(); break;
          case "helper":
            if (MessageBox.Show(this, "Let Print Bench at " + server + " use this PC?\n\nIt can then open models in your slicer, slice here, and take what you save in the folder named Print Bench in your user folder. The helper program comes from your server and runs with your rights, so only allow this for your own server.", "Connect this PC", MessageBoxButtons.YesNo, MessageBoxIcon.Question) != DialogResult.Yes) throw new Exception("This PC was not connected. You can remove it from the list.");
            helper.Install(Convert.FromBase64String(Str(m, "data"))); break;
          case "helperOff": helper.Off(); break;
        }
      } catch (Exception x) { State(x.Message); }
    }

    // ---- files from Explorer (Send to, or opened with the app)
    async void SendFiles() {
      if (sending || !pageUp) return; // when the page says hello, this is called again
      sending = true; bool alone = toSend.Count == 1;
      try {
        while (toSend.Count > 0) {
          string f = toSend[0], name = Path.GetFileName(f); toSend.RemoveAt(0);
          if (!Regex.IsMatch(f, Models, RegexOptions.IgnoreCase)) { Event("share", Map("error", name + " is not a sliced file or a model.")); continue; }
          object got; try { got = Map("added", js.DeserializeObject(await Upload(f)), "alone", alone); } catch (Exception x) { got = Map("error", name + ": " + x.Message); }
          Event("share", got);
        }
      } finally { sending = false; }
    }
    async Task<string> Upload(string file) {
      var cookies = await web.CoreWebView2.CookieManager.GetCookiesAsync(server);
      var r = (HttpWebRequest)WebRequest.Create(server + "/api/files?name=" + Uri.EscapeDataString(Path.GetFileName(file)));
      r.Method = "POST"; r.Headers["X-Print-Bench"] = "1"; r.Headers["Cookie"] = string.Join("; ", cookies.Select(c => c.Name + "=" + c.Value)); r.AllowWriteStreamBuffering = false; r.AllowAutoRedirect = false; r.Timeout = r.ReadWriteTimeout = 600000;
      return await Task.Run(() => {
        try {
          using (var f = File.OpenRead(file)) { r.ContentLength = f.Length; using (var to = r.GetRequestStream()) f.CopyTo(to); }
          using (var a = r.GetResponse()) using (var s = new StreamReader(a.GetResponseStream())) return s.ReadToEnd();
        } catch (WebException x) {
          if (x.Response == null) throw new Exception("Print Bench can't be reached.");
          string said, error = null; using (var s = new StreamReader(x.Response.GetResponseStream())) said = s.ReadToEnd();
          try { error = Str((Dictionary<string, object>)new JavaScriptSerializer().DeserializeObject(said), "error"); } catch (Exception) { /* not from Print Bench */ }
          throw new Exception(string.IsNullOrEmpty(error) ? "Print Bench refused it." : error);
        }
      });
    }
  }
}
