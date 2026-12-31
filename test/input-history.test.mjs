import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, appendFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  cleanMemoryLine,
  cleanUserPromptText,
  createInputHistoryService,
  extractMemoryEntries,
  extractPromptEntries,
} from "../server/input-history.mjs";

function jsonl(lines) {
  return lines.map((l) => JSON.stringify(l)).join("\n") + "\n";
}

function userMsg(id, text, timestamp = "2026-12-31T10:00:00.000Z") {
  return {
    type: "message",
    id,
    parentId: null,
    timestamp,
    message: { role: "user", content: [{ type: "text", text }] },
  };
}

test("input-history: 剥离注入的 file / skill / image 上下文", () => {
  const raw =
    '每个告警类型增加一下告警方式\n\n<file name="a.xmind">\n已上传文件：/tmp/a.xmind\n</file>\n[Image: 800x600]';
  assert.equal(cleanUserPromptText(raw), "每个告警类型增加一下告警方式");
  const skill = '<skill name="ego-browser" location="/x/SKILL.md">\n# ego-browser\n</skill>\n打开浏览器看看';
  assert.equal(cleanUserPromptText(skill), "打开浏览器看看");
  assert.equal(cleanUserPromptText('<skill name="only">\nbody\n</skill>'), "");
});

test("input-history: 从 session JSONL 提取用户输入并过滤无效文本", () => {
  const raw = jsonl([
    { type: "session", version: 3, id: "s1", timestamp: "2026-12-31T00:00:00.000Z", cwd: "/tmp/proj" },
    userMsg("e1", "提交代码", "2026-12-31T00:01:00.000Z"),
    userMsg("e2", "多行输入\n第二行", "2026-12-31T00:02:00.000Z"),
    userMsg("e3", "x", "2026-12-31T00:03:00.000Z"),
    userMsg("e4", "y".repeat(200), "2026-12-31T00:04:00.000Z"),
    { type: "message", id: "e5", message: { role: "assistant", content: [{ type: "text", text: "回复" }] } },
    userMsg("e6", "带文件\n<file name=\"a.txt\">\n内容\n</file>", "2026-12-31T00:05:00.000Z"),
  ]);
  const entries = extractPromptEntries(raw, { fallbackTs: 123 });
  assert.deepEqual(entries, [
    { text: "提交代码", cwd: "/tmp/proj", ts: Date.parse("2026-12-31T00:01:00.000Z") },
    { text: "带文件", cwd: "/tmp/proj", ts: Date.parse("2026-12-31T00:05:00.000Z") },
  ]);
});

test("input-history: content 为纯字符串时也支持", () => {
  const entry = {
    type: "message",
    id: "e1",
    timestamp: "2026-12-31T01:00:00.000Z",
    message: { role: "user", content: "字符串输入" },
  };
  assert.deepEqual(extractPromptEntries(jsonl([entry])), [
    { text: "字符串输入", cwd: null, ts: Date.parse("2026-12-31T01:00:00.000Z") },
  ]);
});

test("input-history: 清理 pi-memory 行（列表/标签/链接/代码标记）", () => {
  assert.equal(
    cleanMemoryLine("- #preference [[pi-memory]] 用户已在本机安装 pi-memory 扩展"),
    "用户已在本机安装 pi-memory 扩展",
  );
  assert.equal(cleanMemoryLine("- [x] 已完成任务 #done"), "已完成任务");
  assert.equal(cleanMemoryLine("- 修复列表行 #incident #mcp"), "修复列表行");
  assert.equal(cleanMemoryLine("## 标题行"), "");
  assert.equal(cleanMemoryLine("<!-- 2026-12-31 10:00:00 [01a2] -->"), "");
  assert.equal(cleanMemoryLine("| a | b |"), "");
  assert.equal(cleanMemoryLine("---"), "");
  assert.equal(cleanMemoryLine("用 `build` 命令校验 `**粗体**`"), "用 build 命令校验 粗体");
});

test("input-history: 从记忆文件抽取条目并跳过代码块/表格", () => {
  const raw = [
    "<!-- 元数据注释 -->",
    "# Scratchpad",
    "- [ ] 排查 MCP 连接超时",
    "| 列1 | 列2 |",
    "```",
    "const x = 1;",
    "```",
    "### Notes",
    "生产当前 MCP_ENABLED 默认值为 false",
  ].join("\n");
  assert.deepEqual(extractMemoryEntries(raw, { ts: 42 }), [
    { text: "排查 MCP 连接超时", cwd: null, ts: 42, source: "memory" },
    { text: "生产当前 MCP_ENABLED 默认值为 false", cwd: null, ts: 42, source: "memory" },
  ]);
});

test("input-history: 自动检测 pi-memory 目录，存在则合并记忆候选，移除后不再返回", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "piweb-input-memory-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const sessionsRoot = join(root, "sessions");
  const memoryDir = join(root, "memory");
  await mkdir(join(sessionsRoot, "--tmp-proj--"), { recursive: true });
  await writeFile(
    join(sessionsRoot, "--tmp-proj--", "s1.jsonl"),
    jsonl([
      { type: "session", id: "s1", cwd: "/tmp/proj" },
      userMsg("e1", "提交代码", "2026-12-31T00:01:00.000Z"),
    ]),
  );

  const service = createInputHistoryService({ sessionsRoot, memoryDir });
  // 没有 pi-memory 目录：仅历史输入
  let entries = await service.list();
  assert.equal(service.memoryAvailable(), false);
  assert.deepEqual(entries.map((e) => e.text), ["提交代码"]);

  // 出现 pi-memory 目录：合并记忆条目（memory 标记，按文件最新优先）
  await mkdir(join(memoryDir, "daily"), { recursive: true });
  await writeFile(join(memoryDir, "MEMORY.md"), "- #decision 生产默认关闭 MCP 开关\n");
  await writeFile(join(memoryDir, "daily", "2026-12-31.md"), "- [ ] 排查导入超时\n");
  entries = await service.list();
  assert.equal(service.memoryAvailable(), true);
  assert.deepEqual(
    entries.map((e) => [e.text, e.source ?? "history"]),
    [
      ["提交代码", "history"],
      ["生产默认关闭 MCP 开关", "memory"],
      ["排查导入超时", "memory"],
    ],
  );

  // 记忆与历史重复时只保留历史条目
  await writeFile(join(memoryDir, "MEMORY.md"), "- 提交代码\n");
  entries = await service.list();
  assert.equal(entries.filter((e) => e.text === "提交代码").length, 1);
  assert.equal(entries.find((e) => e.text === "提交代码").source, undefined);

  // 删除记忆目录后自动退回仅历史输入
  await rm(memoryDir, { recursive: true, force: true });
  entries = await service.list();
  assert.equal(service.memoryAvailable(), false);
  assert.deepEqual(entries.map((e) => e.text), ["提交代码"]);
});

test("input-history: 服务按最近排序去重，并增量刷新新增与修改", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "piweb-input-history-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const dir = join(root, "--tmp-proj--");
  await mkdir(dir, { recursive: true });
  const file = join(dir, "s1.jsonl");
  await writeFile(
    file,
    jsonl([
      { type: "session", id: "s1", cwd: "/tmp/proj" },
      userMsg("e1", "提交代码", "2026-12-31T00:01:00.000Z"),
      userMsg("e2", "提交代码并推送", "2026-12-31T00:02:00.000Z"),
    ]),
  );

  // 传入不存在的记忆目录，隔离真实 pi-memory 数据
  const service = createInputHistoryService({ sessionsRoot: root, memoryDir: join(root, "no-memory") });
  let entries = await service.list();
  assert.deepEqual(
    entries.map((e) => e.text),
    ["提交代码并推送", "提交代码"],
  );
  assert.equal(entries[0].cwd, "/tmp/proj");

  // 追加新消息（文件变化）：增量刷新后可见
  await appendFile(file, jsonl([userMsg("e3", "新消息", "2026-12-31T00:03:00.000Z")]));
  entries = await service.list();
  assert.equal(entries[0].text, "新消息");

  // 新会话目录：重复文本去重并保留最新一条
  const dir2 = join(root, "--tmp-other--");
  await mkdir(dir2, { recursive: true });
  await writeFile(
    join(dir2, "s2.jsonl"),
    jsonl([
      { type: "session", id: "s2", cwd: "/tmp/other" },
      userMsg("e4", "提交代码", "2026-12-31T00:10:00.000Z"),
    ]),
  );
  entries = await service.list();
  assert.equal(entries.filter((e) => e.text === "提交代码").length, 1);
  assert.equal(entries.find((e) => e.text === "提交代码").cwd, "/tmp/other");
  // 最近时间升序在前
  assert.equal(entries[0].text, "提交代码");
});
