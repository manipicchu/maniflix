using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.Net;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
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
        private const string APP_VERSION = "1.2.1";
        private const string GITHUB_RAW_BASE = "https://raw.githubusercontent.com/manipicchu/maniflix/main/";
        private const string VERSION_URL = GITHUB_RAW_BASE + "version.json";
        private const string DEFAULT_BROWSER_URL = "https://www.google.com/";

        // Video event observer injected into every page opened in the isolated browser view
        private const string VIDEO_SYNC_INJECT_JS = @"
(function(){
  if (window.__mfVideoSyncHooked) return;
  window.__mfVideoSyncHooked = true;
  window.__mfApplyingSync = false;
  var lastEmit = 0;

  function getMainVideo() {
    var vids = Array.prototype.slice.call(document.querySelectorAll('video'));
    if (!vids.length) return null;
    vids.sort(function(a, b) {
      var ra = a.getBoundingClientRect();
      var rb = b.getBoundingClientRect();
      return (rb.width * rb.height) - (ra.width * ra.height);
    });
    return vids[0];
  }

  function emit(action, v) {
    if (window.__mfApplyingSync || !v) return;
    var now = Date.now();
    if (action === 'seeked' && now - lastEmit < 350) return;
    lastEmit = now;
    try {
      window.chrome.webview.postMessage(JSON.stringify({
        type: 'video_event',
        action: action,
        time: isFinite(v.currentTime) ? v.currentTime : 0,
        playing: !v.paused
      }));
    } catch (e) {}
  }

  function bindVideo(v) {
    if (!v || v.__mfBound) return;
    v.__mfBound = true;
    v.addEventListener('play', function(){ emit('play', v); });
    v.addEventListener('pause', function(){ emit('pause', v); });
    v.addEventListener('seeked', function(){ emit('seeked', v); });
  }

  document.addEventListener('DOMContentLoaded', function(){
    document.querySelectorAll('video').forEach(bindVideo);
  });
  setInterval(function(){
    document.querySelectorAll('video').forEach(bindVideo);
  }, 1500);

  window.__mfSyncVideo = function(action, time, playing) {
    var v = getMainVideo();
    if (!v) return;
    window.__mfApplyingSync = true;
    try {
      if (typeof time === 'number' && isFinite(time) && Math.abs((v.currentTime || 0) - time) > 1.2) {
        v.currentTime = time;
      }
      if (playing && v.paused) {
        var p = v.play();
        if (p && p.catch) p.catch(function(){});
      } else if (!playing && !v.paused) {
        v.pause();
      }
    } catch (e) {}
    setTimeout(function(){ window.__mfApplyingSync = false; }, 450);
  };
})();";

        private readonly WebView2 webView;
        private readonly Panel browserPanel;
        private readonly Panel browserToolbar;
        private readonly TextBox urlBox;
        private readonly WebView2 browserView;
        private readonly Label updateOverlayLabel;

        private readonly string appRoot;
        private readonly string localDataRoot;

        private Process bridgeProc;
        private Process stremioProc;

        private FormBorderStyle prevBorderStyle = FormBorderStyle.Sizable;
        private FormWindowState prevWindowState = FormWindowState.Normal;
        private Rectangle prevBounds;
        private bool isFullscreen = false;

        private bool browserInitialized = false;
        private bool browserInitializing = false;
        private bool browserOpen = false;
        private string pendingBrowserUrl = null;
        private DateTime suppressNavEchoUntil = DateTime.MinValue;
        private string lastReportedBrowserUrl = "";

        public ManiFlixForm()
        {
            appRoot = AppDomain.CurrentDomain.BaseDirectory;
            localDataRoot = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "ManiFlix"
            );

            Text = "ManiFlix";
            BackColor = Color.FromArgb(12, 12, 11);
            Width = 1360;
            Height = 840;
            MinimumSize = new Size(920, 600);
            StartPosition = FormStartPosition.CenterScreen;

            try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { }

            // Main ManiFlix UI WebView2
            webView = new WebView2
            {
                Dock = DockStyle.Fill,
                DefaultBackgroundColor = Color.FromArgb(12, 12, 11)
            };

            // Isolated Embedded Google / Web Browser Panel (positioned over #playerShell)
            browserPanel = new Panel
            {
                Visible = false,
                BackColor = Color.FromArgb(16, 16, 15)
            };

            browserToolbar = new Panel
            {
                Dock = DockStyle.Top,
                Height = 38,
                BackColor = Color.FromArgb(20, 20, 18),
                Padding = new Padding(6, 5, 6, 5)
            };

            var btnBack = CreateNavButton("\u2190", "Geri", 30);
            var btnFwd = CreateNavButton("\u2192", "İleri", 30);
            var btnReload = CreateNavButton("\u21BB", "Yenile", 30);
            var btnGoogle = CreateNavButton("Google", "Google ana sayfa", 58);
            var btnClose = CreateNavButton("Kapat", "Tarayıcıyı kapat", 58);
            btnClose.BackColor = Color.FromArgb(175, 30, 36);
            btnClose.ForeColor = Color.White;

            urlBox = new TextBox
            {
                BorderStyle = BorderStyle.FixedSingle,
                BackColor = Color.FromArgb(12, 12, 11),
                ForeColor = Color.FromArgb(239, 236, 230),
                Font = new Font("Segoe UI", 9.5f, FontStyle.Regular),
                Text = DEFAULT_BROWSER_URL
            };

            btnBack.Click += (s, e) => { if (browserView.CoreWebView2 != null && browserView.CoreWebView2.CanGoBack) browserView.CoreWebView2.GoBack(); };
            btnFwd.Click += (s, e) => { if (browserView.CoreWebView2 != null && browserView.CoreWebView2.CanGoForward) browserView.CoreWebView2.GoForward(); };
            btnReload.Click += (s, e) => { if (browserView.CoreWebView2 != null) browserView.CoreWebView2.Reload(); };
            btnGoogle.Click += (s, e) => NavigateBrowser(DEFAULT_BROWSER_URL, false);
            btnClose.Click += (s, e) => CloseBrowser(true);

            urlBox.KeyDown += (s, e) =>
            {
                if (e.KeyCode == Keys.Enter)
                {
                    e.SuppressKeyPress = true;
                    string target = NormalizeUserInputToUrl(urlBox.Text);
                    NavigateBrowser(target, false);
                }
            };

            browserToolbar.Controls.Add(btnBack);
            browserToolbar.Controls.Add(btnFwd);
            browserToolbar.Controls.Add(btnReload);
            browserToolbar.Controls.Add(urlBox);
            browserToolbar.Controls.Add(btnGoogle);
            browserToolbar.Controls.Add(btnClose);

            Action layoutToolbar = () =>
            {
                int h = 26;
                int y = 6;
                int x = 6;
                btnBack.SetBounds(x, y, 30, h); x += 34;
                btnFwd.SetBounds(x, y, 30, h); x += 34;
                btnReload.SetBounds(x, y, 30, h); x += 36;

                int rightX = browserToolbar.ClientSize.Width - 6;
                btnClose.SetBounds(rightX - 58, y, 58, h); rightX -= 64;
                btnGoogle.SetBounds(rightX - 58, y, 58, h); rightX -= 64;

                int urlW = Math.Max(120, rightX - x);
                urlBox.SetBounds(x, y + 1, urlW, h - 2);
            };
            browserToolbar.Resize += (s, e) => layoutToolbar();
            layoutToolbar();

            browserView = new WebView2
            {
                Dock = DockStyle.Fill,
                DefaultBackgroundColor = Color.FromArgb(16, 16, 15)
            };

            browserPanel.Controls.Add(browserView);
            browserPanel.Controls.Add(browserToolbar);

            // Subtle dark overlay label shown ONLY while downloading an update
            updateOverlayLabel = new Label
            {
                Visible = false,
                Dock = DockStyle.Fill,
                BackColor = Color.FromArgb(12, 12, 11),
                ForeColor = Color.FromArgb(239, 236, 230),
                Font = new Font("Segoe UI", 11f, FontStyle.Regular),
                TextAlign = ContentAlignment.MiddleCenter,
                Text = "ManiFlix güncelleniyor..."
            };

            Controls.Add(webView);
            Controls.Add(browserPanel);
            Controls.Add(updateOverlayLabel);
            browserPanel.BringToFront();
            updateOverlayLabel.BringToFront();

            HandleCreated += (s, e) => NativeMethods.EnableDarkTitleBar(Handle);
            Load += async (s, e) => await InitializeAppAsync();
            FormClosed += (s, e) => ShutdownCleanup();
        }

        private static Button CreateNavButton(string text, string tooltip, int width)
        {
            var btn = new Button
            {
                Text = text,
                Width = width,
                Height = 26,
                FlatStyle = FlatStyle.Flat,
                BackColor = Color.FromArgb(32, 32, 29),
                ForeColor = Color.FromArgb(230, 227, 221),
                Font = new Font("Segoe UI", 8.5f, FontStyle.Bold),
                Cursor = Cursors.Hand,
                TabStop = false
            };
            btn.FlatAppearance.BorderColor = Color.FromArgb(48, 48, 44);
            btn.FlatAppearance.BorderSize = 1;
            var tip = new ToolTip();
            tip.SetToolTip(btn, tooltip);
            return btn;
        }

        private static string NormalizeUserInputToUrl(string raw)
        {
            string s = (raw ?? "").Trim();
            if (string.IsNullOrEmpty(s)) return DEFAULT_BROWSER_URL;
            if (s.StartsWith("http://", StringComparison.OrdinalIgnoreCase) ||
                s.StartsWith("https://", StringComparison.OrdinalIgnoreCase))
                return s;

            // Domain-like (no spaces and has a dot)
            if (!s.Contains(" ") && s.Contains(".") && !s.StartsWith("."))
                return "https://" + s;

            return "https://www.google.com/search?q=" + Uri.EscapeDataString(s);
        }

        private async Task InitializeAppAsync()
        {
            try
            {
                // 1) Wipe stale disk caches BEFORE launching WebView2 (reclaims 40GB cache bloat immediately!)
                await Task.Run(() => CleanAllCaches());

                // 2) Check GitHub version.json on every startup (fast 2.5s timeout; auto-updates web files or exe!)
                bool restartingForUpdate = await CheckAndApplyGitHubUpdateAsync();
                if (restartingForUpdate) return;

                // 3) Start background services + main WebView2 in parallel for fast boot
                var bgTask = Task.Run(() => EnsureBackgroundServices());

                string userDataDir = Path.Combine(localDataRoot, "WebView2");
                Directory.CreateDirectory(userDataDir);

                // Cap Chromium disk cache to 50MB and disable media caching to disk!
                var envOptions = new CoreWebView2EnvironmentOptions(
                    "--autoplay-policy=no-user-gesture-required --disk-cache-size=52428800 --media-cache-size=1"
                );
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

                webView.CoreWebView2.WebMessageReceived += (sender, args) =>
                {
                    try { HandleMainWebMessage(args.TryGetWebMessageAsString()); }
                    catch { }
                };

                webView.CoreWebView2.NewWindowRequested += (sender, args) =>
                {
                    args.Handled = true;
                    if (!string.IsNullOrEmpty(args.Uri) && args.Uri.StartsWith("http", StringComparison.OrdinalIgnoreCase))
                    {
                        OpenOrNavigateBrowserAsync(args.Uri, false);
                    }
                };

                await bgTask;

                // ALWAYS serve via local HTTP loopback (http://127.0.0.1:8765/) so Stremio HLS (127.0.0.1:11471)
                // NEVER hits HTTPS->HTTP Mixed Content blocks!
                webView.CoreWebView2.Navigate("http://127.0.0.1:8765/");
            }
            catch (Exception ex)
            {
                MessageBox.Show("ManiFlix başlatılamadı:\n" + ex.Message, "ManiFlix", MessageBoxButtons.OK, MessageBoxIcon.Error);
            }
        }

        // ---- GITHUB AUTO-UPDATER (EVERY LAUNCH) ----
        private async Task<bool> CheckAndApplyGitHubUpdateAsync()
        {
            // Never overwrite owner's live git workspace
            if (Directory.Exists(Path.Combine(appRoot, ".git"))) return false;

            string json = await Task.Run(() => DownloadStringWithTimeout(
                VERSION_URL + "?t=" + DateTimeOffset.UtcNow.ToUnixTimeSeconds(), 2500));
            if (string.IsNullOrEmpty(json)) return false;

            string remoteVersion = ExtractJsonString(json, "version");
            string remoteExeVersion = ExtractJsonString(json, "exeVersion");
            string zipUrl = ExtractJsonString(json, "zipUrl");
            if (string.IsNullOrEmpty(remoteVersion)) return false;

            string versionFile = Path.Combine(appRoot, "version.txt");
            string localVersion = File.Exists(versionFile) ? File.ReadAllText(versionFile).Trim() : APP_VERSION;

            // Case A: Full EXE update required
            if (!string.IsNullOrEmpty(remoteExeVersion) &&
                !string.Equals(remoteExeVersion, APP_VERSION, StringComparison.OrdinalIgnoreCase) &&
                !string.IsNullOrEmpty(zipUrl))
            {
                SetUpdateOverlay(true, "ManiFlix yeni sürüm indiriliyor (v" + remoteVersion + ")...");
                bool launchedUpdater = await Task.Run(() => DownloadAndSpawnExeUpdater(zipUrl, remoteVersion));
                if (launchedUpdater)
                {
                    Application.Exit();
                    return true;
                }
                SetUpdateOverlay(false, "");
                return false;
            }

            // Case B: Web/Bridge files changed -> download before loading UI so it applies immediately!
            if (!string.Equals(remoteVersion, localVersion, StringComparison.OrdinalIgnoreCase))
            {
                List<string> files = ExtractJsonStringArray(json, "webFiles");
                if (files.Count > 0)
                {
                    SetUpdateOverlay(true, "ManiFlix güncelleniyor (v" + remoteVersion + ")...");
                    await Task.Run(() =>
                    {
                        bool anyOk = false;
                        long ts = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
                        foreach (string rel in files)
                        {
                            if (string.IsNullOrEmpty(rel) || rel.Contains("..")) continue;
                            string content = DownloadStringWithTimeout(GITHUB_RAW_BASE + rel + "?t=" + ts, 4500);
                            if (string.IsNullOrEmpty(content) || content.Length < 20) continue;
                            string localPath = Path.Combine(appRoot, rel.Replace('/', Path.DirectorySeparatorChar));
                            Directory.CreateDirectory(Path.GetDirectoryName(localPath));
                            File.WriteAllText(localPath, content, new UTF8Encoding(false));
                            anyOk = true;
                        }
                        if (anyOk)
                        {
                            try { File.WriteAllText(versionFile, remoteVersion, new UTF8Encoding(false)); } catch { }
                        }
                    });
                    SetUpdateOverlay(false, "");
                }
            }
            return false;
        }

        private void SetUpdateOverlay(bool visible, string text)
        {
            if (InvokeRequired)
            {
                BeginInvoke((Action)(() => SetUpdateOverlay(visible, text)));
                return;
            }
            if (!string.IsNullOrEmpty(text)) updateOverlayLabel.Text = text;
            updateOverlayLabel.Visible = visible;
            if (visible) updateOverlayLabel.BringToFront();
        }

        private bool DownloadAndSpawnExeUpdater(string zipUrl, string targetVersion)
        {
            try
            {
                ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12;
                string tempDir = Path.GetTempPath();
                string zipPath = Path.Combine(tempDir, "maniflix-update.zip");
                string extractDir = Path.Combine(tempDir, "maniflix-update-extract");
                string psPath = Path.Combine(tempDir, "maniflix-selfupdate.ps1");

                var req = (HttpWebRequest)WebRequest.Create(zipUrl);
                req.Timeout = 15000;
                req.ReadWriteTimeout = 30000;
                req.AllowAutoRedirect = true;
                req.UserAgent = "ManiFlix-Updater/" + APP_VERSION;

                using (var resp = (HttpWebResponse)req.GetResponse())
                using (var stream = resp.GetResponseStream())
                using (var fs = File.Create(zipPath))
                {
                    if (stream == null) return false;
                    stream.CopyTo(fs);
                }

                if (!File.Exists(zipPath) || new FileInfo(zipPath).Length < 50000) return false;

                int pid = Process.GetCurrentProcess().Id;
                string cleanRoot = appRoot.TrimEnd('\\');
                string psScript =
                    "$ErrorActionPreference = 'SilentlyContinue'\r\n" +
                    "for ($i = 0; $i -lt 30; $i++) {\r\n" +
                    "  if (-not (Get-Process -Id " + pid + " -ErrorAction SilentlyContinue)) { break }\r\n" +
                    "  Start-Sleep -Milliseconds 250\r\n" +
                    "}\r\n" +
                    "$zip = '" + zipPath.Replace("'", "''") + "'\r\n" +
                    "$ext = '" + extractDir.Replace("'", "''") + "'\r\n" +
                    "$dst = '" + cleanRoot.Replace("'", "''") + "'\r\n" +
                    "if (Test-Path $ext) { Remove-Item $ext -Recurse -Force }\r\n" +
                    "Expand-Archive -Path $zip -DestinationPath $ext -Force\r\n" +
                    "Get-ChildItem -Path $ext | Where-Object { $_.Name -notin @('local-data','owner.flag') } | ForEach-Object {\r\n" +
                    "  Copy-Item -Path $_.FullName -Destination $dst -Recurse -Force\r\n" +
                    "}\r\n" +
                    "Set-Content -Path (Join-Path $dst 'version.txt') -Value '" + targetVersion.Replace("'", "''") + "' -Encoding UTF8\r\n" +
                    "Remove-Item $zip -Force\r\n" +
                    "Remove-Item $ext -Recurse -Force\r\n" +
                    "Start-Process (Join-Path $dst 'ManiFlix.exe')\r\n";

                File.WriteAllText(psPath, psScript, new UTF8Encoding(false));

                Process.Start(new ProcessStartInfo
                {
                    FileName = "powershell.exe",
                    Arguments = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File \"" + psPath + "\"",
                    UseShellExecute = false,
                    CreateNoWindow = true,
                    WindowStyle = ProcessWindowStyle.Hidden
                });
                return true;
            }
            catch
            {
                return false;
            }
        }

        private static string DownloadStringWithTimeout(string url, int timeoutMs)
        {
            try
            {
                ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12;
                var req = (HttpWebRequest)WebRequest.Create(url);
                req.Timeout = timeoutMs;
                req.ReadWriteTimeout = timeoutMs;
                req.UserAgent = "ManiFlix/" + APP_VERSION;
                using (var resp = (HttpWebResponse)req.GetResponse())
                using (var sr = new StreamReader(resp.GetResponseStream(), Encoding.UTF8))
                {
                    return sr.ReadToEnd();
                }
            }
            catch { return null; }
        }

        // ---- BUILT-IN ISOLATED GOOGLE / WEB BROWSER BRIDGE ----
        private void HandleMainWebMessage(string raw)
        {
            if (string.IsNullOrEmpty(raw)) return;
            string msgType = ExtractJsonString(raw, "type");
            if (string.IsNullOrEmpty(msgType)) return;

            if (msgType == "browser_open")
            {
                string url = ExtractJsonString(raw, "url");
                bool remote = ExtractJsonBool(raw, "remote");
                ApplyBoundsFromJson(raw);
                OpenOrNavigateBrowserAsync(string.IsNullOrEmpty(url) ? DEFAULT_BROWSER_URL : url, remote);
            }
            else if (msgType == "browser_navigate")
            {
                string url = ExtractJsonString(raw, "url");
                bool remote = ExtractJsonBool(raw, "remote");
                if (!string.IsNullOrEmpty(url))
                {
                    OpenOrNavigateBrowserAsync(url, remote);
                }
            }
            else if (msgType == "browser_bounds")
            {
                ApplyBoundsFromJson(raw);
            }
            else if (msgType == "browser_set_visible")
            {
                bool vis = ExtractJsonBool(raw, "visible");
                if (browserOpen)
                {
                    browserPanel.Visible = vis;
                    if (vis) browserPanel.BringToFront();
                }
            }
            else if (msgType == "browser_close")
            {
                CloseBrowser(false);
            }
            else if (msgType == "browser_video_sync")
            {
                string action = ExtractJsonString(raw, "action");
                double time = ExtractJsonDouble(raw, "time", 0);
                bool playing = ExtractJsonBool(raw, "playing");
                ApplyBrowserVideoSync(action, time, playing);
            }
        }

        private void ApplyBoundsFromJson(string raw)
        {
            double x = ExtractJsonDouble(raw, "x", -1);
            double y = ExtractJsonDouble(raw, "y", -1);
            double w = ExtractJsonDouble(raw, "w", -1);
            double h = ExtractJsonDouble(raw, "h", -1);
            double vw = ExtractJsonDouble(raw, "vw", 0);
            double vh = ExtractJsonDouble(raw, "vh", 0);
            if (w <= 20 || h <= 20) return;

            double sx = vw > 0 ? (double)webView.Width / vw : 1.0;
            double sy = vh > 0 ? (double)webView.Height / vh : 1.0;

            int px = Math.Max(0, (int)Math.Round(x * sx));
            int py = Math.Max(0, (int)Math.Round(y * sy));
            int pw = Math.Max(200, (int)Math.Round(w * sx));
            int ph = Math.Max(160, (int)Math.Round(h * sy));

            browserPanel.SetBounds(px, py, pw, ph);
        }

        private async void OpenOrNavigateBrowserAsync(string url, bool fromRemote)
        {
            string target = NormalizeUserInputToUrl(url);
            browserOpen = true;
            if (browserPanel.Width < 100 || browserPanel.Height < 100)
            {
                // Fallback position over left video stage until JS sends exact bounds
                browserPanel.SetBounds(0, 50, Math.Max(400, ClientSize.Width - 340), Math.Max(300, ClientSize.Height - 120));
            }
            browserPanel.Visible = true;
            browserPanel.BringToFront();

            if (!browserInitialized)
            {
                pendingBrowserUrl = target;
                if (fromRemote) suppressNavEchoUntil = DateTime.UtcNow.AddSeconds(2.5);
                if (browserInitializing) return;
                browserInitializing = true;
                try
                {
                    string browserDataDir = Path.Combine(localDataRoot, "WebView2Browser");
                    Directory.CreateDirectory(browserDataDir);
                    var envOptions = new CoreWebView2EnvironmentOptions(
                        "--autoplay-policy=no-user-gesture-required --disk-cache-size=52428800 --media-cache-size=1"
                    );
                    var env = await CoreWebView2Environment.CreateAsync(null, browserDataDir, envOptions);
                    await browserView.EnsureCoreWebView2Async(env);

                    var s = browserView.CoreWebView2.Settings;
                    s.IsStatusBarEnabled = false;
                    s.AreDevToolsEnabled = false;
                    s.AreDefaultContextMenusEnabled = true;

                    await browserView.CoreWebView2.AddScriptToExecuteOnDocumentCreatedAsync(VIDEO_SYNC_INJECT_JS);

                    browserView.CoreWebView2.NewWindowRequested += (sender, args) =>
                    {
                        args.Handled = true;
                        if (!string.IsNullOrEmpty(args.Uri) &&
                            args.Uri.StartsWith("http", StringComparison.OrdinalIgnoreCase) &&
                            !args.Uri.StartsWith("about:", StringComparison.OrdinalIgnoreCase))
                        {
                            browserView.CoreWebView2.Navigate(args.Uri);
                        }
                    };

                    browserView.CoreWebView2.ContainsFullScreenElementChanged += (sender, args) =>
                    {
                        if (browserView.CoreWebView2.ContainsFullScreenElement) EnterFullscreen();
                        else ExitFullscreen();
                    };

                    browserView.CoreWebView2.SourceChanged += (sender, args) =>
                    {
                        string cur = browserView.CoreWebView2.Source ?? "";
                        if (string.IsNullOrEmpty(cur) || cur == "about:blank") return;
                        urlBox.Text = cur;
                        if (DateTime.UtcNow < suppressNavEchoUntil) return;
                        if (string.Equals(cur, lastReportedBrowserUrl, StringComparison.Ordinal)) return;
                        lastReportedBrowserUrl = cur;
                        PostJsonToMainUi("{\"type\":\"browser_navigated\",\"url\":" + JsonQuote(cur) + "}");
                    };

                    browserView.CoreWebView2.WebMessageReceived += (sender, args) =>
                    {
                        try
                        {
                            string msg = args.TryGetWebMessageAsString();
                            if (string.IsNullOrEmpty(msg)) return;
                            if (ExtractJsonString(msg, "type") == "video_event")
                            {
                                string act = ExtractJsonString(msg, "action");
                                double t = ExtractJsonDouble(msg, "time", 0);
                                bool playing = ExtractJsonBool(msg, "playing");
                                string payload = string.Format(
                                    CultureInfo.InvariantCulture,
                                    "{{\"type\":\"browser_video_event\",\"action\":{0},\"time\":{1:0.###},\"playing\":{2}}}",
                                    JsonQuote(act), t, playing ? "true" : "false"
                                );
                                PostJsonToMainUi(payload);
                            }
                        }
                        catch { }
                    };

                    browserInitialized = true;
                    browserInitializing = false;
                    if (browserOpen && !string.IsNullOrEmpty(pendingBrowserUrl))
                    {
                        urlBox.Text = pendingBrowserUrl;
                        lastReportedBrowserUrl = pendingBrowserUrl;
                        browserView.CoreWebView2.Navigate(pendingBrowserUrl);
                    }
                }
                catch
                {
                    browserInitializing = false;
                }
                return;
            }

            NavigateBrowser(target, fromRemote);
        }

        private void NavigateBrowser(string url, bool fromRemote)
        {
            if (!browserInitialized || browserView.CoreWebView2 == null) return;
            string cur = browserView.CoreWebView2.Source ?? "";
            if (fromRemote && string.Equals(cur, url, StringComparison.OrdinalIgnoreCase)) return;
            if (fromRemote)
            {
                suppressNavEchoUntil = DateTime.UtcNow.AddSeconds(2.5);
                lastReportedBrowserUrl = url;
            }
            urlBox.Text = url;
            try { browserView.CoreWebView2.Navigate(url); } catch { }
        }

        private void CloseBrowser(bool notifyMainUi)
        {
            browserOpen = false;
            browserPanel.Visible = false;
            lastReportedBrowserUrl = "";
            if (browserInitialized && browserView.CoreWebView2 != null)
            {
                suppressNavEchoUntil = DateTime.UtcNow.AddSeconds(2);
                try { browserView.CoreWebView2.Navigate("about:blank"); } catch { }
            }
            if (notifyMainUi)
            {
                PostJsonToMainUi("{\"type\":\"browser_closed\"}");
            }
        }

        private void ApplyBrowserVideoSync(string action, double time, bool playing)
        {
            if (!browserOpen || !browserInitialized || browserView.CoreWebView2 == null) return;
            string script = string.Format(
                CultureInfo.InvariantCulture,
                "if(window.__mfSyncVideo){{window.__mfSyncVideo({0},{1:0.###},{2});}}",
                JsonQuote(action ?? ""), time, playing ? "true" : "false"
            );
            try { browserView.CoreWebView2.ExecuteScriptAsync(script); } catch { }
        }

        private void PostJsonToMainUi(string json)
        {
            if (webView == null || webView.CoreWebView2 == null) return;
            try { webView.CoreWebView2.PostWebMessageAsJson(json); } catch { }
        }

        // ---- DISK CACHE CLEANER (FIXES 40GB BLOAT) ----
        private void CleanAllCaches()
        {
            string appData = Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData);
            string[] dirsToWipe = new[]
            {
                Path.Combine(localDataRoot, "WebView2", "EBWebView", "Default", "Cache"),
                Path.Combine(localDataRoot, "WebView2", "EBWebView", "Default", "Code Cache"),
                Path.Combine(localDataRoot, "WebView2", "EBWebView", "Default", "GPUCache"),
                Path.Combine(localDataRoot, "WebView2", "EBWebView", "Default", "Service Worker", "CacheStorage"),
                Path.Combine(localDataRoot, "WebView2Browser", "EBWebView", "Default", "Cache"),
                Path.Combine(localDataRoot, "WebView2Browser", "EBWebView", "Default", "Code Cache"),
                Path.Combine(localDataRoot, "WebView2Browser", "EBWebView", "Default", "GPUCache"),
                Path.Combine(appData, "stremio", "stremio-server", "stremio-cache")
            };

            foreach (string d in dirsToWipe)
            {
                try
                {
                    if (Directory.Exists(d)) Directory.Delete(d, true);
                }
                catch { }
            }
        }

        // ---- BACKGROUND SERVICES ----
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

            foreach (string d in dirs)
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

            if (!IsHttpAlive("http://127.0.0.1:11470/settings"))
            {
                if (runtimeExe != null && serverJsDir != null)
                    stremioProc = StartHiddenProcess(runtimeExe, "server.js", serverJsDir);
                else if (serviceExe != null)
                    stremioProc = StartHiddenProcess(serviceExe, "", Path.GetDirectoryName(serviceExe));
            }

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

        private void ShutdownCleanup()
        {
            try { if (browserView != null) browserView.Dispose(); } catch { }
            try { if (webView != null) webView.Dispose(); } catch { }
            try { if (bridgeProc != null && !bridgeProc.HasExited) bridgeProc.Kill(); } catch { }
            try { if (stremioProc != null && !stremioProc.HasExited) stremioProc.Kill(); } catch { }
            CleanAllCaches();
        }

        // ---- MINIMAL C# 5 JSON HELPERS ----
        private static string ExtractJsonString(string json, string key)
        {
            if (string.IsNullOrEmpty(json)) return "";
            var m = Regex.Match(json, "\"" + Regex.Escape(key) + "\"\\s*:\\s*\"((?:\\\\.|[^\"\\\\])*)\"");
            if (!m.Success) return "";
            return Regex.Unescape(m.Groups[1].Value);
        }

        private static bool ExtractJsonBool(string json, string key)
        {
            if (string.IsNullOrEmpty(json)) return false;
            var m = Regex.Match(json, "\"" + Regex.Escape(key) + "\"\\s*:\\s*(true|false)", RegexOptions.IgnoreCase);
            return m.Success && m.Groups[1].Value.Equals("true", StringComparison.OrdinalIgnoreCase);
        }

        private static double ExtractJsonDouble(string json, string key, double fallback)
        {
            if (string.IsNullOrEmpty(json)) return fallback;
            var m = Regex.Match(json, "\"" + Regex.Escape(key) + "\"\\s*:\\s*(-?\\d+(?:\\.\\d+)?)");
            if (!m.Success) return fallback;
            double v;
            return double.TryParse(m.Groups[1].Value, NumberStyles.Float, CultureInfo.InvariantCulture, out v) ? v : fallback;
        }

        private static List<string> ExtractJsonStringArray(string json, string key)
        {
            var result = new List<string>();
            if (string.IsNullOrEmpty(json)) return result;
            var m = Regex.Match(json, "\"" + Regex.Escape(key) + "\"\\s*:\\s*\\[(.*?)\\]", RegexOptions.Singleline);
            if (!m.Success) return result;
            foreach (Match item in Regex.Matches(m.Groups[1].Value, "\"((?:\\\\.|[^\"\\\\])*)\""))
            {
                result.Add(Regex.Unescape(item.Groups[1].Value));
            }
            return result;
        }

        private static string JsonQuote(string s)
        {
            if (s == null) return "\"\"";
            var sb = new StringBuilder("\"");
            for (int i = 0; i < s.Length; i++)
            {
                char c = s[i];
                if (c == '\\') sb.Append("\\\\");
                else if (c == '"') sb.Append("\\\"");
                else if (c == '\r') sb.Append("\\r");
                else if (c == '\n') sb.Append("\\n");
                else if (c == '\t') sb.Append("\\t");
                else sb.Append(c);
            }
            sb.Append("\"");
            return sb.ToString();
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
