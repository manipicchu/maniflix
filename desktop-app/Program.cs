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

        [DllImport("user32.dll")]
        internal static extern bool SetProcessDPIAware();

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

    internal static class AppLog
    {
        private static readonly object SyncLock = new object();
        private static string LogPath;

        internal static void Init(string localDataRoot)
        {
            try
            {
                Directory.CreateDirectory(localDataRoot);
                LogPath = Path.Combine(localDataRoot, "maniflix.log");
                if (File.Exists(LogPath) && new FileInfo(LogPath).Length > 131072)
                    File.WriteAllText(LogPath, "", new UTF8Encoding(false));
            }
            catch { }
        }

        internal static void Write(string msg)
        {
            if (string.IsNullOrEmpty(LogPath)) return;
            try
            {
                lock (SyncLock)
                {
                    File.AppendAllText(LogPath, DateTime.Now.ToString("HH:mm:ss") + " " + msg + "\r\n", new UTF8Encoding(false));
                }
            }
            catch { }
        }
    }

    // Zero-dependency embedded loopback HTTP server:
    // - Static mode (port 8765): serves ManiFlix UI files, blocks local-data/ & dotfiles, emits X-ManiFlix: 1
    // - Proxy mode (port 11471): full GET/POST/PUT/HEAD/OPTIONS Stremio CORS proxy with request body forwarding,
    //   Range forwarding, no-store cache headers, and safe headersSent guard (never corrupts video stream bytes!)
    internal class EmbeddedLoopbackServer
    {
        private readonly string rootDir;
        private readonly bool proxyMode;
        private TcpListener listener;
        private volatile bool running = false;

        public int Port { get; private set; }

        public EmbeddedLoopbackServer(string rootDir, bool proxyMode)
        {
            this.rootDir = Path.GetFullPath(rootDir);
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
                    client.ReceiveTimeout = 15000;
                    client.SendTimeout = 45000;
                    NetworkStream ns = client.GetStream();

                    byte[] leftover;
                    byte[] headerBuf = ReadHeaders(ns, out leftover);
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

                    // Read full request body when Content-Length is present (crucial for POST /{infoHash}/create!)
                    byte[] reqBody = null;
                    string clStr;
                    if (headers.TryGetValue("Content-Length", out clStr))
                    {
                        int contentLen;
                        if (int.TryParse(clStr, NumberStyles.Integer, CultureInfo.InvariantCulture, out contentLen) &&
                            contentLen > 0 && contentLen <= 4 * 1024 * 1024)
                        {
                            reqBody = new byte[contentLen];
                            int copied = 0;
                            if (leftover != null && leftover.Length > 0)
                            {
                                copied = Math.Min(leftover.Length, contentLen);
                                Buffer.BlockCopy(leftover, 0, reqBody, 0, copied);
                            }
                            while (copied < contentLen)
                            {
                                int n = ns.Read(reqBody, copied, contentLen - copied);
                                if (n <= 0) break;
                                copied += n;
                            }
                        }
                    }

                    if (proxyMode)
                        HandleProxyRequest(ns, method, rawTarget, headers, reqBody);
                    else
                        HandleStaticRequest(ns, method, rawTarget);
                }
                catch { }
            }
        }

        // Buffered header reader (reads chunks instead of 1 byte per syscall, keeps leftover body bytes intact!)
        private static byte[] ReadHeaders(NetworkStream ns, out byte[] leftover)
        {
            leftover = null;
            using (var ms = new MemoryStream())
            {
                byte[] chunk = new byte[4096];
                while (ms.Length < 65536)
                {
                    int n = ns.Read(chunk, 0, chunk.Length);
                    if (n <= 0) break;
                    ms.Write(chunk, 0, n);
                    byte[] arr = ms.ToArray();
                    int endIdx = FindHeaderEnd(arr);
                    if (endIdx >= 0)
                    {
                        int bodyStart = endIdx + 4;
                        if (bodyStart < arr.Length)
                        {
                            leftover = new byte[arr.Length - bodyStart];
                            Buffer.BlockCopy(arr, bodyStart, leftover, 0, leftover.Length);
                        }
                        byte[] hdr = new byte[endIdx];
                        Buffer.BlockCopy(arr, 0, hdr, 0, endIdx);
                        return hdr;
                    }
                }
                return null;
            }
        }

        private static int FindHeaderEnd(byte[] buf)
        {
            for (int i = 0; i <= buf.Length - 4; i++)
            {
                if (buf[i] == '\r' && buf[i + 1] == '\n' && buf[i + 2] == '\r' && buf[i + 3] == '\n')
                    return i;
            }
            return -1;
        }

        private void HandleStaticRequest(NetworkStream ns, string method, string rawTarget)
        {
            string pathOnly = rawTarget;
            int qIdx = pathOnly.IndexOf('?');
            if (qIdx >= 0) pathOnly = pathOnly.Substring(0, qIdx);
            try { pathOnly = Uri.UnescapeDataString(pathOnly); }
            catch
            {
                WriteSimpleResponse(ns, 400, "Bad Request", "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("Bad request"));
                return;
            }
            if (string.IsNullOrEmpty(pathOnly) || pathOnly == "/") pathOnly = "/index.html";

            string rel = pathOnly.TrimStart('/').Replace('/', Path.DirectorySeparatorChar);
            // Strictly block local-data/ and hidden dotfiles (.git, .env, etc.)
            string lowerRel = rel.ToLowerInvariant();
            if (lowerRel.StartsWith("local-data") || lowerRel.StartsWith(".") || lowerRel.Contains("\\."))
            {
                WriteSimpleResponse(ns, 403, "Forbidden", "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("Forbidden"));
                return;
            }

            string fullPath = Path.GetFullPath(Path.Combine(rootDir, rel));
            string rootWithSep = rootDir.EndsWith(Path.DirectorySeparatorChar.ToString())
                ? rootDir
                : rootDir + Path.DirectorySeparatorChar;
            string dataDirWithSep = Path.GetFullPath(Path.Combine(rootDir, "local-data")) + Path.DirectorySeparatorChar;
            string gitDirWithSep = Path.GetFullPath(Path.Combine(rootDir, ".git")) + Path.DirectorySeparatorChar;

            if (!fullPath.StartsWith(rootWithSep, StringComparison.OrdinalIgnoreCase) ||
                fullPath.StartsWith(dataDirWithSep, StringComparison.OrdinalIgnoreCase) ||
                fullPath.StartsWith(gitDirWithSep, StringComparison.OrdinalIgnoreCase) ||
                !File.Exists(fullPath))
            {
                WriteSimpleResponse(ns, 404, "Not Found", "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("Not found"));
                return;
            }

            byte[] data = File.ReadAllBytes(fullPath);
            string mime = GetMimeType(Path.GetExtension(fullPath));
            string head =
                "HTTP/1.1 200 OK\r\n" +
                "X-ManiFlix: 1\r\n" +
                "Content-Type: " + mime + "\r\n" +
                "Content-Length: " + data.Length + "\r\n" +
                "Cache-Control: no-store, no-cache, must-revalidate\r\n" +
                "Connection: close\r\n\r\n";
            byte[] headBytes = Encoding.ASCII.GetBytes(head);
            ns.Write(headBytes, 0, headBytes.Length);
            if (method != "HEAD") ns.Write(data, 0, data.Length);
            ns.Flush();
        }

        private void HandleProxyRequest(NetworkStream ns, string method, string rawTarget, Dictionary<string, string> reqHeaders, byte[] reqBody)
        {
            if (method == "OPTIONS")
            {
                string origin;
                reqHeaders.TryGetValue("Origin", out origin);
                string allowOrigin = (rawTarget.StartsWith("/local-api/", StringComparison.OrdinalIgnoreCase))
                    ? (IsLocalOrigin(origin) ? origin : "http://127.0.0.1:8765")
                    : "*";
                string opt =
                    "HTTP/1.1 204 No Content\r\n" +
                    "Access-Control-Allow-Origin: " + allowOrigin + "\r\n" +
                    "Access-Control-Allow-Methods: GET, POST, PUT, DELETE, HEAD, OPTIONS\r\n" +
                    "Access-Control-Allow-Headers: Content-Type, Range, Accept, Origin\r\n" +
                    "Access-Control-Expose-Headers: Content-Length, Content-Range, Accept-Ranges, Content-Type\r\n" +
                    "Connection: close\r\n\r\n";
                byte[] ob = Encoding.ASCII.GetBytes(opt);
                ns.Write(ob, 0, ob.Length);
                return;
            }

            // Fallback /local-api/* when host-bridge.js is absent (restrict to loopback origins!)
            if (rawTarget.StartsWith("/local-api/", StringComparison.OrdinalIgnoreCase))
            {
                string origin;
                reqHeaders.TryGetValue("Origin", out origin);
                if (!string.IsNullOrEmpty(origin) && !IsLocalOrigin(origin))
                {
                    WriteSimpleResponse(ns, 403, "Forbidden", "application/json; charset=utf-8", Encoding.UTF8.GetBytes("{\"error\":\"Forbidden\"}"));
                    return;
                }
                byte[] json = Encoding.UTF8.GetBytes("{\"ok\":false,\"isOwner\":false}");
                string head =
                    "HTTP/1.1 200 OK\r\n" +
                    "Content-Type: application/json; charset=utf-8\r\n" +
                    "Content-Length: " + json.Length + "\r\n" +
                    "Access-Control-Allow-Origin: " + (string.IsNullOrEmpty(origin) ? "http://127.0.0.1:8765" : origin) + "\r\n" +
                    "Cache-Control: no-store\r\n" +
                    "Connection: close\r\n\r\n";
                byte[] hb = Encoding.ASCII.GetBytes(head);
                ns.Write(hb, 0, hb.Length);
                ns.Write(json, 0, json.Length);
                ns.Flush();
                return;
            }

            // Streaming CORS reverse proxy to Stremio engine (127.0.0.1:11470)
            bool headersSent = false;
            try
            {
                var up = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:11470" + rawTarget);
                up.Method = method;
                up.Timeout = 35000;
                up.ReadWriteTimeout = 60000;
                up.AllowAutoRedirect = false;
                up.KeepAlive = false;
                up.Headers["Origin"] = "https://web.stremio.com";

                string ctVal;
                if (reqHeaders.TryGetValue("Content-Type", out ctVal) && !string.IsNullOrEmpty(ctVal))
                    up.ContentType = ctVal;

                string acceptVal;
                if (reqHeaders.TryGetValue("Accept", out acceptVal) && !string.IsNullOrEmpty(acceptVal))
                    up.Accept = acceptVal;

                string rangeVal;
                if (reqHeaders.TryGetValue("Range", out rangeVal) && !string.IsNullOrEmpty(rangeVal))
                {
                    var m = Regex.Match(rangeVal, @"bytes=(\d+)-(\d*)");
                    if (m.Success)
                    {
                        long from;
                        if (long.TryParse(m.Groups[1].Value, NumberStyles.Integer, CultureInfo.InvariantCulture, out from))
                        {
                            long to;
                            if (!string.IsNullOrEmpty(m.Groups[2].Value) &&
                                long.TryParse(m.Groups[2].Value, NumberStyles.Integer, CultureInfo.InvariantCulture, out to) &&
                                to >= from)
                                up.AddRange(from, to);
                            else
                                up.AddRange(from);
                        }
                    }
                }

                // Forward POST/PUT body bytes (CRITICAL for Stremio POST /{infoHash}/create trackers!)
                if (reqBody != null && reqBody.Length > 0 && (method == "POST" || method == "PUT" || method == "PATCH"))
                {
                    up.ContentLength = reqBody.Length;
                    using (Stream reqStream = up.GetRequestStream())
                    {
                        reqStream.Write(reqBody, 0, reqBody.Length);
                    }
                }
                else if (method == "POST" || method == "PUT")
                {
                    up.ContentLength = 0;
                }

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
                    headersSent = true;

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
                // NEVER write a 502 error body into the middle of an already-started video stream!
                if (!headersSent)
                {
                    try
                    {
                        byte[] err = Encoding.UTF8.GetBytes("{\"error\":\"Proxy error\"}");
                        WriteSimpleResponse(ns, 502, "Bad Gateway", "application/json; charset=utf-8", err);
                    }
                    catch { }
                }
            }
        }

        private static bool IsLocalOrigin(string origin)
        {
            if (string.IsNullOrEmpty(origin)) return true;
            return Regex.IsMatch(origin, @"^https?://(127\.0\.0\.1|localhost)(:\d+)?$", RegexOptions.IgnoreCase);
        }

        private static void WriteSimpleResponse(NetworkStream ns, int code, string reason, string contentType, byte[] body)
        {
            string head =
                "HTTP/1.1 " + code + " " + reason + "\r\n" +
                "X-ManiFlix: 1\r\n" +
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
        private const string APP_VERSION = "1.5.0";
        private const string GITHUB_RAW_BASE = "https://raw.githubusercontent.com/manipicchu/maniflix/main/";
        private const string VERSION_URL = GITHUB_RAW_BASE + "version.json";
        private const string DEFAULT_BROWSER_URL = "https://filmmakinesi.to/";
        private const string STAGE_WINDOW_TITLE = "ManiFlixStage";
        private const string CHROME_USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

        // Exact/suffix domain ad & popunder blocklist (no substring false positives on normal domains!)
        private static readonly string[] AD_DOMAINS = new[]
        {
            "doubleclick.net", "googlesyndication.com", "googleadservices.com", "adservice.google.com",
            "adservice.google.com.tr", "2mdn.net", "adnxs.com", "adsrvr.org", "criteo.com", "criteo.net",
            "taboola.com", "outbrain.com", "mgid.com", "pubmatic.com", "rubiconproject.com", "openx.net",
            "casalemedia.com", "adsafeprotected.com", "moatads.com", "scorecardresearch.com", "quantserve.com",
            "amazon-adsystem.com", "media.net", "revcontent.com", "bidswitch.net", "smartadserver.com",
            "yieldmo.com", "sharethrough.com", "teads.tv", "spotxchange.com", "springserve.com", "lijit.com",
            "33across.com", "adform.net", "adroll.com", "zemanta.com", "hotjar.com", "clarity.ms",
            "popads.net", "popcash.net", "propellerads.com", "monetag.com", "adsterra.com",
            "highperformanceformat.com", "highcpmgate.com", "profitablegatecpm.com", "effectivegatecpm.com",
            "exoclick.com", "exosrv.com", "realsrv.com", "tsyndicate.com", "juicyads.com", "trafficjunky.net",
            "trafficstars.com", "hilltopads.net", "clickadu.com", "clickadilla.com", "onclkds.com",
            "acscdn.com", "bidgear.com", "galaksion.com", "pushground.com", "richpush.co", "admaven.com",
            "ad-maven.com", "magsrv.com", "adtng.com", "clksite.com", "dolohen.com", "alwingulla.com",
            "glizauvo.net", "whourq.com", "thaudray.com", "tzegilo.com", "mc.yandex.ru", "an.yandex.ru",
            "adcolony.com", "vungle.com", "chartboost.com", "flurry.com", "appsflyer.com",
            "adjust.com", "kochava.com", "tapad.com", "bluekai.com", "krxd.net", "demdex.net",
            "omtrdc.net", "everesttech.net", "rlcdn.com", "pippio.com", "exelator.com", "eyeota.net",
            "bet365.com", "1xbet.com", "mostbet.com", "melbet.com"
        };

        // Checked ONLY against uri.AbsolutePath (never query string, so searching "doubleclick" on Google works!)
        private static readonly string[] AD_PATH_PREFIXES = new[]
        {
            "/pagead/", "/api/stats/ads", "/ptracking", "/get_midroll_info",
            "/popunder", "/vast.xml", "/vmap.xml", "/adserver/", "/ads/video/"
        };

        // Cosmetic AdBlocker + Safe YouTube Ad Skipper (restores mute & never emits fake sync seeks!)
        private const string ADBLOCK_COSMETIC_JS = @"
(function(){
  if (window.__mfAdBlockHooked) return;
  window.__mfAdBlockHooked = true;

  var css = [
    'ins.adsbygoogle, .adsbygoogle, [id^=""google_ads_iframe""], [id*=""div-gpt-ad""]',
    '.ytp-ad-overlay-container, .ytp-ad-text-overlay, #player-ads, ytd-promoted-sparkles-web-renderer',
    'ytd-display-ad-renderer, ytd-action-companion-ad-renderer, ytd-in-feed-ad-layout-renderer',
    'ytd-ad-slot-renderer, .ytd-merch-shelf-renderer, #masthead-ad',
    '.ad-banner, .ad-overlay, .adsbox, .popunder, [class*=""reklam-""], [id^=""reklam""]'
  ].join(', ') + ' { display: none !important; visibility: hidden !important; pointer-events: none !important; }';

  function injectCss() {
    if (document.getElementById('__mf_adblock_css')) return;
    var st = document.createElement('style');
    st.id = '__mf_adblock_css';
    st.textContent = css;
    (document.head || document.documentElement).appendChild(st);
  }
  injectCss();
  document.addEventListener('DOMContentLoaded', injectCss);

  // Block popunder script windows (tight domain/word matching — never blocks 'alphabet' or 'better'!)
  var origOpen = window.open;
  window.open = function(url, name, specs) {
    var u = String(url || '').toLowerCase();
    if (u && /(popads\.|popcash\.|adsterra\.|doubleclick\.|clickadu\.|monetag\.|propellerads\.|exoclick\.|1xbet|bet365|mostbet|melbet|casino|bahis|\/popunder|\/adserver\/)/.test(u)) {
      return null;
    }
    return origOpen ? origOpen.apply(window, arguments) : null;
  };

  // YouTube ad skipper: preserves user mute state & suppresses sync events while skipping ads
  if (location.hostname.indexOf('youtube.com') !== -1) {
    var savedMuted = null;
    setInterval(function() {
      var skipBtn = document.querySelector('.ytp-ad-skip-button, .ytp-ad-skip-button-modern, .ytp-skip-ad-button');
      if (skipBtn) { try { skipBtn.click(); } catch (e) {} }
      var player = document.querySelector('.html5-video-player');
      var v = player ? player.querySelector('video') : null;
      if (player && player.classList.contains('ad-showing') && v) {
        if (savedMuted === null) savedMuted = v.muted;
        window.__mfApplyingSync = true;
        v.muted = true;
        if (isFinite(v.duration) && v.duration > 0 && v.currentTime < v.duration - 0.15) {
          v.currentTime = v.duration - 0.05;
        }
        setTimeout(function(){ window.__mfApplyingSync = false; }, 350);
      } else if (savedMuted !== null && v) {
        v.muted = savedMuted;
        savedMuted = null;
      }
    }, 250);
  }
})();";

        // Video + Active Player Iframe + User Activity observer injected into top-level page & cross-origin embed iframes!
        private const string VIDEO_SYNC_INJECT_JS = @"
(function(){
  if (window.__mfVideoSyncHooked) return;
  window.__mfVideoSyncHooked = true;
  window.__mfApplyingSync = false;
  var lastEmit = 0;
  var lastActivityEmit = 0;
  var lastIframeSrc = '';

  function notifyUserActivity() {
    var now = Date.now();
    if (now - lastActivityEmit < 400) return;
    lastActivityEmit = now;
    try { window.chrome.webview.postMessage(JSON.stringify({ type: 'user_activity' })); } catch (e) {}
  }
  document.addEventListener('pointerdown', notifyUserActivity, true);
  document.addEventListener('keydown', notifyUserActivity, true);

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

  function isAdPlaying() {
    var p = document.querySelector('.html5-video-player');
    return !!(p && p.classList.contains('ad-showing'));
  }

  function emit(action, v) {
    if (window.__mfApplyingSync || !v || isAdPlaying()) return;
    if (v.duration && v.duration < 5) return;
    var now = Date.now();
    if (action === 'seeked' && now - lastEmit < 450) return;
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

  // Track primary movie player iframe src on top-level movie sites (e.g. filmmakinesi.to Part/Source switcher!)
  function findMainPlayerIframe() {
    if (window.top !== window.self) return null;
    var frames = Array.prototype.slice.call(document.querySelectorAll('iframe'));
    var best = null, bestArea = 0;
    for (var i = 0; i < frames.length; i++) {
      var f = frames[i];
      var src = f.getAttribute('src') || f.src || '';
      if (!/^https?:\/\//i.test(src)) continue;
      if (/(doubleclick|googlesyndication|adsterra|popads|recaptcha|challenges\.cloudflare|disqus|facebook)/i.test(src)) continue;
      var r = f.getBoundingClientRect();
      var area = r.width * r.height;
      if (r.width >= 260 && r.height >= 150 && area > bestArea) {
        bestArea = area;
        best = f;
      }
    }
    return best;
  }

  function checkPlayerIframe() {
    var f = findMainPlayerIframe();
    if (!f) return;
    var src = f.src || f.getAttribute('src') || '';
    if (src && src !== lastIframeSrc) {
      lastIframeSrc = src;
      try { window.chrome.webview.postMessage(JSON.stringify({ type: 'iframe_src', src: src })); } catch (e) {}
    }
  }

  window.__mfApplyIframeSrc = function(targetSrc) {
    if (!targetSrc || window.top !== window.self) return;
    var f = findMainPlayerIframe();
    if (f && (f.src || '') !== targetSrc) {
      lastIframeSrc = targetSrc;
      f.src = targetSrc;
    }
  };

  document.addEventListener('DOMContentLoaded', function(){
    document.querySelectorAll('video').forEach(bindVideo);
    checkPlayerIframe();
  });

  setInterval(function(){
    document.querySelectorAll('video').forEach(bindVideo);
    checkPlayerIframe();
  }, 1600);

  // Periodic 3-second playback heartbeat so friends who loaded slightly slower auto-catch-up & play!
  setInterval(function(){
    var v = getMainVideo();
    if (v && !v.paused && !v.ended && !window.__mfApplyingSync && !isAdPlaying()) {
      emit('heartbeat', v);
    }
  }, 3000);

  window.__mfSyncVideo = function(action, time, playing) {
    var v = getMainVideo();
    if (!v || isAdPlaying()) return;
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
    setTimeout(function(){ window.__mfApplyingSync = false; }, 1100);
  };
})();";

        private readonly WebView2 webView;
        private readonly Panel browserToolbar;
        private readonly TextBox urlBox;
        private readonly Button btnAdBlock;
        private readonly Form browserStageForm;
        private readonly WebView2 browserView;
        private readonly Label updateOverlayLabel;
        private readonly ToolTip sharedTip;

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
        private bool isBrowserFullscreen = false;
        private Rectangle currentStageClientRect;
        private bool browserOverlayVisible = true;

        private bool browserInitialized = false;
        private bool browserInitializing = false;
        private bool browserOpen = false;
        private string pendingBrowserUrl = null;
        private DateTime suppressNavEchoUntil = DateTime.MinValue;
        private DateTime lastBrowserUserInputAt = DateTime.MinValue;
        private string lastReportedBrowserUrl = "";

        private bool adBlockEnabled = true;
        private string adBlockScriptId = null;
        private int blockedAdsCount = 0;
        private DateTime lastAdBadgeUpdate = DateTime.MinValue;

        // Track cross-origin iframes inside browserView so Turkish movie site players sync!
        private readonly List<CoreWebView2Frame> activeBrowserFrames = new List<CoreWebView2Frame>();

        public ManiFlixForm()
        {
            appRoot = AppDomain.CurrentDomain.BaseDirectory;
            localDataRoot = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "ManiFlix"
            );
            AppLog.Init(localDataRoot);

            Text = "ManiFlix";
            BackColor = Color.FromArgb(12, 12, 11);
            Width = 1360;
            Height = 840;
            MinimumSize = new Size(920, 600);
            StartPosition = FormStartPosition.CenterScreen;

            try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { }

            sharedTip = new ToolTip();

            webView = new WebView2
            {
                Dock = DockStyle.Fill,
                DefaultBackgroundColor = Color.FromArgb(12, 12, 11)
            };

            browserToolbar = new Panel
            {
                Visible = false,
                Height = 40,
                BackColor = Color.FromArgb(20, 20, 18),
                Padding = new Padding(6, 5, 6, 5)
            };

            var btnBack = CreateNavButton("\u2190", "Geri", 32);
            var btnFwd = CreateNavButton("\u2192", "İleri", 32);
            var btnReload = CreateNavButton("\u21BB", "Yenile", 32);
            btnAdBlock = CreateNavButton("AdBlock", "Reklam engelleyiciyi aç/kapat", 92);
            btnAdBlock.BackColor = Color.FromArgb(26, 74, 48);
            btnAdBlock.ForeColor = Color.FromArgb(166, 244, 197);
            var btnHome = CreateNavButton("Ana Sayfa", "FilmMakinesi ana sayfa", 76);
            var btnClose = CreateNavButton("Kapat", "Canlı tarayıcıyı kapat", 58);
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

            btnBack.Click += (s, e) => { lastBrowserUserInputAt = DateTime.UtcNow; if (browserView.CoreWebView2 != null && browserView.CoreWebView2.CanGoBack) browserView.CoreWebView2.GoBack(); };
            btnFwd.Click += (s, e) => { lastBrowserUserInputAt = DateTime.UtcNow; if (browserView.CoreWebView2 != null && browserView.CoreWebView2.CanGoForward) browserView.CoreWebView2.GoForward(); };
            btnReload.Click += (s, e) => { if (browserView.CoreWebView2 != null) browserView.CoreWebView2.Reload(); };
            btnAdBlock.Click += (s, e) => ToggleAdBlockAsync();
            btnHome.Click += (s, e) => { lastBrowserUserInputAt = DateTime.UtcNow; NavigateBrowser(DEFAULT_BROWSER_URL, false); };
            btnClose.Click += (s, e) => CloseBrowser(true);

            urlBox.KeyDown += (s, e) =>
            {
                if (e.KeyCode == Keys.Enter)
                {
                    e.SuppressKeyPress = true;
                    lastBrowserUserInputAt = DateTime.UtcNow;
                    NavigateBrowser(NormalizeUserInputToUrl(urlBox.Text), false);
                }
            };

            browserToolbar.Controls.Add(btnBack);
            browserToolbar.Controls.Add(btnFwd);
            browserToolbar.Controls.Add(btnReload);
            browserToolbar.Controls.Add(urlBox);
            browserToolbar.Controls.Add(btnAdBlock);
            browserToolbar.Controls.Add(btnHome);
            browserToolbar.Controls.Add(btnClose);

            Action layoutToolbar = () =>
            {
                int h = 28;
                int y = 6;
                int x = 6;
                btnBack.SetBounds(x, y, 32, h); x += 36;
                btnFwd.SetBounds(x, y, 32, h); x += 36;
                btnReload.SetBounds(x, y, 32, h); x += 38;

                int rightX = browserToolbar.ClientSize.Width - 6;
                btnClose.SetBounds(rightX - 58, y, 58, h); rightX -= 64;
                btnHome.SetBounds(rightX - 76, y, 76, h); rightX -= 82;
                btnAdBlock.SetBounds(rightX - 92, y, 92, h); rightX -= 98;

                int urlW = Math.Max(120, rightX - x);
                urlBox.SetBounds(x, y + 1, urlW, h - 2);
            };
            browserToolbar.Resize += (s, e) => layoutToolbar();
            layoutToolbar();

            // Dedicated borderless owned window containing ONLY the clean webpage viewport ("ManiFlixStage")
            // so WebRTC getDisplayMedia captures ONLY the movie browser with ZERO chat/topbar hall-of-mirrors!
            browserStageForm = new Form
            {
                Text = STAGE_WINDOW_TITLE,
                FormBorderStyle = FormBorderStyle.None,
                ShowInTaskbar = false,
                StartPosition = FormStartPosition.Manual,
                BackColor = Color.FromArgb(16, 16, 15),
                Owner = this
            };
            browserView = new WebView2
            {
                Dock = DockStyle.Fill,
                DefaultBackgroundColor = Color.FromArgb(16, 16, 15)
            };
            browserStageForm.Controls.Add(browserView);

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
            Controls.Add(browserToolbar);
            Controls.Add(updateOverlayLabel);
            browserToolbar.BringToFront();
            updateOverlayLabel.BringToFront();

            HandleCreated += (s, e) => NativeMethods.EnableDarkTitleBar(Handle);
            LocationChanged += (s, e) => SyncStageWindowPosition();
            SizeChanged += (s, e) => SyncStageWindowPosition();
            Load += async (s, e) => await InitializeAppAsync();
            FormClosed += (s, e) => ShutdownCleanup();
        }

        private Button CreateNavButton(string text, string tooltip, int width)
        {
            var btn = new Button
            {
                Text = text,
                Width = width,
                Height = 28,
                FlatStyle = FlatStyle.Flat,
                BackColor = Color.FromArgb(32, 32, 29),
                ForeColor = Color.FromArgb(230, 227, 221),
                Font = new Font("Segoe UI", 8.5f, FontStyle.Bold),
                Cursor = Cursors.Hand,
                TabStop = false
            };
            btn.FlatAppearance.BorderColor = Color.FromArgb(48, 48, 44);
            btn.FlatAppearance.BorderSize = 1;
            sharedTip.SetToolTip(btn, tooltip);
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
                AppLog.Write("Starting ManiFlix v" + APP_VERSION);

                // 1) Cap Stremio cache BEFORE launching Stremio & clean stale disk caches
                await Task.Run(() =>
                {
                    CapStremioServerCacheBeforeStart();
                    CleanAllCaches();
                });

                // 2) Check GitHub version.json on every startup (safe semver + all-or-nothing staging + UTF-8 BOM updater)
                bool restartingForUpdate = await CheckAndApplyGitHubUpdateAsync();
                if (restartingForUpdate) return;

                // 3) Start embedded loopback server + Stremio engine + WebView2 in parallel
                var bgTask = Task.Run(() => EnsureBackgroundServices());

                string userDataDir = Path.Combine(localDataRoot, "WebView2");
                Directory.CreateDirectory(userDataDir);

                // Auto-select ONLY the clean borderless ManiFlixStage window with per-window audio for zero-picker 1080p Hyperbeam mirror!
                var envOptions = new CoreWebView2EnvironmentOptions(
                    "--autoplay-policy=no-user-gesture-required --disk-cache-size=52428800 --media-cache-size=1 " +
                    "--auto-select-desktop-capture-source=" + STAGE_WINDOW_TITLE + " " +
                    "--enable-features=ApplicationAudioCaptureWin,WebRtcHideLocalIpsWithMdns"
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

                webView.CoreWebView2.ScreenCaptureStarting += (sender, args) =>
                {
                    args.Cancel = false;
                    args.Handled = true;
                };

                webView.CoreWebView2.ContainsFullScreenElementChanged += (sender, args) =>
                {
                    if (webView.CoreWebView2.ContainsFullScreenElement) EnterFullscreen();
                    else ExitFullscreen();
                };

                webView.CoreWebView2.WebMessageReceived += (sender, args) =>
                {
                    try { HandleMainWebMessage(args.TryGetWebMessageAsString()); }
                    catch (Exception ex) { AppLog.Write("MainWebMsg err: " + ex.Message); }
                };

                webView.CoreWebView2.NewWindowRequested += (sender, args) =>
                {
                    args.Handled = true;
                    if (!string.IsNullOrEmpty(args.Uri) && args.Uri.StartsWith("http", StringComparison.OrdinalIgnoreCase))
                    {
                        // Notify app.js cleanly so playing movie/YouTube pauses instead of leaking audio underneath!
                        PostJsonToMainUi("{\"type\":\"browser_open_requested\",\"url\":" + JsonQuote(args.Uri) + "}");
                    }
                };

                await bgTask;

                webView.CoreWebView2.Navigate("http://127.0.0.1:" + activeWebPort + "/");
            }
            catch (WebView2RuntimeNotFoundException)
            {
                var r = MessageBox.Show(
                    "ManiFlix için Microsoft WebView2 Runtime gerekli.\nİndirme sayfasını şimdi açalım mı?",
                    "ManiFlix",
                    MessageBoxButtons.YesNo,
                    MessageBoxIcon.Warning
                );
                if (r == DialogResult.Yes)
                {
                    try { Process.Start(new ProcessStartInfo("https://go.microsoft.com/fwlink/p/?LinkId=2124703") { UseShellExecute = true }); } catch { }
                }
            }
            catch (Exception ex)
            {
                AppLog.Write("Init fatal: " + ex);
                MessageBox.Show("ManiFlix başlatılamadı:\n" + ex.Message, "ManiFlix", MessageBoxButtons.OK, MessageBoxIcon.Error);
            }
        }

        // ---- BULLETPROOF GITHUB AUTO-UPDATER ----
        private static bool IsNewerVersion(string remote, string local)
        {
            try
            {
                Version rv = ParseSafeVersion(remote);
                Version lv = ParseSafeVersion(local);
                return rv > lv;
            }
            catch { return false; }
        }

        private static Version ParseSafeVersion(string s)
        {
            string clean = Regex.Replace((s ?? "0.0.0").Trim(), @"[^0-9.]", "");
            string[] p = clean.Split('.');
            int maj = p.Length > 0 ? SafeInt(p[0]) : 0;
            int min = p.Length > 1 ? SafeInt(p[1]) : 0;
            int pat = p.Length > 2 ? SafeInt(p[2]) : 0;
            return new Version(maj, min, pat);
        }

        private static int SafeInt(string s)
        {
            int v;
            return int.TryParse(s, out v) ? v : 0;
        }

        private async Task<bool> CheckAndApplyGitHubUpdateAsync()
        {
            // Never self-overwrite inside dev workspace
            if (Directory.Exists(Path.Combine(appRoot, ".git")) || File.Exists(Path.Combine(appRoot, "desktop-app", "Program.cs")))
                return false;

            string json = await Task.Run(() => DownloadStringWithTimeout(
                VERSION_URL + "?t=" + DateTimeOffset.UtcNow.ToUnixTimeSeconds(), 2500));
            if (string.IsNullOrEmpty(json)) return false;

            string remoteVersion = ExtractJsonString(json, "version");
            string remoteExeVersion = ExtractJsonString(json, "exeVersion");
            string zipUrl = ExtractJsonString(json, "zipUrl");
            if (string.IsNullOrEmpty(remoteVersion)) return false;

            string versionFile = Path.Combine(appRoot, "version.txt");
            string localVersion = File.Exists(versionFile) ? File.ReadAllText(versionFile).Trim() : APP_VERSION;

            // Case A: Newer EXE version -> download zip & spawn UTF-8 BOM PowerShell updater (guarded against infinite loop!)
            if (!string.IsNullOrEmpty(remoteExeVersion) &&
                IsNewerVersion(remoteExeVersion, APP_VERSION) &&
                !string.IsNullOrEmpty(zipUrl))
            {
                string attemptFile = Path.Combine(localDataRoot, "last-update-attempt.txt");
                try
                {
                    if (File.Exists(attemptFile))
                    {
                        string[] parts = File.ReadAllText(attemptFile).Trim().Split('|');
                        long prevTs;
                        if (parts.Length == 2 && parts[0] == remoteExeVersion &&
                            long.TryParse(parts[1], out prevTs) &&
                            DateTimeOffset.UtcNow.ToUnixTimeSeconds() - prevTs < 600)
                        {
                            AppLog.Write("Skipping repeated EXE update attempt for v" + remoteExeVersion);
                            return false;
                        }
                    }
                    File.WriteAllText(attemptFile, remoteExeVersion + "|" + DateTimeOffset.UtcNow.ToUnixTimeSeconds(), new UTF8Encoding(false));
                }
                catch { }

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

            // Case B: Newer webFiles -> ALL-OR-NOTHING staged download (never bricks install on partial download!)
            if (IsNewerVersion(remoteVersion, localVersion))
            {
                List<string> files = ExtractJsonStringArray(json, "webFiles");
                if (files.Count > 0)
                {
                    SetUpdateOverlay(true, "ManiFlix güncelleniyor (v" + remoteVersion + ")...");
                    await Task.Run(() =>
                    {
                        var downloaded = new Dictionary<string, string>();
                        long ts = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
                        bool allOk = true;
                        foreach (string rel in files)
                        {
                            if (string.IsNullOrEmpty(rel) || rel.Contains("..")) { allOk = false; break; }
                            string content = DownloadStringWithTimeout(GITHUB_RAW_BASE + rel + "?t=" + ts, 5000);
                            if (string.IsNullOrEmpty(content) || content.Length < 20)
                            {
                                AppLog.Write("WebUpdate failed on: " + rel);
                                allOk = false;
                                break;
                            }
                            downloaded[rel] = content;
                        }

                        if (allOk && downloaded.Count == files.Count)
                        {
                            foreach (var kv in downloaded)
                            {
                                string localPath = Path.Combine(appRoot, kv.Key.Replace('/', Path.DirectorySeparatorChar));
                                Directory.CreateDirectory(Path.GetDirectoryName(localPath));
                                File.WriteAllText(localPath, kv.Value, new UTF8Encoding(false));
                            }
                            try { File.WriteAllText(versionFile, remoteVersion, new UTF8Encoding(false)); } catch { }
                            AppLog.Write("WebUpdate applied v" + remoteVersion);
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
                string stamp = DateTimeOffset.UtcNow.ToUnixTimeSeconds().ToString(CultureInfo.InvariantCulture);
                string zipPath = Path.Combine(tempDir, "maniflix-upd-" + stamp + ".zip");
                string extractDir = Path.Combine(tempDir, "maniflix-ext-" + stamp);
                string psPath = Path.Combine(tempDir, "maniflix-selfupdate-" + stamp + ".ps1");

                var req = (HttpWebRequest)WebRequest.Create(zipUrl);
                req.Timeout = 15000;
                req.ReadWriteTimeout = 35000;
                req.AllowAutoRedirect = true;
                req.UserAgent = "ManiFlix-Updater/" + APP_VERSION;

                using (var resp = (HttpWebResponse)req.GetResponse())
                using (var stream = resp.GetResponseStream())
                using (var fs = File.Create(zipPath))
                {
                    if (stream == null) return false;
                    stream.CopyTo(fs);
                }

                // Verify PK zip magic header + minimum size so captive-portal HTML never clobbers install
                if (!File.Exists(zipPath) || new FileInfo(zipPath).Length < 50000) return false;
                byte[] magic = new byte[2];
                using (var fs = File.OpenRead(zipPath)) { fs.Read(magic, 0, 2); }
                if (magic[0] != 0x50 || magic[1] != 0x4B) return false;

                int pid = Process.GetCurrentProcess().Id;
                string cleanRoot = appRoot.TrimEnd('\\');
                string psScript =
                    "$ErrorActionPreference = 'Stop'\r\n" +
                    "try {\r\n" +
                    "  for ($i = 0; $i -lt 100; $i++) {\r\n" +
                    "    if (-not (Get-Process -Id " + pid + " -ErrorAction SilentlyContinue)) { break }\r\n" +
                    "    Start-Sleep -Milliseconds 250\r\n" +
                    "  }\r\n" +
                    "  $zip = '" + zipPath.Replace("'", "''") + "'\r\n" +
                    "  $ext = '" + extractDir.Replace("'", "''") + "'\r\n" +
                    "  $dst = '" + cleanRoot.Replace("'", "''") + "'\r\n" +
                    "  if (Test-Path $ext) { Remove-Item $ext -Recurse -Force }\r\n" +
                    "  Expand-Archive -Path $zip -DestinationPath $ext -Force\r\n" +
                    "  foreach ($d in @('js','assets')) {\r\n" +
                    "    $srcD = Join-Path $ext $d; $dstD = Join-Path $dst $d\r\n" +
                    "    if (Test-Path $srcD) {\r\n" +
                    "      if (Test-Path $dstD) { Remove-Item $dstD -Recurse -Force }\r\n" +
                    "      Copy-Item $srcD $dstD -Recurse -Force\r\n" +
                    "    }\r\n" +
                    "  }\r\n" +
                    "  Get-ChildItem -Path $ext -File | Where-Object { $_.Name -notin @('owner.flag') } | ForEach-Object {\r\n" +
                    "    Copy-Item -Path $_.FullName -Destination (Join-Path $dst $_.Name) -Force\r\n" +
                    "  }\r\n" +
                    "  [System.IO.File]::WriteAllText((Join-Path $dst 'version.txt'), '" + targetVersion.Replace("'", "''") + "', (New-Object System.Text.UTF8Encoding($false)))\r\n" +
                    "} finally {\r\n" +
                    "  Remove-Item '" + zipPath.Replace("'", "''") + "' -Force -ErrorAction SilentlyContinue\r\n" +
                    "  Remove-Item '" + extractDir.Replace("'", "''") + "' -Recurse -Force -ErrorAction SilentlyContinue\r\n" +
                    "  Start-Process -FilePath (Join-Path '" + cleanRoot.Replace("'", "''") + "' 'ManiFlix.exe') -WorkingDirectory '" + cleanRoot.Replace("'", "''") + "' -ErrorAction SilentlyContinue\r\n" +
                    "  Remove-Item $MyInvocation.MyCommand.Path -Force -ErrorAction SilentlyContinue\r\n" +
                    "}\r\n";

                // CRITICAL: UTF-8 WITH BOM (true) so PowerShell 5.1 reads Turkish usernames (Çağrı, Ömer, Şevval) cleanly!
                File.WriteAllText(psPath, psScript, new UTF8Encoding(true));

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
            catch (Exception ex)
            {
                AppLog.Write("ExeUpdater err: " + ex.Message);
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
                    return sr.ReadToEnd();
            }
            catch { return null; }
        }

        // ---- BUILT-IN ISOLATED GOOGLE / WEB BROWSER + ADBLOCK + IFRAME SYNC + REAL FULLSCREEN ----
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
                browserOverlayVisible = vis;
                if (browserOpen && !isBrowserFullscreen)
                {
                    browserToolbar.Visible = vis;
                    browserStageForm.Visible = vis;
                    if (vis)
                    {
                        browserToolbar.BringToFront();
                        SyncStageWindowPosition();
                    }
                }
            }
            else if (msgType == "browser_close")
            {
                CloseBrowser(false);
            }
            else if (msgType == "browser_remote_input")
            {
                DispatchRemoteBrowserInput(raw);
            }
            else if (msgType == "browser_remote_nav")
            {
                string action = ExtractJsonString(raw, "action");
                string url = ExtractJsonString(raw, "url");
                if (browserOpen && browserInitialized && browserView.CoreWebView2 != null)
                {
                    if (action == "back" && browserView.CoreWebView2.CanGoBack) browserView.CoreWebView2.GoBack();
                    else if (action == "forward" && browserView.CoreWebView2.CanGoForward) browserView.CoreWebView2.GoForward();
                    else if (action == "reload") browserView.CoreWebView2.Reload();
                    else if (action == "home") NavigateBrowser(DEFAULT_BROWSER_URL, false);
                    else if (action == "goto" && !string.IsNullOrEmpty(url)) NavigateBrowser(NormalizeUserInputToUrl(url), false);
                }
            }
            else if (msgType == "browser_video_sync")
            {
                string action = ExtractJsonString(raw, "action");
                double time = ExtractJsonDouble(raw, "time", 0);
                bool playing = ExtractJsonBool(raw, "playing");
                ApplyBrowserVideoSync(action, time, playing);
            }
            else if (msgType == "browser_iframe_sync")
            {
                string src = ExtractJsonString(raw, "src");
                if (!string.IsNullOrEmpty(src) && browserOpen && browserInitialized && browserView.CoreWebView2 != null)
                {
                    try { browserView.CoreWebView2.ExecuteScriptAsync("if(window.__mfApplyIframeSrc) window.__mfApplyIframeSrc(" + JsonQuote(src) + ");"); }
                    catch { }
                }
            }
        }

        private void SyncStageWindowPosition()
        {
            if (!browserOpen) return;
            if (WindowState == FormWindowState.Minimized)
            {
                if (browserStageForm.Visible) browserStageForm.Visible = false;
                return;
            }
            if (isBrowserFullscreen)
            {
                browserStageForm.Bounds = Screen.FromControl(this).Bounds;
                if (!browserStageForm.Visible) browserStageForm.Show(this);
                return;
            }
            if (!browserOverlayVisible) return;

            int tbH = 40;
            Rectangle r = currentStageClientRect;
            if (r.Width < 100 || r.Height < 100)
                r = new Rectangle(0, 46, Math.Max(400, ClientSize.Width - 272), Math.Max(300, ClientSize.Height - 116));

            browserToolbar.SetBounds(r.X, r.Y, r.Width, tbH);
            browserToolbar.Visible = true;
            browserToolbar.BringToFront();

            Point screenPos = PointToScreen(new Point(r.X, r.Y + tbH));
            browserStageForm.Bounds = new Rectangle(screenPos.X, screenPos.Y, Math.Max(200, r.Width), Math.Max(140, r.Height - tbH));
            if (!browserStageForm.Visible) browserStageForm.Show(this);
        }

        private void ApplyBoundsFromJson(string raw)
        {
            if (isBrowserFullscreen) return;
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
            currentStageClientRect = new Rectangle(px, py, pw, ph);
            SyncStageWindowPosition();
        }

        // Virtual Hyperbeam remote mouse/wheel/keyboard injection via Chrome DevTools Protocol (never moves host's real cursor!)
        private async void DispatchRemoteBrowserInput(string raw)
        {
            if (!browserOpen || !browserInitialized || browserView.CoreWebView2 == null) return;
            string kind = ExtractJsonString(raw, "kind");
            double nx = ExtractJsonDouble(raw, "nx", -1);
            double ny = ExtractJsonDouble(raw, "ny", -1);
            double px = Math.Max(0, Math.Min(browserView.Width - 1, nx * browserView.Width));
            double py = Math.Max(0, Math.Min(browserView.Height - 1, ny * browserView.Height));

            try
            {
                if (kind == "move" && nx >= 0 && ny >= 0)
                {
                    string p = string.Format(CultureInfo.InvariantCulture,
                        "{{\"type\":\"mouseMoved\",\"x\":{0:0.##},\"y\":{1:0.##},\"button\":\"none\"}}", px, py);
                    await browserView.CoreWebView2.CallDevToolsProtocolMethodAsync("Input.dispatchMouseEvent", p);
                }
                else if ((kind == "click" || kind == "dblclick") && nx >= 0 && ny >= 0)
                {
                    int clicks = kind == "dblclick" ? 2 : 1;
                    string btn = ExtractJsonString(raw, "button") == "right" ? "right" : "left";
                    string pMove = string.Format(CultureInfo.InvariantCulture,
                        "{{\"type\":\"mouseMoved\",\"x\":{0:0.##},\"y\":{1:0.##},\"button\":\"none\"}}", px, py);
                    string pDown = string.Format(CultureInfo.InvariantCulture,
                        "{{\"type\":\"mousePressed\",\"x\":{0:0.##},\"y\":{1:0.##},\"button\":{2},\"clickCount\":{3}}}", px, py, JsonQuote(btn), clicks);
                    string pUp = string.Format(CultureInfo.InvariantCulture,
                        "{{\"type\":\"mouseReleased\",\"x\":{0:0.##},\"y\":{1:0.##},\"button\":{2},\"clickCount\":{3}}}", px, py, JsonQuote(btn), clicks);
                    await browserView.CoreWebView2.CallDevToolsProtocolMethodAsync("Input.dispatchMouseEvent", pMove);
                    await browserView.CoreWebView2.CallDevToolsProtocolMethodAsync("Input.dispatchMouseEvent", pDown);
                    await browserView.CoreWebView2.CallDevToolsProtocolMethodAsync("Input.dispatchMouseEvent", pUp);
                }
                else if (kind == "wheel" && nx >= 0 && ny >= 0)
                {
                    double dy = ExtractJsonDouble(raw, "deltaY", 0);
                    string p = string.Format(CultureInfo.InvariantCulture,
                        "{{\"type\":\"mouseWheel\",\"x\":{0:0.##},\"y\":{1:0.##},\"deltaX\":0,\"deltaY\":{2:0.##}}}", px, py, dy);
                    await browserView.CoreWebView2.CallDevToolsProtocolMethodAsync("Input.dispatchMouseEvent", p);
                }
                else if (kind == "text")
                {
                    string txt = ExtractJsonString(raw, "text");
                    if (!string.IsNullOrEmpty(txt))
                    {
                        await browserView.CoreWebView2.CallDevToolsProtocolMethodAsync("Input.insertText", "{\"text\":" + JsonQuote(txt) + "}");
                    }
                }
                else if (kind == "key")
                {
                    string key = ExtractJsonString(raw, "key");
                    int vk = (int)ExtractJsonDouble(raw, "keyCode", 0);
                    if (!string.IsNullOrEmpty(key))
                    {
                        string pDown = string.Format(CultureInfo.InvariantCulture,
                            "{{\"type\":\"rawKeyDown\",\"key\":{0},\"windowsVirtualKeyCode\":{1}}}", JsonQuote(key), vk);
                        string pUp = string.Format(CultureInfo.InvariantCulture,
                            "{{\"type\":\"keyUp\",\"key\":{0},\"windowsVirtualKeyCode\":{1}}}", JsonQuote(key), vk);
                        await browserView.CoreWebView2.CallDevToolsProtocolMethodAsync("Input.dispatchKeyEvent", pDown);
                        await browserView.CoreWebView2.CallDevToolsProtocolMethodAsync("Input.dispatchKeyEvent", pUp);
                    }
                }
            }
            catch { }
        }

        private async void OpenOrNavigateBrowserAsync(string url, bool fromRemote)
        {
            string target = NormalizeUserInputToUrl(url);
            browserOpen = true;
            browserOverlayVisible = true;
            SyncStageWindowPosition();

            if (!browserInitialized)
            {
                pendingBrowserUrl = target;
                if (fromRemote) suppressNavEchoUntil = DateTime.UtcNow.AddSeconds(5.0);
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
                    if (adBlockEnabled)
                    {
                        adBlockScriptId = await browserView.CoreWebView2.AddScriptToExecuteOnDocumentCreatedAsync(ADBLOCK_COSMETIC_JS);
                    }

                    // Track cross-origin iframes (Turkish movie site embeds: vidmoly, ok.ru, closeload, etc.)
                    browserView.CoreWebView2.FrameCreated += (sender, args) =>
                    {
                        var frame = args.Frame;
                        if (frame == null) return;
                        lock (activeBrowserFrames) { activeBrowserFrames.Add(frame); }
                        frame.WebMessageReceived += (fs, fargs) => ForwardBrowserVideoMessage(fargs.TryGetWebMessageAsString());
                        frame.Destroyed += (fs, fargs) =>
                        {
                            lock (activeBrowserFrames) { activeBrowserFrames.Remove(frame); }
                        };
                    };

                    // Block ad iframes cleanly
                    browserView.CoreWebView2.FrameNavigationStarting += (sender, args) =>
                    {
                        if (adBlockEnabled && IsAdOrTrackerUrl(args.Uri))
                        {
                            args.Cancel = true;
                            RecordBlockedAd();
                        }
                    };

                    // Network-level AdBlock & Tracker filter
                    browserView.CoreWebView2.AddWebResourceRequestedFilter("*", CoreWebView2WebResourceContext.All);
                    browserView.CoreWebView2.WebResourceRequested += (sender, args) =>
                    {
                        if (!adBlockEnabled) return;
                        if (args.ResourceContext == CoreWebView2WebResourceContext.Document) return;
                        if (IsAdOrTrackerUrl(args.Request.Uri))
                        {
                            args.Response = browserView.CoreWebView2.Environment.CreateWebResourceResponse(
                                null, 403, "Blocked", "Access-Control-Allow-Origin: *"
                            );
                            RecordBlockedAd();
                        }
                    };

                    // Block ad-domain top-level hijacks
                    browserView.CoreWebView2.NavigationStarting += (sender, args) =>
                    {
                        if (adBlockEnabled && IsAdOrTrackerUrl(args.Uri))
                        {
                            args.Cancel = true;
                            RecordBlockedAd();
                        }
                    };

                    // Popunder shield: NEVER let movie-site Play-button popunders hijack the screen & broadcast to room!
                    browserView.CoreWebView2.NewWindowRequested += (sender, args) =>
                    {
                        args.Handled = true;
                        string targetUri = args.Uri;
                        if (string.IsNullOrEmpty(targetUri) ||
                            !targetUri.StartsWith("http", StringComparison.OrdinalIgnoreCase) ||
                            targetUri.StartsWith("about:", StringComparison.OrdinalIgnoreCase))
                            return;

                        if (adBlockEnabled)
                        {
                            if (!args.IsUserInitiated || IsAdOrTrackerUrl(targetUri))
                            {
                                RecordBlockedAd();
                                return;
                            }
                            string curUri = browserView.CoreWebView2.Source ?? "";
                            // Only allow cross-origin target="_blank" links from search engines; block cross-origin popunders on streaming sites!
                            if (!IsSameBaseDomain(curUri, targetUri) && !IsSearchEngineUrl(curUri))
                            {
                                RecordBlockedAd();
                                return;
                            }
                        }
                        browserView.CoreWebView2.Navigate(targetUri);
                    };

                    // TRUE edge-to-edge fullscreen when user fullscreens a video inside ManiFlixStage!
                    browserView.CoreWebView2.ContainsFullScreenElementChanged += (sender, args) =>
                    {
                        if (browserView.CoreWebView2.ContainsFullScreenElement)
                        {
                            isBrowserFullscreen = true;
                            browserToolbar.Visible = false;
                            browserStageForm.TopMost = true;
                            browserStageForm.Bounds = Screen.FromControl(this).Bounds;
                        }
                        else
                        {
                            isBrowserFullscreen = false;
                            browserStageForm.TopMost = false;
                            SyncStageWindowPosition();
                            PostJsonToMainUi("{\"type\":\"browser_resync_bounds\"}");
                        }
                    };

                    browserView.CoreWebView2.SourceChanged += (sender, args) =>
                    {
                        string cur = browserView.CoreWebView2.Source ?? "";
                        if (string.IsNullOrEmpty(cur) || cur == "about:blank") return;
                        urlBox.Text = cur;
                        if (DateTime.UtcNow < suppressNavEchoUntil) return;
                        if (string.Equals(cur, lastReportedBrowserUrl, StringComparison.Ordinal)) return;
                        lastReportedBrowserUrl = cur;
                        bool userInit = (DateTime.UtcNow - lastBrowserUserInputAt).TotalSeconds < 6.0;
                        PostJsonToMainUi("{\"type\":\"browser_navigated\",\"url\":" + JsonQuote(cur) + ",\"userInitiated\":" + (userInit ? "true" : "false") + "}");
                    };

                    browserView.CoreWebView2.WebMessageReceived += (sender, args) =>
                    {
                        ForwardBrowserVideoMessage(args.TryGetWebMessageAsString());
                    };

                    browserInitialized = true;
                    browserInitializing = false;
                    if (browserOpen && !string.IsNullOrEmpty(pendingBrowserUrl))
                    {
                        urlBox.Text = pendingBrowserUrl;
                        lastReportedBrowserUrl = pendingBrowserUrl;
                        browserView.CoreWebView2.Navigate(pendingBrowserUrl);
                        PostJsonToMainUi("{\"type\":\"browser_stage_ready\"}");
                    }
                }
                catch (Exception ex)
                {
                    AppLog.Write("Browser init err: " + ex.Message);
                    browserInitializing = false;
                }
                return;
            }

            NavigateBrowser(target, fromRemote);
            PostJsonToMainUi("{\"type\":\"browser_stage_ready\"}");
        }

        private void ForwardBrowserVideoMessage(string msg)
        {
            try
            {
                if (string.IsNullOrEmpty(msg)) return;
                string mtype = ExtractJsonString(msg, "type");
                if (mtype == "user_activity")
                {
                    lastBrowserUserInputAt = DateTime.UtcNow;
                    return;
                }
                if (mtype == "iframe_src")
                {
                    string src = ExtractJsonString(msg, "src");
                    if (!string.IsNullOrEmpty(src) && DateTime.UtcNow >= suppressNavEchoUntil)
                    {
                        PostJsonToMainUi("{\"type\":\"browser_iframe_changed\",\"src\":" + JsonQuote(src) + "}");
                    }
                    return;
                }
                if (mtype != "video_event") return;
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
            catch { }
        }

        private void NavigateBrowser(string url, bool fromRemote)
        {
            if (!browserInitialized || browserView.CoreWebView2 == null) return;
            string cur = browserView.CoreWebView2.Source ?? "";
            if (fromRemote && string.Equals(cur, url, StringComparison.OrdinalIgnoreCase)) return;
            if (fromRemote)
            {
                suppressNavEchoUntil = DateTime.UtcNow.AddSeconds(5.0);
                lastReportedBrowserUrl = url;
            }
            urlBox.Text = url;
            try { browserView.CoreWebView2.Navigate(url); } catch { }
        }

        private void CloseBrowser(bool notifyMainUi)
        {
            isBrowserFullscreen = false;
            browserStageForm.TopMost = false;
            browserOpen = false;
            browserToolbar.Visible = false;
            browserStageForm.Visible = false;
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

            // Also sync every active cross-origin embed iframe (vidmoly, ok.ru, closeload, etc.)!
            CoreWebView2Frame[] framesCopy;
            lock (activeBrowserFrames) { framesCopy = activeBrowserFrames.ToArray(); }
            for (int i = 0; i < framesCopy.Length; i++)
            {
                try { framesCopy[i].ExecuteScriptAsync(script); } catch { }
            }
        }

        private void PostJsonToMainUi(string json)
        {
            if (webView == null || webView.CoreWebView2 == null) return;
            try { webView.CoreWebView2.PostWebMessageAsJson(json); } catch { }
        }

        // ---- ADBLOCK HELPERS ----
        private static bool IsSameBaseDomain(string urlA, string urlB)
        {
            try
            {
                Uri a, b;
                if (!Uri.TryCreate(urlA, UriKind.Absolute, out a) || !Uri.TryCreate(urlB, UriKind.Absolute, out b)) return false;
                return string.Equals(GetRegistrableDomain(a.Host), GetRegistrableDomain(b.Host), StringComparison.OrdinalIgnoreCase);
            }
            catch { return false; }
        }

        private static string GetRegistrableDomain(string host)
        {
            string[] parts = (host ?? "").ToLowerInvariant().Split('.');
            if (parts.Length <= 2) return host ?? "";
            if (parts[parts.Length - 1] == "tr" && parts[parts.Length - 2] == "com" && parts.Length >= 3)
                return parts[parts.Length - 3] + ".com.tr";
            return parts[parts.Length - 2] + "." + parts[parts.Length - 1];
        }

        private static bool IsSearchEngineUrl(string url)
        {
            try
            {
                Uri u;
                if (!Uri.TryCreate(url, UriKind.Absolute, out u)) return false;
                string h = (u.Host ?? "").ToLowerInvariant();
                return h.Contains("google.") || h.Contains("bing.com") || h.Contains("duckduckgo.com") || h.Contains("yandex.");
            }
            catch { return false; }
        }

        private static bool IsAdOrTrackerUrl(string url)
        {
            if (string.IsNullOrEmpty(url)) return false;
            try
            {
                Uri uri;
                if (!Uri.TryCreate(url, UriKind.Absolute, out uri)) return false;
                string host = (uri.Host ?? "").ToLowerInvariant();
                string pathOnly = (uri.AbsolutePath ?? "").ToLowerInvariant();

                for (int i = 0; i < AD_DOMAINS.Length; i++)
                {
                    string d = AD_DOMAINS[i];
                    if (host == d || host.EndsWith("." + d, StringComparison.Ordinal))
                        return true;
                }
                for (int i = 0; i < AD_PATH_PREFIXES.Length; i++)
                {
                    if (pathOnly.IndexOf(AD_PATH_PREFIXES[i], StringComparison.Ordinal) >= 0)
                        return true;
                }
            }
            catch { }
            return false;
        }

        private void RecordBlockedAd()
        {
            blockedAdsCount++;
            DateTime now = DateTime.UtcNow;
            if ((now - lastAdBadgeUpdate).TotalMilliseconds < 350) return;
            lastAdBadgeUpdate = now;
            UpdateAdBlockBadge();
        }

        private void UpdateAdBlockBadge()
        {
            if (InvokeRequired)
            {
                BeginInvoke((Action)(() => UpdateAdBlockBadge()));
                return;
            }
            if (adBlockEnabled)
            {
                btnAdBlock.Text = blockedAdsCount > 0 ? ("AdBlock " + blockedAdsCount) : "AdBlock";
                btnAdBlock.BackColor = Color.FromArgb(26, 74, 48);
                btnAdBlock.ForeColor = Color.FromArgb(166, 244, 197);
            }
            else
            {
                btnAdBlock.Text = "AdBlock Off";
                btnAdBlock.BackColor = Color.FromArgb(52, 40, 38);
                btnAdBlock.ForeColor = Color.FromArgb(210, 175, 170);
            }
        }

        private async void ToggleAdBlockAsync()
        {
            adBlockEnabled = !adBlockEnabled;
            UpdateAdBlockBadge();
            if (!browserInitialized || browserView.CoreWebView2 == null) return;
            try
            {
                if (!adBlockEnabled && !string.IsNullOrEmpty(adBlockScriptId))
                {
                    browserView.CoreWebView2.RemoveScriptToExecuteOnDocumentCreated(adBlockScriptId);
                    adBlockScriptId = null;
                }
                else if (adBlockEnabled && string.IsNullOrEmpty(adBlockScriptId))
                {
                    adBlockScriptId = await browserView.CoreWebView2.AddScriptToExecuteOnDocumentCreatedAsync(ADBLOCK_COSMETIC_JS);
                }
                browserView.CoreWebView2.Reload();
            }
            catch { }
        }

        // ---- DISK CACHE CAP & CLEANUP (NEVER BLOATS 40GB, NEVER NUKES RUNNING STREMIO) ----
        private void CapStremioServerCacheBeforeStart()
        {
            try
            {
                if (File.Exists(Path.Combine(appRoot, "local-data", "owner.flag"))) return;
                string appData = Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData);
                string settingsPath = Path.Combine(appData, "stremio", "stremio-server", "server-settings.json");
                if (!File.Exists(settingsPath)) return;
                string raw = File.ReadAllText(settingsPath, Encoding.UTF8);
                // Cap cacheSize > 2GB down to 2GB (preserve explicit 0 = no cache!)
                var m = Regex.Match(raw, "\"cacheSize\"\\s*:\\s*(\\d+)");
                if (m.Success)
                {
                    long cur;
                    if (long.TryParse(m.Groups[1].Value, out cur) && cur > 2147483648L)
                    {
                        string updated = Regex.Replace(raw, "\"cacheSize\"\\s*:\\s*\\d+", "\"cacheSize\": 2147483648");
                        File.WriteAllText(settingsPath, updated, new UTF8Encoding(false));
                        AppLog.Write("Capped Stremio cacheSize to 2GB");
                    }
                }
            }
            catch { }
        }

        private void CleanAllCaches()
        {
            string appData = Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData);
            var dirsToWipe = new List<string>
            {
                Path.Combine(localDataRoot, "WebView2", "EBWebView", "Default", "Cache"),
                Path.Combine(localDataRoot, "WebView2", "EBWebView", "Default", "Code Cache"),
                Path.Combine(localDataRoot, "WebView2", "EBWebView", "Default", "GPUCache"),
                Path.Combine(localDataRoot, "WebView2", "EBWebView", "Default", "Service Worker", "CacheStorage"),
                Path.Combine(localDataRoot, "WebView2Browser", "EBWebView", "Default", "Cache"),
                Path.Combine(localDataRoot, "WebView2Browser", "EBWebView", "Default", "Code Cache"),
                Path.Combine(localDataRoot, "WebView2Browser", "EBWebView", "Default", "GPUCache"),
                Path.Combine(localDataRoot, "WebView2Browser", "EBWebView", "Default", "Service Worker", "CacheStorage")
            };

            // Only wipe Stremio cache if Stremio streaming engine isn't currently active
            if (!IsHttpAlive("http://127.0.0.1:11470/settings"))
            {
                dirsToWipe.Add(Path.Combine(appData, "stremio", "stremio-server", "stremio-cache"));
            }

            foreach (string d in dirsToWipe)
            {
                try { if (Directory.Exists(d)) Directory.Delete(d, true); } catch { }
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
                Path.Combine(localApp, "Programs", "Stremio Service"),
                Path.Combine(localApp, "StremioService"),
                Path.Combine(localApp, "Programs", "LNV", "Stremio-4"),
                Path.Combine(progFiles, "StremioService"),
                Path.Combine(progFiles, "Stremio Service"),
                Path.Combine(progFiles86, "StremioService"),
                Path.Combine(progFiles86, "Stremio Service"),
                Path.Combine(progFiles, "Stremio"),
            };

            string fallbackRuntime = null;
            foreach (string d in dirs)
            {
                if (!Directory.Exists(d)) continue;
                string svc = Path.Combine(d, "stremio-service.exe");
                if (serviceExe == null && File.Exists(svc)) serviceExe = svc;
                string rt = Path.Combine(d, "stremio-runtime.exe");
                if (File.Exists(rt))
                {
                    if (File.Exists(Path.Combine(d, "server.js")))
                    {
                        serverJsDir = d;
                        return rt; // Prefer directory containing BOTH runtime + server.js!
                    }
                    if (fallbackRuntime == null) fallbackRuntime = rt;
                }
            }
            return fallbackRuntime;
        }

        private void EnsureBackgroundServices()
        {
            // 0) Start embedded C# static server first (only reuse 8765 if it's ManiFlix itself!)
            if (IsManiFlixStaticAlive("http://127.0.0.1:8765/"))
            {
                activeWebPort = 8765;
            }
            else
            {
                embeddedWebServer = new EmbeddedLoopbackServer(appRoot, false);
                if (embeddedWebServer.Start(8765, true))
                    activeWebPort = embeddedWebServer.Port;
            }

            string serverJsDir, serviceExe;
            string runtimeExe = FindStremioRuntime(out serverJsDir, out serviceExe);

            // 1) Start Stremio streaming engine (11470) silently if installed and not running
            if (!IsHttpAlive("http://127.0.0.1:11470/settings"))
            {
                if (runtimeExe != null && serverJsDir != null)
                    stremioProc = StartHiddenProcess(runtimeExe, "server.js", serverJsDir);
                else if (serviceExe != null)
                    stremioProc = StartHiddenProcess(serviceExe, "", Path.GetDirectoryName(serviceExe));
            }

            // 2) Start host-bridge.js (for full PC disk JSON storage when runtime exists),
            //    OR fall back cleanly to our full-featured C# CORS proxy on 11471!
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
                    psi.EnvironmentVariables["SERVE_WEB"] = "0";
                    try
                    {
                        bridgeProc = Process.Start(psi);
                        for (int i = 0; i < 20; i++)
                        {
                            if (IsHttpAlive("http://127.0.0.1:11471/local-api/status"))
                            {
                                bridgeStarted = true;
                                break;
                            }
                            Thread.Sleep(150);
                        }
                    }
                    catch (Exception ex) { AppLog.Write("Bridge start err: " + ex.Message); }
                }

                if (!bridgeStarted)
                {
                    try { if (bridgeProc != null && !bridgeProc.HasExited) bridgeProc.Kill(); } catch { }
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
                req.Timeout = 450;
                req.Method = "GET";
                using (var resp = (HttpWebResponse)req.GetResponse())
                    return (int)resp.StatusCode >= 200 && (int)resp.StatusCode < 400;
            }
            catch { return false; }
        }

        private static bool IsManiFlixStaticAlive(string url)
        {
            try
            {
                var req = (HttpWebRequest)WebRequest.Create(url);
                req.Timeout = 350;
                req.Method = "HEAD";
                using (var resp = (HttpWebResponse)req.GetResponse())
                    return resp.Headers["X-ManiFlix"] == "1";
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
            try { if (sharedTip != null) sharedTip.Dispose(); } catch { }
            try { if (browserView != null) browserView.Dispose(); } catch { }
            try { if (browserStageForm != null) browserStageForm.Dispose(); } catch { }
            try { if (webView != null) webView.Dispose(); } catch { }
            KillProcessTree(bridgeProc);
            KillProcessTree(stremioProc);
            CleanAllCaches();
        }

        private static void KillProcessTree(Process proc)
        {
            if (proc == null) return;
            try
            {
                if (proc.HasExited) return;
                Process.Start(new ProcessStartInfo
                {
                    FileName = "taskkill.exe",
                    Arguments = "/PID " + proc.Id + " /T /F",
                    UseShellExecute = false,
                    CreateNoWindow = true,
                    WindowStyle = ProcessWindowStyle.Hidden
                });
            }
            catch
            {
                try { if (!proc.HasExited) proc.Kill(); } catch { }
            }
        }

        // ---- SAFE C# 5 JSON HELPERS (NO Regex.Unescape CRASHES!) ----
        private static string ExtractJsonString(string json, string key)
        {
            if (string.IsNullOrEmpty(json)) return "";
            var m = Regex.Match(json, "\"" + Regex.Escape(key) + "\"\\s*:\\s*\"((?:\\\\.|[^\"\\\\])*)\"");
            if (!m.Success) return "";
            return JsonUnescape(m.Groups[1].Value);
        }

        private static string JsonUnescape(string raw)
        {
            if (string.IsNullOrEmpty(raw)) return "";
            var sb = new StringBuilder(raw.Length);
            for (int i = 0; i < raw.Length; i++)
            {
                char c = raw[i];
                if (c == '\\' && i + 1 < raw.Length)
                {
                    char next = raw[++i];
                    if (next == '"') sb.Append('"');
                    else if (next == '\\') sb.Append('\\');
                    else if (next == '/') sb.Append('/');
                    else if (next == 'n') sb.Append('\n');
                    else if (next == 'r') sb.Append('\r');
                    else if (next == 't') sb.Append('\t');
                    else if (next == 'u' && i + 4 < raw.Length)
                    {
                        int code;
                        if (int.TryParse(raw.Substring(i + 1, 4), NumberStyles.HexNumber, CultureInfo.InvariantCulture, out code))
                        {
                            sb.Append((char)code);
                            i += 4;
                        }
                    }
                    else sb.Append(next);
                }
                else sb.Append(c);
            }
            return sb.ToString();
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
                result.Add(JsonUnescape(item.Groups[1].Value));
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
        private static Mutex singleInstanceMutex;

        [STAThread]
        private static void Main()
        {
            try { NativeMethods.SetProcessDPIAware(); } catch { }

            bool createdNew;
            singleInstanceMutex = new Mutex(true, "Local\\ManiFlixDesktopSingleInstance", out createdNew);
            if (!createdNew)
            {
                return;
            }

            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new ManiFlixForm());
            GC.KeepAlive(singleInstanceMutex);
        }
    }
}
