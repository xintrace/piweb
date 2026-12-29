import test from "node:test";
import assert from "node:assert/strict";
import { splitRefTokens } from "../src/refTokens.ts";

test("ref tokens: /skill 命令仅在开头且后跟空白时高亮", () => {
  assert.deepEqual(splitRefTokens("/skill:ego-browser hi"), [
    { text: "/skill:ego-browser", kind: "skill", skillName: "ego-browser" },
    { text: " hi" },
  ]);
  assert.deepEqual(splitRefTokens("/skill:ego-browser"), [{ text: "/skill:ego-browser" }]);
  assert.deepEqual(splitRefTokens("看 /skill:ego-browser hi"), [{ text: "看 /skill:ego-browser hi" }]);
});

test("ref tokens: @文件引用高亮并忽略尾随标点", () => {
  assert.deepEqual(splitRefTokens("看下 @src/App.tsx 的样式"), [
    { text: "看下 " },
    { text: "@src/App.tsx", kind: "file" },
    { text: " 的样式" },
  ]);
  assert.deepEqual(splitRefTokens("检查 @src/App.tsx，然后"), [
    { text: "检查 " },
    { text: "@src/App.tsx", kind: "file" },
    { text: "，然后" },
  ]);
  // 行首 @ 引用
  assert.deepEqual(splitRefTokens("@README.md 总结"), [
    { text: "@README.md", kind: "file" },
    { text: " 总结" },
  ]);
});

test("ref tokens: 不误判邮箱与绝对路径、上级路径", () => {
  assert.deepEqual(splitRefTokens("mail a@b.com"), [{ text: "mail a@b.com" }]);
  assert.deepEqual(splitRefTokens("@/etc/passwd"), [{ text: "@/etc/passwd" }]);
  assert.deepEqual(splitRefTokens("@../secret"), [{ text: "@../secret" }]);
});

test("ref tokens: 会话引用 token 整段高亮", () => {
  assert.deepEqual(splitRefTokens("参考 [上次讨论](#session:abc-123) 继续"), [
    { text: "参考 " },
    { text: "[上次讨论](#session:abc-123)", kind: "session" },
    { text: " 继续" },
  ]);
});

test("ref tokens: 多种引用混合", () => {
  assert.deepEqual(
    splitRefTokens("/skill:ego-browser 看 @src/a.ts 和 [回顾](#session:s1)"),
    [
      { text: "/skill:ego-browser", kind: "skill", skillName: "ego-browser" },
      { text: " 看 " },
      { text: "@src/a.ts", kind: "file" },
      { text: " 和 " },
      { text: "[回顾](#session:s1)", kind: "session" },
    ],
  );
});
