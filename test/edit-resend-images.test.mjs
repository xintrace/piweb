import test from "node:test";
import assert from "node:assert/strict";
import { bytesToBase64, messageImageRefs } from "../src/appHelpers.ts";

test("bytesToBase64: 与 Node Buffer 编码一致，且支持跨分块的大数据", () => {
  const small = new TextEncoder().encode("hello 图片");
  assert.equal(bytesToBase64(small), Buffer.from(small).toString("base64"));
  // 超过 0x8000 分块大小，验证不会栈溢出且结果一致
  const big = new Uint8Array(200000);
  for (let i = 0; i < big.length; i += 1) big[i] = i % 256;
  assert.equal(bytesToBase64(big), Buffer.from(big).toString("base64"));
  assert.equal(bytesToBase64(new Uint8Array()), "");
});

test("messageImageRefs: 提取用户消息里的图片读取地址，忽略文本块", () => {
  const content = [
    { type: "text", text: "看看这张图" },
    { type: "image", src: "/api/sessions/image?file=a.jsonl&entry=u1&i=0", mimeType: "image/png" },
    { type: "image", src: "/api/sessions/image?file=a.jsonl&entry=u1&i=1" },
  ];
  assert.deepEqual(messageImageRefs(content), [
    { src: "/api/sessions/image?file=a.jsonl&entry=u1&i=0", mimeType: "image/png" },
    { src: "/api/sessions/image?file=a.jsonl&entry=u1&i=1" },
  ]);
});

test("messageImageRefs: 字符串内容 / 无图内容返回空数组", () => {
  assert.deepEqual(messageImageRefs("纯文本"), []);
  assert.deepEqual(messageImageRefs(undefined), []);
  assert.deepEqual(messageImageRefs([{ type: "text", text: "x" }]), []);
});
