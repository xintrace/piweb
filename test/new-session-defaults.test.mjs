import test from "node:test";
import assert from "node:assert/strict";
import { STATION_KEYS, loadNewSessionDefaults, saveNewSessionDefaults } from "../src/stationPrefs.ts";

function withLocalStorage(fn) {
  const store = new Map();
  const prev = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
    },
  });
  try {
    fn(store);
  } finally {
    if (prev) Object.defineProperty(globalThis, "localStorage", prev);
    else delete globalThis.localStorage;
  }
}

test("new session defaults: 按 cwd 分别保存，切换项目仍能命中", () => {
  withLocalStorage(() => {
    saveNewSessionDefaults({ cwd: "/work/a", model: "p/m1", thinkingLevel: "high" });
    saveNewSessionDefaults({ cwd: "/work/b", model: "p/m2", thinkingLevel: "low" });
    assert.deepEqual(loadNewSessionDefaults("/work/a"), { cwd: "/work/a", model: "p/m1", thinkingLevel: "high" });
    assert.deepEqual(loadNewSessionDefaults("/work/b"), { cwd: "/work/b", model: "p/m2", thinkingLevel: "low" });
    assert.equal(loadNewSessionDefaults("/work/c"), null);

    // 更新同一目录不产生重复条目
    saveNewSessionDefaults({ cwd: "/work/a", model: "p/m3", thinkingLevel: "off" });
    assert.deepEqual(loadNewSessionDefaults("/work/a"), { cwd: "/work/a", model: "p/m3", thinkingLevel: "off" });
  });
});

test("new session defaults: 兼容旧的单条格式", () => {
  withLocalStorage((store) => {
    store.set(
      STATION_KEYS.newSessionDefaults,
      JSON.stringify({ cwd: "/work/legacy", model: "p/old", thinkingLevel: "medium" }),
    );
    assert.deepEqual(loadNewSessionDefaults("/work/legacy"), {
      cwd: "/work/legacy",
      model: "p/old",
      thinkingLevel: "medium",
    });
    // 再写入新目录时迁移为 map 格式，旧目录仍然保留
    saveNewSessionDefaults({ cwd: "/work/new", model: "p/new", thinkingLevel: "high" });
    assert.equal(loadNewSessionDefaults("/work/legacy")?.model, "p/old");
    assert.equal(loadNewSessionDefaults("/work/new")?.model, "p/new");
  });
});

test("new session defaults: 超出上限时淘汰最久未使用的目录", () => {
  withLocalStorage(() => {
    for (let i = 0; i < 55; i += 1) {
      saveNewSessionDefaults({ cwd: `/work/${i}`, model: `p/m${i}`, thinkingLevel: "high" });
    }
    assert.equal(loadNewSessionDefaults("/work/0"), null);
    assert.equal(loadNewSessionDefaults("/work/4"), null);
    assert.equal(loadNewSessionDefaults("/work/5")?.model, "p/m5");
    assert.equal(loadNewSessionDefaults("/work/54")?.model, "p/m54");
  });
});
