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
using System.Globalization;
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

    // ── 桌面壳多语言（键为简体中文原文，与前端 src/i18n-*.ts 的桌面壳词条保持一致） ──

    private static readonly Dictionary<string, Dictionary<string, string>> ShellStrings = new()
    {
        ["zh"] = new Dictionary<string, string>
        {
            ["关于 {app}"] = "关于 {app}",
            ["检查更新…"] = "检查更新…",
            ["在浏览器中打开"] = "在浏览器中打开",
            ["显示服务日志"] = "显示服务日志",
            ["重启服务"] = "重启服务",
            ["端口…"] = "端口…",
            ["隐藏 {app}"] = "隐藏 {app}",
            ["退出 {app}"] = "退出 {app}",
            ["重做"] = "重做",
            ["剪切"] = "剪切",
            ["粘贴"] = "粘贴",
            ["视图"] = "视图",
            ["放大"] = "放大",
            ["缩小"] = "缩小",
            ["实际大小"] = "实际大小",
            ["切换全屏"] = "切换全屏",
            ["窗口"] = "窗口",
            ["最小化"] = "最小化",
            ["文件菜单"] = "文件菜单",
            ["退出"] = "退出",
            ["帮助"] = "帮助",
            ["关于 Pi Web"] = "关于 Pi Web",
            ["服务器端口"] = "服务器端口",
            ["Pi Web 将在新端口上重启。"] = "Pi Web 将在新端口上重启。",
            ["打开日志"] = "打开日志",
            ["下载失败"] = "下载失败",
            ["{app} 无法启动"] = "{app} 无法启动",
            ["应用缺少 payload（server.mjs），请重新构建应用。"] = "应用缺少 payload（server.mjs），请重新构建应用。",
            ["未找到 Node.js {version}+，且此构建未内嵌 Node.js。请安装 Node.js（Homebrew、nvm 或官方安装包），然后重新打开 Pi Web。也可以通过 PIWEB_NODE 指定 node 二进制路径。"] = "未找到 Node.js {version}+，且此构建未内嵌 Node.js。请安装 Node.js（Homebrew、nvm 或官方安装包），然后重新打开 Pi Web。也可以通过 PIWEB_NODE 指定 node 二进制路径。",
            ["无法打开日志文件：{path}"] = "无法打开日志文件：{path}",
            ["无法启动 Node.js（{path}）：{error}"] = "无法启动 Node.js（{path}）：{error}",
            ["服务器在 30 秒内未响应。请检查日志：{path}"] = "服务器在 30 秒内未响应。请检查日志：{path}",
            ["Pi Web 服务器启动后立即退出。请检查日志：{path}"] = "Pi Web 服务器启动后立即退出。请检查日志：{path}",
            ["用于 pi coding agent 的本地 Web 客户端。"] = "用于 pi coding agent 的本地 Web 客户端。",
            ["{app} 缺少内置文件（node.exe / server.mjs）。"] = "{app} 缺少内置文件（node.exe / server.mjs）。",
            ["无法启动 Node.js：{error}"] = "无法启动 Node.js：{error}",
            ["Pi Web 服务器没有响应。"] = "Pi Web 服务器没有响应。",
            ["打开服务器日志？"] = "打开服务器日志？",
            ["无法初始化内置浏览器（WebView2）：{error}\n\nPi Web 将在默认浏览器中打开。"] = "无法初始化内置浏览器（WebView2）：{error}\n\nPi Web 将在默认浏览器中打开。",
            ["重启后服务器没有响应。请在「帮助 → 显示服务日志」中查看日志。"] = "重启后服务器没有响应。请在「帮助 → 显示服务日志」中查看日志。",
            ["编辑"] = "编辑",
            ["撤销"] = "撤销",
            ["复制"] = "复制",
            ["全选"] = "全选",
            ["重新加载"] = "重新加载",
            ["关闭"] = "关闭",
            ["保存"] = "保存",
            ["取消"] = "取消",
            ["确定"] = "确定",
        },
        ["zh-TW"] = new Dictionary<string, string>
        {
            ["关于 {app}"] = "關於 {app}",
            ["检查更新…"] = "檢查更新…",
            ["在浏览器中打开"] = "在瀏覽器中開啟",
            ["显示服务日志"] = "顯示伺服器日誌",
            ["重启服务"] = "重新啟動伺服器",
            ["端口…"] = "埠…",
            ["隐藏 {app}"] = "隱藏 {app}",
            ["退出 {app}"] = "結束 {app}",
            ["重做"] = "重做",
            ["剪切"] = "剪下",
            ["粘贴"] = "貼上",
            ["视图"] = "檢視",
            ["放大"] = "放大",
            ["缩小"] = "縮小",
            ["实际大小"] = "實際大小",
            ["切换全屏"] = "切換全螢幕",
            ["窗口"] = "視窗",
            ["最小化"] = "最小化",
            ["文件菜单"] = "檔案",
            ["退出"] = "結束",
            ["帮助"] = "說明",
            ["关于 Pi Web"] = "關於 Pi Web",
            ["服务器端口"] = "伺服器埠",
            ["Pi Web 将在新端口上重启。"] = "Pi Web 將在新埠上重新啟動。",
            ["打开日志"] = "開啟日誌",
            ["下载失败"] = "下載失敗",
            ["{app} 无法启动"] = "{app} 無法啟動",
            ["应用缺少 payload（server.mjs），请重新构建应用。"] = "應用程式缺少 payload（server.mjs），請重新建置應用程式。",
            ["未找到 Node.js {version}+，且此构建未内嵌 Node.js。请安装 Node.js（Homebrew、nvm 或官方安装包），然后重新打开 Pi Web。也可以通过 PIWEB_NODE 指定 node 二进制路径。"] = "未找到 Node.js {version}+，且此建置未內嵌 Node.js。請安裝 Node.js（Homebrew、nvm 或官方安裝程式），然後重新開啟 Pi Web。也可以透過 PIWEB_NODE 指定 node 執行檔路徑。",
            ["无法打开日志文件：{path}"] = "無法開啟日誌檔案：{path}",
            ["无法启动 Node.js（{path}）：{error}"] = "無法啟動 Node.js（{path}）：{error}",
            ["服务器在 30 秒内未响应。请检查日志：{path}"] = "伺服器在 30 秒內沒有回應。請檢查日誌：{path}",
            ["Pi Web 服务器启动后立即退出。请检查日志：{path}"] = "Pi Web 伺服器啟動後立即結束。請檢查日誌：{path}",
            ["用于 pi coding agent 的本地 Web 客户端。"] = "用於 pi coding agent 的本地 Web 用戶端。",
            ["{app} 缺少内置文件（node.exe / server.mjs）。"] = "{app} 缺少內建檔案（node.exe / server.mjs）。",
            ["无法启动 Node.js：{error}"] = "無法啟動 Node.js：{error}",
            ["Pi Web 服务器没有响应。"] = "Pi Web 伺服器沒有響應。",
            ["打开服务器日志？"] = "開啟伺服器日誌？",
            ["无法初始化内置浏览器（WebView2）：{error}\n\nPi Web 将在默认浏览器中打开。"] = "無法初始化內建瀏覽器（WebView2）：{error}\n\nPi Web 將在預設瀏覽器中開啟。",
            ["重启后服务器没有响应。请在「帮助 → 显示服务日志」中查看日志。"] = "重新啟動後伺服器沒有回應。請在「說明 → 顯示伺服器日誌」中查看日誌。",
            ["编辑"] = "編輯",
            ["撤销"] = "撤銷",
            ["复制"] = "複製",
            ["全选"] = "全選",
            ["重新加载"] = "重新載入",
            ["关闭"] = "關閉",
            ["保存"] = "儲存",
            ["取消"] = "取消",
            ["确定"] = "確定",
        },
        ["en"] = new Dictionary<string, string>
        {
            ["关于 {app}"] = "About {app}",
            ["检查更新…"] = "Check for Updates…",
            ["在浏览器中打开"] = "Open in Browser",
            ["显示服务日志"] = "Show Server Log",
            ["重启服务"] = "Restart Server",
            ["端口…"] = "Port…",
            ["隐藏 {app}"] = "Hide {app}",
            ["退出 {app}"] = "Quit {app}",
            ["重做"] = "Redo",
            ["剪切"] = "Cut",
            ["粘贴"] = "Paste",
            ["视图"] = "View",
            ["放大"] = "Zoom In",
            ["缩小"] = "Zoom Out",
            ["实际大小"] = "Actual Size",
            ["切换全屏"] = "Toggle Full Screen",
            ["窗口"] = "Window",
            ["最小化"] = "Minimize",
            ["文件菜单"] = "File",
            ["退出"] = "Exit",
            ["帮助"] = "Help",
            ["关于 Pi Web"] = "About Pi Web",
            ["服务器端口"] = "Server Port",
            ["Pi Web 将在新端口上重启。"] = "Pi Web will restart on the new port.",
            ["打开日志"] = "Open Log",
            ["下载失败"] = "Download failed",
            ["{app} 无法启动"] = "{app} could not start",
            ["应用缺少 payload（server.mjs），请重新构建应用。"] = "The app bundle is missing its payload (server.mjs). Rebuild the app.",
            ["未找到 Node.js {version}+，且此构建未内嵌 Node.js。请安装 Node.js（Homebrew、nvm 或官方安装包），然后重新打开 Pi Web。也可以通过 PIWEB_NODE 指定 node 二进制路径。"] = "Node.js {version}+ was not found and this build has no bundled Node.js. Install Node.js (Homebrew, nvm or the official installer), then reopen Pi Web. You can also point PIWEB_NODE at a node binary.",
            ["无法打开日志文件：{path}"] = "Could not open the log file at {path}.",
            ["无法启动 Node.js（{path}）：{error}"] = "Could not start Node.js at {path}: {error}",
            ["服务器在 30 秒内未响应。请检查日志：{path}"] = "The server did not respond within 30 seconds. Check the log: {path}",
            ["Pi Web 服务器启动后立即退出。请检查日志：{path}"] = "The Pi Web server exited right after starting. Check the log: {path}",
            ["用于 pi coding agent 的本地 Web 客户端。"] = "Local web client for the pi coding agent.",
            ["{app} 缺少内置文件（node.exe / server.mjs）。"] = "{app} is missing its bundled files (node.exe / server.mjs).",
            ["无法启动 Node.js：{error}"] = "Could not start Node.js: {error}",
            ["Pi Web 服务器没有响应。"] = "The Pi Web server did not respond.",
            ["打开服务器日志？"] = "Open the server log?",
            ["无法初始化内置浏览器（WebView2）：{error}\n\nPi Web 将在默认浏览器中打开。"] = "Could not initialise the built-in browser (WebView2): {error}\n\nPi Web will open in your default browser instead.",
            ["重启后服务器没有响应。请在「帮助 → 显示服务日志」中查看日志。"] = "The server did not respond after restarting. Check the log in Help → Show Server Log.",
            ["编辑"] = "Edit",
            ["撤销"] = "Undo",
            ["复制"] = "Copy",
            ["全选"] = "Select all",
            ["重新加载"] = "Reload",
            ["关闭"] = "Close",
            ["保存"] = "Save",
            ["取消"] = "Cancel",
            ["确定"] = "OK",
        },
        ["ja"] = new Dictionary<string, string>
        {
            ["关于 {app}"] = "{app}について",
            ["检查更新…"] = "アップデートを確認…",
            ["在浏览器中打开"] = "ブラウザで開く",
            ["显示服务日志"] = "サーバーログを表示",
            ["重启服务"] = "サーバーを再起動",
            ["端口…"] = "ポート…",
            ["隐藏 {app}"] = "{app}を隠す",
            ["退出 {app}"] = "{app}を終了",
            ["重做"] = "やり直す",
            ["剪切"] = "切り取り",
            ["粘贴"] = "貼り付け",
            ["视图"] = "表示",
            ["放大"] = "拡大",
            ["缩小"] = "縮小",
            ["实际大小"] = "実際のサイズ",
            ["切换全屏"] = "フルスクリーンを切り替え",
            ["窗口"] = "ウィンドウ",
            ["最小化"] = "最小化",
            ["文件菜单"] = "ファイル",
            ["退出"] = "終了",
            ["帮助"] = "ヘルプ",
            ["关于 Pi Web"] = "Pi Web について",
            ["服务器端口"] = "サーバーポート",
            ["Pi Web 将在新端口上重启。"] = "Pi Web は新しいポートで再起動します。",
            ["打开日志"] = "ログを開く",
            ["下载失败"] = "ダウンロードに失敗しました",
            ["{app} 无法启动"] = "{app} を起動できません",
            ["应用缺少 payload（server.mjs），请重新构建应用。"] = "アプリに payload（server.mjs）が含まれていません。アプリを再ビルドしてください。",
            ["未找到 Node.js {version}+，且此构建未内嵌 Node.js。请安装 Node.js（Homebrew、nvm 或官方安装包），然后重新打开 Pi Web。也可以通过 PIWEB_NODE 指定 node 二进制路径。"] = "Node.js {version}+ が見つからず、このビルドには Node.js が組み込まれていません。Node.js（Homebrew、nvm、または公式インストーラー）をインストールしてから、Pi Web を再度開いてください。PIWEB_NODE で node バイナリのパスを指定することもできます。",
            ["无法打开日志文件：{path}"] = "ログファイルを開けません：{path}",
            ["无法启动 Node.js（{path}）：{error}"] = "Node.js（{path}）を起動できません：{error}",
            ["服务器在 30 秒内未响应。请检查日志：{path}"] = "サーバーが 30 秒以内に応答しませんでした。ログを確認してください：{path}",
            ["Pi Web 服务器启动后立即退出。请检查日志：{path}"] = "Pi Web サーバーが起動後すぐに終了しました。ログを確認してください：{path}",
            ["用于 pi coding agent 的本地 Web 客户端。"] = "pi coding agent 向けのローカル Web クライアントです。",
            ["{app} 缺少内置文件（node.exe / server.mjs）。"] = "{app} に同梱ファイル（node.exe / server.mjs）がありません。",
            ["无法启动 Node.js：{error}"] = "Node.js を起動できません：{error}",
            ["Pi Web 服务器没有响应。"] = "Pi Web サーバーが応答しません。",
            ["打开服务器日志？"] = "サーバーログを開きますか？",
            ["无法初始化内置浏览器（WebView2）：{error}\n\nPi Web 将在默认浏览器中打开。"] = "内蔵ブラウザー（WebView2）を初期化できません：{error}\n\nPi Web はデフォルトのブラウザーで開きます。",
            ["重启后服务器没有响应。请在「帮助 → 显示服务日志」中查看日志。"] = "再起動後にサーバーが応答しません。「ヘルプ → サーバーログを表示」でログを確認してください。",
            ["编辑"] = "編集",
            ["撤销"] = "元に戻す",
            ["复制"] = "コピー",
            ["全选"] = "すべて選択",
            ["重新加载"] = "再読み込み",
            ["关闭"] = "閉じる",
            ["保存"] = "保存",
            ["取消"] = "キャンセル",
            ["确定"] = "OK",
        },
        ["ru"] = new Dictionary<string, string>
        {
            ["关于 {app}"] = "О программе {app}",
            ["检查更新…"] = "Проверить обновления…",
            ["在浏览器中打开"] = "Открыть в браузере",
            ["显示服务日志"] = "Показать журнал сервера",
            ["重启服务"] = "Перезапустить сервер",
            ["端口…"] = "Порт…",
            ["隐藏 {app}"] = "Скрыть {app}",
            ["退出 {app}"] = "Завершить {app}",
            ["重做"] = "Повторить",
            ["剪切"] = "Вырезать",
            ["粘贴"] = "Вставить",
            ["视图"] = "Вид",
            ["放大"] = "Увеличить",
            ["缩小"] = "Уменьшить",
            ["实际大小"] = "Фактический размер",
            ["切换全屏"] = "Переключить полноэкранный режим",
            ["窗口"] = "Окно",
            ["最小化"] = "Свернуть",
            ["文件菜单"] = "Файл",
            ["退出"] = "Выйти",
            ["帮助"] = "Справка",
            ["关于 Pi Web"] = "О Pi Web",
            ["服务器端口"] = "Порт сервера",
            ["Pi Web 将在新端口上重启。"] = "Pi Web перезапустится на новом порту.",
            ["打开日志"] = "Открыть журнал",
            ["下载失败"] = "Ошибка загрузки",
            ["{app} 无法启动"] = "Не удалось запустить {app}",
            ["应用缺少 payload（server.mjs），请重新构建应用。"] = "В приложении отсутствует payload (server.mjs). Пересоберите приложение.",
            ["未找到 Node.js {version}+，且此构建未内嵌 Node.js。请安装 Node.js（Homebrew、nvm 或官方安装包），然后重新打开 Pi Web。也可以通过 PIWEB_NODE 指定 node 二进制路径。"] = "Node.js {version}+ не найден, а в этой сборке Node.js не встроен. Установите Node.js (Homebrew, nvm или официальный установщик), затем снова откройте Pi Web. Также можно указать путь к бинарному файлу node через PIWEB_NODE.",
            ["无法打开日志文件：{path}"] = "Не удалось открыть файл журнала: {path}",
            ["无法启动 Node.js（{path}）：{error}"] = "Не удалось запустить Node.js ({path}): {error}",
            ["服务器在 30 秒内未响应。请检查日志：{path}"] = "Сервер не ответил в течение 30 секунд. Проверьте журнал: {path}",
            ["Pi Web 服务器启动后立即退出。请检查日志：{path}"] = "Сервер Pi Web завершился сразу после запуска. Проверьте журнал: {path}",
            ["用于 pi coding agent 的本地 Web 客户端。"] = "Локальный веб-клиент для pi coding agent.",
            ["{app} 缺少内置文件（node.exe / server.mjs）。"] = "В {app} отсутствуют встроенные файлы (node.exe / server.mjs).",
            ["无法启动 Node.js：{error}"] = "Не удалось запустить Node.js: {error}",
            ["Pi Web 服务器没有响应。"] = "Сервер Pi Web не отвечает.",
            ["打开服务器日志？"] = "Открыть журнал сервера?",
            ["无法初始化内置浏览器（WebView2）：{error}\n\nPi Web 将在默认浏览器中打开。"] = "Не удалось инициализировать встроенный браузер (WebView2): {error}\n\nPi Web откроется в браузере по умолчанию.",
            ["重启后服务器没有响应。请在「帮助 → 显示服务日志」中查看日志。"] = "Сервер не отвечает после перезапуска. Проверьте журнал в меню «Справка → Показать журнал сервера».",
            ["编辑"] = "Редактировать",
            ["撤销"] = "Отменить",
            ["复制"] = "Копировать",
            ["全选"] = "Выбрать все",
            ["重新加载"] = "Перезагрузить",
            ["关闭"] = "Закрыть",
            ["保存"] = "Сохранить",
            ["取消"] = "Отмена",
            ["确定"] = "ОК",
        },
    };

    private static string shellLang = "zh";
    internal static string ShellLang => shellLang;

    /// <summary>把语言标签（zh-TW / zh-Hant-TW / ja-JP / ru-RU …）归一化为桌面壳支持的语言码</summary>
    private static string NormalizeShellLang(string? raw)
    {
        var s = (raw ?? "").Trim().ToLowerInvariant().Replace('_', '-');
        if (s.Length == 0 || s == "system") return "zh";
        if (s.StartsWith("zh"))
        {
            if (s.StartsWith("zh-tw") || s.StartsWith("zh-hk") || s.StartsWith("zh-mo") || s.Contains("hant")) return "zh-TW";
            return "zh";
        }
        if (s.StartsWith("ja")) return "ja";
        if (s.StartsWith("ru")) return "ru";
        if (s.StartsWith("en")) return "en";
        return "zh";
    }

    /// <summary>系统首选语言对应的桌面壳语言码</summary>
    private static string SystemShellLang() => NormalizeShellLang(CultureInfo.CurrentUICulture.Name);

    /// <summary>以简体中文原文为键，按当前语言查表并替换 {name} 占位符</summary>
    internal static string T(string key, params (string Name, string Value)[] vars)
    {
        if (!ShellStrings.TryGetValue(shellLang, out var dict) || !dict.TryGetValue(key, out var outText))
        {
            if (!ShellStrings["zh"].TryGetValue(key, out outText)) outText = key;
        }
        foreach (var (name, value) in vars)
        {
            outText = outText.Replace("{" + name + "}", value);
        }
        return outText;
    }

    /// <summary>页面同步语言后调用：保存偏好并返回是否需要重建菜单</summary>
    internal static bool ApplyShellLang(string? raw)
    {
        var next = NormalizeShellLang(raw);
        if (next == shellLang) return false;
        shellLang = next;
        SaveShellLang();
        return true;
    }

    private static string ShellLangPath => Path.Combine(dataDir, "lang.txt");

    private static void SaveShellLang()
    {
        try
        {
            File.WriteAllText(ShellLangPath, shellLang, Encoding.UTF8);
        }
        catch
        {
            // 保存失败不影响运行
        }
    }

    private static void LoadShellLang()
    {
        try
        {
            if (File.Exists(ShellLangPath))
            {
                var saved = File.ReadAllText(ShellLangPath, Encoding.UTF8).Trim();
                if (saved.Length > 0)
                {
                    shellLang = NormalizeShellLang(saved);
                    return;
                }
            }
        }
        catch
        {
            // 读取失败回退系统语言
        }
        shellLang = SystemShellLang();
    }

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
            LoadShellLang();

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
            MessageBox.Show(T("{app} 无法启动", ("app", AppName)) + ":\n" + ex.Message, AppName, MessageBoxButtons.OK, MessageBoxIcon.Error);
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
            MessageBox.Show(T("{app} 缺少内置文件（node.exe / server.mjs）。", ("app", AppName)), AppName, MessageBoxButtons.OK, MessageBoxIcon.Error);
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
            MessageBox.Show(T("无法启动 Node.js：{error}", ("error", ex.Message)), AppName, MessageBoxButtons.OK, MessageBoxIcon.Error);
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

        var file = new ToolStripMenuItem(Program.T("文件菜单"));
        file.DropDownItems.Add(Program.T("在浏览器中打开"), null, (_, _) => Program.OpenUrl(serverUrl));
        file.DropDownItems.Add(Program.T("重启服务"), null, async (_, _) => await RestartAsync());
        file.DropDownItems.Add(new ToolStripSeparator());
        file.DropDownItems.Add(Program.T("退出"), null, (_, _) => Close());
        menu.Items.Add(file);

        var view = new ToolStripMenuItem(Program.T("视图"));
        var reload = new ToolStripMenuItem(Program.T("重新加载"), null, (_, _) => Reload()) { ShortcutKeys = Keys.Control | Keys.R };
        var zoomIn = new ToolStripMenuItem(Program.T("放大"), null, (_, _) => Zoom(0.1)) { ShortcutKeys = Keys.Control | Keys.Oemplus };
        var zoomOut = new ToolStripMenuItem(Program.T("缩小"), null, (_, _) => Zoom(-0.1)) { ShortcutKeys = Keys.Control | Keys.OemMinus };
        var actualSize = new ToolStripMenuItem(Program.T("实际大小"), null, (_, _) => Zoom(0, reset: true)) { ShortcutKeys = Keys.Control | Keys.D0 };
        view.DropDownItems.Add(reload);
        view.DropDownItems.Add(new ToolStripSeparator());
        view.DropDownItems.Add(zoomIn);
        view.DropDownItems.Add(zoomOut);
        view.DropDownItems.Add(actualSize);
        menu.Items.Add(view);

        var help = new ToolStripMenuItem(Program.T("帮助"));
        help.DropDownItems.Add(Program.T("检查更新…"), null, (_, _) => CheckForUpdates());
        help.DropDownItems.Add(Program.T("显示服务日志"), null, (_, _) => Program.OpenUrl(Program.LogPath));
        help.DropDownItems.Add(Program.T("关于 Pi Web"), null, (_, _) => MessageBox.Show(
            this,
            "Pi Web\n" + Program.T("用于 pi coding agent 的本地 Web 客户端。") + "\nhttps://github.com/xintrace/piweb",
            "Pi Web",
            MessageBoxButtons.OK,
            MessageBoxIcon.Information));
        menu.Items.Add(help);

        MainMenuStrip = menu;
    }

    /// <summary>页面切换界面语言后重建原生菜单</summary>
    private void RebuildMenuForLang()
    {
        var previous = MainMenuStrip;
        BuildMenu();
        if (previous != null && !ReferenceEquals(previous, MainMenuStrip))
        {
            Controls.Remove(previous);
            previous.Dispose();
        }
        if (MainMenuStrip != null && !Controls.Contains(MainMenuStrip))
        {
            Controls.Add(MainMenuStrip);
        }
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
                var result = MessageBox.Show(this, Program.T("Pi Web 服务器没有响应。") + "\n" + Program.T("打开服务器日志？"), "Pi Web", MessageBoxButtons.YesNo, MessageBoxIcon.Warning);
                if (result == DialogResult.Yes) Program.OpenUrl(Program.LogPath);
                return;
            }
            Navigate(serverUrl);
        }
        catch (Exception ex)
        {
            // 常见原因：未安装 Microsoft Edge WebView2 Runtime
            MessageBox.Show(this, Program.T("无法初始化内置浏览器（WebView2）：{error}\n\nPi Web 将在默认浏览器中打开。", ("error", ex.Message)), "Pi Web", MessageBoxButtons.OK, MessageBoxIcon.Information);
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
            if (kind == "lang")
            {
                var lang = data.TryGetValue("lang", out var langObj) ? Convert.ToString(langObj) : null;
                if (Program.ApplyShellLang(lang))
                {
                    BeginInvoke(new Action(RebuildMenuForLang));
                }
            }
            else if (kind == "notify")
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
            MessageBox.Show(this, Program.T("重启后服务器没有响应。请在「帮助 → 显示服务日志」中查看日志。"), "Pi Web", MessageBoxButtons.OK, MessageBoxIcon.Warning);
        }
    }
}
