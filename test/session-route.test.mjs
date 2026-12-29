import test from "node:test";
import assert from "node:assert/strict";
import {
  computeSessionRouteUpdate,
  parseSessionPath,
  readSessionRoute,
  sessionPathFor,
} from "../src/sessionRoute.ts";

const isDraft = (id) => id.startsWith("draft:");
const base = {
  pathname: "/",
  search: "",
  activeId: null,
  leaf: null,
  prevUrlSessionId: null,
  isDraft,
};

test("parseSessionPath 解析会话 id 并忽略非会话路径", () => {
  assert.deepEqual(parseSessionPath("/session/abc-123"), { id: "abc-123", leaf: null });
  assert.deepEqual(parseSessionPath("/session/abc-123/"), { id: "abc-123", leaf: null });
  assert.deepEqual(parseSessionPath("/session/a%2Fb"), { id: "a/b", leaf: null });
  assert.equal(parseSessionPath("/"), null);
  assert.equal(parseSessionPath("/settings/general"), null);
  assert.equal(parseSessionPath("/watch/token123"), null);
  assert.equal(parseSessionPath("/session/"), null);
  assert.equal(parseSessionPath("/session/%E0%A4%A"), null);
});

test("readSessionRoute 读取 leaf 查询参数", () => {
  assert.deepEqual(readSessionRoute("?leaf=node-9", "/session/s1"), { id: "s1", leaf: "node-9" });
  assert.deepEqual(readSessionRoute("", "/session/s1"), { id: "s1", leaf: null });
  assert.equal(readSessionRoute("?leaf=x", "/"), null);
});

test("sessionPathFor 对特殊字符编码", () => {
  assert.equal(sessionPathFor("s1"), "/session/s1");
  assert.equal(sessionPathFor("a/b"), "/session/a%2Fb");
  assert.equal(sessionPathFor("s1", "leaf/1"), "/session/s1?leaf=leaf%2F1");
});

test("初次加载无 URL 会话时默认选中最近会话用 replaceState", () => {
  const r = computeSessionRouteUpdate({ ...base, activeId: "s1" });
  assert.equal(r.method, "replace");
  assert.equal(r.url, "/session/s1");
  assert.equal(r.nextUrlSessionId, "s1");
});

test("刷新时 URL 已带目标会话则不再改写", () => {
  const r = computeSessionRouteUpdate({
    ...base,
    pathname: "/session/s1",
    activeId: "s1",
    prevUrlSessionId: "s1",
  });
  assert.equal(r.method, "none");
});

test("正式会话之间切换 pushState，前进后退可切回", () => {
  const r = computeSessionRouteUpdate({
    ...base,
    pathname: "/session/s1",
    activeId: "s2",
    prevUrlSessionId: "s1",
  });
  assert.equal(r.method, "push");
  assert.equal(r.url, "/session/s2");
});

test("未落盘草稿不改写地址栏，刷新后回到原会话", () => {
  const r = computeSessionRouteUpdate({
    ...base,
    pathname: "/session/s1",
    activeId: "draft:local:123",
    prevUrlSessionId: "s1",
  });
  assert.equal(r.method, "none");
  assert.equal(r.nextUrlSessionId, "s1");
});

test("草稿落盘为真实会话时更新 URL", () => {
  // 草稿期间地址栏保留 s1：落盘后切到 real-1，走正常会话切换 push
  const r1 = computeSessionRouteUpdate({
    ...base,
    pathname: "/session/s1",
    activeId: "real-1",
    prevUrlSessionId: "s1",
  });
  assert.equal(r1.method, "push");
  assert.equal(r1.url, "/session/real-1");

  // 若地址栏此前记录的是草稿别名（如分支替换）：原地 replace
  const aliases = new Map([["draft:local:1", "real-1"]]);
  const r2 = computeSessionRouteUpdate({
    ...base,
    pathname: "/session/draft%3Alocal%3A1",
    activeId: "draft:local:1",
    prevUrlSessionId: "draft:local:1",
    resolveId: (id) => aliases.get(id) ?? id,
  });
  assert.equal(r2.method, "none");
});

test("历史分支切换更新 leaf 参数且不 push", () => {
  const r = computeSessionRouteUpdate({
    ...base,
    pathname: "/session/s1",
    activeId: "s1",
    leaf: "node-1",
    prevUrlSessionId: "s1",
  });
  assert.equal(r.method, "replace");
  assert.equal(r.url, "/session/s1?leaf=node-1");
});

test("设置页、围观页不改写会话路径", () => {
  for (const pathname of ["/settings", "/settings/models", "/watch/abc"]) {
    const r = computeSessionRouteUpdate({ ...base, pathname, activeId: "s1", prevUrlSessionId: "s1" });
    assert.equal(r.method, "none");
  }
});
