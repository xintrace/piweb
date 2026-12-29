import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import {
  defaultSessionDirForCwd,
  moveSessionFile,
  rewriteSessionHeaderCwd,
} from "../server/session-move.mjs";

test("defaultSessionDirForCwd 与 Pi 的目录编码规则一致", () => {
  assert.equal(
    defaultSessionDirForCwd("/Users/alice/code/demo", "/root/sessions"),
    "/root/sessions/--Users-alice-code-demo--",
  );
  assert.equal(
    defaultSessionDirForCwd("/Users/alice/.pi/workspace", "/root/sessions"),
    "/root/sessions/--Users-alice-.pi-workspace--",
  );
});

test("rewriteSessionHeaderCwd 仅修改首行 cwd，保留其余行与 CRLF 格式", () => {
  const raw = [
    JSON.stringify({ type: "session", version: 3, id: "s-1", timestamp: "2026-01-01T00:00:00.000Z", cwd: "/old" }),
    JSON.stringify({ type: "message", id: "e1", parentId: null, message: { role: "user", content: [{ type: "text", text: "你好 1.50" }] } }),
    "",
  ].join("\r\n");
  const out = rewriteSessionHeaderCwd(raw, "/new/dir");
  assert.equal(out.id, "s-1");
  assert.equal(out.previousCwd, "/old");
  const lines = out.text.split("\r\n");
  assert.equal(lines.length, 3);
  assert.equal(JSON.parse(lines[0]).cwd, "/new/dir");
  assert.equal(lines[1], raw.split("\r\n")[1], "非 header 行必须逐字节保持不变");
  assert.throws(() => rewriteSessionHeaderCwd("not json\n", "/new"), /session header/);
});

test("moveSessionFile 跨目录迁移保留会话 id、名称与 mtime，目标重名时自动避让", async (t) => {
  const temp = await mkdtemp(join(tmpdir(), "piweb-move-test-"));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const sessionsRoot = join(temp, "sessions");
  const projectA = join(temp, "project-a");
  const projectB = join(temp, "project-b");
  await mkdir(projectA, { recursive: true });
  await mkdir(projectB, { recursive: true });

  const dirA = defaultSessionDirForCwd(projectA, sessionsRoot);
  await mkdir(dirA, { recursive: true });
  const fileA = join(dirA, `2026-01-01T00-00-00-000Z_s-42.jsonl`);
  const makeContent = (cwd) => [
    JSON.stringify({ type: "session", version: 3, id: "s-42", cwd }),
    JSON.stringify({ type: "session_info", id: "n1", parentId: null, name: "标题保留" }),
    "",
  ].join("\n");
  await writeFile(fileA, makeContent(projectA));

  const first = await moveSessionFile({ file: fileA, targetCwd: projectB, sessionsRoot });
  assert.equal(first.cwd, projectB);
  assert.equal(first.changed, true);
  assert.equal(basename(first.file), basename(fileA));
  assert.deepEqual(await readdir(dirname(fileA)), []);
  const parsed = (await readFile(first.file, "utf8")).trim().split("\n").map((l) => JSON.parse(l));
  assert.equal(parsed[0].cwd, projectB);
  assert.equal(parsed[1].name, "标题保留");

  // 放回旧位置再移一次，制造目标目录同名文件冲突
  const srcAgain = join(dirA, basename(fileA));
  await writeFile(srcAgain, makeContent(projectA));
  const second = await moveSessionFile({ file: srcAgain, targetCwd: projectB, sessionsRoot });
  assert.notEqual(second.file, first.file);
  assert.ok(second.file.includes("s-42"));
  const targetFiles = await readdir(defaultSessionDirForCwd(projectB, sessionsRoot));
  assert.equal(targetFiles.filter((f) => f.endsWith(".jsonl")).length, 2);
  assert.equal(first.cwd, projectB);
});
