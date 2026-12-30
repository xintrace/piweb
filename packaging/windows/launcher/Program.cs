// Pi Web.app（Windows）：piweb 的原生窗口外壳（WinForms + WebView2）。
//
// 与 macOS 版行为一致：
// - 启动内嵌的 Node.js（payload\node\node.exe）运行 server.mjs，用户无需安装 Node
// - 在自己的窗口（WebView2）里加载页面；外部链接用系统默认浏览器打开
// - 如果端口上已有 piweb 在运行（例如 npm 版），直接加载它，不再起第二个服务
// - 关闭窗口时结束 server 进程；日志写到 %LOCALAPPDATA%\PiWeb\server.log
// - WebView2 Runtime 缺失时退回默认浏览器打开

using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Sockets;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using Microsoft.Win32;

namespace PiWeb;

internal static class Program
{
    private const int DefaultPort = 30142;
    private const string AppName = "Pi Web";

    private static readonly HttpClient Http = new() { Timeout = TimeSpan.FromSeconds(2) };
    private static readonly object LogLock = new();

    private static string payloadDir = "";
    private static string dataDir = "";
    private static string logPath = "";
    private static string nodeDir = "";
    private static Process? server;
    private static int port = DefaultPort;

    internal static Process? ServerProcess => server;
    internal static string LogPath => logPath;

    [STAThread]
    private static void Main()
    {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);

        // 同一个 Pi Web 实例只允许运行一个：第二次启动直接打开已运行的地址，
        // 避免两个进程同时使用 WebView2 的用户数据目录
        using var mutex = new Mutex(true, "Local\\PiWebApp", out var createdNew);

        try
        {
            payloadDir = Path.Combine(AppContext.BaseDirectory, "payload");
            dataDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "PiWeb");
            Directory.CreateDirectory(dataDir);
            logPath = Path.Combine(dataDir, "server.log");
            nodeDir = Path.Combine(payloadDir, "node");

            if (int.TryParse(Environment.GetEnvironmentVariable("PIWEB_PORT"), out var envPort) &&
                envPort >= 1 && envPort <= 65535)
            {
                port = envPort;
            }

            if (!createdNew)
            {
                OpenUrl($"http://127.0.0.1:{port}");
                return;
            }

            if (!IsPiWebRunning(port))
            {
                while (!IsPortFree(port)) port++;
                if (!StartServer()) return;
            }

            Application.Run(new MainForm(port, dataDir));
        }
        catch (Exception ex)
        {
            MessageBox.Show($"{AppName} could not start:\n{ex.Message}", AppName, MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
        finally
        {
            StopServer();
        }
    }

    private static string NormalizeProxy(string value)
    {
        if (value.Length == 0) return value;
        return value.Contains("://") ? value : "http://" + value;
    }

    // 从系统（Internet 选项 / 设置 → 网络和 Internet → 代理）读取代理并注入环境变量。
    // Node 的 fetch 不会自动使用系统代理，需要同时设置 NODE_USE_ENV_PROXY=1 才会生效。
    private static void ApplySystemProxy(ProcessStartInfo psi)
    {
        var env = psi.EnvironmentVariables;
        bool hasProxyEnv =
            !string.IsNullOrEmpty(Environment.GetEnvironmentVariable("HTTPS_PROXY")) ||
            !string.IsNullOrEmpty(Environment.GetEnvironmentVariable("https_proxy")) ||
            !string.IsNullOrEmpty(Environment.GetEnvironmentVariable("HTTP_PROXY")) ||
            !string.IsNullOrEmpty(Environment.GetEnvironmentVariable("http_proxy"));
        if (!hasProxyEnv)
        {
            try
            {
                using var key = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Internet Settings");
                if (key?.GetValue("ProxyEnable") is int enabled && enabled != 0)
                {
                    var server = key.GetValue("ProxyServer") as string ?? "";
                    string? http = null;
                    string? https = null;
                    if (server.Contains("="))
                    {
                        foreach (var part in server.Split(new[] { ';' }, StringSplitOptions.RemoveEmptyEntries))
                        {
                            var eq = part.IndexOf('=');
                            if (eq <= 0) continue;
                            var scheme = part.Substring(0, eq).Trim().ToLowerInvariant();
                            var value = NormalizeProxy(part.Substring(eq + 1).Trim());
                            if (scheme == "https") https = value;
                            else if (scheme == "http") http = value;
                        }
                    }
                    else
                    {
                        var value = NormalizeProxy(server.Trim());
                        http = value;
                        https = value;
                    }
                    if (https != null) env["HTTPS_PROXY"] = https;
                    if (http != null) env["HTTP_PROXY"] = http;
                    if (https != null || http != null)
                    {
                        var noProxy = new List<string> { "localhost", "127.0.0.1" };
                        if (key.GetValue("ProxyOverride") is string overrides)
                        {
                            foreach (var raw in overrides.Split(new[] { ';' }, StringSplitOptions.RemoveEmptyEntries))
                            {
                                var item = raw.Trim();
                                if (item.Length == 0 || item == "<local>") continue;
                                noProxy.Add(item.StartsWith("*.") ? item.Substring(1) : item);
                            }
                        }
                        env["NO_PROXY"] = string.Join(",", noProxy);
                    }
                }
            }
            catch
            {
                // 读取系统代理失败时忽略，保持直连
            }
        }
        bool hasAnyProxy = !string.IsNullOrEmpty(env["HTTPS_PROXY"]) || !string.IsNullOrEmpty(env["HTTP_PROXY"]);
        if (hasAnyProxy && string.IsNullOrEmpty(env["NODE_USE_ENV_PROXY"]))
        {
            env["NODE_USE_ENV_PROXY"] = "1";
        }
    }

    internal static bool StartServer()
    {
        var node = Path.Combine(nodeDir, "node.exe");
        var serverScript = Path.Combine(payloadDir, "server.mjs");
        if (!File.Exists(node) || !File.Exists(serverScript))
        {
            MessageBox.Show($"{AppName} is missing its bundled files (node.exe / server.mjs).", AppName, MessageBoxButtons.OK, MessageBoxIcon.Error);
            return false;
        }
        try
        {
            var psi = new ProcessStartInfo
            {
                FileName = node,
                Arguments = $"\"{serverScript}\" --port {port} --no-open",
                WorkingDirectory = payloadDir,
                UseShellExecute = false,
                CreateNoWindow = true,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                StandardOutputEncoding = Encoding.UTF8,
                StandardErrorEncoding = Encoding.UTF8,
            };
            // 用户 PATH 在前（让 pi 和项目命令使用自己的 node），内嵌 node 放最后兜底
            var path = Environment.GetEnvironmentVariable("PATH") ?? "";
            psi.EnvironmentVariables["PATH"] = path + ";" + nodeDir;
            // 桌面 app 模式：server 据此启用在线更新，并知道替换目标与外壳进程
            psi.EnvironmentVariables["PIWEB_DESKTOP"] = "1";
            psi.EnvironmentVariables["PIWEB_APP_PATH"] = AppContext.BaseDirectory.TrimEnd('\\', '/');
            psi.EnvironmentVariables["PIWEB_LAUNCHER_PID"] = Process.GetCurrentProcess().Id.ToString();
            ApplySystemProxy(psi);

            AppendLog($"=== {DateTime.Now:yyyy-MM-dd HH:mm:ss} piweb port {port} node {node} ===");
            var process = new Process { StartInfo = psi };
            process.OutputDataReceived += (_, e) => { if (e.Data != null) AppendLog(e.Data); };
            process.ErrorDataReceived += (_, e) => { if (e.Data != null) AppendLog(e.Data); };
            process.Start();
            process.BeginOutputReadLine();
            process.BeginErrorReadLine();
            server = process;
            return true;
        }
        catch (Exception ex)
        {
            MessageBox.Show($"Could not start Node.js:\n{ex.Message}", AppName, MessageBoxButtons.OK, MessageBoxIcon.Error);
            return false;
        }
    }

    internal static void StopServer()
    {
        var process = server;
        server = null;
        if (process == null) return;
        try
        {
            if (!process.HasExited)
            {
                // 用 taskkill /T 结束整个进程树（node server 及其 pi 子进程）
                using (var killer = Process.Start(new ProcessStartInfo
                {
                    FileName = "taskkill",
                    Arguments = $"/PID {process.Id} /T /F",
                    UseShellExecute = false,
                    CreateNoWindow = true,
                    RedirectStandardOutput = true,
                    RedirectStandardError = true,
                }))
                {
                    killer?.WaitForExit(2000);
                }
                if (!process.HasExited) process.Kill();
                process.WaitForExit(2000);
            }
        }
        catch
        {
            // 进程已经退出或无法结束：忽略
        }
    }

    internal static void RestartServer()
    {
        StopServer();
        StartServer();
    }

    internal static async Task<bool> WaitForReadyAsync(int candidate, Process? process, int timeoutMs = 30000)
    {
        var deadline = DateTime.UtcNow.AddMilliseconds(timeoutMs);
        while (DateTime.UtcNow < deadline)
        {
            if (process != null && process.HasExited) return false;
            if (await IsPiWebRunningAsync(candidate, 600)) return true;
            await Task.Delay(200);
        }
        return false;
    }

    internal static void OpenUrl(string url)
    {
        try
        {
            Process.Start(new ProcessStartInfo { FileName = url, UseShellExecute = true });
        }
        catch
        {
            // 无法打开浏览器时忽略
        }
    }

    internal static void AppendLog(string line)
    {
        lock (LogLock)
        {
            try
            {
                File.AppendAllText(logPath, line + Environment.NewLine, Encoding.UTF8);
            }
            catch
            {
                // 日志写入失败不影响服务
            }
        }
    }

    private static bool IsPiWebRunning(int candidate) => IsPiWebRunningAsync(candidate, 900).GetAwaiter().GetResult();

    private static async Task<bool> IsPiWebRunningAsync(int candidate, int timeoutMs)
    {
        try
        {
            using var cts = new CancellationTokenSource(timeoutMs);
            using var response = await Http.GetAsync($"http://127.0.0.1:{candidate}/api/health", cts.Token);
            if (!response.IsSuccessStatusCode) return false;
            var text = await response.Content.ReadAsStringAsync();
            // 仅复用已有的桌面模式实例（desktop:true）；web/npm 实例不能复用，否则 app 会加载成 web 界面导致在线更新不可用
            return text.Contains("\"ok\":true") && text.Contains("sessionsRoot") && text.Contains("\"desktop\":true");
        }
        catch
        {
            return false;
        }
    }

    private static bool IsPortFree(int candidate)
    {
        try
        {
            var listener = new TcpListener(IPAddress.Loopback, candidate);
            listener.Start();
            listener.Stop();
            return true;
        }
        catch (SocketException)
        {
            return false;
        }
    }
}

internal sealed class MainForm : Form
{
    private readonly WebView2 webView = new() { Dock = DockStyle.Fill };
    private readonly int port;
    private readonly string dataDir;
    private readonly string serverUrl;
    private bool webViewReady;
    private NotifyIcon? notifyIcon;
    private string lastNotifyTag = "";

    public MainForm(int port, string dataDir)
    {
        this.port = port;
        this.dataDir = dataDir;
        serverUrl = $"http://127.0.0.1:{port}";

        Text = "Pi Web";
        Width = 1400;
        Height = 900;
        MinimumSize = new Size(900, 600);
        StartPosition = FormStartPosition.CenterScreen;
        try
        {
            Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        }
        catch
        {
            // 没有图标时使用默认窗口图标
        }

        BuildMenu();
        Controls.Add(webView);
        Controls.Add(MainMenuStrip!);

        Shown += async (_, _) => await InitializeWebViewAsync();
    }

    private void BuildMenu()
    {
        var menu = new MenuStrip();

        var file = new ToolStripMenuItem("&File");
        file.DropDownItems.Add("Open in &Browser", null, (_, _) => Program.OpenUrl(serverUrl));
        file.DropDownItems.Add("&Restart Server", null, async (_, _) => await RestartAsync());
        file.DropDownItems.Add(new ToolStripSeparator());
        file.DropDownItems.Add("E&xit", null, (_, _) => Close());
        menu.Items.Add(file);

        var view = new ToolStripMenuItem("&View");
        var reload = new ToolStripMenuItem("&Reload", null, (_, _) => Reload()) { ShortcutKeys = Keys.Control | Keys.R };
        var zoomIn = new ToolStripMenuItem("Zoom &In", null, (_, _) => Zoom(0.1)) { ShortcutKeys = Keys.Control | Keys.Oemplus };
        var zoomOut = new ToolStripMenuItem("Zoom &Out", null, (_, _) => Zoom(-0.1)) { ShortcutKeys = Keys.Control | Keys.OemMinus };
        var actualSize = new ToolStripMenuItem("&Actual Size", null, (_, _) => Zoom(0, reset: true)) { ShortcutKeys = Keys.Control | Keys.D0 };
        view.DropDownItems.Add(reload);
        view.DropDownItems.Add(new ToolStripSeparator());
        view.DropDownItems.Add(zoomIn);
        view.DropDownItems.Add(zoomOut);
        view.DropDownItems.Add(actualSize);
        menu.Items.Add(view);

        var help = new ToolStripMenuItem("&Help");
        help.DropDownItems.Add("Check for &Updates…", null, (_, _) => CheckForUpdates());
        help.DropDownItems.Add("Show Server &Log", null, (_, _) => Program.OpenUrl(Program.LogPath));
        help.DropDownItems.Add("&About Pi Web", null, (_, _) => MessageBox.Show(this, "Pi Web\nLocal web client for the pi coding agent.\nhttps://github.com/xintrace/piweb", "Pi Web", MessageBoxButtons.OK, MessageBoxIcon.Information));
        menu.Items.Add(help);

        MainMenuStrip = menu;
    }

    private async void CheckForUpdates()
    {
        // 页面里的 VersionStatus 监听该事件：强制刷新版本信息并打开更新面板
        try
        {
            if (webView.CoreWebView2 != null)
            {
                await webView.CoreWebView2.ExecuteScriptAsync("window.dispatchEvent(new Event('piweb-check-updates'))");
            }
        }
        catch
        {
            // 页面尚未就绪时忽略
        }
    }

    private async Task InitializeWebViewAsync()
    {
        try
        {
            var userDataFolder = Path.Combine(dataDir, "WebView2");
            var environment = await CoreWebView2Environment.CreateAsync(null, userDataFolder);
            await webView.EnsureCoreWebView2Async(environment);
            var core = webView.CoreWebView2;
            core.Settings.IsStatusBarEnabled = false;

            core.NewWindowRequested += (_, e) =>
            {
                e.Handled = true;
                if (IsLocalUrl(e.Uri))
                {
                    core.Navigate(e.Uri);
                }
                else
                {
                    Program.OpenUrl(e.Uri);
                }
            };
            core.NavigationStarting += (_, e) =>
            {
                if (!IsLocalUrl(e.Uri))
                {
                    e.Cancel = true;
                    Program.OpenUrl(e.Uri);
                }
            };
            core.PermissionRequested += (_, e) =>
            {
                if (e.PermissionKind == CoreWebView2PermissionKind.Microphone ||
                    e.PermissionKind == CoreWebView2PermissionKind.Notifications)
                {
                    e.State = CoreWebView2PermissionState.Allow;
                }
            };
            // 页面通过 window.chrome.webview.postMessage 发来原生通知请求（与 macOS 版的 piwebNotify 桥对应）
            core.WebMessageReceived += (_, e) => HandleWebMessage(e.WebMessageAsJson);

            webViewReady = true;
            if (!await Program.WaitForReadyAsync(port, Program.ServerProcess))
            {
                var result = MessageBox.Show(this, "The Pi Web server did not respond.\nOpen the server log?", "Pi Web", MessageBoxButtons.YesNo, MessageBoxIcon.Warning);
                if (result == DialogResult.Yes) Program.OpenUrl(Program.LogPath);
                return;
            }
            Navigate(serverUrl);
        }
        catch (Exception ex)
        {
            // 常见原因：未安装 Microsoft Edge WebView2 Runtime
            MessageBox.Show(this, $"Could not initialise the built-in browser (WebView2):\n{ex.Message}\n\nPi Web will open in your default browser instead.", "Pi Web", MessageBoxButtons.OK, MessageBoxIcon.Information);
            Program.OpenUrl(serverUrl);
        }
    }

    private void HandleWebMessage(string json)
    {
        try
        {
            var data = new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(json);
            if (data == null) return;
            var kind = data.TryGetValue("type", out var kindObj) ? Convert.ToString(kindObj) : null;
            if (kind == "notify")
            {
                var title = data.TryGetValue("title", out var t) ? Convert.ToString(t) ?? "" : "";
                var body = data.TryGetValue("body", out var b) ? Convert.ToString(b) ?? "" : "";
                var tag = data.TryGetValue("tag", out var g) ? Convert.ToString(g) ?? "" : "";
                ShowNotification(title, body, tag);
            }
            // requestPermission 无需处理：桌面壳默认允许通知
        }
        catch (Exception ex)
        {
            Program.AppendLog($"[notify] {ex.Message}");
        }
    }

    private void ShowNotification(string title, string body, string tag)
    {
        lastNotifyTag = tag;
        if (notifyIcon == null)
        {
            notifyIcon = new NotifyIcon
            {
                Icon = Icon ?? SystemIcons.Application,
                Text = "Pi Web",
                Visible = true,
            };
            notifyIcon.BalloonTipClicked += (_, _) => OnNotificationClicked();
            notifyIcon.DoubleClick += (_, _) => RestoreWindow();
        }
        try
        {
            notifyIcon.ShowBalloonTip(8000, string.IsNullOrEmpty(title) ? "Pi Web" : title, body, ToolTipIcon.Info);
        }
        catch (Exception ex)
        {
            Program.AppendLog($"[notify] ShowBalloonTip failed: {ex.Message}");
        }
    }

    private void OnNotificationClicked()
    {
        RestoreWindow();
        if (!webViewReady || webView.CoreWebView2 == null || string.IsNullOrEmpty(lastNotifyTag)) return;
        try
        {
            var payload = new JavaScriptSerializer().Serialize(new Dictionary<string, object>
            {
                ["type"] = "piweb-notify-click",
                ["tag"] = lastNotifyTag,
            });
            webView.CoreWebView2.PostWebMessageAsJson(payload);
        }
        catch (Exception ex)
        {
            Program.AppendLog($"[notify] click dispatch failed: {ex.Message}");
        }
    }

    private void RestoreWindow()
    {
        if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
        Show();
        Activate();
    }

    protected override void OnFormClosed(FormClosedEventArgs e)
    {
        if (notifyIcon != null)
        {
            notifyIcon.Visible = false;
            notifyIcon.Dispose();
            notifyIcon = null;
        }
        base.OnFormClosed(e);
    }

    private bool IsLocalUrl(string raw)
    {
        if (!Uri.TryCreate(raw, UriKind.Absolute, out var uri)) return false;
        return (uri.Scheme == Uri.UriSchemeHttp || uri.Scheme == Uri.UriSchemeHttps) &&
               (uri.Host == "localhost" || uri.Host == "127.0.0.1");
    }

    private void Navigate(string url)
    {
        if (webViewReady) webView.CoreWebView2.Navigate(url);
        else Program.OpenUrl(url);
    }

    private void Reload()
    {
        if (webViewReady) webView.CoreWebView2.Reload();
    }

    private void Zoom(double delta, bool reset = false)
    {
        if (!webViewReady) return;
        webView.ZoomFactor = reset ? 1.0 : Math.Min(2.5, Math.Max(0.5, webView.ZoomFactor + delta));
    }

    private async Task RestartAsync()
    {
        Program.RestartServer();
        if (!webViewReady) return;
        if (await Program.WaitForReadyAsync(port, Program.ServerProcess))
        {
            Navigate(serverUrl);
        }
        else
        {
            MessageBox.Show(this, "The server did not respond after restarting. Check the log in Help → Show Server Log.", "Pi Web", MessageBoxButtons.OK, MessageBoxIcon.Warning);
        }
    }
}
