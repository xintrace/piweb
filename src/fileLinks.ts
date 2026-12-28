// pi 会话里输出的本地文件链接（file:///abs/path#L811-L829）解析：
// 转为应用内文件查看器使用的绝对路径与可选行号范围。

export interface FileLinkTarget {
  path: string;
  line?: number;
  endLine?: number;
}

/** 解析 #L811、#L811-L829、#L811C1-L829C3 或 #811 形式的行号锚点 */
export function parseLineAnchor(hash: string): { line?: number; endLine?: number } {
  const raw = String(hash ?? "").replace(/^#/, "").trim();
  const match = /^L?(\d+)(?:C\d+)?(?:-L?(\d+)(?:C\d+)?)?$/i.exec(raw);
  if (!match) return {};
  const line = Number(match[1]);
  if (!Number.isSafeInteger(line) || line < 1) return {};
  const endRaw = match[2] === undefined ? undefined : Number(match[2]);
  if (endRaw === undefined) return { line };
  if (!Number.isSafeInteger(endRaw) || endRaw < 1) return { line };
  return endRaw >= line ? { line, endLine: endRaw } : { line };
}

/**
 * 解析 file:// 链接。只接受本地绝对路径（host 为空或 localhost），
 * 其它协议、远程主机或无法解码的地址返回 null。
 */
export function parseFileLinkHref(href: string): FileLinkTarget | null {
  const raw = String(href ?? "").trim();
  if (!/^file:/i.test(raw)) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "file:") return null;
  if (url.hostname && url.hostname !== "localhost") return null;
  let path: string;
  try {
    path = decodeURIComponent(url.pathname);
  } catch {
    return null;
  }
  if (!path.startsWith("/") || path.length < 2) return null;
  if (/[\u0000-\u001f]/.test(path)) return null;
  return { path, ...parseLineAnchor(url.hash) };
}

/**
 * 解析消息行内代码（inline code）中的本地路径，例如 `outputs/a.xmind`、`src/App.tsx:12`。
 * 只接受形似路径的字符串：排除 URL、命令、glob、纯表达式（a/b、1/2 等），避免误伤普通代码片段。
 */
export function parseInlinePathTarget(text: string): FileLinkTarget | null {
  const raw = String(text ?? "").trim();
  if (raw.length < 3) return null;
  // 行内代码里包裹 file:// 链接时复用文件链接解析
  const fileHref = parseFileLinkHref(raw);
  if (fileHref) return fileHref;
  // 其它 URL scheme（http://、mailto: 等）；Windows 盘符（C:\）除外
  if (/^[A-Za-z][A-Za-z0-9+.-]*:\/\//.test(raw)) return null;
  if (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(raw) && !/^[A-Za-z]:[\\/]/.test(raw)) return null;
  // 空白、控制字符与非法路径字符（含 glob 通配符）一律视为非路径
  if (/[\s\u0000-\u001f<>"|?*`]/.test(raw)) return null;
  if (raw.startsWith("-") || raw.startsWith("//") || raw.startsWith("\\\\")) return null;

  let pathPart = raw;
  let line: number | undefined;
  let endLine: number | undefined;
  const lm = /^(.+):(\d+)(?:-(\d+))?$/.exec(raw);
  if (lm) {
    const parsedLine = Number(lm[2]);
    if (Number.isSafeInteger(parsedLine) && parsedLine >= 1) {
      pathPart = lm[1];
      line = parsedLine;
      const parsedEnd = lm[3] === undefined ? undefined : Number(lm[3]);
      if (parsedEnd !== undefined && Number.isSafeInteger(parsedEnd) && parsedEnd >= parsedLine) endLine = parsedEnd;
    }
  }
  if (!/[\\/]/.test(pathPart)) return null;
  if (!/^[A-Za-z0-9._~@+\-\p{L}\p{N}\\/:]+$/u.test(pathPart)) return null;

  let isAbsolute = false;
  let explicitRelative = false;
  let rest = pathPart;
  if (/^[A-Za-z]:[\\/]/.test(rest)) {
    isAbsolute = true;
    rest = rest.slice(2);
  } else if (rest.startsWith("/")) {
    isAbsolute = true;
    rest = rest.slice(1);
  } else if (/^\.{1,2}[\\/]/.test(rest)) {
    explicitRelative = true;
    while (/^\.{1,2}[\\/]/.test(rest)) rest = rest.replace(/^\.{1,2}[\\/]/, "");
  }
  const trailingSlash = /[\\/]$/.test(rest);
  const body = rest.replace(/[\\/]+$/, "");
  if (!body) return null;
  const segments = body.split(/[\\/]/);
  if (segments.some((seg) => !seg || seg === "." || seg === "..")) return null;
  // 至少包含字母/下划线/中文，排除 1/2、2024/01 之类数字分数与日期
  if (!/[A-Za-z_\p{L}]/u.test(body)) return null;
  const lastSeg = segments[segments.length - 1];
  const hasExt = /\.[A-Za-z][A-Za-z0-9]{0,9}$/.test(lastSeg);
  // 相对路径需要更明确的路径特征：./ 前缀、扩展名、显式目录尾斜杠或行号
  if (!isAbsolute && !explicitRelative && !hasExt && !trailingSlash && line === undefined) return null;
  return {
    path: pathPart,
    ...(line !== undefined ? { line } : {}),
    ...(endLine !== undefined ? { endLine } : {}),
  };
}

/** 把文件链接目标转为点击提示文本（path 或 path:line[-end]） */
export function formatFileLinkTarget(target: FileLinkTarget): string {
  if (!target.line) return target.path;
  const range = target.endLine && target.endLine !== target.line ? `${target.line}-${target.endLine}` : `${target.line}`;
  return `${target.path}:${range}`;
}
