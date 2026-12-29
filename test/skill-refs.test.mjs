import test from "node:test";
import assert from "node:assert/strict";
import {
  parseSkillBlock,
  replaceSkillBlockWithCommand,
  splitLeadingSkillCommand,
  splitSkillBlocks,
  userMessageMatchKey,
} from "../src/skillRefs.ts";

const sample = [
  '<skill name="ego-browser" location="/Users/me/.agents/skills/ego-browser/SKILL.md">',
  "References are relative to /Users/me/.agents/skills/ego-browser.",
  "",
  "# ego-browser",
  "",
  "Run `ego-browser skill`.",
  "</skill>",
  "",
  "hi",
].join("\n");

test("skill refs: 解析展开后的 <skill> 块并保留用户请求", () => {
  const parsed = parseSkillBlock(sample);
  assert.ok(parsed);
  assert.equal(parsed.name, "ego-browser");
  assert.equal(parsed.location, "/Users/me/.agents/skills/ego-browser/SKILL.md");
  assert.ok(parsed.content.includes("# ego-browser"));
  assert.equal(parsed.userMessage, "hi");
});

test("skill refs: 没有用户请求时 userMessage 为空", () => {
  const onlySkill = sample.slice(0, sample.indexOf("\n\nhi"));
  const parsed = parseSkillBlock(onlySkill);
  assert.ok(parsed);
  assert.equal(parsed.userMessage, "");
});

test("skill refs: splitSkillBlocks 拆出引用块和剩余正文", () => {
  const { skills, rest } = splitSkillBlocks(sample);
  assert.equal(skills.length, 1);
  assert.equal(skills[0].name, "ego-browser");
  assert.equal(rest, "hi");
  // 纯 <skill> 块时不产生正文
  const only = splitSkillBlocks(sample.slice(0, sample.indexOf("\n\nhi")));
  assert.equal(only.skills.length, 1);
  assert.equal(only.rest, "");
  // 普通消息原样保留
  assert.deepEqual(splitSkillBlocks("普通消息"), { skills: [], rest: "普通消息" });
});

test("skill refs: 普通消息不误判为技能块", () => {
  assert.equal(parseSkillBlock("普通消息"), null);
  assert.equal(parseSkillBlock('<skill name="x">缺 location</skill>'), null);
});

test("skill refs: 还原为 /skill:name 命令", () => {
  assert.equal(replaceSkillBlockWithCommand(sample), "/skill:ego-browser hi");
  const onlySkill = sample.slice(0, sample.indexOf("\n\nhi"));
  assert.equal(replaceSkillBlockWithCommand(onlySkill), "/skill:ego-browser");
  assert.equal(replaceSkillBlockWithCommand("普通消息"), "普通消息");
});

test("skill refs: userMessageMatchKey 让命令与展开块去重一致", () => {
  assert.equal(userMessageMatchKey("/skill:ego-browser hi"), userMessageMatchKey(sample));
  assert.equal(userMessageMatchKey("/skill:ego-browser"), userMessageMatchKey(sample.slice(0, sample.indexOf("\n\nhi"))));
  assert.notEqual(userMessageMatchKey("/skill:other hi"), userMessageMatchKey(sample));
  assert.equal(userMessageMatchKey("普通消息"), "普通消息");
});

test("skill refs: splitLeadingSkillCommand 只在完整命令后带空格时高亮", () => {
  assert.deepEqual(splitLeadingSkillCommand("/skill:ego-browser hi"), [
    { text: "/skill:ego-browser", skillName: "ego-browser" },
    { text: " hi" },
  ]);
  assert.deepEqual(splitLeadingSkillCommand("/skill:ego-browser\nhi"), [
    { text: "/skill:ego-browser", skillName: "ego-browser" },
    { text: "\nhi" },
  ]);
  for (const partial of ["/ski", "/skill:", "/skill:ego-browser", "看 /skill:ego-browser hi", "/compact hi"]) {
    assert.deepEqual(splitLeadingSkillCommand(partial), [{ text: partial }]);
  }
});
