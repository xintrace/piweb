import test from "node:test";
import assert from "node:assert/strict";
import { desktopNotify, ensureNotificationPermission } from "../src/appHelpers.ts";

/** 构造一个带原生通知桥的假 window，并清理测试后的全局状态 */
function withFakeWindow(t, { bridge } = {}) {
  const posted = [];
  const originalWindow = globalThis.window;
  const originalNotification = globalThis.Notification;
  const fakeWindow = {
    focus() {},
    webkit: bridge
      ? {
          messageHandlers: {
            piwebNotify: { postMessage: (msg) => posted.push(msg) },
          },
        }
      : undefined,
  };
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: fakeWindow,
  });
  t.after(() => {
    if (originalWindow === undefined) delete globalThis.window;
    else Object.defineProperty(globalThis, "window", { configurable: true, value: originalWindow });
    if (originalNotification === undefined) delete globalThis.Notification;
    else Object.defineProperty(globalThis, "Notification", { configurable: true, value: originalNotification });
  });
  return { posted, fakeWindow };
}

test("desktopNotify: 有原生通知桥时直接发送，不依赖 Notification 权限", (t) => {
  const { posted } = withFakeWindow(t, { bridge: true });
  // 原生桥存在时即便 Notification 不可用也应能通知
  Object.defineProperty(globalThis, "Notification", {
    configurable: true,
    value: undefined,
  });
  desktopNotify("会话完成", "后台会话", "done-a");
  assert.deepEqual(posted, [{ type: "notify", title: "会话完成", body: "后台会话", tag: "done-a" }]);
});

test("desktopNotify: 原生通知点击回调按 tag 触发", (t) => {
  const { fakeWindow } = withFakeWindow(t, { bridge: true });
  let opened = 0;
  desktopNotify("会话完成", "后台会话", "done-b", () => {
    opened += 1;
  });
  assert.equal(typeof fakeWindow.__piwebNotifyClick, "function");
  fakeWindow.__piwebNotifyClick("done-b");
  assert.equal(opened, 1);
  // 同 tag 再次触发不应重复回调（回调已消费）
  fakeWindow.__piwebNotifyClick("done-b");
  assert.equal(opened, 1);
});

test("desktopNotify: 无原生桥时回落到 Web Notification（已授权）", (t) => {
  withFakeWindow(t);
  const created = [];
  class FakeNotification {
    static permission = "granted";
    static requestPermission() {
      return Promise.resolve("granted");
    }
    constructor(title, options) {
      this.title = title;
      this.options = options;
      this.close = () => {};
      created.push(this);
    }
  }
  Object.defineProperty(globalThis, "Notification", { configurable: true, value: FakeNotification });
  desktopNotify("标题", "内容", "tag-1");
  assert.equal(created.length, 1);
  assert.equal(created[0].title, "标题");
  assert.equal(created[0].options.body, "内容");
  assert.equal(created[0].options.tag, "tag-1");
});

test("desktopNotify: 无原生桥且未授权时静默跳过", (t) => {
  withFakeWindow(t);
  const created = [];
  class FakeNotification {
    static permission = "denied";
    constructor(title) {
      created.push(title);
    }
  }
  Object.defineProperty(globalThis, "Notification", { configurable: true, value: FakeNotification });
  desktopNotify("标题", "内容", "tag-2");
  assert.equal(created.length, 0);
});

test("ensureNotificationPermission: 原生桥存在时发送 requestPermission", (t) => {
  const { posted } = withFakeWindow(t, { bridge: true });
  ensureNotificationPermission();
  assert.deepEqual(posted, [{ type: "requestPermission" }]);
});

test("ensureNotificationPermission: 浏览器环境仅 permission=default 时请求", (t) => {
  withFakeWindow(t);
  let requested = 0;
  class FakeNotification {
    static permission = "default";
    static requestPermission() {
      requested += 1;
      return Promise.resolve("granted");
    }
  }
  Object.defineProperty(globalThis, "Notification", { configurable: true, value: FakeNotification });
  ensureNotificationPermission();
  assert.equal(requested, 1);
  FakeNotification.permission = "granted";
  ensureNotificationPermission();
  assert.equal(requested, 1);
});
