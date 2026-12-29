import { delimiter } from "node:path";

const MAX_ENTRY_LENGTH = 4096;
const MAX_COMPONENT_LENGTH = 255;
const FALLBACK_PATH = "/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin";

/**
 * 清洗 PATH。
 *
 * 桌面 App 通过登录 shell（`zsh -ilc`）读取用户 PATH 时，rc 文件里的提示（例如
 * oh-my-zsh 的 compaudit 警告）会混进 stdout，把整段警告文本和完整 PATH 拼成
 * 一个超长目录项。该目录项既含换行又超过文件系统组件长度上限，子进程 spawn 时
 * 会直接报 `spawn ENAMETOOLONG`。这里逐项校验并恢复出可用的目录。
 */
export function sanitizePath(raw, fallback = FALLBACK_PATH) {
  const seen = new Set();
  const out = [];
  for (const part of String(raw ?? "").split(delimiter)) {
    let entry = part;
    if (/[\r\n]/.test(entry)) {
      // 多行污染项：真正的目录通常位于最后一个非空行
      const lines = entry.split(/[\r\n]+/).map((line) => line.trim()).filter(Boolean);
      entry = lines[lines.length - 1] ?? "";
    }
    entry = entry.trim();
    if (!entry) continue;
    // 含控制字符的项一律丢弃
    if (/[\0-\x1f\x7f]/.test(entry)) continue;
    // 只接受绝对路径（POSIX 或 Windows 盘符），过滤警告文本残片与相对路径
    if (!/^\//.test(entry) && !/^[A-Za-z]:[\\/]/.test(entry)) continue;
    if (entry.length > MAX_ENTRY_LENGTH) continue;
    if (entry.split(/[\\/]/).some((segment) => segment.length > MAX_COMPONENT_LENGTH)) continue;
    if (seen.has(entry)) continue;
    seen.add(entry);
    out.push(entry);
  }
  if (out.length === 0) return fallback;
  return out.join(delimiter);
}
