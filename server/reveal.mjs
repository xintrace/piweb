import { execFile } from "node:child_process";
import { dirname } from "node:path";

/**
 * 在系统文件管理器中显示并选中目标文件（macOS Finder 中选中，Windows 资源管理器中选中，
 * Linux 桌面环境通过 xdg-open 打开所在目录）。
 * @param {string} target 已解析 realpath 的绝对路径
 * @param {{ platform?: string, execFileImpl?: typeof execFile }} [options] 测试注入用
 */
export function revealPathInFileManager(target, { platform = process.platform, execFileImpl = execFile } = {}) {
  let cmd;
  let args;
  if (platform === "darwin") {
    cmd = "open";
    args = ["-R", target];
  } else if (platform === "win32") {
    cmd = "explorer.exe";
    args = [`/select,${target}`];
  } else {
    cmd = "xdg-open";
    args = [dirname(target)];
  }

  return new Promise((resolveP, rejectP) => {
    execFileImpl(cmd, args, { timeout: 15_000, windowsHide: true }, (err, _stdout, stderr) => {
      // Windows 的 explorer.exe 成功打开窗口后也可能返回退出码 1，这里不按退出码判失败
      if (err && platform !== "win32") {
        const detail = String(stderr || err.message || "").trim();
        rejectP(new Error(detail || "reveal failed"));
        return;
      }
      resolveP();
    });
  });
}
