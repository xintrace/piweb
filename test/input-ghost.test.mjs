import test from "node:test";
import assert from "node:assert/strict";
import {
  computeGhostSuffix,
  isGhostHistoryText,
  pickGhostCandidate,
} from "../src/inputGhost.ts";
import { loadInputGhost, STATION_KEYS, writePref } from "../src/stationPrefs.ts";

const entries = [
  { text: "提交代码", cwd: "/tmp/a", ts: 100 },
  { text: "提交代码并推送", cwd: "/tmp/a", ts: 200 },
  { text: "GitHub 上开个 issue", cwd: "/tmp/b", ts: 999 },
  { text: "帮我看看这个报错", cwd: "/tmp/a", ts: 300 },
];

test("input ghost: 前缀匹配返回补全后缀", () => {
  assert.equal(computeGhostSuffix("提交代码", entries), "并推送");
  assert.equal(computeGhostSuffix("帮我", entries, { cwd: "/tmp/a" }), "看看这个报错");
  // 没有任何候选以当前输入开头时不提示
  assert.equal(computeGhostSuffix("看看", entries), null);
  assert.equal(computeGhostSuffix("", entries), null);
});

test("input ghost: 大小写不敏感前缀也匹配，后缀保持候选原文", () => {
  assert.equal(computeGhostSuffix("git", entries, { cwd: "/tmp/b" }), "Hub 上开个 issue");
});

test("input ghost: 同 cwd 优先于更新的全局候选", () => {
  const list = [
    { text: "帮我看看这个报错", cwd: "/tmp/a", ts: 10 },
    { text: "帮我看看这个报错吧", cwd: "/tmp/b", ts: 9999 },
  ];
  assert.equal(pickGhostCandidate("帮我看看这个报错", list, { cwd: "/tmp/a" })?.text, "帮我看看这个报错吧");
  assert.equal(computeGhostSuffix("帮我看看这个报错", list, { cwd: "/tmp/a" }), "吧");
});

test("input ghost: 无 cwd 区分时最近使用优先，同时间取更短的", () => {
  const list = [
    { text: "提交代码并推送", cwd: null, ts: 100 },
    { text: "提交代码", cwd: null, ts: 200 },
    { text: "提交代码后再看", cwd: null, ts: 200 },
  ];
  assert.equal(computeGhostSuffix("提交代码", list), "后再看");
});

test("input ghost: 输入过短、以空白结尾、已完全相同不提示", () => {
  assert.equal(computeGhostSuffix("提", entries), null);
  assert.equal(computeGhostSuffix("提交 ", entries), null);
  const exact = [{ text: "提交代码", cwd: null, ts: 1 }];
  assert.equal(computeGhostSuffix("提交代码", exact), null);
});

test("input ghost: 多行与超长候选被忽略", () => {
  const list = [
    { text: "提交代码\n第二行", cwd: null, ts: 999 },
    { text: "提交代码" + "x".repeat(200), cwd: null, ts: 999 },
    { text: "提交代码并推送", cwd: null, ts: 1 },
  ];
  assert.equal(computeGhostSuffix("提交代码", list), "并推送");
});

test("input ghost: 记忆条目支持前缀与词首匹配", () => {
  const memory = [
    { text: "生产当前 MCP_ENABLED 默认值为 false", cwd: null, ts: 50, source: "memory" },
    { text: "长期记忆整理方法", cwd: null, ts: 50, source: "memory" },
  ];
  // 前缀匹配
  assert.equal(computeGhostSuffix("生产", memory), "当前 MCP_ENABLED 默认值为 false");
  // 词首命中：把该词起余下内容作为续写
  assert.equal(computeGhostSuffix("MCP", memory), "_ENABLED 默认值为 false");
  // 中文子串出现在词中不能命中
  assert.equal(computeGhostSuffix("记忆", memory), null);
});

test("input ghost: 优先级 历史同 cwd > 全局历史 > 记忆前缀 > 记忆词首", () => {
  const list = [
    { text: "经验记录：生产当前词首后续", cwd: null, ts: 999, source: "memory" },
    { text: "生产当前记忆前缀后续", cwd: null, ts: 999, source: "memory" },
    { text: "生产当前全局历史", cwd: "/tmp/b", ts: 500 },
    { text: "生产当前同项目历史", cwd: "/tmp/a", ts: 100 },
  ];
  assert.equal(computeGhostSuffix("生产当前", list, { cwd: "/tmp/a" }), "同项目历史");
  // 去掉同项目历史后：全局历史胜出（即使记忆条目 ts 更新）
  assert.equal(computeGhostSuffix("生产当前", list.slice(1), { cwd: "/tmp/none" }), "全局历史");
  // 只剩记忆条目时：前缀优先于词首
  assert.equal(computeGhostSuffix("生产当前", list.slice(0, 2), { cwd: "/tmp/a" }), "记忆前缀后续");
});

test("input ghost: 开关默认开启，保存为 0 后关闭", (t) => {
  const store = new Map();
  const original = globalThis.localStorage;
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
    },
  });
  t.after(() => {
    if (original === undefined) delete globalThis.localStorage;
    else Object.defineProperty(globalThis, "localStorage", { configurable: true, value: original });
  });
  assert.equal(loadInputGhost(), true);
  writePref(STATION_KEYS.inputGhost, "0");
  assert.equal(loadInputGhost(), false);
  writePref(STATION_KEYS.inputGhost, "1");
  assert.equal(loadInputGhost(), true);
  writePref(STATION_KEYS.inputGhost, null);
  assert.equal(loadInputGhost(), true);
});

test("input ghost: isGhostHistoryText 与候选过滤规则一致", () => {
  assert.equal(isGhostHistoryText("提交代码"), true);
  assert.equal(isGhostHistoryText(" 提交代码"), false);
  assert.equal(isGhostHistoryText("多行\n内容"), false);
  assert.equal(isGhostHistoryText("x"), false);
  assert.equal(isGhostHistoryText("x".repeat(200)), false);
});
