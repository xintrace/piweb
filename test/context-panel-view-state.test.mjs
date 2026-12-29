import test from "node:test";
import assert from "node:assert/strict";
import {
  PanelViewStateStore,
  closeFileTab,
  fileTabId,
  openFileTab,
} from "../src/contextPanelViewState.ts";

const tab = (path, overrides = {}) => ({
  path,
  viewerCwd: null,
  locate: null,
  ...overrides,
});

const snap = (overrides = {}) => ({
  dir: "",
  diffPath: null,
  tabs: [],
  activeKey: null,
  ...overrides,
});

test("同一 cwd 下切换会话恢复各自打开的标签页，未打开过的会话回到文件列表", () => {
  const store = new PanelViewStateStore();
  // 会话 A 打开了两个文件，当前激活第二个
  store.save("A", "/repo", snap({
    dir: "src",
    tabs: [tab("src/a.ts"), tab("src/a2.ts")],
    activeKey: fileTabId("src/a2.ts", null),
  }));

  // B 从未打开过文件 -> null（回到文件列表）
  assert.equal(store.lookup("B", "/repo"), null);

  // B 打开了自己的文件 src/b.ts 并带行号定位，再切回 A 时保存 B
  store.save("B", "/repo", snap({
    tabs: [tab("src/b.ts", { viewerCwd: "/repo", locate: { line: 12, endLine: 15, tick: 100 } })],
    activeKey: fileTabId("src/b.ts", "/repo"),
  }));

  assert.deepEqual(store.lookup("A", "/repo"), snap({
    dir: "src",
    tabs: [tab("src/a.ts"), tab("src/a2.ts")],
    activeKey: fileTabId("src/a2.ts", null),
  }));
  assert.deepEqual(store.lookup("B", "/repo"), snap({
    tabs: [tab("src/b.ts", { viewerCwd: "/repo", locate: { line: 12, endLine: 15, tick: 100 } })],
    activeKey: fileTabId("src/b.ts", "/repo"),
  }));
});

test("草稿转正后通过 sessionAliases 继承查看状态", () => {
  const store = new PanelViewStateStore();
  const state = snap({ tabs: [tab("README.md")], activeKey: fileTabId("README.md", null) });
  store.save("draft-1", "/repo", state);

  const aliases = new Map([["draft-1", "real-1"]]);
  assert.deepEqual(store.lookup("real-1", "/repo", aliases), state);

  // 迁移只发生一次：别名表后续变化不影响新 id 下的状态
  store.save("real-1", "/repo", state);
  assert.deepEqual(store.lookup("real-1", "/repo", aliases), state);
});

test("会话 cwd 改变时不恢复旧目录下的相对路径状态", () => {
  const store = new PanelViewStateStore();
  store.save("draft-1", "/repo/a", snap({ tabs: [tab("src/a.ts")], activeKey: fileTabId("src/a.ts", null) }));
  assert.equal(store.lookup("draft-1", "/repo/b"), null);
});

test("未选中会话（sessionKey 为 null）按 cwd 兜底隔离", () => {
  const store = new PanelViewStateStore();
  const state = snap({ tabs: [tab("a.ts")], activeKey: fileTabId("a.ts", null) });
  store.save(null, "/repo/a", state);
  assert.equal(store.lookup(null, "/repo/b"), null);
  assert.deepEqual(store.lookup(null, "/repo/a"), state);
});

test("同一目录外文件（绝对路径 + viewerCwd）也能按会话恢复", () => {
  const store = new PanelViewStateStore();
  const state = snap({ tabs: [tab("/etc/hosts", { viewerCwd: "/" })], activeKey: fileTabId("/etc/hosts", "/") });
  store.save("A", "/repo", state);
  assert.deepEqual(store.lookup("A", "/repo"), state);
});

test("lookup 会归一化失效的 activeKey", () => {
  const store = new PanelViewStateStore();
  store.save("A", "/repo", snap({ tabs: [tab("a.ts")], activeKey: "missing" }));
  assert.equal(store.lookup("A", "/repo")?.activeKey, null);
});

test("openFileTab 追加新标签页，已打开文件不重复追加并更新定位", () => {
  const first = openFileTab([], tab("src/a.ts"));
  assert.equal(first.tabs.length, 1);
  assert.equal(first.activeKey, fileTabId("src/a.ts", null));

  const second = openFileTab(first.tabs, tab("src/b.ts"));
  assert.deepEqual(second.tabs.map((t) => t.path), ["src/a.ts", "src/b.ts"]);
  assert.equal(second.activeKey, fileTabId("src/b.ts", null));

  // 再次打开 a.ts（带行号）只更新定位并激活，不产生新标签页
  const locate = { line: 3, tick: 7 };
  const third = openFileTab(second.tabs, tab("src/a.ts", { locate }));
  assert.deepEqual(third.tabs.map((t) => t.path), ["src/a.ts", "src/b.ts"]);
  assert.equal(third.activeKey, fileTabId("src/a.ts", null));
  assert.deepEqual(third.tabs[0].locate, locate);
  assert.deepEqual(third.tabs[1].locate, null);

  // 不带定位再次打开会清除旧定位
  const fourth = openFileTab(third.tabs, tab("src/a.ts"));
  assert.deepEqual(fourth.tabs[0].locate, null);
});

test("openFileTab 将不同读取基准视为不同标签页", () => {
  const first = openFileTab([], tab("etc/hosts"));
  const second = openFileTab(first.tabs, tab("etc/hosts", { viewerCwd: "/" }));
  assert.equal(second.tabs.length, 2);
  assert.equal(second.activeKey, fileTabId("etc/hosts", "/"));
});

test("closeFileTab 关闭当前标签页后优先激活右侧，其次左侧", () => {
  let state = openFileTab([], tab("a.ts"));
  state = openFileTab(state.tabs, tab("b.ts"));
  state = openFileTab(state.tabs, tab("c.ts"));
  const activeC = state.activeKey;
  const keyB = fileTabId("b.ts", null);

  // 关闭非激活项：激活项不变
  const closeA = closeFileTab(state.tabs, activeC, fileTabId("a.ts", null));
  assert.deepEqual(closeA.tabs.map((t) => t.path), ["b.ts", "c.ts"]);
  assert.equal(closeA.activeKey, activeC);

  // 关闭最右侧激活项：激活左侧
  const closeC = closeFileTab(state.tabs, activeC, activeC);
  assert.deepEqual(closeC.tabs.map((t) => t.path), ["a.ts", "b.ts"]);
  assert.equal(closeC.activeKey, keyB);

  // 关闭中间激活项：优先激活右侧
  const closeB = closeFileTab(state.tabs, keyB, keyB);
  assert.deepEqual(closeB.tabs.map((t) => t.path), ["a.ts", "c.ts"]);
  assert.equal(closeB.activeKey, activeC);

  // 关闭最后一个标签页后回到文件列表
  const empty = closeFileTab([tab("a.ts")], fileTabId("a.ts", null), fileTabId("a.ts", null));
  assert.deepEqual(empty.tabs, []);
  assert.equal(empty.activeKey, null);

  // 关闭不存在的标签页不改变状态
  const noop = closeFileTab(state.tabs, activeC, "missing");
  assert.equal(noop.tabs, state.tabs);
  assert.equal(noop.activeKey, activeC);
});

test("openFileTab 指定 mode 时更新模式并递增 modeTick，后续普通打开回到默认模式", () => {
  const opened = openFileTab([], tab("README.md", { mode: "diff" }));
  assert.equal(opened.tabs[0].mode, "diff");

  // 再次以 diff 模式打开已存在标签：modeTick 递增，驱动已挂载查看器切到 diff
  const again = openFileTab(opened.tabs, tab("README.md", { mode: "diff" }));
  assert.equal(again.tabs.length, 1);
  assert.equal(again.tabs[0].mode, "diff");
  const tick1 = again.tabs[0].modeTick;
  assert.ok(tick1 > 0);

  const third = openFileTab(again.tabs, tab("README.md", { mode: "diff" }));
  assert.equal(third.tabs[0].modeTick, tick1 + 1);

  // 普通打开（不指定 mode）清掉之前的 diff 模式并递增 tick，让查看器回默认视图
  const plain = openFileTab(third.tabs, tab("README.md"));
  assert.equal(plain.tabs[0].mode, null);
  assert.equal(plain.tabs[0].modeTick, tick1 + 2);

  // 之后普通打开不再无意义地递增 tick
  const plainAgain = openFileTab(plain.tabs, tab("README.md"));
  assert.equal(plainAgain.tabs[0].modeTick, tick1 + 2);
});
