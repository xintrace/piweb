import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import {
  buildReleaseNotes,
  extractReleaseNotes,
  summarizeCommits,
} from "../packaging/release-notes.mjs";

const execFileAsync = promisify(execFile);

test("release notes: 从 CHANGELOG 精确提取版本段落", () => {
  const md = [
    "# 更新日志",
    "",
    "## v0.2.40",
    "- 不属于 v0.2.4",
    "",
    "## v0.2.4",
    "",
    "- 会话可在项目间移动",
    "- 修复输入框基线错位",
    "",
    "## v0.2.3",
    "- 桌面端支持检查更新",
  ].join("\n");

  assert.equal(
    extractReleaseNotes(md, "v0.2.4"),
    "- 会话可在项目间移动\n- 修复输入框基线错位",
  );
  assert.equal(extractReleaseNotes(md, "0.2.3"), "- 桌面端支持检查更新");
  assert.equal(extractReleaseNotes(md, "0.2.9"), "");
  assert.equal(extractReleaseNotes("## [v0.3.0]\n\n- 条目", "0.3.0"), "- 条目");
  assert.equal(extractReleaseNotes(md, ""), "");
});

test("release notes: 回退时只保留面向用户的 commit 类型", () => {
  const log = [
    "6a200af fix: hide round meta bar and fix composer baseline",
    "42598d7 ci: fix line continuation in release manifest step",
    "fc2b48c ci: build both macOS architectures on one runner",
    "fd00de9 chore: bump version to 0.2.4",
    "a2638d6 feat(sessions): add session move across projects",
    "863c6e8 perf: speed up sidebar render",
    "deadbeef docs: update README",
    "no prefix commit should be skipped",
  ].join("\n");

  assert.equal(
    summarizeCommits(log),
    [
      "- hide round meta bar and fix composer baseline",
      "- add session move across projects",
      "- speed up sidebar render",
    ].join("\n"),
  );
  assert.equal(summarizeCommits(""), "");
  assert.equal(summarizeCommits("abc1234 ci: nothing user facing"), "");
});

test("release notes: CHANGELOG 优先于 commit 摘要", () => {
  assert.equal(
    buildReleaseNotes({
      version: "0.2.4",
      changelog: "## v0.2.4\n\n- 手写说明",
      commits: "abc1234 feat: 自动摘要",
    }),
    "- 手写说明",
  );
  assert.equal(
    buildReleaseNotes({
      version: "0.2.5",
      changelog: "## v0.2.4\n\n- 旧版本说明",
      commits: "abc1234 feat: 新功能",
    }),
    "- 新功能",
  );
  assert.equal(
    buildReleaseNotes({ version: "0.2.5", changelog: "", commits: "abc1234 chore: bump" }),
    "",
  );
});

test("release notes CLI: 读取文件并输出对应版本说明", async (t) => {
  const temp = await mkdtemp(join(tmpdir(), "piweb-notes-"));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const changelog = join(temp, "CHANGELOG.md");
  const log = join(temp, "commits.txt");
  await writeFile(changelog, "## v0.3.0\n\n- 新版本说明\n");
  await writeFile(log, "abc1234 feat: fallback entry\n");

  const script = join(process.cwd(), "packaging", "release-notes.mjs");
  const hit = await execFileAsync("node", [
    script,
    "--version",
    "v0.3.0",
    "--changelog",
    changelog,
    "--log-file",
    log,
  ]);
  assert.equal(hit.stdout, "- 新版本说明\n");

  const fallback = await execFileAsync("node", [
    script,
    "--version",
    "0.4.0",
    "--changelog",
    changelog,
    "--log-file",
    log,
  ]);
  assert.equal(fallback.stdout, "- fallback entry\n");

  const empty = await execFileAsync("node", [
    script,
    "--version",
    "0.5.0",
    "--changelog",
    changelog,
  ]);
  assert.equal(empty.stdout, "");
});
