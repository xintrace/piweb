import test from "node:test";
import assert from "node:assert/strict";
import { attachPendingQueueImages, collectQueueImages, moveQueueEntry, queueMatchesOutgoing, queuedOutgoingIds, reconcileQueue } from "../src/appHelpers.ts";

test("reconcileQueue: 把远端 steering/followUp 文本映射为带稳定 id 的队列", () => {
  const first = reconcileQueue([], ["a", "b"], ["c"]);
  assert.equal(first.length, 3);
  assert.deepEqual(
    first.map((q) => [q.text, q.kind]),
    [
      ["a", "steer"],
      ["b", "steer"],
      ["c", "followUp"],
    ],
  );
  // 相同文本按出现次数复用旧 id
  const again = reconcileQueue(first, ["a", "b"], ["c"]);
  assert.deepEqual(
    again.map((q) => q.id),
    first.map((q) => q.id),
  );
  assert.equal(reconcileQueue(first, ["a", "z"], ["c"]).find((q) => q.text === "z")?.id !== first[1]?.id, true);
});

test("reconcileQueue: 部分消费后保留其余条目的 id，无变化返回原引用", () => {
  const first = reconcileQueue([], ["a", "a", "b"], []);
  const consumed = reconcileQueue(first, ["a", "b"], []);
  assert.equal(consumed.length, 2);
  assert.equal(consumed[0]?.id, first[0]?.id);
  assert.equal(consumed[1]?.id, first[2]?.id);
  assert.equal(reconcileQueue(consumed, ["a", "b"], []), consumed);
});

test("moveQueueEntry: 同类型相邻交换且不变更 kind", () => {
  const items = reconcileQueue([], ["a", "b"], ["c"]);
  const moved = moveQueueEntry(items, items[0].id, 1);
  assert.deepEqual(
    moved.map((q) => [q.text, q.kind]),
    [
      ["b", "steer"],
      ["a", "steer"],
      ["c", "followUp"],
    ],
  );
  // 越界返回原引用
  assert.equal(moveQueueEntry(items, items[0].id, -1), items);
  assert.equal(moveQueueEntry(items, items[2].id, 1), items);
});

test("moveQueueEntry: 跨类型移动后归一为 steer 在前，保证显示顺序与投递顺序一致", () => {
  const items = reconcileQueue([], ["a"], ["b"]);
  const expected = [
    ["b", "steer"],
    ["a", "followUp"],
  ];
  const movedUp = moveQueueEntry(items, items[1].id, -1);
  assert.deepEqual(
    movedUp.map((q) => [q.text, q.kind]),
    expected,
  );
  const movedDown = moveQueueEntry(items, items[0].id, 1);
  assert.deepEqual(
    movedDown.map((q) => [q.text, q.kind]),
    expected,
  );
});

test("queueMatchesOutgoing: 排队文本匹配原文与带后缀的乐观展示文本", () => {
  assert.equal(queueMatchesOutgoing("hello", "hello"), true);
  assert.equal(queueMatchesOutgoing("hello", "hello\n[图片×1]"), true);
  assert.equal(queueMatchesOutgoing("hello", "hello world"), false);
  assert.equal(queueMatchesOutgoing("hello", "hello\nsecond"), true);
});

test("queuedOutgoingIds: 同文本按出现次数一一对应，未入队的乐观消息保留", () => {
  const queue = reconcileQueue([], ["a", "b"], []);
  const outgoing = [
    { id: "o1", text: "a" },
    { id: "o2", text: "a" },
    { id: "o3", text: "c" },
  ];
  const ids = queuedOutgoingIds(outgoing, queue);
  assert.deepEqual([...ids], ["o1"]);
  // 队列为空时不接管任何乐观消息
  assert.equal(queuedOutgoingIds(outgoing, []).size, 0);
});

test("queuedOutgoingIds: 图片后缀与引用块展示文本也能命中队列原文", () => {
  const queue = reconcileQueue([], ["describe this"], []);
  const ids = queuedOutgoingIds([{ id: "o1", text: "describe this\n[图片×2]" }], queue);
  assert.deepEqual([...ids], ["o1"]);
});

test("排队图片：reconcileQueue 复用旧条目时保留 images，attachPendingQueueImages 补回新入队图片", () => {
  const imgA = { base64: "AAA", mimeType: "image/png", dataUrl: "data:image/png;base64,AAA" };
  const imgB = { base64: "BBB", mimeType: "image/jpeg" };
  // 模拟 queue_update 先于响应到达：新条目本身无 images，由 pending 补回
  const first = reconcileQueue([], ["看图", "纯文本"], ["看图"]);
  const merged = attachPendingQueueImages(first, [
    { text: "看图", images: [imgA] },
    { text: "看图", images: [imgB] },
  ]);
  assert.deepEqual(merged.remaining, []);
  assert.deepEqual(merged.items[0]?.images, [imgA]);
  assert.equal(merged.items[1]?.images, undefined);
  assert.deepEqual(merged.items[2]?.images, [imgB]);

  // 后续 queue_update 复用旧对象引用，images 不丢
  const next = reconcileQueue(merged.items, ["看图"], ["看图"]);
  assert.deepEqual(next[0]?.images, [imgA]);
  assert.deepEqual(next[1]?.images, [imgB]);

  // 重复调用不重复附加，已有图片的条目不被覆盖
  const again = attachPendingQueueImages(next, [{ text: "看图", images: [{ base64: "CCC", mimeType: "image/png" }] }]);
  assert.equal(again.items, next);
  assert.equal(again.remaining.length, 1);
});

test("collectQueueImages: clear_queue 只回文本时按文本顺序取出对应图片", () => {
  const imgA = { base64: "AAA", mimeType: "image/png" };
  const imgB = { base64: "BBB", mimeType: "image/png" };
  const items = [
    { id: "1", text: "带图", kind: "steer", images: [imgA] },
    { id: "2", text: "纯文本", kind: "steer" },
    { id: "3", text: "带图", kind: "followUp", images: [imgB] },
  ];
  assert.deepEqual(collectQueueImages(items, ["带图", "纯文本"]), [imgA]);
  assert.deepEqual(collectQueueImages(items, ["带图", "带图"]), [imgA, imgB]);
  assert.deepEqual(collectQueueImages(items, []), []);
});
