import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  STATION_KEYS,
  loadPinnedProjects,
  readPinnedProjects,
  savePinnedProjects,
  sortProjectKeys,
} from "../src/stationPrefs.ts";

test("pinned projects: 解析时过滤非法项并去重", () => {
  assert.deepEqual(readPinnedProjects(undefined), []);
  assert.deepEqual(readPinnedProjects(null), []);
  assert.deepEqual(readPinnedProjects("a"), []);
  assert.deepEqual(readPinnedProjects(["/a", 1, "", "/a", null, "/b"]), ["/a", "/b"]);
});

test("pinned projects: 通过 localStorage 存取置顶列表", () => {
  const store = new Map();
  const prev = globalThis.localStorage;
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(k, String(v)); },
    removeItem: (k) => { store.delete(k); },
  };
  try {
    assert.equal(STATION_KEYS.pinnedProjects, "pi-station:pinned-projects");
    assert.deepEqual(loadPinnedProjects(), []);
    savePinnedProjects(["/a", "/b", "/a"]);
    assert.equal(store.get(STATION_KEYS.pinnedProjects), '["/a","/b"]');
    assert.deepEqual(loadPinnedProjects(), ["/a", "/b"]);
    savePinnedProjects([]);
    assert.equal(store.has(STATION_KEYS.pinnedProjects), false);
    assert.deepEqual(loadPinnedProjects(), []);
  } finally {
    if (prev === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = prev;
  }
});

test("sortProjectKeys: 置顶优先，组内按自定义顺序，未排过保持相对顺序", () => {
  const keys = ["/a", "/b", "/c", "/d"];
  assert.deepEqual(sortProjectKeys(keys, [], []), ["/a", "/b", "/c", "/d"]);
  assert.deepEqual(sortProjectKeys(keys, ["/c", "/a"], []), ["/c", "/a", "/b", "/d"]);
  assert.deepEqual(sortProjectKeys(keys, ["/c", "/a"], ["/d"]), ["/d", "/c", "/a", "/b"]);
  assert.deepEqual(sortProjectKeys(keys, ["/c", "/a", "/d"], ["/d", "/a"]), ["/a", "/d", "/c", "/b"]);
});

test("pinned projects: 侧边栏提供置顶菜单项、标记与持久化", () => {
  const src = readFileSync(new URL("../src/components/Sidebar.tsx", import.meta.url), "utf8");
  assert.ok(src.includes("loadPinnedProjects"));
  assert.ok(src.includes("savePinnedProjects"));
  assert.ok(src.includes("sortProjectKeys"));
  assert.ok(src.includes("togglePinProject"));
  assert.ok(src.includes("repo-pin"));
  assert.ok(src.includes('tr("置顶项目")'));
  assert.ok(src.includes('tr("取消置顶")'));
  assert.ok(src.includes("PinOffIcon"));
});
