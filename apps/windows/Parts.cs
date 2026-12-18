// What the window is made of: what it remembers, how it looks, choosing the server, the helper, and the taskbar.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;

namespace PrintBench {
  /// <summary>What the app remembers, in a small text file.</summary>
  class Memory {
    readonly string file = Path.Combine(Program.Home, "app.json"); readonly JavaScriptSerializer js = new JavaScriptSerializer(); readonly Dictionary<string, object> all;
    public Memory() { try { all = js.Deserialize<Dictionary<string, object>>(File.ReadAllText(file)); } catch (Exception) { /* the first time */ } if (all == null) all = new Dictionary<string, object>(); }
    public string this[string k] {
      get { object v; return all.TryGetValue(k, out v) ? v as string : null; }
      set {
        if (value == null) all.Remove(k); else all[k] = value;
        try { File.WriteAllText(file + ".tmp", js.Serialize(all)); File.Copy(file + ".tmp", file, true); File.Delete(file + ".tmp"); } catch (IOException) { /* kept until it closes */ }
      }
    }
  }

  static class Look {
    public static readonly Color Blue = Color.FromArgb(47, 125, 246), Dark = Color.FromArgb(21, 25, 29), Panel = Color.FromArgb(34, 40, 46), Ink = Color.FromArgb(238, 242, 246), Dim = Color.FromArgb(160, 171, 183), Bad = Color.FromArgb(255, 143, 151);
    [DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(IntPtr w, int what, ref int v, int size);
    public static void Title(Form f, bool dark) { int v = dark ? 1 : 0; try { DwmSetWindowAttribute(f.Handle, 20, ref v, 4); } catch (Exception) { /* an older Windows */ } }
    public static Font Text(float size, bool bold = false) { return new Font("Segoe UI", size, bold ? FontStyle.Bold : FontStyle.Regular); }
    public static Button Button(string text, bool main) {
      var b = new Button { Text = text, AutoSize = true, FlatStyle = FlatStyle.Flat, Padding = new Padding(10, 4, 10, 4), Margin = new Padding(0, 0, 8, 0), Font = Text(10, main), ForeColor = main ? Color.White : Ink, BackColor = main ? Blue : Panel, Cursor = Cursors.Hand, UseVisualStyleBackColor = false };
      b.FlatAppearance.BorderColor = main ? Blue : Color.FromArgb(70, 80, 91); return b;
    }
    public static Label Label(string text, float size, Color c, bool bold = false, int wide = 400) { return new Label { Text = text, AutoSize = true, MaximumSize = new Size(wide, 0), Font = Text(size, bold), ForeColor = c, Margin = new Padding(0, 0, 0, 12) }; }
    public static PictureBox Picture(int size) { return new PictureBox { Image = Program.Logo(256).ToBitmap(), SizeMode = PictureBoxSizeMode.Zoom, Size = new Size(size, size), Margin = new Padding(0, 0, 0, 12) }; }
  }

  /// <summary>Choosing the server: typed, or found on the home network.</summary>
  class ConnectView : Panel {
    readonly TextBox address = new TextBox { Width = 400, Font = Look.Text(12), BorderStyle = BorderStyle.FixedSingle, BackColor = Look.Panel, ForeColor = Look.Ink, Margin = new Padding(0, 0, 0, 12) };
    readonly Label said = Look.Label("", 10, Look.Dim); readonly Button go = Look.Button("Connect", true), find = Look.Button("Find it on my network", false), back = Look.Button("Cancel", false);
    readonly FlowLayoutPanel box = Stack(), found = Stack();
    public event Action<string> Chosen; public event Action Cancelled;
    static FlowLayoutPanel Stack() { return new FlowLayoutPanel { FlowDirection = FlowDirection.TopDown, AutoSize = true, AutoSizeMode = AutoSizeMode.GrowAndShrink, WrapContents = false }; }
    public ConnectView() {
      BackColor = Look.Dark; Dock = DockStyle.Fill; AutoScroll = true;
      var row = new FlowLayoutPanel { AutoSize = true, Margin = new Padding(0, 0, 0, 14), WrapContents = false }; row.Controls.AddRange(new Control[] { go, find, back });
      box.Controls.AddRange(new Control[] { Look.Picture(64), Look.Label("Connect to your Print Bench", 18, Look.Ink, true, 520), Look.Label("Type the address you use in the browser, such as 192.168.1.20 or https://print-bench.your-tailnet.ts.net.", 10, Look.Dim), address, row, said, found }); Controls.Add(box);
      Resize += (s, e) => Middle(); box.SizeChanged += (s, e) => Middle();
      go.Click += async (s, e) => await Try(address.Text); find.Click += async (s, e) => await Find(); back.Click += (s, e) => { if (Cancelled != null) Cancelled(); };
      address.KeyDown += async (s, e) => { if (e.KeyCode == Keys.Enter) { e.SuppressKeyPress = true; await Try(address.Text); } };
    }
    void Middle() { box.Location = new Point(Math.Max(20, (ClientSize.Width - box.Width) / 2), Math.Max(20, (ClientSize.Height - box.Height) / 2)); }
    public void Open(string now, bool canCancel) { address.Text = now ?? ""; back.Visible = canCancel; Say("", false); found.Controls.Clear(); Middle(); address.Focus(); }
    void Say(string t, bool bad) { said.Text = t; said.ForeColor = bad ? Look.Bad : Look.Dim; }

    /// <summary>Both http://192.168.1.20:8484 and a bare 192.168.1.20 work.</summary>
    public static string Tidy(string t) {
      t = (t ?? "").Trim(); if (t == "") return null;
      bool bare = !Regex.IsMatch(t, "^https?://", RegexOptions.IgnoreCase);
      if (bare) t = (Regex.IsMatch(t, @"\.ts\.net(/|$|:)", RegexOptions.IgnoreCase) ? "https://" : "http://") + t;
      Uri u; if (!Uri.TryCreate(t, UriKind.Absolute, out u) || u.Host == "" || u.UserInfo != "" || (u.Scheme != "http" && u.Scheme != "https")) return null;
      if (bare && u.Scheme == "http" && u.IsDefaultPort && !Regex.IsMatch(t, @":80(/|$)")) return "http://" + u.Host + ":8484";
      return u.GetLeftPart(UriPartial.Authority);
    }
    static void Forget(Task t) { t.ContinueWith(x => { var e = x.Exception; }, TaskContinuationOptions.OnlyOnFaulted); }
    static async Task<bool> IsPrintBench(string url, int ms) {
      try {
        var r = (HttpWebRequest)WebRequest.Create(url + "/manifest.webmanifest"); r.AllowAutoRedirect = false; if (url.StartsWith("http:")) r.Proxy = null;
        var ask = r.GetResponseAsync(); if (await Task.WhenAny(ask, Task.Delay(ms)) != ask) { Forget(ask); r.Abort(); return false; }
        using (var a = await ask) using (var s = new StreamReader(a.GetResponseStream())) { var b = new char[400]; int n = await s.ReadBlockAsync(b, 0, 400); return new string(b, 0, n).Contains("\"Print Bench\""); }
      } catch (Exception) { return false; }
    }
    async Task Try(string typed) {
      string url = Tidy(typed); if (url == null) { Say("That is not an address. It looks like 192.168.1.20 or https://name.ts.net.", true); return; }
      go.Enabled = find.Enabled = false; Say("Looking for Print Bench at " + url + "…", false);
      bool yes = await IsPrintBench(url, 8000); go.Enabled = find.Enabled = true;
      if (!yes) { Say("Print Bench did not answer at " + url + ". Check the address, that the server is running, and that this PC is on the same network or on Tailscale.", true); return; }
      Say("", false); if (Chosen != null) Chosen(url);
    }
    async Task Find() {
      go.Enabled = find.Enabled = false; found.Controls.Clear(); Say("Looking on your home network…", false);
      var hosts = new HashSet<string> { "127.0.0.1" };
      foreach (var n in NetworkInterface.GetAllNetworkInterfaces().Where(x => x.OperationalStatus == OperationalStatus.Up && x.NetworkInterfaceType != NetworkInterfaceType.Loopback && x.GetIPProperties().GatewayAddresses.Any(g => g.Address.AddressFamily == AddressFamily.InterNetwork)))
        foreach (var a in n.GetIPProperties().UnicastAddresses.Where(x => x.Address.AddressFamily == AddressFamily.InterNetwork)) { var b = a.Address.GetAddressBytes(); if (b[0] == 10 || (b[0] == 172 && b[1] >= 16 && b[1] < 32) || (b[0] == 192 && b[1] == 168)) for (int i = 1; i < 255; i++) hosts.Add(b[0] + "." + b[1] + "." + b[2] + "." + i); }
      var urls = (await Task.WhenAll(hosts.Select(Knock))).Where(x => x != null).ToList();
      go.Enabled = find.Enabled = true;
      Say(urls.Count == 0 ? "Nothing found. Type the address instead." : urls.Count == 1 ? "Found it:" : "Found these:", false);
      foreach (var u in urls) { var at = u; var b = Look.Button(u.Replace("http://", ""), false); b.Margin = new Padding(0, 0, 0, 8); b.Click += async (s, e) => await Try(at); found.Controls.Add(b); }
    }
    static async Task<string> Knock(string host) {
      using (var c = new TcpClient()) try { var t = c.ConnectAsync(host, 8484); if (await Task.WhenAny(t, Task.Delay(1500)) != t) { Forget(t); return null; } await t; } catch (Exception) { return null; }
      string url = "http://" + host + ":8484"; return await IsPrintBench(url, 4000) ? url : null;
    }
  }

  /// <summary>Runs the Print Bench desktop helper without a window: it opens models in your slicer, slices, and sends files.</summary>
  class Helper {
    readonly string dir = Path.Combine(Program.Home, "helper"); readonly Memory memory; readonly Control ui; Process p; int turn;
    public string State = "off"; public event Action Changed;
    public Helper(Memory m, Control c) { memory = m; ui = c; }
    string Script { get { var f = Path.Combine(dir, "Print Bench Desktop", "app", "desktop", "desktop.js"); return File.Exists(f) ? f : null; } }
    void Set(string s) { State = s; if (Changed != null) Changed(); }
    void Empty() { for (int i = 0; Directory.Exists(dir); i++) try { Directory.Delete(dir, true); } catch (IOException) { if (i > 10) throw; Thread.Sleep(200); } }
    public void Install(byte[] zip) {
      Stop(); Empty();
      string root = Path.GetFullPath(dir) + Path.DirectorySeparatorChar;
      using (var z = new ZipArchive(new MemoryStream(zip))) foreach (var e in z.Entries.Where(x => x.Name != "")) {
        string to = Path.GetFullPath(Path.Combine(dir, e.FullName)); if (!to.StartsWith(root, StringComparison.OrdinalIgnoreCase)) throw new InvalidDataException("That is not the Print Bench helper.");
        Directory.CreateDirectory(Path.GetDirectoryName(to)); using (var from = e.Open()) using (var f = File.Create(to)) from.CopyTo(f);
      }
      if (Script == null) throw new InvalidDataException("That is not the Print Bench helper.");
      memory["helper"] = "on"; Start();
    }
    static string Node() {
      var at = (Environment.GetEnvironmentVariable("PATH") ?? "").Split(';').Concat(new[] { Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "nodejs") });
      foreach (var d in at) try { var f = Path.Combine(d.Trim().Trim('"'), "node.exe"); if (Path.IsPathRooted(f) && File.Exists(f)) { var v = FileVersionInfo.GetVersionInfo(f); if (v.FileMajorPart > 22 || (v.FileMajorPart == 22 && v.FileMinorPart >= 13)) return f; } } catch (ArgumentException) { /* not a folder */ }
      return null;
    }
    public void Start() {
      if (memory["helper"] != "on" || Script == null) { Set("off"); return; }
      string node = Node(); if (node == null) { Set("node"); return; }
      int mine = ++turn; string log = Path.Combine(Program.Home, "helper.log"), last = ""; object gate = new object();
      var i = new ProcessStartInfo(node, "\"" + Script + "\"") { UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true, StandardOutputEncoding = Encoding.UTF8, StandardErrorEncoding = Encoding.UTF8, WorkingDirectory = Path.GetDirectoryName(Script) };
      i.EnvironmentVariables["PRINT_BENCH_APP"] = "1"; // the app shows the alerts and starts with Windows, not the helper
      if (!string.IsNullOrEmpty(Program.Trial)) { string pc = Path.Combine(Program.Home, "pc"); Directory.CreateDirectory(Path.Combine(pc, "Downloads")); i.EnvironmentVariables["USERPROFILE"] = pc; i.EnvironmentVariables["APPDATA"] = pc; }
      try { if (File.Exists(log) && new FileInfo(log).Length > 500000) File.Delete(log); } catch (IOException) { /* next time */ }
      DataReceivedEventHandler note = (s, e) => { if (e.Data == null) return; lock (gate) { if (e.Data != "") last = e.Data; try { File.AppendAllText(log, DateTime.Now.ToString("s") + " " + e.Data + "\r\n"); } catch (IOException) { /* only a log */ } } };
      p = new Process { StartInfo = i, EnableRaisingEvents = true }; p.OutputDataReceived += note; p.ErrorDataReceived += note;
      p.Exited += (s, e) => {
        int code; try { ((Process)s).WaitForExit(); code = ((Process)s).ExitCode; } catch (InvalidOperationException) { return; }
        if (mine != turn) return;
        try { ui.BeginInvoke(new Action(async () => {
          if (mine != turn) return;
          if (code == 2) { Set(last.Contains("already running") ? "busy" : "stopped"); return; }
          await Task.Delay(5000); if (mine == turn) Start(); })); } catch (InvalidOperationException) { /* closing */ }
      };
      p.Start(); p.BeginOutputReadLine(); p.BeginErrorReadLine(); Set("on");
    }
    public void Stop() { turn++; try { if (p != null && !p.HasExited) { p.Kill(); p.WaitForExit(3000); } } catch (Exception) { /* it was gone */ } p = null; }
    public void Off() { Stop(); memory["helper"] = null; try { Empty(); } catch (IOException) { /* replaced the next time */ } Set("off"); }
  }

  /// <summary>The bar on the taskbar button.</summary>
  static class Taskbar {
    [ComImport, Guid("ea1afb91-9e28-4b86-90e9-9e9f8a5eefaf"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface ITaskbarList3 { void HrInit(); void AddTab(IntPtr h); void DeleteTab(IntPtr h); void ActivateTab(IntPtr h); void SetActiveAlt(IntPtr h); void MarkFullscreenWindow(IntPtr h, [MarshalAs(UnmanagedType.Bool)] bool f); void SetProgressValue(IntPtr h, ulong done, ulong total); void SetProgressState(IntPtr h, int state); }
    [ComImport, Guid("56fdf344-fd6d-11d0-958a-006097c9a090"), ClassInterface(ClassInterfaceType.None)] class TaskbarList { }
    static ITaskbarList3 bar;
    public static void Show(IntPtr h, int v, bool held) {
      try {
        if (bar == null) { bar = (ITaskbarList3)new TaskbarList(); bar.HrInit(); }
        if (v < 0) { bar.SetProgressState(h, 0); return; }
        bar.SetProgressState(h, held ? 8 : 2); bar.SetProgressValue(h, (ulong)Math.Min(100, v), 100);
      } catch (Exception) { /* no taskbar */ }
    }
  }
}
