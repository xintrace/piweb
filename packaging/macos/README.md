# Pi Web for Mac

`Pi Web.app` 是一个原生 Swift 窗口应用：启动时在后台运行 piweb 服务，然后在
自己的窗口（WKWebView）里打开页面，不会跳出浏览器。

窗口支持文件上传、下载（保存到「下载」文件夹）、语音输入（麦克风）和全屏。
关闭窗口后服务继续运行，点 Dock 图标可重新打开窗口；从菜单「在浏览器中打开」
可以把当前页面在默认浏览器里打开（也可以把页面安装为 PWA）。顶部原生菜单栏与对话框
会跟随界面语言（设置 → 界面语言）实时切换：支持简体中文、繁體中文、English、日本語、Русский。

## 构建

```bash
npm run app:mac
# 或只打包（dist/ 已是最新时）：
bash packaging/macos/build-app.sh
```

产物：`packaging/macos/out/piweb-macos-<arch>.zip`（默认当前机器架构，
可用 `ARCH=arm64|x64` 指定）。

需要：Xcode Command Line Tools（`swiftc`）、Node.js/npm、已构建的 `dist/`。

### 两种构建模式

| 模式 | 包体积（zip，arm64） | 运行要求 |
| --- | --- | --- |
| 默认：内嵌 Node.js | 约 42 MB | 无需安装 Node，直接打开 |
| `PIWEB_EMBED_NODE=0` | 约 2.8 MB | 用户机器需有 Node.js >= 20.11 |

内嵌的是官方 Node.js 二进制（版本见 `node-version`）加上 npm/npx，所以 pi
安装插件、skill 等依赖 npm 的功能在没装 Node 的机器上也能用。启动器会从
用户 shell 的 `PATH` 里查找 `pi`；内嵌 node 只排在 `PATH` 最后作为兜底，不会
抢用户项目自己的 node。

## 使用

1. 解压 zip，把 **Pi Web** 拖进「应用程序」，双击打开。
2. 首次打开会被 Gatekeeper 拦截（app 只有 ad-hoc 签名，没有 Apple 公证）：
   在「系统设置 → 隐私与安全性」里点「仍要打开」。
3. 之后 Pi Web 作为普通窗口应用运行，在 Dock 显示图标。

菜单：

- **Pi Web → Check for Updates…** — 检查并在线更新到最新版本（也可点击输入框底部的「可升级至 vX」）
- **Pi Web → Open in Browser** — 在默认浏览器里打开当前地址
- **Pi Web → Restart Server** — 重启后台服务并重新加载页面
- **Pi Web → Show Server Log** — 打开 `~/Library/Logs/PiWeb/server.log`
- **Pi Web → Port…** — 修改端口
- **View → Reload / Zoom** — 刷新页面、缩放（⌘R、⌘+、⌘-、⌘0）
- **Pi Web → Quit Pi Web** — 停止服务并退出（⌘Q）

如果端口上已经有 piweb 在运行（例如 `npx @xintrace/piweb`），app 会直接打开
那个实例，不再起第二个服务。端口被其他程序占用时会自动顺延到下一个空闲端口。

日志：`~/Library/Logs/PiWeb/server.log`

## 在线更新

启动器会向 server 注入 `PIWEB_DESKTOP=1`、`PIWEB_APP_PATH`、`PIWEB_LAUNCHER_PID`。server 从 GitHub Release 的 `latest.json`（可用 `PIWEB_UPDATE_FEED` 覆盖地址）读取最新版本与当前平台安装包，下载后校验 SHA-256、解压验证版本号；点「重启并更新」时会运行一个独立脚本，等旧 app 退出后替换 `Pi Web.app` 并重新打开（失败自动回滚并重开旧版本）。更新日志在 `~/Library/Application Support/PiWeb/updates/update.log`。

本地发布清单可用 `node packaging/update-manifest.mjs --base-url <release-url> out/piweb-*.zip > latest.json` 生成。

## 调试用环境变量

- `PIWEB_PORT` — 覆盖端口
- `PIWEB_NODE` — 不内嵌 Node 的构建里指定 node 路径
- `PIWEB_NO_OPEN=1` — 启动后不显示窗口（测试用）
