import assert from "node:assert/strict";
import test from "node:test";
import { parseUiSelectRequest } from "../src/uiRequest.ts";

test("parseUiSelectRequest: 拆分题干、header 与预览块", () => {
  const title = [
    "[填写草稿] 是否按下面的草稿向「上线评审」表新增这两条记录?",
    "",
    "--- 1. 按草稿填入 (Recommended) preview ---",
    "记录 1 --- 评审编码: 000007-20261229-001",
    "记录 2 --- 评审编码: 000007-20261229-002",
  ].join("\n");
  const options = [
    "1. 按草稿填入 (Recommended) — 按下方预览的标题、描述写入两条记录",
    "2. 只填标题与编码 — 只写入评审编码和评审标题",
    "3. 我修改后再填 — 选此项后可直接输入要调整的字段内容",
    "4. Type something.",
  ];

  const view = parseUiSelectRequest(title, options);
  assert.equal(view.header, "填写草稿");
  assert.equal(view.question, "是否按下面的草稿向「上线评审」表新增这两条记录?");
  assert.equal(view.options.length, 4);

  assert.equal(view.options[0].index, 1);
  assert.equal(view.options[0].label, "按草稿填入");
  assert.equal(view.options[0].description, "按下方预览的标题、描述写入两条记录");
  assert.equal(view.options[0].recommended, true);
  assert.equal(
    view.options[0].preview,
    "记录 1 --- 评审编码: 000007-20261229-001\n记录 2 --- 评审编码: 000007-20261229-002",
  );
  assert.equal(view.options[0].raw, options[0], "raw 必须原样保留，供回传扩展使用");

  assert.equal(view.options[1].recommended, false);
  assert.equal(view.options[1].description, "只写入评审编码和评审标题");
  assert.equal(view.options[1].preview, undefined);

  assert.equal(view.options[3].label, "Type something.");
  assert.equal(view.options[3].description, "");
  assert.equal(view.options[3].freeText, true);
  assert.equal(view.options[0].freeText, false);
});

test("parseUiSelectRequest: 多个预览块按序号对应选项", () => {
  const title = "选择方案\n\n--- 1. 方案 A preview ---\nA 的预览\n\n--- 3. 方案 C preview ---\nC 的预览";
  const options = ["1. 方案 A — 说明 A", "2. 方案 B — 说明 B", "3. 方案 C — 说明 C"];
  const view = parseUiSelectRequest(title, options);
  assert.equal(view.question, "选择方案");
  assert.equal(view.options[0].preview, "A 的预览");
  assert.equal(view.options[1].preview, undefined);
  assert.equal(view.options[2].preview, "C 的预览");
});

test("parseUiSelectRequest: 中文本地化的自定义输入选项也识别为 freeText", () => {
  const view = parseUiSelectRequest("选一个", ["1. 版本发布 — 说明", "2. 输入内容"]);
  assert.equal(view.options[1].freeText, true);
  assert.equal(view.options[0].freeText, false);
});

test("parseUiSelectRequest: 非插件格式的纯文本选项也能展示", () => {
  const view = parseUiSelectRequest("普通选择", ["alpha", "beta"]);
  assert.equal(view.header, "");
  assert.equal(view.question, "普通选择");
  assert.deepEqual(
    view.options.map((o) => ({ label: o.label, desc: o.description, index: o.index })),
    [
      { label: "alpha", desc: "", index: 1 },
      { label: "beta", desc: "", index: 2 },
    ],
  );
});

test("parseUiSelectRequest: 解析 piweb 问卷进度标记并剥离标记行", async () => {
  const { parseUiSelectRequest, uiPrevToken, uiGotoToken, uiMultiToken } = await import("../src/uiRequest.ts");
  const title = [
    'pwq:{"q":1,"total":3,"m":1,"s":[0,2],"t":"补充","r":2}',
    "[主题] 想开启哪些功能？",
    "",
    "--- 1. 甲 preview ---",
    "预览内容",
  ].join("\n");
  const view = parseUiSelectRequest(title, ["1. 甲 — 说明甲", "2. 乙 — 说明乙", "3. Type something."]);
  assert.deepEqual(view.progress, { q: 1, total: 3, multi: true, sel: [0, 2], text: "补充", picked: -1, maxReach: 2 });
  assert.equal(view.header, "主题");
  assert.equal(view.question, "想开启哪些功能？");
  assert.equal(view.options[0].preview, "预览内容");
  assert.equal(view.options[2].freeText, true);

  // 非 piweb 普通 select 不受影响
  const plain = parseUiSelectRequest("普通标题", ["a", "b"]);
  assert.equal(plain.progress, null);
  assert.equal(plain.question, "普通标题");

  assert.equal(uiPrevToken(), "__piweb_qc__:prev");
  assert.equal(uiGotoToken(2), "__piweb_qc__:goto:2");
  assert.ok(uiMultiToken([1, 3], "abc").includes('"text":"abc"'));
});
