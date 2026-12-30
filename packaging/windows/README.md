# Pi Web for Windows

`PiWeb.exe` 是 piweb 的 Windows 原生窗口外壳（WinForms + WebView2），行为与 macOS 版一致：

- 启动时在后台运行内嵌的 Node.js（`payload\node\node.exe`）与 `server.mjs`，再在自己的窗口里加载界面
- 外部链接用系统默认浏览器打开；支持文件上传/下载、麦克风权限
- 如果 30142 端口上已经有 piweb 在运行（例如 npm 版或其他实例），直接加载它，不再启动第二个服务；端口被其他程序占用时自动顺延到下一个空闲端口
- 关闭窗口时结束 Node 服务；同一时间只允许一个 Pi Web 实例

## 构建

```bash
npm run app:win
# 或只打包（dist/ 已是最新时）：
bash packaging/windows/build-app.sh
```

可以在 macOS / Linux 上交叉构建（脚本内部做 `npm install --os=win32 --cpu=x64` 与 `dotnet build`）；
CI 由 `.github/workflows/release.yml` 在 `macos-15` 上执行同样的脚本。

需要：dotnet SDK 8（构建 .NET Framework 4.8 外壳，NuGet 会自动拉取引用程序集）、node/npm、zip/unzip、已构建的 `dist/`。

产物：`packaging/windows/out/piweb-windows-x64.zip`（约 39 MB）。

### 不内嵌 Node 的轻量版

`PIWEB_EMBED_NODE=0 bash packaging/windows/build-app.sh` 可以构建不内嵌 Node 的版本
（zip 小很多，但目标机器需要自己安装 Node.js >= 20.11）。

## 运行要求

- Windows 10 / 11 x64
- .NET Framework 4.8（Windows 10/11 自带）
- Microsoft Edge WebView2 Runtime（Windows 11 自带，Windows 10 一般随 Edge 安装；缺失时会自动退回默认浏览器打开）
- `pi` CLI 在 `PATH` 中

## 使用

1. 把 zip 解压到一个固定目录（运行时会在 `%LOCALAPPDATA%\PiWeb` 写日志和 WebView2 数据，不需要管理员权限）。
2. 运行 **PiWeb.exe**。
3. 首次可能遇到 SmartScreen 提示（程序没有代码签名）：点「更多信息」→「仍要运行」。

窗口菜单（跟随界面语言切换为简体中文 / 繁體中文 / English / 日本語 / Русский，下列以英文界面为例）：

- **File → Open in Browser** — 在默认浏览器打开当前地址
- **File → Restart Server** — 重启后台服务并重新加载页面
- **File → Exit** — 结束服务并退出
- **View → Reload / Zoom** — 刷新页面、缩放（Ctrl+R、Ctrl+、Ctrl-、Ctrl+0）
- **Help → Check for Updates…** — 检查并在线更新到最新版本（也可点击输入框底部的「可升级至 vX」）
- **Help → Show Server Log** — 打开 `%LOCALAPPDATA%\PiWeb\server.log`
- **Help → About Pi Web** — 关于窗口

## 文件与环境变量

启动器会向 server 注入 `PIWEB_DESKTOP=1`、`PIWEB_APP_PATH`、`PIWEB_LAUNCHER_PID`。server 从 GitHub Release 的 `latest.json`（可用 `PIWEB_UPDATE_FEED` 覆盖地址）读取最新版本与当前平台安装包，下载后校验 SHA-256 并验证版本号；点「重启并更新」后会运行独立 PowerShell 脚本，等旧进程退出后替换程序目录并启动新 `PiWeb.exe`（失败自动回滚）。更新日志：`%LOCALAPPDATA%\PiWeb\updates\update.log`。

| 路径 | 内容 |
| --- | --- |
| `%LOCALAPPDATA%\PiWeb\server.log` | 后台 Node 服务日志 |
| `%LOCALAPPDATA%\PiWeb\WebView2\` | WebView2 用户数据（与浏览器分开） |
| `%LOCALAPPDATA%\PiWeb\lang.txt` | 桌面菜单语言（由界面语言自动同步） |

- `PIWEB_PORT` — 覆盖默认端口 30142
- `PIWEB_EMBED_NODE=0` — 构建时不内嵌 Node.js
