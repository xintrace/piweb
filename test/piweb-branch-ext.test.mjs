import test from "node:test";
import assert from "node:assert/strict";
import piwebBranchExtension from "../server/piweb-branch-ext.mjs";

function setup() {
  const commands = new Map();
  piwebBranchExtension({
    registerCommand(name, opts) {
      commands.set(name, opts);
    },
  });
  const cmd = commands.get("piweb:branch");
  return { commands, cmd };
}

function mockCtx(resultOrError) {
  const calls = { navigate: [], notify: [] };
  return {
    calls,
    ctx: {
      async navigateTree(targetId, options) {
        calls.navigate.push([targetId, options]);
        if (resultOrError instanceof Error) throw resultOrError;
        return resultOrError ?? { cancelled: false };
      },
      ui: {
        notify(text, type) {
          calls.notify.push([text, type]);
        },
      },
    },
  };
}

test("piweb-branch-ext 注册 piweb:branch 并在原会话树内无摘要导航", async () => {
  const { commands, cmd } = setup();
  assert.ok(commands.has("piweb:branch"));
  const { calls, ctx } = mockCtx({ cancelled: false });
  await cmd.handler("  entry-123  ", ctx);
  assert.deepEqual(calls.navigate, [["entry-123", { summarize: false }]]);
  assert.deepEqual(calls.notify, []);
});

test("空参数不触发导航", async () => {
  const { cmd } = setup();
  const { calls, ctx } = mockCtx({ cancelled: false });
  await cmd.handler("   ", ctx);
  assert.deepEqual(calls.navigate, []);
});

test("导航被取消时给出提示", async () => {
  const { cmd } = setup();
  const { calls, ctx } = mockCtx({ cancelled: true });
  await cmd.handler("e1", ctx);
  assert.deepEqual(calls.notify, [["分支已取消", "warning"]]);
});

test("导航抛错时通过 notify 上报错误而不向外抛出", async () => {
  const { cmd } = setup();
  const { calls, ctx } = mockCtx(new Error("busy session"));
  await cmd.handler("e1", ctx);
  assert.deepEqual(calls.notify, [["busy session", "error"]]);
});

// 模拟 pi SessionManager 的最小实现：fileEntries + _buildIndex/_rewriteFile
function mockSessionManager(entries, leafId) {
  const calls = { rewrite: 0 };
  const sm = {
    calls,
    fileEntries: entries,
    leafId,
    sessionNameCache: { stale: true },
    byId: new Map(),
    labelsById: new Map(),
    labelTimestampsById: new Map(),
    _buildIndex() {
      this.byId.clear();
      this.labelsById.clear();
      this.labelTimestampsById.clear();
      this.leafId = null;
      for (const entry of this.fileEntries) {
        if (entry.type === "session") continue;
        this.byId.set(entry.id, entry);
        this.leafId = entry.id;
      }
    },
    _rewriteFile() {
      calls.rewrite += 1;
    },
  };
  return sm;
}

test("编辑重发导航后裁剪掉旧分支，只保留当前 leaf 所在链", async () => {
  const { cmd } = setup();
  const entries = [
    { type: "session", id: "sess" },
    { type: "message", id: "u1", parentId: null, message: { role: "user" } },
    // 保留链上的 label 条目（历史消息挂在它下面）
    { type: "label", id: "l1", parentId: "u1", targetId: "u1", label: "保留" },
    { type: "message", id: "a1", parentId: "l1", message: { role: "assistant" } },
    // 旧分支：被编辑的 user 消息及其回复
    { type: "message", id: "u2-old", parentId: "a1", message: { role: "user" } },
    { type: "message", id: "a2-old", parentId: "u2-old", message: { role: "assistant" } },
    // 兄弟分支：更早编辑留下的另一条旧分支
    { type: "message", id: "u2-older", parentId: "a1", message: { role: "user" } },
  ];
  const sm = mockSessionManager(entries, "u2-old");
  const { ctx } = mockCtx({ cancelled: false });
  // 模拟 navigateTree：把 leaf 移到被编辑消息的父节点
  ctx.navigateTree = async (targetId) => {
    const target = sm.fileEntries.find((e) => e.id === targetId);
    sm.leafId = target?.parentId ?? null;
    return { cancelled: false };
  };
  ctx.sessionManager = sm;

  await cmd.handler("u2-old", ctx);

  assert.deepEqual(
    sm.fileEntries.map((e) => e.id),
    ["sess", "u1", "l1", "a1"],
  );
  assert.equal(sm.leafId, "a1");
  assert.equal(sm.sessionNameCache, undefined);
  assert.equal(sm.calls.rewrite, 1);
  assert.ok(sm.byId.has("a1"));
  assert.ok(!sm.byId.has("u2-old"));
});

test("编辑首条消息时裁剪全部后续条目并把 leaf 复位为 null", async () => {
  const { cmd } = setup();
  const entries = [
    { type: "session", id: "sess" },
    { type: "message", id: "u1", parentId: null, message: { role: "user" } },
    { type: "message", id: "a1", parentId: "u1", message: { role: "assistant" } },
  ];
  const sm = mockSessionManager(entries, "u1");
  const { ctx } = mockCtx({ cancelled: false });
  ctx.navigateTree = async () => {
    sm.leafId = null;
    return { cancelled: false };
  };
  ctx.sessionManager = sm;

  await cmd.handler("u1", ctx);

  assert.deepEqual(sm.fileEntries.map((e) => e.id), ["sess"]);
  assert.equal(sm.leafId, null);
  assert.equal(sm.calls.rewrite, 1);
});

test("导航被取消或抛错时不裁剪旧分支", async () => {
  const { cmd } = setup();
  const entries = [
    { type: "session", id: "sess" },
    { type: "message", id: "u1", parentId: null, message: { role: "user" } },
    { type: "message", id: "a1", parentId: "u1", message: { role: "assistant" } },
  ];
  for (const outcome of [{ cancelled: true }, new Error("busy")]) {
    const sm = mockSessionManager(entries.map((e) => ({ ...e })), "a1");
    const { ctx } = mockCtx(outcome);
    ctx.sessionManager = sm;
    await cmd.handler("u1", ctx);
    assert.equal(sm.fileEntries.length, 3);
    assert.equal(sm.calls.rewrite, 0);
  }
});

test("缺少 SessionManager 内部方法时跳过裁剪而不影响导航", async () => {
  const { cmd } = setup();
  const { calls, ctx } = mockCtx({ cancelled: false });
  ctx.sessionManager = { fileEntries: [], leafId: null };
  await cmd.handler("e1", ctx);
  assert.deepEqual(calls.navigate, [["e1", { summarize: false }]]);
  assert.deepEqual(calls.notify, []);
});
