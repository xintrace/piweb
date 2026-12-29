#!/usr/bin/env node
// 生成面向用户的版本更新说明（供桌面端更新弹窗的 notes 与 GitHub Release 正文使用）。
//
// 优先从 CHANGELOG.md 提取对应版本的段落；找不到时回退到从 git log 里筛选
// 面向用户的 feat / fix / perf / revert 条目，跳过 ci、chore、docs、test 等内部提交。
//
// 用法：
//   node packaging/release-notes.mjs \
//     --version 0.3.0 --changelog CHANGELOG.md --log-file commits.txt
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const KEPT_TYPES = new Set(["feat", "fix", "perf", "revert"]);
const CONVENTIONAL_RE = /^([a-z]+)(?:\([^)]*\))?!?:\s*(.+)$/i;

export function normalizeVersion(raw) {
  return String(raw ?? "").trim().replace(/^v/i, "");
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** 从 CHANGELOG.md 提取指定版本的段落正文（不含标题行）；找不到返回空字符串 */
export function extractReleaseNotes(markdown, version) {
  const v = normalizeVersion(version);
  if (!v) return "";
  const lines = String(markdown ?? "").split(/\r?\n/);
  const headingRe = new RegExp(`^##\\s+\\[?v?${escapeRegExp(v)}\\]?(?:\\s|$)`, "i");
  let start = -1;
  for (let i = 0; i < lines.length; i++) {
    if (headingRe.test(lines[i].trim())) {
      start = i + 1;
      break;
    }
  }
  if (start === -1) return "";
  const body = [];
  for (let i = start; i < lines.length; i++) {
    if (/^##\s/.test(lines[i].trim())) break;
    body.push(lines[i]);
  }
  return body.join("\n").trim();
}

/** 把 `git log --pretty=format:'%h %s'` 输出过滤成面向用户的条目列表；无可用条目返回空字符串 */
export function summarizeCommits(logText) {
  const items = [];
  for (const raw of String(logText ?? "").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const subject = line.replace(/^[0-9a-f]{7,40}\s+/i, "");
    const m = CONVENTIONAL_RE.exec(subject);
    if (!m) continue;
    if (!KEPT_TYPES.has(m[1].toLowerCase())) continue;
    const summary = m[2].trim();
    if (!summary) continue;
    items.push(`- ${summary}`);
  }
  return items.length > 0 ? items.join("\n") : "";
}

export function buildReleaseNotes({ version, changelog = "", commits = "" }) {
  const fromChangelog = extractReleaseNotes(changelog, version);
  if (fromChangelog) return fromChangelog;
  return summarizeCommits(commits);
}

async function main() {
  const args = process.argv.slice(2);
  const opts = {};
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--version") opts.version = args[++i];
    else if (arg === "--changelog") opts.changelogPath = args[++i];
    else if (arg === "--log-file") opts.logPath = args[++i];
    else {
      console.error(`unknown option: ${arg}`);
      process.exit(1);
    }
  }
  const changelog = opts.changelogPath ? await readFile(opts.changelogPath, "utf8").catch(() => "") : "";
  const commits = opts.logPath ? await readFile(opts.logPath, "utf8").catch(() => "") : "";
  const notes = buildReleaseNotes({ version: opts.version, changelog, commits });
  process.stdout.write(notes ? `${notes}\n` : "");
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await main();
}
