// Print Bench for Windows: a window of its own around the page of your Print Bench server, with an icon next to the
// clock, Windows notifications, the progress of the print on the taskbar, and the desktop helper built in.
// One file that installs itself for the current user. "npm run apps" builds it with the C# compiler that comes with
// Windows, so the code keeps to C# 5. This file starts and installs it; Window.cs is the app itself.
using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Pipes;
using System.Linq;
using System.Net;
using System.Reflection;
using System.Runtime.CompilerServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

namespace PrintBench {
  static class Program {
    public const string Name = "Print Bench";
    public static readonly string Version = Assembly.GetExecutingAssembly().GetName().Version.ToString(3);
    static readonly string Local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
    /// <summary>For trying it out without touching an installed copy: PRINT_BENCH_HOME is a folder for everything it keeps.</summary>
    public static readonly string Trial = Environment.GetEnvironmentVariable("PRINT_BENCH_HOME");
    public static readonly string Home = string.IsNullOrEmpty(Trial) ? Path.Combine(Local, "Print Bench App") : Trial;
    static readonly string Dir = Path.Combine(Local, "Programs", Name), Exe = Path.Combine(Dir, Name + ".exe");
    static readonly string Menu = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs), Name + ".lnk");
    static readonly string Desk = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), Name + ".lnk");
    static readonly string Send = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.SendTo), Name + ".lnk");
    const string Gone = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\PrintBenchApp", AtStart = @"Software\Microsoft\Windows\CurrentVersion\Run";
    static string Pipe { get { return "print-bench-app-" + Environment.UserName.ToLowerInvariant() + (string.IsNullOrEmpty(Trial) ? "" : "-" + (uint)Trial.ToLowerInvariant().GetHashCode()); } }
    public static bool Installed { get { return string.Equals(Application.ExecutablePath, Exe, StringComparison.OrdinalIgnoreCase); } }

    [STAThread]
    static int Main(string[] args) {
      AppDomain.CurrentDomain.AssemblyResolve += FromInside;
      ServicePointManager.SecurityProtocol |= SecurityProtocolType.Tls12; ServicePointManager.DefaultConnectionLimit = 300; ServicePointManager.Expect100Continue = false;
      Application.EnableVisualStyles(); Application.SetCompatibleTextRenderingDefault(false);
      if (args.Contains("--uninstall")) return Uninstall(args.Contains("--quiet"));
      var files = args.Where(File.Exists).Select(Path.GetFullPath).ToList();
      if (!Installed && string.IsNullOrEmpty(Trial) && !args.Contains("--portable") && files.Count == 0) return Install();
      bool first; var only = new Mutex(true, Pipe, out first);
      if (!first) { Tell(files.Count > 0 ? string.Join("\n", files.Select(f => "send\t" + f)) : "show"); return 0; }
      Run(args.Contains("--hidden"), files); GC.KeepAlive(only); return 0;
    }
    [MethodImpl(MethodImplOptions.NoInlining)]
    static void Run(bool hidden, System.Collections.Generic.List<string> files) {
      Directory.CreateDirectory(Home);
      var w = new MainWindow(hidden, files); var h = w.Handle; // made here, so that other threads can reach it
      Listen(w); Application.Run(w);
    }
    /// <summary>The parts of Microsoft's WebView2 package travel inside this file.</summary>
    static Assembly FromInside(object s, ResolveEventArgs e) {
      using (var r = Assembly.GetExecutingAssembly().GetManifestResourceStream(new AssemblyName(e.Name).Name + ".dll")) {
        if (r == null) return null;
        var b = new MemoryStream(); r.CopyTo(b); return Assembly.Load(b.ToArray());
      }
    }
    public static string Loader() {
      string dir = Path.Combine(Home, "parts"), to = Path.Combine(dir, "WebView2Loader.dll"); Directory.CreateDirectory(dir);
      using (var r = Assembly.GetExecutingAssembly().GetManifestResourceStream("WebView2Loader.dll"))
        if (!File.Exists(to) || new FileInfo(to).Length != r.Length) using (var f = File.Create(to)) r.CopyTo(f);
      return dir;
    }
    public static Icon Logo(int size) { using (var r = Assembly.GetExecutingAssembly().GetManifestResourceStream("logo.ico")) return new Icon(r, size, size); }

    // ---- one copy at a time: a second start hands over what it was asked to do
    static void Tell(string what) {
      try { using (var p = new NamedPipeClientStream(".", Pipe, PipeDirection.Out)) { p.Connect(1500); var b = Encoding.UTF8.GetBytes(what); p.Write(b, 0, b.Length); } } catch (Exception) { /* not running */ }
    }
    static void Listen(MainWindow w) {
      var t = new Thread(() => {
        while (true) try {
          string said; using (var p = new NamedPipeServerStream(Pipe, PipeDirection.In, 1)) { p.WaitForConnection(); using (var r = new StreamReader(p, Encoding.UTF8)) said = r.ReadToEnd(); }
          w.BeginInvoke(new Action(() => w.Asked(said.Split('\n'))));
        } catch (Exception) { Thread.Sleep(500); }
      }); t.IsBackground = true; t.Start();
    }

    // ---- installing, for this user only, so no administrator is needed
    static int Install() {
      bool update = File.Exists(Exe);
      using (var d = new InstallDialog(update)) {
        var said = d.ShowDialog();
        if (said == DialogResult.Ignore) { Process.Start(Application.ExecutablePath, "--portable"); return 0; }
        if (said != DialogResult.OK) return 1;
        try {
          Directory.CreateDirectory(Dir); Tell("quit");
          for (int i = 0; ; i++) try { File.WriteAllBytes(Exe, File.ReadAllBytes(Application.ExecutablePath)); break; } catch (IOException) { if (i > 40) throw; Thread.Sleep(250); }
          Link(Menu); Link(Send); if (d.OnDesktop) Link(Desk);
          using (var k = Registry.CurrentUser.CreateSubKey(Gone)) {
            k.SetValue("DisplayName", Name); k.SetValue("DisplayVersion", Version); k.SetValue("Publisher", Name); k.SetValue("DisplayIcon", Exe); k.SetValue("InstallLocation", Dir);
            k.SetValue("UninstallString", "\"" + Exe + "\" --uninstall"); k.SetValue("QuietUninstallString", "\"" + Exe + "\" --uninstall --quiet");
            k.SetValue("EstimatedSize", (int)(new FileInfo(Exe).Length / 1024), RegistryValueKind.DWord); k.SetValue("NoModify", 1, RegistryValueKind.DWord); k.SetValue("NoRepair", 1, RegistryValueKind.DWord);
          }
          if (!update && d.AtStart) StartWithWindows = true;
          Process.Start(Exe); return 0;
        } catch (Exception e) { MessageBox.Show("Print Bench could not be installed: " + e.Message, Name, MessageBoxButtons.OK, MessageBoxIcon.Warning); return 1; }
      }
    }
    static int Uninstall(bool quiet) {
      if (!Installed) return 1;
      if (!quiet && MessageBox.Show("Remove Print Bench from this PC? Your printers, files and history stay on your server.", Name, MessageBoxButtons.OKCancel, MessageBoxIcon.Question) != DialogResult.OK) return 1;
      Tell("quit"); StartWithWindows = false;
      foreach (var f in new[] { Menu, Desk, Send }) try { File.Delete(f); } catch (Exception) { /* not there */ }
      Registry.CurrentUser.DeleteSubKeyTree(Gone, false);
      // A running program can't delete itself, so a small command does it a moment later.
      Process.Start(new ProcessStartInfo("cmd.exe", "/d /c ping -n 5 127.0.0.1 >nul & rd /s /q \"" + Dir + "\" & rd /s /q \"" + Path.Combine(Local, "Print Bench App") + "\"") { CreateNoWindow = true, UseShellExecute = false, WorkingDirectory = Path.GetTempPath() });
      return 0;
    }
    static void Link(string at) {
      dynamic sh = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell")), l = sh.CreateShortcut(at);
      l.TargetPath = Exe; l.WorkingDirectory = Dir; l.IconLocation = Exe + ",0"; l.Description = "See and control your 3D printers"; l.Save();
    }
    static string Line { get { return "\"" + Exe + "\" --hidden"; } }
    public static bool StartWithWindows {
      get { using (var k = Registry.CurrentUser.OpenSubKey(AtStart)) return k != null && (k.GetValue("Print Bench App") as string) == Line; }
      set { using (var k = Registry.CurrentUser.CreateSubKey(AtStart)) { if (value) k.SetValue("Print Bench App", Line); else k.DeleteValue("Print Bench App", false); } }
    }
  }

  class InstallDialog : Form {
    readonly CheckBox desk = Box("Put an icon on the desktop"), start = Box("Start with Windows, so alerts always arrive");
    public bool OnDesktop { get { return desk.Checked; } }
    public bool AtStart { get { return start.Checked; } }
    static CheckBox Box(string t) { return new CheckBox { Text = t, Checked = true, AutoSize = true, ForeColor = Look.Ink, Font = Look.Text(10), Margin = new Padding(3, 3, 3, 8) }; }
    public InstallDialog(bool update) {
      AutoScaleDimensions = new SizeF(96, 96); AutoScaleMode = AutoScaleMode.Dpi;
      Text = Program.Name; Icon = Program.Logo(32); BackColor = Look.Dark; FormBorderStyle = FormBorderStyle.FixedDialog; MaximizeBox = false; MinimizeBox = false; StartPosition = FormStartPosition.CenterScreen; AutoSize = true; AutoSizeMode = AutoSizeMode.GrowAndShrink;
      var box = new FlowLayoutPanel { FlowDirection = FlowDirection.TopDown, AutoSize = true, WrapContents = false, Padding = new Padding(28, 24, 28, 22) };
      box.Controls.Add(Look.Picture(56));
      box.Controls.Add(Look.Label(update ? "Update Print Bench" : "Install Print Bench", 16, Look.Ink, true));
      box.Controls.Add(Look.Label(update ? "Version " + Program.Version + " replaces the one you have. You stay signed in." : "Print Bench in its own window, connected to your server. It is installed for you only and needs no administrator.", 10, Look.Dim));
      if (update) desk.Checked = false; else { box.Controls.Add(desk); box.Controls.Add(start); }
      var row = new FlowLayoutPanel { AutoSize = true, Margin = new Padding(0, 10, 0, 0) }; Button ok = Look.Button(update ? "Update" : "Install", true), run = Look.Button("Run without installing", false), no = Look.Button("Cancel", false);
      ok.DialogResult = DialogResult.OK; run.DialogResult = DialogResult.Ignore; no.DialogResult = DialogResult.Cancel;
      row.Controls.Add(ok); if (!update) row.Controls.Add(run); row.Controls.Add(no); box.Controls.Add(row);
      Controls.Add(box); AcceptButton = ok; CancelButton = no; Look.Title(this, true);
    }
  }
}
