import test from "node:test";
import assert from "node:assert/strict";
import {
  DONE_SOUND_MIN_INTERVAL_MS,
  shouldPlayDoneSound,
} from "../src/doneNotify.ts";
import {
  STATION_KEYS,
  loadDoneSound,
  readDoneSoundMode,
} from "../src/stationPrefs.ts";

test("done sound: readDoneSoundMode 合法值与非法回退", () => {
  assert.equal(readDoneSoundMode("always"), "always");
  assert.equal(readDoneSoundMode("background"), "background");
  assert.equal(readDoneSoundMode("off"), "off");
  assert.equal(readDoneSoundMode("loud"), "always");
  assert.equal(readDoneSoundMode(null), "always");
  assert.equal(readDoneSoundMode(undefined), "always");
});

test("done sound: shouldPlayDoneSound 模式与节流策略", () => {
  const t0 = 100_000;
  // off 永不播放
  assert.equal(shouldPlayDoneSound("off", true, t0, 0), false);
  assert.equal(shouldPlayDoneSound("off", false, t0, 0), false);

  // always 前台/后台都播放
  assert.equal(shouldPlayDoneSound("always", false, t0, 0), true);
  assert.equal(shouldPlayDoneSound("always", true, t0, 0), true);

  // background 仅后台播放
  assert.equal(shouldPlayDoneSound("background", false, t0, 0), false);
  assert.equal(shouldPlayDoneSound("background", true, t0, 0), true);

  // 节流窗口内不重复播放，超过窗口恢复
  assert.equal(shouldPlayDoneSound("always", false, t0 + DONE_SOUND_MIN_INTERVAL_MS - 1, t0), false);
  assert.equal(shouldPlayDoneSound("always", false, t0 + DONE_SOUND_MIN_INTERVAL_MS, t0), true);
});

test("done sound: loadDoneSound 读取 localStorage", (t) => {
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

  assert.equal(loadDoneSound(), "always");
  store.set(STATION_KEYS.doneSound, "background");
  assert.equal(loadDoneSound(), "background");
  store.set(STATION_KEYS.doneSound, "off");
  assert.equal(loadDoneSound(), "off");
  store.set(STATION_KEYS.doneSound, "broken");
  assert.equal(loadDoneSound(), "always");
});
