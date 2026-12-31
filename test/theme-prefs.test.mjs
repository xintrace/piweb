import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import {
  CHAT_WIDTH_DEFAULT,
  FONT_FAMILY_MAX_LENGTH,
  FONT_SIZE_DEFAULT,
  STATION_KEYS,
  TERMINAL_FONT_SIZE_DEFAULT,
  TERMINAL_FONT_SIZE_MAX,
  TERMINAL_FONT_SIZE_MIN,
  UI_FONT_SIZE_DEFAULT,
  UI_FONT_SIZE_MAX,
  UI_FONT_SIZE_MIN,
  clampChatWidth,
  clampFontSize,
  clampTerminalFontSize,
  clampUiFontSize,
  readThemePreference,
  sanitizeFontFamily,
  resolveTheme,
  themeScheme,
  uiFontScale,
} from "../src/stationPrefs.ts";

test("theme prefs: resolveTheme 与偏好解析/滑块裁剪", () => {
  assert.equal(resolveTheme("dark", false), "dark");
  assert.equal(resolveTheme("light", true), "light");
  assert.equal(resolveTheme("auto", true), "dark");
  assert.equal(resolveTheme("auto", false), "light");
  assert.equal(resolveTheme("paper", true), "paper");
  assert.equal(resolveTheme("sepia", true), "sepia");
  assert.equal(resolveTheme("sage", true), "sage");
  assert.equal(resolveTheme("mist", false), "mist");
  assert.equal(resolveTheme("dim", false), "dim");
  assert.equal(themeScheme("dim"), "dark");
  assert.equal(themeScheme("sage"), "light");
  assert.equal(readThemePreference("purple"), "auto");
  assert.equal(readThemePreference("dark"), "dark");
  assert.equal(readThemePreference("sepia"), "sepia");
  assert.equal(readThemePreference("sage"), "sage");
  assert.equal(readThemePreference("mist"), "mist");
  assert.equal(readThemePreference("dim"), "dim");
  assert.equal(clampFontSize(8), 12);
  assert.equal(clampFontSize(22.4), 20);
  assert.equal(clampFontSize(NaN), FONT_SIZE_DEFAULT);
  assert.equal(clampChatWidth(100), 720);
  assert.equal(clampChatWidth(9999), 1440);
  assert.equal(clampChatWidth(NaN), CHAT_WIDTH_DEFAULT);
});

function runIndexInitScript(storedValue, prefersDark, uiFontSize = null, fonts = {}) {
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const match = html.match(/<script>(\(function\(\)\{var p="auto"[\s\S]*?)<\/script>/);
  assert.ok(match, "index.html 应包含首屏主题初始化内联脚本");
  const root = {
    dataset: {},
    classList: { toggles: [], toggle(cls, on) { this.toggles.push([cls, on]); } },
    style: { props: {}, setProperty(name, value) { this.props[name] = value; } },
  };
  const sandbox = {
    window: { matchMedia: () => ({ matches: prefersDark }) },
    document: { documentElement: root },
    localStorage: {
      getItem: (k) =>
        k === STATION_KEYS.theme
          ? storedValue
          : k === STATION_KEYS.uiFontSize
            ? uiFontSize
            : k === STATION_KEYS.uiFontFamily
              ? (fonts.ui ?? null)
              : k === STATION_KEYS.monoFontFamily
                ? (fonts.mono ?? null)
                : null,
    },
  };
  vm.runInNewContext(match[1], sandbox);
  return root;
}

test("theme prefs: index.html 首屏防闪脚本按 localStorage 与系统深浅色设置 data-theme", () => {
  assert.equal(runIndexInitScript("dark", false).dataset.theme, "dark");
  assert.equal(runIndexInitScript("auto", true).dataset.theme, "dark");
  assert.equal(runIndexInitScript("auto", false).dataset.theme, "light");
  assert.equal(runIndexInitScript("light", true).dataset.theme, "light");
  const autoDark = runIndexInitScript("auto", true);
  assert.equal(autoDark.style.colorScheme, "dark");
  assert.deepEqual(autoDark.classList.toggles, [["dark", true]]);

  const sepia = runIndexInitScript("sepia", true);
  assert.equal(sepia.dataset.theme, "sepia");
  assert.equal(sepia.dataset.scheme, "light");
  assert.equal(sepia.style.colorScheme, "light");
  assert.equal(sepia.style.background, "#f3ede0");
  assert.deepEqual(sepia.classList.toggles, [["dark", false]]);

  const dim = runIndexInitScript("dim", false);
  assert.equal(dim.dataset.theme, "dim");
  assert.equal(dim.dataset.scheme, "dark");
  assert.equal(dim.style.colorScheme, "dark");
  assert.deepEqual(dim.classList.toggles, [["dark", true]]);

  // 非法存储值回退到系统深浅色
  assert.equal(runIndexInitScript("purple", false).dataset.theme, "light");
  assert.equal(runIndexInitScript("purple", true).dataset.theme, "dark");
});

test("font prefs: 界面字号与终端字号裁剪及缩放系数", () => {
  assert.equal(clampUiFontSize(10), UI_FONT_SIZE_MIN);
  assert.equal(clampUiFontSize(25), UI_FONT_SIZE_MAX);
  assert.equal(clampUiFontSize(NaN), UI_FONT_SIZE_DEFAULT);
  assert.equal(clampUiFontSize(15.6), 16);
  assert.equal(uiFontScale(UI_FONT_SIZE_DEFAULT), 1);
  assert.equal(uiFontScale(18), 18 / 14);
  assert.equal(uiFontScale(99), UI_FONT_SIZE_MAX / UI_FONT_SIZE_DEFAULT);

  assert.equal(clampTerminalFontSize(5), TERMINAL_FONT_SIZE_MIN);
  assert.equal(clampTerminalFontSize(30), TERMINAL_FONT_SIZE_MAX);
  assert.equal(clampTerminalFontSize(NaN), TERMINAL_FONT_SIZE_DEFAULT);
  assert.equal(clampTerminalFontSize(14.4), 14);
});

test("font prefs: index.html 首屏脚本按 localStorage 初始化 --ui-scale", () => {
  assert.equal(runIndexInitScript("dark", false).style.props["--ui-scale"], "1");
  assert.equal(runIndexInitScript("dark", false, "18").style.props["--ui-scale"], String(18 / 14));
  assert.equal(runIndexInitScript("dark", false, "16").style.props["--ui-scale"], String(16 / 14));
  assert.equal(runIndexInitScript("dark", false, "12").style.props["--ui-scale"], String(12 / 14));
  // 越界与非法值按同一规则裁剪
  assert.equal(runIndexInitScript("dark", false, "99").style.props["--ui-scale"], String(18 / 14));
  assert.equal(runIndexInitScript("dark", false, "not-a-number").style.props["--ui-scale"], "1");
  assert.equal(runIndexInitScript("dark", false, "16.4").style.props["--ui-scale"], String(16 / 14));
});

test("font prefs: sanitizeFontFamily 规范化自定义字体列表", () => {
  assert.equal(sanitizeFontFamily(""), "");
  assert.equal(sanitizeFontFamily(null), "");
  assert.equal(sanitizeFontFamily("  JetBrains Mono , Fira Code "), "JetBrains Mono, Fira Code");
  assert.equal(sanitizeFontFamily("PingFang SC，Microsoft YaHei"), "PingFang SC, Microsoft YaHei");
  assert.equal(sanitizeFontFamily("A;;B{ }<x>"), "A B x");
  assert.equal(sanitizeFontFamily("A,,B,"), "A, B");
  assert.ok(sanitizeFontFamily("x".repeat(500)).length <= FONT_FAMILY_MAX_LENGTH);
});

test("font prefs: index.html 首屏脚本初始化 --font-sans / --font-mono", () => {
  const props = runIndexInitScript("dark", false, null, {
    ui: "PingFang SC, Microsoft YaHei",
    mono: "JetBrains Mono",
  }).style.props;
  assert.equal(props["--font-sans"], "PingFang SC, Microsoft YaHei");
  assert.equal(props["--font-mono"], "JetBrains Mono");

  const empty = runIndexInitScript("dark", false, null, {}).style.props;
  assert.equal(empty["--font-sans"], undefined);
  assert.equal(empty["--font-mono"], undefined);

  const cleaned = runIndexInitScript("dark", false, null, { ui: "A; B{}<>/! C", mono: "  " }).style.props;
  assert.equal(cleaned["--font-sans"], "A B C");
  assert.equal(cleaned["--font-mono"], undefined);
});

test("font prefs: styles.css 的固定字号声明全部通过 --ui-scale 缩放", () => {
  const css = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "");
  assert.match(css, /--ui-scale:\s*1;/);
  // 自定义属性 --chat-font-size 有独立的正文字号设置，不在此列
  const bareSizes = [];
  for (const m of css.matchAll(/(?<![\w-])font-size\s*:\s*([^;{}]+);/g)) {
    const value = m[1].trim();
    if (/^\d+(\.\d+)?px\b/.test(value)) bareSizes.push(value);
  }
  assert.deepEqual(bareSizes, [], `存在未随界面字号缩放的 font-size: ${bareSizes.join(", ")}`);
  const bareShorthands = [];
  for (const m of css.matchAll(/(?<![\w-])font\s*:\s*([^;{}]+);/g)) {
    const value = m[1].trim();
    if (/\d+(\.\d+)?px\b/.test(value) && !value.includes("var(--ui-scale)")) {
      bareShorthands.push(value);
    }
  }
  assert.deepEqual(bareShorthands, [], `存在未随界面字号缩放的 font 简写: ${bareShorthands.join(", ")}`);
});

function parseVars(css, selector) {
  const idx = css.indexOf(selector);
  assert.ok(idx >= 0, `找不到选择器 ${selector}`);
  const start = css.indexOf("{", idx);
  const end = css.indexOf("}", start);
  const block = css.slice(start + 1, end);
  const vars = {};
  for (const m of block.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) vars[m[1]] = m[2].trim();
  return vars;
}

function luminance(hex) {
  const c = hex.replace("#", "");
  const full = c.length === 3 ? c.split("").map((x) => x + x).join("") : c;
  const rgb = [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
}

function contrast(a, b) {
  const la = luminance(a), lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

test("theme contrast: 所有内置主题的文本和状态色在 bg/panel 上满足 WCAG AA 4.5:1", () => {
  const css = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");
  for (const selector of [
    ":root {",
    '[data-theme="dark"] {',
    '[data-theme="paper"] {',
    '[data-theme="sepia"] {',
    '[data-theme="sage"] {',
    '[data-theme="mist"] {',
    '[data-theme="dim"] {',
  ]) {
    const vars = parseVars(css, selector);
    for (const surface of ["--bg", "--panel"]) {
      for (const name of ["--text", "--muted", "--faint", "--blue", "--green", "--amber", "--red"]) {
        const ratio = contrast(vars[name], vars[surface]);
        assert.ok(ratio >= 4.5, `${selector} ${name} (${vars[name]}) on ${surface} (${vars[surface]}) 对比度 ${ratio.toFixed(2)} < 4.5`);
      }
    }
  }
});
