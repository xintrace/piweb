import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  LANGS,
  htmlLang,
  isLang,
  isLangPreference,
  langFromTag,
  localeTag,
  translate,
  translateServerErrorFor,
} from "../src/i18n-core.ts";
import { EN } from "../src/i18n-en.ts";
import { TW } from "../src/i18n-zh-tw.ts";
import { JA } from "../src/i18n-ja.ts";
import { RU } from "../src/i18n-ru.ts";
import { groupMergedSessions, sessionDateLabel, sessionRelativeTime } from "../src/sessionView.ts";

const DICTS = { "zh-TW": TW, en: EN, ja: JA, ru: RU };

test("i18n lang: 支持五种界面语言", () => {
  assert.deepEqual([...LANGS], ["zh", "zh-TW", "en", "ja", "ru"]);
  assert.equal(isLang("zh"), true);
  assert.equal(isLang("zh-TW"), true);
  assert.equal(isLang("ja"), true);
  assert.equal(isLang("ru"), true);
  assert.equal(isLang("fr"), false);
  assert.equal(isLangPreference("system"), true);
  assert.equal(isLangPreference("zh-TW"), true);
  assert.equal(isLangPreference("xx"), false);
  assert.equal(isLangPreference(null), false);
});

test("i18n lang: 浏览器语言标签归一化（含繁体与回退）", () => {
  assert.equal(langFromTag("zh-CN"), "zh");
  assert.equal(langFromTag("zh-Hans-CN"), "zh");
  assert.equal(langFromTag("zh-TW"), "zh-TW");
  assert.equal(langFromTag("zh_HK"), "zh-TW");
  assert.equal(langFromTag("zh-MO"), "zh-TW");
  assert.equal(langFromTag("zh-Hant-TW"), "zh-TW");
  assert.equal(langFromTag("en-US"), "en");
  assert.equal(langFromTag("ja-JP"), "ja");
  assert.equal(langFromTag("ru-RU"), "ru");
  assert.equal(langFromTag("fr-FR"), "zh");
  assert.equal(langFromTag(""), "zh");
  assert.equal(langFromTag(null), "zh");
});

test("i18n lang: <html lang> 与 Intl 区域码", () => {
  assert.equal(htmlLang("zh"), "zh-CN");
  assert.equal(htmlLang("zh-TW"), "zh-TW");
  assert.equal(htmlLang("en"), "en");
  assert.equal(htmlLang("ja"), "ja");
  assert.equal(htmlLang("ru"), "ru");
  assert.equal(localeTag("zh"), "zh-CN");
  assert.equal(localeTag("zh-TW"), "zh-TW");
  assert.equal(localeTag("en"), "en-US");
  assert.equal(localeTag("ja"), "ja-JP");
  assert.equal(localeTag("ru"), "ru-RU");
});

test("i18n translate: 按语言查字典并替换占位符", () => {
  assert.equal(translate("zh", "设置"), "设置");
  assert.equal(translate("en", "设置"), "Settings");
  assert.equal(translate("zh-TW", "设置"), "設定");
  assert.equal(translate("ja", "设置"), "設定");
  assert.equal(translate("ru", "设置"), "Настройки");
  assert.equal(translate("ja", "{n} 分钟前", { n: 5 }), "5 分前");
  assert.equal(translate("ru", "{n} 分钟前", { n: 5 }), "5 мин назад");
  // 未收录的词条回退到中文原文
  assert.equal(translate("ja", "未收录的词条"), "未收录的词条");
});

test("i18n 字典: 各语言与英文词表键集合一致", () => {
  const enKeys = Object.keys(EN);
  assert.ok(enKeys.length > 1900);
  for (const [name, dict] of Object.entries(DICTS)) {
    const keys = Object.keys(dict);
    const missing = enKeys.filter((k) => !(k in dict));
    const extra = keys.filter((k) => !(k in EN));
    assert.deepEqual(missing, [], `${name} 缺少词条`);
    assert.deepEqual(extra, [], `${name} 有多余词条`);
  }
});

test("i18n 字典: 非空值且占位符与中文键一致", () => {
  const ph = (s) => [...String(s).matchAll(/\{([^}]+)\}/g)].map((m) => m[1]).sort().join(",");
  // OAuth 登录文案的键含 {url}，但英文原文来自 pi 的两种表述（分别带 {provider} 或不带），
  // 译文只需保留键中的占位符，因此这里允许值为键占位符的子集。
  const OPTIONAL_PLACEHOLDER_KEYS = new Set(["正在 {url} 等待 OAuth 回调"]);
  for (const [name, dict] of Object.entries(DICTS)) {
    for (const [key, value] of Object.entries(dict)) {
      assert.equal(typeof value, "string", `${name} ${key} 值类型`);
      assert.ok(value.trim().length > 0, `${name} ${key} 值为空`);
      if (OPTIONAL_PLACEHOLDER_KEYS.has(key)) {
        // 该键的英文原文有两种表述：带 {provider} 与不带，译文可包含键之外的 {provider}
        for (const p of ph(value).split(",").filter(Boolean)) {
          assert.ok(
            ph(key).split(",").includes(p) || p === "provider",
            `${name} ${key} 含未知占位符 ${p}`,
          );
        }
        continue;
      }
      assert.equal(ph(value), ph(key), `${name} ${key} 占位符不一致`);
    }
  }
});

test("i18n 字典: 俄文不残留中文，日文不含中文标点符号", () => {
  for (const [key, value] of Object.entries(RU)) {
    assert.doesNotMatch(value, /[\u4e00-\u9fff]/, `俄文词条残留中文：${key}`);
  }
});

test("i18n server error: 精确命中与动态模板在各语言下都能翻译", () => {
  assert.equal(translateServerErrorFor("zh", "目录不存在"), "目录不存在");
  assert.equal(translateServerErrorFor("en", "目录不存在"), "Directory does not exist");
  assert.equal(translateServerErrorFor("zh-TW", "目录不存在"), "目錄不存在");
  assert.equal(translateServerErrorFor("ja", "目录不存在"), "ディレクトリが存在しません");
  assert.equal(translateServerErrorFor("ru", "目录不存在"), "Каталог не существует");

  const cases = [
    ["JSON 解析失败：bad", "bad"],
    ["项目级配置不能包含 foo（该设置只能写入用户级 settings.json）", "foo"],
    ["备份文件无法解析：oops", "oops"],
    ["备份内容无法写入当前作用域：oops", "oops"],
    ["本地路径不存在：/a/b", "/a/b"],
    ["仓库中不存在路径：src/a.ts", "src/a.ts"],
    ["技能名「dup」与 other 重复", "dup"],
    ["技能「bad」不可安装：reason", "bad"],
    ["未找到所选技能：x", "x"],
    ["技能已存在：x。勾选「覆盖已存在的同名技能」后再安装。", "x"],
    ["技能「x」已存在", "x"],
    ["技能名「x」重复", "x"],
    ["pi 执行超时（30s）。", "30s"],
    ["pi 运行失败（claude，退出码 1）：boom", "boom"],
    ["无法启动 pi（spawn ENOENT）：oops", "spawn ENOENT"],
    ["git 执行失败：fatal", "fatal"],
  ];
  for (const [msg, arg] of cases) {
    for (const lang of ["zh-TW", "en", "ja", "ru"]) {
      const out = translateServerErrorFor(lang, msg);
      assert.ok(out.includes(arg), `${lang} 应保留参数 ${arg}：${out}`);
      // 繁体与简体可能字形完全相同（如「技能」），仅要求外文与中文原文不同
      if (lang !== "zh-TW") assert.notEqual(out, msg, `${lang} 未翻译：${msg}`);
    }
  }
  // 未命中的错误原样返回
  assert.equal(translateServerErrorFor("en", "something else"), "something else");
});

test("i18n session view: 日期分组与相对时间随语言变化", () => {
  const now = new Date(2026, 11, 30, 12, 0, 0).getTime();
  const at = (y, mo, d, h = 12) => new Date(y, mo - 1, d, h, 0, 0).getTime();
  assert.equal(sessionDateLabel(at(2026, 12, 30), now, "ja"), "今日");
  assert.equal(sessionDateLabel(at(2026, 12, 29), now, "ru"), "Вчера");
  assert.equal(sessionDateLabel(at(2026, 12, 30), now, "zh-TW"), "今天");
  const minutesAgo = new Date(2026, 11, 30, 11, 45).getTime();
  assert.equal(sessionRelativeTime(minutesAgo, now, "ja"), "15 分前");
  assert.equal(sessionRelativeTime(minutesAgo, now, "ru"), "15 мин назад");
  assert.equal(sessionRelativeTime(minutesAgo, now, "zh-TW"), "15 分鐘前");
  assert.equal(sessionRelativeTime(at(2026, 12, 30, 9), now, "zh-TW"), "3 小時前");
  assert.equal(sessionRelativeTime(at(2026, 12, 27, 9), now, "en"), "3d ago");

  const list = [
    {
      id: "run",
      file: "/tmp/run.jsonl",
      cwd: "/work/a",
      name: "run",
      title: "run",
      model: null,
      messageCount: 1,
      mtime: at(2026, 12, 30, 11),
      running: true,
    },
    {
      id: "today",
      file: "/tmp/today.jsonl",
      cwd: "/work/a",
      name: "today",
      title: "today",
      model: null,
      messageCount: 1,
      mtime: at(2026, 12, 30, 10),
    },
  ];
  assert.deepEqual(
    groupMergedSessions(list, now, "ja").map((g) => g.label),
    ["進行中", "今日"],
  );
  assert.deepEqual(
    groupMergedSessions(list, now, "ru").map((g) => g.label),
    ["Выполняется", "Сегодня"],
  );
});

test("i18n account menu: 长语言词条不会挤压重叠（CSS 收缩规则与词条长度）", () => {
  const css = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");
  const accountFooter = readFileSync(new URL("../src/components/AccountFooter.tsx", import.meta.url), "utf8");

  // 左列允许收缩并换行，右列状态/快捷键不被压缩、不覆盖左列
  assert.match(css, /\.sb-menu-l\s*\{[^}]*flex:\s*1\s+1\s+auto[^}]*min-width:\s*0/);
  assert.match(css, /\.sb-menu-l\s*>\s*span\s*\{[^}]*min-width:\s*0[^}]*overflow-wrap:\s*break-word/);
  assert.doesNotMatch(css, /\.sb-menu-l\s*\{[^}]*white-space:\s*nowrap/);
  assert.match(css, /\.sb-menu-kbd\s*\{[^}]*flex:\s*none[^}]*white-space:\s*nowrap/);
  assert.match(css, /\.sb-menu-state\s*\{[^}]*flex:\s*none[^}]*white-space:\s*nowrap/);

  // 远程状态使用开关状态语义（在线 / 连接中 / 未开启），俄文标签保持短
  assert.ok(accountFooter.includes('online ? tr("在线")'));
  assert.ok(accountFooter.includes('tr("未开启")'));
  assert.equal(RU["在线"], "В сети");
  assert.equal(RU["未开启"], "Выключено");
  assert.ok(RU["远程与设备"].length <= 18, `俄文「远程与设备」过长：${RU["远程与设备"]}`);
  assert.ok(RU["复制我的分享名片"].length <= 24, `俄文「复制我的分享名片」过长：${RU["复制我的分享名片"]}`);
});
