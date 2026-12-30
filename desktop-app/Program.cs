using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.Net;
using System.Net.Sockets;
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

    // Zero-dependency embedded loopback HTTP server (serves static ManiFlix UI files on 127.0.0.1
    // AND acts as a Stremio CORS streaming reverse proxy on 127.0.0.1:11471 if Node/stremio-runtime is absent).
    internal class EmbeddedLoopbackServer
    {
        private readonly string rootDir;
        private readonly bool proxyMode;
        private TcpListener listener;
        private volatile bool running = false;

        public int Port { get; private set; }

        public EmbeddedLoopbackServer(string rootDir, bool proxyMode)
        {
            this.rootDir = rootDir;
            this.proxyMode = proxyMode;
        }

        public bool Start(int preferredPort, bool allowFallbackPort)
        {
            try
            {
                listener = new TcpListener(IPAddress.Loopback, preferredPort);
                listener.Start();
                Port = ((IPEndPoint)listener.LocalEndpoint).Port;
                running = true;
                Task.Run(() => AcceptLoop());
                return true;
            }
            catch
            {
                if (!allowFallbackPort) return false;
                try
                {
                    listener = new TcpListener(IPAddress.Loopback, 0);
                    listener.Start();
                    Port = ((IPEndPoint)listener.LocalEndpoint).Port;
                    running = true;
                    Task.Run(() => AcceptLoop());
                    return true;
                }
                catch { return false; }
            }
        }

        public void Stop()
        {
            running = false;
            try { if (listener != null) listener.Stop(); } catch { }
        }

        private void AcceptLoop()
        {
            while (running)
            {
                try
                {
                    TcpClient client = listener.AcceptTcpClient();
                    Task.Run(() => HandleClient(client));
                }
                catch
                {
                    if (!running) break;
                }
            }
        }

        private void HandleClient(TcpClient client)
        {
            using (client)
            {
                try
                {
                    client.ReceiveTimeout = 10000;
                    client.SendTimeout = 30000;
                    NetworkStream ns = client.GetStream();

                    // Read HTTP headers up to \r\n\r\n
                    byte[] headerBuf = ReadHeaders(ns);
                    if (headerBuf == null || headerBuf.Length == 0) return;

                    string headerText = Encoding.ASCII.GetString(headerBuf);
                    string[] lines = headerText.Split(new[] { "\r\n" }, StringSplitOptions.None);
                    if (lines.Length == 0) return;

                    string[] reqParts = lines[0].Split(' ');
                    if (reqParts.Length < 2) return;
                    string method = reqParts[0].ToUpperInvariant();
                    string rawTarget = reqParts[1];

                    var headers = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
                    for (int i = 1; i < lines.Length; i++)
                    {
                        int colon = lines[i].IndexOf(':');
                        if (colon > 0)
                        {
                            string k = lines[i].Substring(0, colon).Trim();
                            string v = lines[i].Substring(colon + 1).Trim();
                            headers[k] = v;
                        }
                    }

                    if (proxyMode)
                    {
                        HandleProxyRequest(ns, method, rawTarget, headers);
                    }
                    else
                    {
                        HandleStaticRequest(ns, method, rawTarget);
                    }
                }
                catch { }
            }
        }

        private static byte[] ReadHeaders(NetworkStream ns)
        {
            using (var ms = new MemoryStream())
            {
                byte[] b = new byte[1];
                int state = 0;
                while (ms.Length < 32768)
                {
                    int n = ns.Read(b, 0, 1);
                    if (n <= 0) break;
                    byte c = b[0];
                    ms.WriteByte(c);
                    if (state == 0 && c == '\r') state = 1;
                    else if (state == 1 && c == '\n') state = 2;
                    else if (state == 2 && c == '\r') state = 3;
                    else if (state == 3 && c == '\n') break;
                    else state = (c == '\r') ? 1 : 0;
                }
                return ms.ToArray();
            }
        }

        private void HandleStaticRequest(NetworkStream ns, string method, string rawTarget)
        {
            string pathOnly = rawTarget;
            int qIdx = pathOnly.IndexOf('?');
            if (qIdx >= 0) pathOnly = pathOnly.Substring(0, qIdx);
            pathOnly = Uri.UnescapeDataString(pathOnly);
            if (string.IsNullOrEmpty(pathOnly) || pathOnly == "/") pathOnly = "/index.html";

            string rel = pathOnly.TrimStart('/').Replace('/', Path.DirectorySeparatorChar);
            string fullPath = Path.GetFullPath(Path.Combine(rootDir, rel));
            string fullRoot = Path.GetFullPath(rootDir);

            if (!fullPath.StartsWith(fullRoot, StringComparison.OrdinalIgnoreCase) || !File.Exists(fullPath))
            {
                WriteSimpleResponse(ns, 404, "Not Found", "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("Not found"));
                return;
            }

            byte[] data = File.ReadAllBytes(fullPath);
            string mime = GetMimeType(Path.GetExtension(fullPath));
            string head =
                "HTTP/1.1 200 OK\r\n" +
                "Content-Type: " + mime + "\r\n" +
                "Content-Length: " + data.Length + "\r\n" +
                "Cache-Control: no-store, no-cache, must-revalidate\r\n" +
                "Access-Control-Allow-Origin: *\r\n" +
                "Connection: close\r\n\r\n";
            byte[] headBytes = Encoding.ASCII.GetBytes(head);
            ns.Write(headBytes, 0, headBytes.Length);
            if (method != "HEAD")
            {
                ns.Write(data, 0, data.Length);
            }
            ns.Flush();
        }

        private void HandleProxyRequest(NetworkStream ns, string method, string rawTarget, Dictionary<string, string> reqHeaders)
        {
            if (method == "OPTIONS")
            {
                string opt =
                    "HTTP/1.1 204 No Content\r\n" +
                    "Access-Control-Allow-Origin: *\r\n" +
                    "Access-Control-Allow-Methods: GET, POST, PUT, DELETE, HEAD, OPTIONS\r\n" +
                    "Access-Control-Allow-Headers: Content-Type, Range, Accept, Origin\r\n" +
                    "Access-Control-Expose-Headers: Content-Length, Content-Range, Accept-Ranges, Content-Type\r\n" +
                    "Access-Control-Allow-Private-Network: true\r\n" +
                    "Connection: close\r\n\r\n";
                byte[] ob = Encoding.ASCII.GetBytes(opt);
                ns.Write(ob, 0, ob.Length);
                return;
            }

            // Fallback /local-api/* when host-bridge.js is absent: return { ok: false } so UI uses persistent localStorage cleanly
            if (rawTarget.StartsWith("/local-api/", StringComparison.OrdinalIgnoreCase))
            {
                byte[] json = Encoding.UTF8.GetBytes("{\"ok\":false,\"isOwner\":false}");
                WriteSimpleResponse(ns, 200, "OK", "application/json; charset=utf-8", json);
                return;
            }

            // Streaming CORS reverse proxy to Stremio engine (127.0.0.1:11470)
            try
            {
                var up = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:11470" + rawTarget);
                up.Method = method;
                up.Timeout = 15000;
                up.ReadWriteTimeout = 30000;
                up.AllowAutoRedirect = false;
                up.KeepAlive = false;
                up.Headers["Origin"] = "https://web.stremio.com";

                string rangeVal;
                if (reqHeaders.TryGetValue("Range", out rangeVal) && !string.IsNullOrEmpty(rangeVal))
                {
                    // Parse "bytes=start-end" cleanly for HttpWebRequest.AddRange
                    var m = Regex.Match(rangeVal, @"bytes=(\d+)-(\d*)");
                    if (m.Success)
                    {
                        long from = long.Parse(m.Groups[1].Value, CultureInfo.InvariantCulture);
                        if (!string.IsNullOrEmpty(m.Groups[2].Value))
                        {
                            long to = long.Parse(m.Groups[2].Value, CultureInfo.InvariantCulture);
                            up.AddRange(from, to);
                        }
                        else
                        {
                            up.AddRange(from);
                        }
                    }
                }

                string acceptVal;
                if (reqHeaders.TryGetValue("Accept", out acceptVal) && !string.IsNullOrEmpty(acceptVal))
                    up.Accept = acceptVal;

                HttpWebResponse resp = null;
                try
                {
                    resp = (HttpWebResponse)up.GetResponse();
                }
                catch (WebException wex)
                {
                    resp = wex.Response as HttpWebResponse;
                    if (resp == null)
                    {
                        byte[] err = Encoding.UTF8.GetBytes("{\"error\":\"Stremio engine unreachable\"}");
                        WriteSimpleResponse(ns, 502, "Bad Gateway", "application/json; charset=utf-8", err);
                        return;
                    }
                }

                using (resp)
                {
                    var sb = new StringBuilder();
                    sb.AppendFormat("HTTP/1.1 {0} {1}\r\n", (int)resp.StatusCode, resp.StatusDescription);
                    sb.Append("Access-Control-Allow-Origin: *\r\n");
                    sb.Append("Access-Control-Expose-Headers: Content-Length, Content-Range, Accept-Ranges, Content-Type\r\n");
                    sb.Append("Cache-Control: no-store, no-cache, must-revalidate, max-age=0\r\n");

                    foreach (string key in resp.Headers.AllKeys)
                    {
                        if (key == null) continue;
                        if (key.Equals("Transfer-Encoding", StringComparison.OrdinalIgnoreCase) ||
                            key.Equals("Connection", StringComparison.OrdinalIgnoreCase) ||
                            key.Equals("Cache-Control", StringComparison.OrdinalIgnoreCase) ||
                            key.Equals("ETag", StringComparison.OrdinalIgnoreCase) ||
                            key.Equals("Last-Modified", StringComparison.OrdinalIgnoreCase) ||
                            key.Equals("Access-Control-Allow-Origin", StringComparison.OrdinalIgnoreCase) ||
                            key.Equals("Access-Control-Expose-Headers", StringComparison.OrdinalIgnoreCase))
                            continue;
                        sb.Append(key).Append(": ").Append(resp.Headers[key]).Append("\r\n");
                    }
                    sb.Append("Connection: close\r\n\r\n");

                    byte[] hb = Encoding.ASCII.GetBytes(sb.ToString());
                    ns.Write(hb, 0, hb.Length);

                    if (method != "HEAD")
                    {
                        using (Stream rs = resp.GetResponseStream())
                        {
                            if (rs != null)
                            {
                                byte[] buf = new byte[65536];
                                int read;
                                while ((read = rs.Read(buf, 0, buf.Length)) > 0)
                                {
                                    ns.Write(buf, 0, read);
                                }
                            }
                        }
                    }
                    ns.Flush();
                }
            }
            catch
            {
                try
                {
                    byte[] err = Encoding.UTF8.GetBytes("{\"error\":\"Proxy error\"}");
                    WriteSimpleResponse(ns, 502, "Bad Gateway", "application/json; charset=utf-8", err);
                }
                catch { }
            }
        }

        private static void WriteSimpleResponse(NetworkStream ns, int code, string reason, string contentType, byte[] body)
        {
            string head =
                "HTTP/1.1 " + code + " " + reason + "\r\n" +
                "Content-Type: " + contentType + "\r\n" +
                "Content-Length: " + body.Length + "\r\n" +
                "Access-Control-Allow-Origin: *\r\n" +
                "Cache-Control: no-store\r\n" +
                "Connection: close\r\n\r\n";
            byte[] hb = Encoding.ASCII.GetBytes(head);
            ns.Write(hb, 0, hb.Length);
            ns.Write(body, 0, body.Length);
            ns.Flush();
        }

        private static string GetMimeType(string ext)
        {
            switch ((ext ?? "").ToLowerInvariant())
            {
                case ".html": return "text/html; charset=utf-8";
                case ".css": return "text/css; charset=utf-8";
                case ".js": return "application/javascript; charset=utf-8";
                case ".json": return "application/json; charset=utf-8";
                case ".svg": return "image/svg+xml";
                case ".png": return "image/png";
                case ".jpg":
                case ".jpeg": return "image/jpeg";
                case ".webp": return "image/webp";
                case ".gif": return "image/gif";
                case ".ico": return "image/x-icon";
                case ".mp3": return "audio/mpeg";
                case ".wav": return "audio/wav";
                default: return "application/octet-stream";
            }
        }
    }

    internal class ManiFlixForm : Form
    {
        private const string APP_VERSION = "1.3.0";
        private const string GITHUB_RAW_BASE = "https://raw.githubusercontent.com/manipicchu/maniflix/main/";
        private const string VERSION_URL = GITHUB_RAW_BASE + "version.json";
        private const string DEFAULT_BROWSER_URL = "https://www.google.com/";
        private const string CHROME_USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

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

        private EmbeddedLoopbackServer embeddedWebServer;
        private EmbeddedLoopbackServer embeddedProxyServer;
        private int activeWebPort = 8765;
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

            webView = new WebView2
            {
                Dock = DockStyle.Fill,
                DefaultBackgroundColor = Color.FromArgb(12, 12, 11)
            };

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
                    NavigateBrowser(NormalizeUserInputToUrl(urlBox.Text), false);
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
            if (!s.Contains(" ") && s.Contains(".") && !s.StartsWith("."))
                return "https://" + s;
            return "https://www.google.com/search?q=" + Uri.EscapeDataString(s);
        }

        private async Task InitializeAppAsync()
        {
            try
            {
                // 1) Wipe stale disk caches BEFORE launching Chromium engine (fixes 40GB cache bloat!)
                await Task.Run(() => CleanAllCaches());

                // 2) Check GitHub version.json on every startup (fast 2.5s timeout; auto-updates web files or exe!)
                bool restartingForUpdate = await CheckAndApplyGitHubUpdateAsync();
                if (restartingForUpdate) return;

                // 3) Start embedded zero-dependency loopback server + Stremio engine + WebView2 IN PARALLEL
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
                settings.UserAgent = CHROME_USER_AGENT;
                settings.AreDefaultContextMenusEnabled = false;
                settings.AreBrowserAcceleratorKeysEnabled = false;
                settings.IsStatusBarEnabled = false;
                settings.IsZoomControlEnabled = false;
                settings.AreDevToolsEnabled = false;
                settings.IsSwipeNavigationEnabled = false;
                settings.IsBuiltInErrorPageEnabled = false;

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

                // Navigate to our guaranteed-alive local loopback HTTP server!
                webView.CoreWebView2.Navigate("http://127.0.0.1:" + activeWebPort + "/");
            }
            catch (Exception ex)
            {
                MessageBox.Show("ManiFlix başlatılamadı:\n" + ex.Message, "ManiFlix", MessageBoxButtons.OK, MessageBoxIcon.Error);
            }
        }

        // ---- GITHUB AUTO-UPDATER (EVERY LAUNCH) ----
        private async Task<bool> CheckAndApplyGitHubUpdateAsync()
        {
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

            // Case B: Web/Bridge files changed -> download before loading UI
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
            catch { return false; }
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
                    return sr.ReadToEnd();
            }
            catch { return null; }
        }

        // ---- BUILT-IN ISOLATED GOOGLE / WEB BROWSER (CHROME USER-AGENT) ----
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
                if (!string.IsNullOrEmpty(url)) OpenOrNavigateBrowserAsync(url, remote);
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
                browserPanel.SetBounds(0, 50, Math.Max(400, ClientSize.Width - 340), Math.Max(300, ClientSize.Height - 120));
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
                    s.UserAgent = CHROME_USER_AGENT;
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
                catch { browserInitializing = false; }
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
            if (notifyMainUi) PostJsonToMainUi("{\"type\":\"browser_closed\"}");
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
                try { if (Directory.Exists(d)) Directory.Delete(d, true); } catch { }
            }
        }

        // ---- BACKGROUND SERVICES (ZERO-DEPENDENCY EMBEDDED SERVERS + STREMIO) ----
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
                Path.Combine(localApp, "Programs", "Stremio Service"),
                Path.Combine(localApp, "StremioService"),
                Path.Combine(localApp, "Programs", "LNV", "Stremio-4"),
                Path.Combine(progFiles, "StremioService"),
                Path.Combine(progFiles, "Stremio Service"),
                Path.Combine(progFiles86, "StremioService"),
                Path.Combine(progFiles86, "Stremio Service"),
                Path.Combine(progFiles, "Stremio"),
            };

            string foundRuntime = null;
            foreach (string d in dirs)
            {
                if (!Directory.Exists(d)) continue;
                string svc = Path.Combine(d, "stremio-service.exe");
                if (serviceExe == null && File.Exists(svc)) serviceExe = svc;
                string rt = Path.Combine(d, "stremio-runtime.exe");
                if (foundRuntime == null && File.Exists(rt))
                {
                    foundRuntime = rt;
                    if (File.Exists(Path.Combine(d, "server.js"))) serverJsDir = d;
                }
            }
            return foundRuntime;
        }

        private void EnsureBackgroundServices()
        {
            // 0) ALWAYS start embedded C# static server first -> 100% immune to missing Node/Stremio!
            if (!IsHttpAlive("http://127.0.0.1:8765/"))
            {
                embeddedWebServer = new EmbeddedLoopbackServer(appRoot, false);
                if (embeddedWebServer.Start(8765, true))
                {
                    activeWebPort = embeddedWebServer.Port;
                }
            }
            else
            {
                activeWebPort = 8765;
            }

            string serverJsDir, serviceExe;
            string runtimeExe = FindStremioRuntime(out serverJsDir, out serviceExe);

            // 1) Start Stremio streaming engine (11470) silently if installed and not already running
            if (!IsHttpAlive("http://127.0.0.1:11470/settings"))
            {
                if (runtimeExe != null && serverJsDir != null)
                    stremioProc = StartHiddenProcess(runtimeExe, "server.js", serverJsDir);
                else if (serviceExe != null)
                    stremioProc = StartHiddenProcess(serviceExe, "", Path.GetDirectoryName(serviceExe));
            }

            // 2) Start host-bridge.js (for full PC disk JSON storage when runtime exists),
            //    OR fall back immediately to our zero-dependency embedded C# CORS proxy on 11471!
            if (!IsHttpAlive("http://127.0.0.1:11471/local-api/status"))
            {
                string bridgeScript = Path.Combine(appRoot, "host-bridge.js");
                bool bridgeStarted = false;
                if (runtimeExe != null && File.Exists(bridgeScript))
                {
                    var psi = new ProcessStartInfo
                    {
                        FileName = runtimeExe,
                        Arguments = "\"" + bridgeScript + "\"",
                        WorkingDirectory = appRoot,
                        UseShellExecute = false,
                        CreateNoWindow = true,
                        WindowStyle = ProcessWindowStyle.Hidden
                    };
                    psi.EnvironmentVariables["SERVE_WEB"] = "0"; // Embedded C# server already serves UI!
                    try
                    {
                        bridgeProc = Process.Start(psi);
                        for (int i = 0; i < 12; i++)
                        {
                            if (IsHttpAlive("http://127.0.0.1:11471/local-api/status"))
                            {
                                bridgeStarted = true;
                                break;
                            }
                            Thread.Sleep(120);
                        }
                    }
                    catch { }
                }

                if (!bridgeStarted)
                {
                    embeddedProxyServer = new EmbeddedLoopbackServer(appRoot, true);
                    embeddedProxyServer.Start(11471, false);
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
                req.Timeout = 350;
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
            try { if (embeddedWebServer != null) embeddedWebServer.Stop(); } catch { }
            try { if (embeddedProxyServer != null) embeddedProxyServer.Stop(); } catch { }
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
                result.Add(Regex.Unescape(item.Groups[1].Value));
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
