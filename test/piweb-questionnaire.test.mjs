import test from "node:test";
import assert from "node:assert/strict";
import {
  buildPiwebQuestionnaireResponse,
  runPiwebQuestionnaire,
} from "../server/piweb-questionnaire-core.mjs";
import { prevToken, gotoToken, multiToken, parseQuestionnaireTitle } from "../server/piweb-questionnaire-protocol.mjs";
import piwebBranchExtension from "../server/piweb-branch-ext.mjs";

const params = {
  questions: [
    {
      header: "Q1",
      question: "第一题怎么选？",
      options: [
        { label: "A", description: "选项 A" },
        { label: "B", description: "选项 B" },
      ],
    },
    {
      header: "Q2",
      question: "第二题怎么选？",
      options: [
        { label: "X", description: "选项 X" },
        { label: "Y", description: "选项 Y" },
      ],
    },
  ],
};

test("多题问卷回答第 2 题后可回传上一题指令，回到第 1 题改选", async () => {
  const calls = [];
  const replies = [
    "1. A — 选项 A", // 第 1 题选 A
    prevToken(),    // 第 2 题选择「上一题」
    "2. B — 选项 B", // 改选第 1 题为 B
    "2. Y — 选项 Y", // 第 2 题选 Y
  ];
  const ui = {
    async select(title, options) {
      calls.push({ title, options });
      return replies.shift();
    },
    async input() {
      throw new Error("单选不应调用 input");
    },
  };

  const result = await runPiwebQuestionnaire(ui, params);
  assert.equal(result.cancelled, false);
  assert.equal(result.answers.length, 2);
  assert.equal(result.answers[0].answer, "B");
  assert.equal(result.answers[1].answer, "Y");
  assert.equal(calls.length, 4);

  // 第三次弹窗应是回到第 1 题（q=0），且预填了上次选的 A（p=0）
  const backMeta = parseQuestionnaireTitle(calls[2].title);
  assert.equal(backMeta.meta.q, 0);
  assert.equal(backMeta.meta.total, 2);
  assert.equal(backMeta.meta.picked, 0);
  assert.ok(!backMeta.cleanTitle.includes("pwq:"));

  const envelope = buildPiwebQuestionnaireResponse(result);
  assert.match(envelope.content[0].text, /"第一题怎么选？"="B"/);
  assert.match(envelope.content[0].text, /"第二题怎么选？"="Y"/);
  assert.equal(envelope.details.cancelled, false);
});

test("回改时可以从进度条跳转到任意已回答的题", async () => {
  const replies = [
    "1. A — 选项 A",
    "1. X — 选项 X",
    gotoToken(0),     // 在第 3 题（假设 3 题）前通过第 3 题返回 goto 0：这里测试第 2 题 goto 0
  ];
  // 用 3 道题测进度跳转
  const three = {
    questions: [
      params.questions[0],
      params.questions[1],
      { header: "Q3", question: "第三题？", options: [{ label: "M", description: "m" }, { label: "N", description: "n" }] },
    ],
  };
  const script = [
    "1. A — 选项 A",   // q0 -> A
    "1. X — 选项 X",   // q1 -> X
    gotoToken(0),      // q2 点进度 1 -> 跳回 q0
    "2. B — 选项 B",   // q0 改选 B
    "2. Y — 选项 Y",   // 自动跳到下一道未答题 q1，改选 Y
    "1. M — m",        // 自动跳到 q2，选 M
  ];
  void replies;
  const ui = { async select() { return script.shift(); } };
  const result = await runPiwebQuestionnaire(ui, three);
  assert.deepEqual(result.answers.map((a) => a.answer), ["B", "Y", "M"]);
});

test("多选题用勾选 token 回传，回改时预填已勾选项", async () => {
  const multiParams = {
    questions: [
      {
        header: "M",
        question: "选哪几个？",
        multiSelect: true,
        options: [
          { label: "甲", description: "1" },
          { label: "乙", description: "2" },
          { label: "丙", description: "3" },
        ],
      },
      {
        header: "S",
        question: "再来一个？",
        options: [{ label: "是", description: "" }, { label: "否", description: "" }],
      },
    ],
  };
  const script = [
    multiToken([0, 2], "补充说明"),
    prevToken(),          // 第 2 题点上一题回改多选
    multiToken([1], ""),  // 改成只勾乙
    "2. 否 — ",           // 第 2 题选否（label-only 不带破折号说明时也兼容）
  ];
  const titles = [];
  const ui = {
    async select(title) {
      titles.push(title);
      return script.shift();
    },
    async input() { throw new Error("多选勾选模式不应调用 input"); },
  };
  const result = await runPiwebQuestionnaire(ui, multiParams);
  assert.equal(result.cancelled, false);
  assert.deepEqual(result.answers[0].selected, ["乙"]);
  assert.equal(result.answers[0].answer, null);

  const redoMeta = parseQuestionnaireTitle(titles[2]);
  assert.deepEqual(redoMeta.meta.sel, [0, 2], "回改多选时预填首次勾选的 0、2");
  assert.equal(redoMeta.meta.text, "补充说明");
});

test("取消问卷返回 cancelled，与原插件 envelope 格式一致", async () => {
  const ui = { async select() { return undefined; } };
  const result = await runPiwebQuestionnaire(ui, params);
  assert.equal(result.cancelled, true);
  const res = buildPiwebQuestionnaireResponse(result);
  assert.equal(res.content[0].text, "User declined to answer questions");
});

test("piweb-branch-ext 在会话存在 ask_user_question 时接管它，否则不注册", async () => {
  const handlers = new Map();
  const tools = [];
  const fakeOriginal = {
    name: "ask_user_question",
    description: "orig desc",
    parameters: { type: "object", properties: { questions: { type: "array" } } },
    promptGuidelines: ["g1"],
    exposure: "model-only",
  };
  const mockPi = {
    on(evt, fn) {
      handlers.set(evt, fn);
    },
    registerCommand() {},
    getAllTools() {
      return [fakeOriginal];
    },
    registerTool(def) {
      tools.push(def);
    },
  };
  piwebBranchExtension(mockPi);
  assert.equal(tools.length, 0, "扩展加载时不立即注册，等 session_start");
  handlers.get("session_start")();
  assert.equal(tools.length, 1);
  assert.equal(tools[0].name, "ask_user_question");
  assert.equal(tools[0].parameters, fakeOriginal.parameters);
  assert.equal(tools[0].description, "orig desc");

  // 测试 execute 跑完两题返回标准 envelope
  const selectReplies = ["1. A — 选项 A", "2. Y — 选项 Y"];
  const res = await tools[0].execute("tc1", params, undefined, undefined, {
    hasUI: true,
    ui: {
      select: async () => selectReplies.shift(),
    },
  });
  assert.equal(res.details.cancelled, false);
  assert.equal(res.details.answers[0].answer, "A");
  assert.equal(res.details.answers[1].answer, "Y");

  // 没有安装原插件的会话不接管
  const tools2 = [];
  const h2 = new Map();
  piwebBranchExtension({
    on(e, f) { h2.set(e, f); },
    registerCommand() {},
    getAllTools() { return []; },
    registerTool(d) { tools2.push(d); },
  });
  h2.get("session_start")();
  assert.equal(tools2.length, 0);
});


test("选项末尾带自定义输入哨兵，点哨兵展开输入后作为自定义答案返回", async () => {
  const optionsSeen = [];
  const script = ["3. Type something."];
  const ui = {
    async select(_title, options) {
      optionsSeen.push(options);
      return script.shift();
    },
    async input() {
      return "  自定义补充内容  ";
    },
  };
  const r = await runPiwebQuestionnaire(ui, { questions: [params.questions[0]] });
  assert.equal(r.answers[0].kind, "custom");
  assert.equal(r.answers[0].answer, "自定义补充内容");
  assert.ok(optionsSeen[0].some((o) => /Type something\.$/.test(o)), "选项末尾必须带 Type something. 哨兵供前端渲染自定义输入");
});
