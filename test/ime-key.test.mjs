import test from "node:test";
import assert from "node:assert/strict";
import { isImeComposingKey } from "../src/imeKey.ts";

test("isImeComposingKey: 识别 Chrome/Firefox 的 isComposing 组合按键", () => {
  assert.equal(isImeComposingKey({ isComposing: true, keyCode: 13 }), true);
  assert.equal(isImeComposingKey({ nativeEvent: { isComposing: true, keyCode: 13 } }), true);
});

test("isImeComposingKey: 识别 Safari 的 keyCode 229（isComposing 为 false）", () => {
  assert.equal(isImeComposingKey({ isComposing: false, keyCode: 229 }), true);
  assert.equal(isImeComposingKey({ nativeEvent: { isComposing: false, keyCode: 229 } }), true);
});

test("isImeComposingKey: 普通 Enter 不被误判为组合态", () => {
  assert.equal(isImeComposingKey({ isComposing: false, keyCode: 13 }), false);
  assert.equal(isImeComposingKey({ nativeEvent: { isComposing: false, keyCode: 13 } }), false);
  assert.equal(isImeComposingKey({}), false);
});
