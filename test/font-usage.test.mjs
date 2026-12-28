import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const srcDir = fileURLToPath(new URL("../src", import.meta.url));
const stylesPath = join(srcDir, "styles.css");

/** 递归列出 src 下的 .ts/.tsx 源码文件 */
function listSourceFiles(dir) {
  const files = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) files.push(...listSourceFiles(full));
    else if (/\.(ts|tsx)$/.test(name)) files.push(full);
  }
  return files;
}

test("fonts: styles.css 只通过 --font-sans / --font-mono / --font-terminal 声明字体", () => {
  const css = readFileSync(stylesPath, "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/@font-face\s*\{[^}]*\}/g, "");

  // 旧的 --sans / --mono 别名已废弃，不再允许出现
  assert.doesNotMatch(css, /var\(--sans\)|var\(--mono\)/, "仍在使用已废弃的 --sans / --mono");
  assert.doesNotMatch(css, /--sans\s*:|--mono\s*:/, "仍保留旧的 --sans / --mono 定义");

  // 令牌必须定义在 :root
  assert.match(css, /--font-sans\s*:/);
  assert.match(css, /--font-mono\s*:/);
  assert.match(css, /--font-terminal\s*:/);

  const badFamily = [];
  for (const m of css.matchAll(/font-family\s*:\s*([^;{}]+);/g)) {
    const value = m[1].trim();
    const allowed = /^(?:inherit|var\(--font-(?:sans|mono|terminal)\))(?:\s*!important)?$/.test(value);
    if (!allowed) badFamily.push(value);
  }
  assert.deepEqual(badFamily, [], `font-family 只能使用字体令牌或 inherit: ${badFamily.join(" | ")}`);

  const badShorthand = [];
  for (const m of css.matchAll(/(?<![\w-])font\s*:\s*([^;{}]+);/g)) {
    const value = m[1].trim();
    const usesToken = /var\(--font-(?:sans|mono|terminal)\)/.test(value);
    const isInherit = value === "inherit";
    const hasLiteralFamily = /(?:ui-monospace|SFMono|Menlo|Monaco|Consolas|Courier|PingFang|Hiragino|Microsoft YaHei|Inter|sans-serif|monospace)/i.test(
      value,
    );
    if (!isInherit && (!usesToken || hasLiteralFamily)) badShorthand.push(value);
  }
  assert.deepEqual(badShorthand, [], `font 简写必须引用字体令牌且不能内联字体名: ${badShorthand.join(" | ")}`);
});

test("fonts: TS/TSX 内联样式只允许字体令牌或 inherit，不硬编码字体栈", () => {
  const violations = [];
  for (const file of listSourceFiles(srcDir)) {
    const text = readFileSync(file, "utf8");
    for (const m of text.matchAll(/fontFamily\s*:\s*(?:"([^"]*)"|'([^']*)')/g)) {
      const value = (m[1] ?? m[2]).trim();
      const allowed = /^(?:inherit|var\(--font-(?:sans|mono|terminal)\))$/.test(value);
      if (!allowed) violations.push(`${file}: fontFamily: ${value}`);
    }
    // 禁止直接读取已废弃的 --sans / --mono 变量名
    for (const m of text.matchAll(/["']--(?:sans|mono)["']/g)) {
      violations.push(`${file}: 引用废弃变量 ${m[0]}`);
    }
  }
  assert.deepEqual(violations, [], violations.join("\n"));
});
