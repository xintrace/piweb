import test from "node:test";
import assert from "node:assert/strict";
import {
  ENHANCE_SYSTEM_PROMPT,
  PROMPT_ENHANCE_MAX_CHARS,
  buildEnhancePrompt,
  cleanEnhancedPrompt,
  enhanceMaxTokens,
  normalizePromptEnhanceInput,
} from "../server/prompt-enhance.mjs";

test("prompt enhance: 输入归一化统一换行并去掉首尾空白", () => {
  assert.equal(normalizePromptEnhanceInput("  你好\r\n世界  "), "你好\n世界");
  assert.equal(normalizePromptEnhanceInput("abc"), "abc");
  assert.equal(normalizePromptEnhanceInput("   "), null);
  assert.equal(normalizePromptEnhanceInput(null), null);
  assert.equal(normalizePromptEnhanceInput(undefined), null);
  assert.equal(normalizePromptEnhanceInput(123), null);
});

test("prompt enhance: 发给模型的消息保留原始草稿", () => {
  const prompt = buildEnhancePrompt("帮我写个测试");
  assert.ok(prompt.includes("帮我写个测试"));
  assert.ok(prompt.includes("Rewrite this draft prompt"));
  assert.ok(ENHANCE_SYSTEM_PROMPT.includes("Return only the enhanced prompt"));
  assert.ok(PROMPT_ENHANCE_MAX_CHARS > 0);
});

test("prompt enhance: 清洗模型输出（围栏、前缀、引号与空行）", () => {
  // 整体代码围栏解开
  assert.equal(cleanEnhancedPrompt("```markdown\n优化后的内容\n```"), "优化后的内容");
  assert.equal(cleanEnhancedPrompt("```\nline 1\nline 2\n```"), "line 1\nline 2");
  // 常见引导前缀去掉
  assert.equal(cleanEnhancedPrompt("Enhanced Prompt: 请重构这段代码"), "请重构这段代码");
  assert.equal(cleanEnhancedPrompt("**Rewritten prompt:** 请重构这段代码"), "请重构这段代码");
  assert.equal(cleanEnhancedPrompt("增强后的提示词：请重构这段代码"), "请重构这段代码");
  // 成对包裹的引号去掉；内部含引号时保留原样
  assert.equal(cleanEnhancedPrompt('"请检查这个函数"'), "请检查这个函数");
  assert.equal(cleanEnhancedPrompt("“请检查这个函数”"), "请检查这个函数");
  assert.equal(cleanEnhancedPrompt('"foo" 和 "bar" 的区别'), '"foo" 和 "bar" 的区别');
  // 压缩多余空行，保留正文内部代码块与换行
  assert.equal(cleanEnhancedPrompt("第一段\n\n\n\n第二段\n"), "第一段\n\n第二段");
  assert.equal(cleanEnhancedPrompt("```js\nconst a = 1;\n```"), "const a = 1;");
  // 空值
  assert.equal(cleanEnhancedPrompt(""), null);
  assert.equal(cleanEnhancedPrompt("   \n  "), null);
  assert.equal(cleanEnhancedPrompt("```\n\n```"), null);
  assert.equal(cleanEnhancedPrompt(null), null);
});

test("prompt enhance: 输出 token 预算按输入长度限制在 512-4096", () => {
  assert.equal(enhanceMaxTokens("hi"), 512);
  assert.equal(enhanceMaxTokens("a".repeat(1000)), 2000);
  assert.equal(enhanceMaxTokens("a".repeat(5000)), 4096);
  assert.equal(enhanceMaxTokens(""), 512);
});
