import test from "node:test";
import assert from "node:assert/strict";
import { openPathWithDefaultApp } from "../server/system-open.mjs";

function mockExecFile(behavior) {
  const calls = [];
  const execFileImpl = (cmd, args, opts, cb) => {
    calls.push({ cmd, args, opts });
    queueMicrotask(() => behavior(cmd, args, cb));
  };
  return { calls, execFileImpl };
}

test("open: macOS 使用 open 打开文件", async () => {
  const { calls, execFileImpl } = mockExecFile((_cmd, _args, cb) => cb(null, "", ""));
  await openPathWithDefaultApp("/tmp/project/outputs/a.xmind", { platform: "darwin", execFileImpl });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].cmd, "open");
  assert.deepEqual(calls[0].args, ["/tmp/project/outputs/a.xmind"]);
});

test("open: Windows 使用 cmd start 打开文件", async () => {
  const { calls, execFileImpl } = mockExecFile((_cmd, _args, cb) => cb(null, "", ""));
  await openPathWithDefaultApp("C:\\work\\a b\\file.xmind", { platform: "win32", execFileImpl });
  assert.equal(calls[0].cmd, "cmd");
  assert.deepEqual(calls[0].args, ["/c", "start", "", "C:\\work\\a b\\file.xmind"]);
});

test("open: Linux 使用 xdg-open 打开文件", async () => {
  const { calls, execFileImpl } = mockExecFile((_cmd, _args, cb) => cb(null, "", ""));
  await openPathWithDefaultApp("/home/u/proj/outputs/a.xmind", { platform: "linux", execFileImpl });
  assert.equal(calls[0].cmd, "xdg-open");
  assert.deepEqual(calls[0].args, ["/home/u/proj/outputs/a.xmind"]);
});

test("open: 失败时 reject 错误信息", async () => {
  const { execFileImpl } = mockExecFile((_cmd, _args, cb) => cb(new Error("exit 1"), "", "no application"));
  await assert.rejects(
    openPathWithDefaultApp("/tmp/a.xmind", { platform: "darwin", execFileImpl }),
    /no application/,
  );
});
