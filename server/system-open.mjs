import { execFile } from "node:child_process";

/**
 * 用系统默认应用打开文件或目录（macOS open，Windows start，Linux xdg-open）。
 * @param {string} target 已解析 realpath 的绝对路径
 * @param {{ platform?: string, execFileImpl?: typeof execFile }} [options] 测试注入用
 */
export function openPathWithDefaultApp(target, { platform = process.platform, execFileImpl = execFile } = {}) {
  let cmd;
  let args;
  if (platform === "darwin") {
    cmd = "open";
    args = [target];
  } else if (platform === "win32") {
    cmd = "cmd";
    args = ["/c", "start", "", target];
  } else {
    cmd = "xdg-open";
    args = [target];
  }

  return new Promise((resolveP, rejectP) => {
    execFileImpl(cmd, args, { timeout: 15_000, windowsHide: true }, (err, _stdout, stderr) => {
      if (err) {
        const detail = String(stderr || err.message || "").trim();
        rejectP(new Error(detail || "open failed"));
        return;
      }
      resolveP();
    });
  });
}
