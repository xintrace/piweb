import assert from "node:assert/strict";
import test from "node:test";
import { earlierWindowStart } from "../src/messageWindow.ts";

const user = (key) => ({ kind: "user", key, text: "问题" });
const assistant = (key, parts) => ({ kind: "assistant", key, parts });
const thinking = () => ({ kind: "thinking", text: "思考" });
const tool = (name = "bash") => ({ kind: "tool", name, arg: "", status: "ok", statusText: "✓" });

test("earlierWindowStart: 每次至少回退一批消息，并对齐到区间内最早的用户消息", () => {
  const messages = [
    user("u1"),
    assistant("a1", [thinking(), tool()]),
    assistant("a2", [thinking(), tool("read")]),
    user("u2"),
    assistant("a3", [thinking(), tool()]),
    assistant("a4", [thinking(), tool()]),
    user("u3"),
    assistant("a5", [thinking(), tool()]),
  ];
  // 窗口从 u3 开始，chunk=2 时回退区间 [4,6) 无用户消息，直接回退 2 条
  assert.equal(earlierWindowStart(messages, 6, 2), 4);
  // 窗口从 7 开始，chunk=2 时回退区间 [5,7) 内最早的用户消息是 u3(6)，对齐到轮次起点
  assert.equal(earlierWindowStart(messages, 7, 2), 6);
  // chunk 足够大时区间覆盖到 u1(0)，直接加载全部
  assert.equal(earlierWindowStart(messages, 6, 80), 0);
});

test("earlierWindowStart: 前面没有用户消息时按固定条数回退，且不小于 0", () => {
  const messages = [
    assistant("a1", [thinking(), tool()]),
    assistant("a2", [thinking(), tool()]),
    assistant("a3", [thinking(), tool()]),
    assistant("a4", [thinking(), tool()]),
  ];
  assert.equal(earlierWindowStart(messages, 3, 2), 1);
  assert.equal(earlierWindowStart(messages, 1, 2), 0);
  assert.equal(earlierWindowStart(messages, 0, 2), 0);
});

test("earlierWindowStart: windowStart 超出消息长度时安全钳制", () => {
  const messages = [user("u1"), assistant("a1", [thinking()])];
  assert.equal(earlierWindowStart(messages, 99, 80), 0);
});
