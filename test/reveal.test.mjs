import test from "node:test";
import assert from "node:assert/strict";
import { revealPathInFileManager } from "../server/reveal.mjs";

function mockExecFile(behavior) {
  const calls = [];
  const execFileImpl = (cmd, args, opts, cb) => {
    calls.push({ cmd, args, opts });
    queueMicrotask(() => behavior(cmd, args, cb));
  };
  return { calls, execFileImpl };
}

test("reveal: macOS 使用 open -R 选中文件", async () => {
  const { calls, execFileImpl } = mockExecFile((_cmd, _args, cb) => cb(null, "", ""));
  await revealPathInFileManager("/tmp/project/outputs/a.md", { platform: "darwin", execFileImpl });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].cmd, "open");
  assert.deepEqual(calls[0].args, ["-R", "/tmp/project/outputs/a.md"]);
});

test("reveal: Windows 使用 explorer /select 且容忍退出码 1", async () => {
  const { calls, execFileImpl } = mockExecFile((_cmd, _args, cb) => {
    const err = new Error("exit 1");
    err.code = 1;
    cb(err, "", "");
  });
  await revealPathInFileManager("C:\\work\\a b\\file.txt", { platform: "win32", execFileImpl });
  assert.equal(calls[0].cmd, "explorer.exe");
  assert.deepEqual(calls[0].args, ["/select,C:\\work\\a b\\file.txt"]);
});

test("reveal: Linux 使用 xdg-open 打开父目录", async () => {
  const { calls, execFileImpl } = mockExecFile((_cmd, _args, cb) => cb(null, "", ""));
  await revealPathInFileManager("/home/u/proj/docs/readme.md", { platform: "linux", execFileImpl });
  assert.equal(calls[0].cmd, "xdg-open");
  assert.deepEqual(calls[0].args, ["/home/u/proj/docs"]);
});

test("reveal: macOS 打开失败时 reject 错误信息", async () => {
  const { execFileImpl } = mockExecFile((_cmd, _args, cb) => cb(new Error("boom"), "", "not found"));
  await assert.rejects(
    revealPathInFileManager("/tmp/missing.md", { platform: "darwin", execFileImpl }),
    /not found/,
  );
});
