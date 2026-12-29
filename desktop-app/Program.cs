using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Runtime.InteropServices;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace ManiFlixDesktop
{
    internal static class NativeMethods
    {
        [DllImport("dwmapi.dll")]
        internal static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int attrValue, int attrSize);

        internal static void EnableDarkTitleBar(IntPtr hwnd)
        {
            try
            {
                int useDark = 1;
                if (DwmSetWindowAttribute(hwnd, 20, ref useDark, sizeof(int)) != 0)
                    DwmSetWindowAttribute(hwnd, 19, ref useDark, sizeof(int));
            }
            catch { }
        }
    }

    internal class ManiFlixForm : Form
    {
        private readonly WebView2 webView;
        private readonly string appRoot;
        private Process bridgeProc;
        private Process stremioProc;
        private FormBorderStyle prevBorderStyle = FormBorderStyle.Sizable;
        private FormWindowState prevWindowState = FormWindowState.Normal;
        private Rectangle prevBounds;
        private bool isFullscreen = false;

        private const string GITHUB_PAGES_BASE = "https://manipicchu.github.io/maniflix/";
        private static readonly string[] SYNC_FILES = new[]
        {
            "index.html",
            "styles.css",
            "js/app.js",
            "js/stremio.js",
            "js/sync.js",
            "js/player.js",
            "js/storage.js",
            "js/ads.js"
        };

        public ManiFlixForm()
        {
            appRoot = AppDomain.CurrentDomain.BaseDirectory;
            Text = "ManiFlix";
            BackColor = Color.FromArgb(12, 12, 11);
            Width = 1360;
            Height = 840;
            MinimumSize = new Size(920, 600);
            StartPosition = FormStartPosition.CenterScreen;

            try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { }

            webView = new WebView2
            {
                Dock = DockStyle.Fill,
                DefaultBackgroundColor = Color.FromArgb(12, 12, 11)
            };
            Controls.Add(webView);

            HandleCreated += (s, e) => NativeMethods.EnableDarkTitleBar(Handle);
            Load += async (s, e) => await InitializeAppAsync();
            FormClosed += (s, e) => CleanupBackgroundProcesses();
        }

        private async Task InitializeAppAsync()
        {
            try
            {
                // Run local background services + WebView2 environment creation IN PARALLEL for instant startup!
                var bgTask = Task.Run(() => EnsureBackgroundServices());

                string userDataDir = Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                    "ManiFlix",
                    "WebView2"
                );
                Directory.CreateDirectory(userDataDir);

                var envOptions = new CoreWebView2EnvironmentOptions("--autoplay-policy=no-user-gesture-required");
                var env = await CoreWebView2Environment.CreateAsync(null, userDataDir, envOptions);
                await webView.EnsureCoreWebView2Async(env);

                var settings = webView.CoreWebView2.Settings;
                settings.AreDefaultContextMenusEnabled = false;
                settings.AreBrowserAcceleratorKeysEnabled = false;
                settings.IsStatusBarEnabled = false;
                settings.IsZoomControlEnabled = false;
                settings.AreDevToolsEnabled = false;
                settings.IsSwipeNavigationEnabled = false;

                webView.CoreWebView2.ContainsFullScreenElementChanged += (sender, args) =>
                {
                    if (webView.CoreWebView2.ContainsFullScreenElement) EnterFullscreen();
                    else ExitFullscreen();
                };

                webView.CoreWebView2.NewWindowRequested += (sender, args) =>
                {
                    args.Handled = true;
                    if (!string.IsNullOrEmpty(args.Uri) && args.Uri.StartsWith("http", StringComparison.OrdinalIgnoreCase))
                    {
                        try { Process.Start(new ProcessStartInfo(args.Uri) { UseShellExecute = true }); } catch { }
                    }
                };

                await bgTask;

                // ALWAYS serve via local HTTP loopback (http://127.0.0.1:8765/) so Stremio HLS (127.0.0.1:11471)
                // NEVER hits HTTPS->HTTP Mixed Content blocks!
                webView.CoreWebView2.Navigate("http://127.0.0.1:8765/");

                // Silently fetch latest UI updates from GitHub Pages in the background for next launch
                Task.Run(() => SyncUpdatesFromGitHubPages());
            }
            catch (Exception ex)
            {
                MessageBox.Show("ManiFlix başlatılamadı:\n" + ex.Message, "ManiFlix", MessageBoxButtons.OK, MessageBoxIcon.Error);
            }
        }

        private void SyncUpdatesFromGitHubPages()
        {
            // Skip self-overwrite in owner's git dev folder
            if (Directory.Exists(Path.Combine(appRoot, ".git"))) return;
            try
            {
                ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12;
                using (var wc = new WebClient())
                {
                    wc.Encoding = System.Text.Encoding.UTF8;
                    foreach (var rel in SYNC_FILES)
                    {
                        try
                        {
                            string remoteUrl = GITHUB_PAGES_BASE + rel + "?t=" + DateTimeOffset.UtcNow.ToUnixTimeSeconds();
                            string content = wc.DownloadString(remoteUrl);
                            if (string.IsNullOrEmpty(content) || content.Length < 40) continue;
                            string localPath = Path.Combine(appRoot, rel.Replace('/', Path.DirectorySeparatorChar));
                            Directory.CreateDirectory(Path.GetDirectoryName(localPath));
                            File.WriteAllText(localPath, content, new System.Text.UTF8Encoding(false));
                        }
                        catch { }
                    }
                }
            }
            catch { }
        }

        private string FindStremioRuntime(out string serverJsDir, out string serviceExe)
        {
            serverJsDir = null;
            serviceExe = null;
            string localApp = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            string progFiles = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles);
            string progFiles86 = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86);

            string[] dirs = new[]
            {
                Path.Combine(localApp, "Programs", "Stremio"),
                Path.Combine(localApp, "Programs", "StremioService"),
                Path.Combine(localApp, "Programs", "LNV", "Stremio-4"),
                Path.Combine(progFiles, "StremioService"),
                Path.Combine(progFiles86, "StremioService"),
                Path.Combine(progFiles, "Stremio"),
            };

            foreach (var d in dirs)
            {
                if (!Directory.Exists(d)) continue;
                string svc = Path.Combine(d, "stremio-service.exe");
                if (serviceExe == null && File.Exists(svc)) serviceExe = svc;
                string rt = Path.Combine(d, "stremio-runtime.exe");
                if (File.Exists(rt))
                {
                    if (File.Exists(Path.Combine(d, "server.js"))) serverJsDir = d;
                    return rt;
                }
            }
            return null;
        }

        private void EnsureBackgroundServices()
        {
            string serverJsDir, serviceExe;
            string runtimeExe = FindStremioRuntime(out serverJsDir, out serviceExe);

            // 1. Start Stremio streaming engine (11470) silently if not running
            if (!IsHttpAlive("http://127.0.0.1:11470/settings"))
            {
                if (runtimeExe != null && serverJsDir != null)
                {
                    stremioProc = StartHiddenProcess(runtimeExe, "server.js", serverJsDir);
                }
                else if (serviceExe != null)
                {
                    stremioProc = StartHiddenProcess(serviceExe, "", Path.GetDirectoryName(serviceExe));
                }
            }

            // 2. Start ManiFlix CORS Bridge + Local Static Server (8765 & 11471)
            if (!IsHttpAlive("http://127.0.0.1:11471/local-api/status"))
            {
                string bridgeScript = Path.Combine(appRoot, "host-bridge.js");
                string nodeExe = runtimeExe ?? "node.exe";
                if (File.Exists(bridgeScript))
                {
                    bridgeProc = StartHiddenProcess(nodeExe, "\"" + bridgeScript + "\"", appRoot);
                    for (int i = 0; i < 16; i++)
                    {
                        if (IsHttpAlive("http://127.0.0.1:8765/")) break;
                        Thread.Sleep(150);
                    }
                }
            }
        }

        private static Process StartHiddenProcess(string fileName, string arguments, string workingDir)
        {
            try
            {
                return Process.Start(new ProcessStartInfo
                {
                    FileName = fileName,
                    Arguments = arguments,
                    WorkingDirectory = workingDir,
                    UseShellExecute = false,
                    CreateNoWindow = true,
                    WindowStyle = ProcessWindowStyle.Hidden
                });
            }
            catch { return null; }
        }

        private static bool IsHttpAlive(string url)
        {
            try
            {
                var req = (HttpWebRequest)WebRequest.Create(url);
                req.Timeout = 450;
                req.Method = "GET";
                using (var resp = (HttpWebResponse)req.GetResponse())
                    return (int)resp.StatusCode >= 200 && (int)resp.StatusCode < 400;
            }
            catch { return false; }
        }

        private void EnterFullscreen()
        {
            if (isFullscreen) return;
            isFullscreen = true;
            prevBorderStyle = FormBorderStyle;
            prevWindowState = WindowState;
            prevBounds = Bounds;
            FormBorderStyle = FormBorderStyle.None;
            WindowState = FormWindowState.Normal;
            Bounds = Screen.FromControl(this).Bounds;
            TopMost = true;
        }

        private void ExitFullscreen()
        {
            if (!isFullscreen) return;
            isFullscreen = false;
            TopMost = false;
            FormBorderStyle = prevBorderStyle;
            WindowState = prevWindowState;
            if (prevWindowState == FormWindowState.Normal) Bounds = prevBounds;
        }

        private void CleanupBackgroundProcesses()
        {
            try { if (bridgeProc != null && !bridgeProc.HasExited) bridgeProc.Kill(); } catch { }
            try { if (stremioProc != null && !stremioProc.HasExited) stremioProc.Kill(); } catch { }
        }
    }

    internal static class Program
    {
        [STAThread]
        private static void Main()
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new ManiFlixForm());
        }
    }
}
