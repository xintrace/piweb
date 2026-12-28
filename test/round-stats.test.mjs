import assert from "node:assert/strict";
import test from "node:test";
import { collectRoundStats } from "../src/roundStats.ts";

const user = { kind: "user", text: "请运行工具", timestamp: "2026-12-24T00:00:00Z" };
const assistant = (output, fields = {}) => ({ kind: "assistant", parts: [], usage: { input: 10, output }, ...fields });
const afterTool = "2026-12-24T00:01:00Z";

test("主速度按各条请求的解码窗口加权计算", () => {
  const stats = collectRoundStats([
    user,
    assistant(100, { timestamp: "2026-12-24T00:00:10Z", durationMs: 10_000, ttftMs: 9_000, decodeMs: 1_000 }),
    assistant(300, { timestamp: afterTool, durationMs: 2_000, ttftMs: 1_000, decodeMs: 1_000 }),
  ]);
  assert.equal(stats.output, 400);
  assert.equal(stats.durationSec, 60);
  assert.equal(stats.decodeSec, 2);
  assert.equal(stats.outputTps, 200);
  assert.equal(stats.requestSec, 12);
  assert.ok(Math.abs((stats.avgTps ?? 0) - 400 / 12) < 0.001);
});

test("多条可信请求按输出/解码时间加权，避免个别样本带偏整轮速度", () => {
  const stats = collectRoundStats([
    user,
    assistant(100, { timestamp: "2026-12-24T00:00:10Z", durationMs: 2_000, ttftMs: 1_000, decodeMs: 1_000 }),
    assistant(200, { timestamp: afterTool, durationMs: 2_000, ttftMs: 1_000, decodeMs: 1_000 }),
    assistant(900, { timestamp: afterTool, durationMs: 2_000, ttftMs: 1_000, decodeMs: 1_000 }),
  ]);
  assert.equal(stats.outputTps, 400);
});

test("短回复首 token 等待超过解码窗口（held burst）时不显示虚高速度", () => {
  const stats = collectRoundStats([
    user,
    assistant(138, { timestamp: afterTool, durationMs: 1_428, ttftMs: 1_263, decodeMs: 165 }),
  ]);
  assert.equal(stats.outputTps, null);
});

test("缺少 decodeMs 时可由请求耗时减首 token 延迟得到解码窗口", () => {
  const stats = collectRoundStats([
    user,
    assistant(80, { timestamp: afterTool, durationMs: 2_000, ttftMs: 500 }),
  ]);
  assert.equal(stats.decodeSec, 1.5);
  assert.ok(Math.abs(stats.outputTps - 80 / 1.5) < 1e-9);
  assert.ok(Math.abs((stats.avgTps ?? 0) - 40) < 1e-9);
});

test("部分请求缺解码计时时，其余可信请求仍可显示速度，且不拿总耗时兜底", () => {
  for (const timing of [{}, { ttftMs: 500 }, { decodeMs: 0 }, { decodeMs: -1 }, { durationMs: Infinity, ttftMs: 100 }]) {
    const stats = collectRoundStats([
      user,
      assistant(100, { durationMs: 1_000, ttftMs: 200, decodeMs: 800 }),
      assistant(300, { ...timing, timestamp: afterTool }),
    ]);
    assert.equal(stats.durationSec, 60);
    assert.equal(stats.decodeSec, null);
    assert.equal(stats.outputTps, 125);
    assert.equal(stats.avgTps, null);
  }
});

test("解码窗口过短（<100ms）不显示纯解码速度，含首 token 平均速度仍保留", () => {
  const stats = collectRoundStats([
    assistant(0, { stopReason: "error" }),
    assistant(1, { durationMs: 2.5, ttftMs: 2, decodeMs: 0.5 }),
  ]);
  assert.equal(stats.decodeSec, 0.0005);
  assert.equal(stats.outputTps, null);
  assert.equal(stats.avgTps, 400);
});

test("held burst（窗口不足 1s 且等待超过解码窗口本身）不参与速度统计", () => {
  const burst = collectRoundStats([
    user,
    assistant(300, { timestamp: afterTool, durationMs: 3_500, ttftMs: 3_000, decodeMs: 500 }),
  ]);
  assert.equal(burst.outputTps, null);

  // 同样的等待但窗口达到 1s 以上：可测
  const normal = collectRoundStats([
    user,
    assistant(300, { timestamp: afterTool, durationMs: 4_200, ttftMs: 3_000, decodeMs: 1_200 }),
  ]);
  assert.equal(normal.outputTps, 250);
});

test("超过 10000 tokens/s 的 burst 不参与速度统计", () => {
  const stats = collectRoundStats([
    user,
    assistant(2_000, { timestamp: afterTool, durationMs: 1_100, ttftMs: 1_000, decodeMs: 100 }),
  ]);
  assert.equal(stats.outputTps, null);
});

test("混合可信与不可信请求时只取可信请求的中位数", () => {
  const stats = collectRoundStats([
    user,
    assistant(300, { timestamp: "2026-12-24T00:00:10Z", durationMs: 2_500, ttftMs: 1_500, decodeMs: 1_000 }),
    assistant(200, { timestamp: afterTool, durationMs: 2_000, ttftMs: 1_000, decodeMs: 1_000 }),
    // burst：786 tokens 在 7ms 内到达
    assistant(786, { timestamp: afterTool, durationMs: 6_130, ttftMs: 6_123, decodeMs: 7 }),
  ]);
  assert.equal(stats.outputTps, 250);
});
