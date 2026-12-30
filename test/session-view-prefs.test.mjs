import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  STATION_KEYS,
  loadSessionListView,
  readSessionListView,
} from "../src/stationPrefs.ts";
import {
  groupMergedSessions,
  isSessionInProgress,
  sessionDateLabel,
  sessionRelativeTime,
  sortMergedSessions,
} from "../src/sessionView.ts";

test("session view pref: 默认按项目分组，仅显式 merged 时合并", () => {
  assert.equal(STATION_KEYS.sessionView, "pi-station:session-view");
  assert.equal(readSessionListView(undefined), "project");
  assert.equal(readSessionListView(null), "project");
  assert.equal(readSessionListView("project"), "project");
  assert.equal(readSessionListView("merged"), "merged");
  assert.equal(readSessionListView("flat"), "project");
});

test("session view pref: 从 localStorage 读取视图偏好", () => {
  const store = new Map();
  const prev = globalThis.localStorage;
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(k, String(v)); },
    removeItem: (k) => { store.delete(k); },
  };
  try {
    assert.equal(loadSessionListView(), "project");
    store.set(STATION_KEYS.sessionView, "merged");
    assert.equal(loadSessionListView(), "merged");
    store.set(STATION_KEYS.sessionView, "bogus");
    assert.equal(loadSessionListView(), "project");
  } finally {
    if (prev === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = prev;
  }
});

test("session view: 设置里可切换视图，侧边栏按偏好渲染两种视图", () => {
  const sidebar = readFileSync(new URL("../src/components/Sidebar.tsx", import.meta.url), "utf8");
  const settings = readFileSync(new URL("../src/components/SettingsDialog.tsx", import.meta.url), "utf8");
  const hook = readFileSync(new URL("../src/hooks/useStationPrefs.ts", import.meta.url), "utf8");
  // 搜索旁提供切换按钮，并消费 App 传入的 sessionView
  assert.ok(!sidebar.includes("switchView"));
  assert.ok(sidebar.includes("sessionView === \"merged\""));
  assert.ok(sidebar.includes("sessionView === \"project\""));
  // 合并视图不区分项目，交给 sortMergedSessions 按时间排序并置顶进行中会话
  assert.ok(!sidebar.includes("removedSet.has(s.cwd ?? s.file) && matches(s)"));
  assert.ok(sidebar.includes("sortMergedSessions(activeSessions.filter(matches))"));
  // 按日期分组渲染 + 搜索旁切换按钮
  assert.ok(sidebar.includes("groupMergedSessions(visible, Date.now(), lang)"));
  assert.ok(sidebar.includes("sb-date-label"));
  assert.ok(sidebar.includes("sb-view-toggle"));
  assert.ok(sidebar.includes("onSetSessionView"));
  assert.ok(!sidebar.includes("session-project"));
  // 视图切换入口只在搜索旁按钮（不再放在设置弹窗里）
  assert.ok(!settings.includes("会话列表视图"));
  assert.ok(!settings.includes("sessionView"));
  // 偏好状态与持久化
  assert.ok(hook.includes("loadSessionListView"));
  assert.ok(hook.includes("STATION_KEYS.sessionView"));
});

function session(id, mtime, extra = {}) {
  return {
    id,
    file: `/tmp/${id}.jsonl`,
    cwd: `/work/${extra.project ?? "default"}`,
    name: id,
    title: id,
    model: null,
    messageCount: 1,
    mtime,
    ...extra,
  };
}

test("merged session sort: 进行中会话置顶，其余按时间逆序", () => {
  assert.equal(isSessionInProgress(session("a", 1)), false);
  assert.equal(isSessionInProgress(session("b", 1, { running: true })), true);
  assert.equal(isSessionInProgress(session("c", 1, { needsInput: true })), true);

  const input = [
    session("old", 100),
    session("running-old", 200, { running: true }),
    session("new", 300),
    session("waiting", 150, { needsInput: true }),
    session("mid", 250),
  ];
  const snapshot = input.map((s) => s.id);
  const sorted = sortMergedSessions(input).map((s) => s.id);
  // 进行中的会话按时间逆序在前，其余按时间逆序在后
  assert.deepEqual(sorted, ["running-old", "waiting", "new", "mid", "old"]);
  // 不修改原数组
  assert.deepEqual(input.map((s) => s.id), snapshot);
});

test("merged session sort: 进行中会话保持输入顺序，不随 mtime 变化跳动", () => {
  const input = [
    session("run-a", 100, { running: true }),
    session("run-b", 200, { running: true }),
    session("wait", 50, { needsInput: true }),
  ];
  assert.deepEqual(sortMergedSessions(input).map((s) => s.id), ["run-a", "run-b", "wait"]);
  // 流式输出更新 mtime 后顺序仍稳定
  const updated = [
    session("run-a", 999, { running: true }),
    session("run-b", 300, { running: true }),
    session("wait", 800, { needsInput: true }),
  ];
  assert.deepEqual(sortMergedSessions(updated).map((s) => s.id), ["run-a", "run-b", "wait"]);
});

test("merged session group: 按日期分组标题（今天/昨天/星期/日期）", () => {
  const now = new Date(2026, 11, 28, 12, 0, 0).getTime();
  const at = (y, m, d, h = 9) => new Date(y, m - 1, d, h).getTime();
  assert.equal(sessionDateLabel(at(2026, 12, 28), now, "zh"), "今天");
  assert.equal(sessionDateLabel(at(2026, 12, 27), now, "zh"), "昨天");
  const weekday = new Intl.DateTimeFormat("zh-CN", { weekday: "long" }).format(new Date(at(2026, 12, 25)));
  assert.equal(sessionDateLabel(at(2026, 12, 25), now, "zh"), weekday);
  assert.equal(sessionDateLabel(at(2026, 11, 1), now, "zh"), "11月1日");
  assert.equal(sessionDateLabel(at(2025, 6, 1), now, "zh"), "2025年6月1日");
  assert.equal(sessionDateLabel(at(2026, 12, 28), now, "en"), "Today");
  assert.equal(sessionDateLabel(at(2026, 12, 27), now, "en"), "Yesterday");
  assert.equal(sessionDateLabel(at(2026, 11, 1), now, "en"), "November 1");
});

test("merged session group: 会话行相对时间标签", () => {
  const now = new Date(2026, 11, 28, 12, 0, 0).getTime();
  const at = (y, m, d, h = 9, min = 0) => new Date(y, m - 1, d, h, min).getTime();
  assert.equal(sessionRelativeTime(now - 30_000, now, "zh"), "刚刚");
  assert.equal(sessionRelativeTime(at(2026, 12, 28, 11, 45), now, "zh"), "15 分钟前");
  assert.equal(sessionRelativeTime(at(2026, 12, 28, 9, 0), now, "zh"), "3 小时前");
  assert.equal(sessionRelativeTime(at(2026, 12, 27, 9, 0), now, "zh"), "昨天");
  assert.equal(sessionRelativeTime(at(2026, 12, 25, 9, 0), now, "zh"), "3 天前");
  assert.equal(sessionRelativeTime(at(2026, 11, 1, 9, 0), now, "zh"), "11/1");
  assert.equal(sessionRelativeTime(at(2025, 6, 1, 9, 0), now, "zh"), "2025/6/1");
  assert.equal(sessionRelativeTime(now - 30_000, now, "en"), "just now");
  assert.equal(sessionRelativeTime(at(2026, 12, 28, 11, 45), now, "en"), "15m ago");
  assert.equal(sessionRelativeTime(at(2026, 12, 27, 9, 0), now, "en"), "Yesterday");
});

test("merged session group: 进行中单组置顶，其余按日期降序分组", () => {
  const now = new Date(2026, 11, 28, 12, 0, 0).getTime();
  const at = (y, m, d, h = 9) => new Date(y, m - 1, d, h).getTime();
  const list = [
    session("today-a", at(2026, 12, 28, 10)),
    session("yday", at(2026, 12, 27, 10)),
    session("running-yday", at(2026, 12, 27, 8), { running: true }),
    session("waiting-old", at(2026, 10, 1, 10), { needsInput: true }),
    session("today-b", at(2026, 12, 28, 11)),
    session("old", at(2026, 10, 1, 10)),
  ];
  const groups = groupMergedSessions(list, now, "zh");
  assert.deepEqual(groups.map((g) => g.key), ["in-progress", "2026-12-28", "2026-12-27", "2026-10-1"]);
  assert.deepEqual(groups.map((g) => g.label), ["进行中", "今天", "昨天", "10月1日"]);
  assert.deepEqual(groups[0].sessions.map((s) => s.id), ["running-yday", "waiting-old"]);
  assert.deepEqual(groups[1].sessions.map((s) => s.id), ["today-b", "today-a"]);
  assert.deepEqual(groups[2].sessions.map((s) => s.id), ["yday"]);
  assert.deepEqual(groups[3].sessions.map((s) => s.id), ["old"]);
});
