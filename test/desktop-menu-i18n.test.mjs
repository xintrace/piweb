import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { EN } from "../src/i18n-en.ts";
import { TW } from "../src/i18n-zh-tw.ts";
import { JA } from "../src/i18n-ja.ts";
import { RU } from "../src/i18n-ru.ts";

const swiftPath = new URL("../packaging/macos/launcher/main.swift", import.meta.url);
const csPath = new URL("../packaging/windows/launcher/Program.cs", import.meta.url);

/** 把源码中的 Swift/C# 字符串字面量解析成 JS 字符串（两者转义方式相同） */
function unquote(lit) {
  return JSON.parse(`"${lit}"`);
}

/** 解析 Swift shellStrings 字典块 */
function parseSwiftTable(src) {
  const start = src.indexOf("private let shellStrings");
  const end = src.indexOf("private func normalizeShellLang");
  assert.ok(start >= 0 && end > start, "main.swift 应包含 shellStrings 字典");
  const block = src.slice(start, end);
  const table = {};
  let currentLang = null;
  for (const line of block.split("\n")) {
    const langMatch = line.match(/^\s*"([^"]+)"\s*:\s*\[\s*$/);
    if (langMatch) {
      currentLang = langMatch[1];
      table[currentLang] = {};
      continue;
    }
    const kvMatch = line.match(/^\s*"((?:[^"\\]|\\.)*)"\s*:\s*"((?:[^"\\]|\\.)*)",\s*$/);
    if (kvMatch && currentLang) {
      table[currentLang][unquote(kvMatch[1])] = unquote(kvMatch[2]);
    }
  }
  return table;
}

/** 解析 C# ShellStrings 字典块 */
function parseCsTable(src) {
  const start = src.indexOf("ShellStrings = new()");
  const end = src.indexOf('private static string shellLang = "zh"');
  assert.ok(start >= 0 && end > start, "Program.cs 应包含 ShellStrings 字典");
  const block = src.slice(start, end);
  const table = {};
  let currentLang = null;
  for (const line of block.split("\n")) {
    const langMatch = line.match(/^\s*\["([^"]+)"\]\s*=\s*new Dictionary<string, string>/);
    if (langMatch) {
      currentLang = langMatch[1];
      table[currentLang] = {};
      continue;
    }
    const kvMatch = line.match(/^\s*\["((?:[^"\\]|\\.)*)"\]\s*=\s*"((?:[^"\\]|\\.)*)",\s*$/);
    if (kvMatch && currentLang) {
      table[currentLang][unquote(kvMatch[1])] = unquote(kvMatch[2]);
    }
  }
  return table;
}

/** 提取代码中 T("key") 或 Program.T("key") 调用的所有键 */
function tCallKeys(src) {
  const keys = new Set();
  for (const m of src.matchAll(/\bT\(\s*"((?:[^"\\]|\\.)*)"/g)) {
    keys.add(unquote(m[1]));
  }
  return [...keys];
}

function lookup(table, lang, key) {
  return table[lang]?.[key] ?? table.zh?.[key] ?? key;
}

test("desktop menu i18n: macOS Swift 菜单词表完整且所有 T() 键均收录", () => {
  const src = readFileSync(swiftPath, "utf8");
  const table = parseSwiftTable(src);
  assert.deepEqual(Object.keys(table).sort(), ["en", "ja", "ru", "zh", "zh-TW"].sort());

  const keys = tCallKeys(src);
  assert.ok(keys.length >= 35);
  for (const key of keys) {
    assert.ok(key in table.zh, `shellStrings 缺少键：${key}`);
    assert.ok(key in table["zh-TW"], `繁体缺少键：${key}`);
    assert.ok(key in table.en, `英文缺少键：${key}`);
    assert.ok(key in table.ja, `日文缺少键：${key}`);
    assert.ok(key in table.ru, `俄文缺少键：${key}`);
  }

  assert.equal(lookup(table, "ja", "重启服务"), "サーバーを再起動");
  assert.equal(lookup(table, "ru", "编辑"), "Редактировать");
  assert.equal(lookup(table, "zh-TW", "在浏览器中打开"), "在瀏覽器中開啟");
  assert.equal(lookup(table, "en", "检查更新…"), "Check for Updates…");
});

test("desktop menu i18n: Windows C# 菜单词表完整且与 Swift 词表一致", () => {
  const swiftTable = parseSwiftTable(readFileSync(swiftPath, "utf8"));
  const csSrc = readFileSync(csPath, "utf8");
  const csTable = parseCsTable(csSrc);

  assert.deepEqual(csTable, swiftTable);

  const keys = tCallKeys(csSrc);
  assert.ok(keys.length >= 20);
  for (const key of keys) {
    assert.ok(key in csTable.zh, `C# ShellStrings 缺少键：${key}`);
  }

  assert.equal(lookup(csTable, "ja", "文件菜单"), "ファイル");
  assert.equal(lookup(csTable, "ru", "帮助"), "Справка");
  assert.equal(lookup(csTable, "zh-TW", "显示服务日志"), "顯示伺服器日誌");
});

test("desktop menu i18n: 原生词表键在前端四份词典中均已收录且译文一致", () => {
  const table = parseSwiftTable(readFileSync(swiftPath, "utf8"));
  const pairs = [
    ["zh-TW", TW],
    ["en", EN],
    ["ja", JA],
    ["ru", RU],
  ];
  for (const [lang, dict] of pairs) {
    for (const [key, value] of Object.entries(table[lang])) {
      assert.equal(dict[key], value, `${lang} 前端词典与原生壳译文不一致：${key}`);
    }
  }
});

test("desktop menu i18n: 原生代码不再包含硬编码英文菜单标题", () => {
  const swiftFull = readFileSync(swiftPath, "utf8");
  const menuStart = swiftFull.indexOf("private func buildMainMenu()");
  const menuEnd = swiftFull.indexOf("private func menuItem(", menuStart);
  assert.ok(menuStart >= 0 && menuEnd > menuStart);
  const swiftSrc = swiftFull.slice(menuStart, menuEnd);
  for (const legacy of [
    '"Check for Updates…"',
    '"Open in Browser"',
    '"Show Server Log"',
    '"Restart Server"',
    'NSMenu(title: "Edit")',
    'NSMenu(title: "View")',
    'NSMenu(title: "Window")',
    '"Toggle Full Screen"',
  ]) {
    assert.ok(!swiftSrc.includes(legacy), `Swift 仍含硬编码英文菜单文案：${legacy}`);
  }

  const csSrc = readFileSync(csPath, "utf8");
  for (const legacy of [
    'new ToolStripMenuItem("&File")',
    'new ToolStripMenuItem("&View")',
    'new ToolStripMenuItem("&Help")',
    '"Open in &Browser"',
    '"&Restart Server"',
    '"Check for &Updates…"',
  ]) {
    assert.ok(!csSrc.includes(legacy), `C# 仍含硬编码英文菜单文案：${legacy}`);
  }
});

test("desktop menu i18n: 页面语言同步到 macOS / Windows 原生桥", async () => {
  const { notifyShellLang } = await import("../src/desktopShell.ts");
  const prevWindow = globalThis.window;
  try {
    // 无 window 时静默忽略
    delete globalThis.window;
    assert.doesNotThrow(() => notifyShellLang("ja"));

    // macOS WKWebView 桥
    const macMessages = [];
    globalThis.window = {
      webkit: { messageHandlers: { piwebLang: { postMessage: (m) => macMessages.push(m) } } },
    };
    notifyShellLang("zh-TW");
    assert.deepEqual(macMessages, [{ lang: "zh-TW" }]);

    // Windows WebView2 桥
    const winMessages = [];
    globalThis.window = {
      chrome: { webview: { postMessage: (m) => winMessages.push(m) } },
    };
    notifyShellLang("ru");
    assert.deepEqual(winMessages, [{ type: "lang", lang: "ru" }]);

    // 桥抛异常时不影响页面
    globalThis.window = {
      chrome: {
        webview: {
          postMessage: () => {
            throw new Error("bridge closed");
          },
        },
      },
    };
    assert.doesNotThrow(() => notifyShellLang("en"));

    // i18n.ts 在 applyDocumentLang 中同步调用 notifyShellLang
    const i18nSrc = readFileSync(new URL("../src/i18n.ts", import.meta.url), "utf8");
    assert.match(i18nSrc, /notifyShellLang\(lang\)/);
  } finally {
    if (prevWindow === undefined) delete globalThis.window;
    else globalThis.window = prevWindow;
  }
});
