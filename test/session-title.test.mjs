import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_TITLE_MAX_TOKENS,
  DEFAULT_TITLE_THINKING_LEVEL,
  TITLE_SYSTEM_PROMPT,
  cleanGeneratedTitle,
  resolveSessionNamingConfig,
} from "../server/session-title.mjs";

test("session title: 配置默认值与 pi session-naming 对齐", () => {
  const cfg = resolveSessionNamingConfig({}, {});
  assert.equal(cfg.model, null);
  assert.equal(cfg.thinkingLevel, DEFAULT_TITLE_THINKING_LEVEL);
  assert.equal(cfg.thinkingLevel, "minimal");
  assert.equal(cfg.maxTokens, DEFAULT_TITLE_MAX_TOKENS);
  assert.ok(cfg.maxTokens >= 256);
  assert.equal(cfg.timeoutMs, 10_000);
});

test("session title: 环境变量逐字段覆盖文件配置，非法字段回退默认值", () => {
  const cfg = resolveSessionNamingConfig(
    { model: "magpie/auto/deepseek-v4.1-flash", maxTokens: 24, thinkingLevel: "high", timeoutMs: 5000 },
    { thinkingLevel: "low", maxTokens: 99999, timeoutMs: -1 },
  );
  assert.equal(cfg.model, "magpie/auto/deepseek-v4.1-flash");
  assert.equal(cfg.thinkingLevel, "low");
  assert.equal(cfg.maxTokens, 1024);
  assert.equal(cfg.timeoutMs, 5000);

  const invalid = resolveSessionNamingConfig({ model: "bad", thinkingLevel: "ultra", maxTokens: 0 }, {});
  assert.equal(invalid.model, null);
  assert.equal(invalid.thinkingLevel, "minimal");
  assert.equal(invalid.maxTokens, DEFAULT_TITLE_MAX_TOKENS);
});

test("session title: 清洗模型输出（前导空行、前缀、引号与长度）", () => {
  assert.equal(cleanGeneratedTitle("构建失败排查"), "构建失败排查");
  // 模型返回以空行开头时不应被判为空标题
  assert.equal(cleanGeneratedTitle("\n\n  构建失败排查\n多余内容"), "构建失败排查");
  assert.equal(cleanGeneratedTitle("\r\n构建失败排查"), "构建失败排查");
  // 去掉常见前缀与包裹引号
  assert.equal(cleanGeneratedTitle('Title: "构建失败排查"'), "构建失败排查");
  assert.equal(cleanGeneratedTitle("标题：修复依赖缺失"), "修复依赖缺失");
  assert.equal(cleanGeneratedTitle("“构建失败排查”"), "构建失败排查");
  // 空内容或仅空白返回 null
  assert.equal(cleanGeneratedTitle(""), null);
  assert.equal(cleanGeneratedTitle("\n \n"), null);
  assert.equal(cleanGeneratedTitle(null), null);
  // 限制在 60 字符内
  assert.equal(cleanGeneratedTitle("a".repeat(80)).length, 60);
  assert.ok(TITLE_SYSTEM_PROMPT.includes("Return only the title"));
});
