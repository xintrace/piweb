// 会话跨项目移动：改写 JSONL 首行 header 的 cwd，并将文件迁移到目标 cwd 的默认会话目录。
import { mkdir, readFile, rename, stat, unlink, utimes, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";

/**
 * 与 Pi 的 getDefaultSessionDirPath 保持一致：
 * `--${resolvedCwd 去掉前导斜杠、斜杠/反斜杠/冒号替换为 -}--`
 */
export function defaultSessionDirForCwd(cwd, sessionsRoot) {
  const safePath = `--${resolve(String(cwd)).replace(/^[/\\]/, "").replace(/[/\\:]/g, "-")}--`;
  return join(sessionsRoot, safePath);
}

/**
 * 只替换首行 session header 的 cwd，其余行原样保留（避免大文件全量 JSON 序列化改变格式或浮点精度）。
 * 返回 { text, id, previousCwd }；找不到合法 session header 时抛错。
 */
export function rewriteSessionHeaderCwd(raw, targetCwd) {
  const text = String(raw);
  const nl = text.indexOf("\n");
  const firstLineEnd = nl === -1 ? text.length : nl;
  // 兼容 \r\n 行尾
  const firstLine = text.slice(0, firstLineEnd).replace(/\r$/, "");
  let header;
  try {
    header = JSON.parse(firstLine);
  } catch {
    throw new Error("会话文件缺少有效的 session header");
  }
  if (!header || typeof header !== "object" || header.type !== "session") {
    throw new Error("会话文件首行不是 session header");
  }
  const nextHeader = { ...header, cwd: targetCwd };
  const nextLine = JSON.stringify(nextHeader);
  const hasCrLf = nl > 0 && text[nl - 1] === "\r";
  const lineBreak = hasCrLf ? "\r\n" : "\n";
  const rest = nl === -1 ? "" : text.slice(nl + 1);
  const prefix = nl === -1 ? "" : lineBreak + rest;
  return {
    text: nextLine + prefix,
    id: String(header.id ?? ""),
    previousCwd: typeof header.cwd === "string" ? header.cwd : null,
  };
}

async function uniqueDestination(destDir, sourceFile, sessionId, sourceStat) {
  const baseName = basename(sourceFile);
  const dot = baseName.toLowerCase().endsWith(".jsonl") ? baseName.length - 6 : baseName.length;
  const stem = baseName.slice(0, dot);
  let candidate = join(destDir, baseName);
  let seq = 2;
  while (true) {
    try {
      const st = await stat(candidate);
      // 目标目录下已存在的正是源文件自身（或同一 inode）时不算冲突（原地更新）
      if (
        resolve(candidate) === resolve(sourceFile) ||
        (sourceStat && st.ino === sourceStat.ino && st.dev === sourceStat.dev)
      ) {
        return candidate;
      }
      const suffix = seq === 2 && sessionId ? `_${sessionId}` : `-${seq}`;
      candidate = join(destDir, `${stem}${suffix}.jsonl`);
      seq += 1;
      if (seq > 10000) throw new Error("无法生成不冲突的目标文件名");
    } catch (e) {
      if (e?.code === "ENOENT") return candidate;
      throw e;
    }
  }
}

/**
 * 将单个会话文件移动到 targetCwd 对应的默认会话目录，并把 header.cwd 改为 targetCwd。
 * 保留文件 mtime（避免移动改变侧边栏的最近活跃排序）。返回 { file, cwd, previousCwd, changed }。
 */
export async function moveSessionFile({ file, targetCwd, sessionsRoot }) {
  const st = await stat(file);
  const raw = await readFile(file, "utf8");
  const rewritten = rewriteSessionHeaderCwd(raw, targetCwd);
  const destDir = defaultSessionDirForCwd(targetCwd, sessionsRoot);
  await mkdir(destDir, { recursive: true });

  const dest = await uniqueDestination(destDir, file, rewritten.id, st);
  const isSameFile =
    resolve(dest) === resolve(file) ||
    ((await stat(dest).catch(() => null))?.ino === st.ino && (await stat(dest).catch(() => null))?.dev === st.dev);
  if (isSameFile && rewritten.previousCwd === targetCwd) {
    return { file: dest, cwd: targetCwd, previousCwd: rewritten.previousCwd, changed: false };
  }
  // 先写入目标目录的临时文件并原子 rename，避免移动中断留下半截会话文件
  const tmp = join(destDir, `.move-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.tmp`);
  try {
    await writeFile(tmp, rewritten.text, { encoding: "utf8", mode: st.mode & 0o777 });
    await utimes(tmp, st.atime, st.mtime);
    await rename(tmp, dest);
  } catch (e) {
    await unlink(tmp).catch(() => {});
    throw e;
  }
  await unlink(file).catch(() => {});
  return { file: dest, cwd: targetCwd, previousCwd: rewritten.previousCwd, changed: true };
}

