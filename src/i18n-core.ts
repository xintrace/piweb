/**
 * i18n 纯核心：语言类型、语言标签归一化、字典查表与翻译。
 * 不依赖 React / DOM，便于在 Node 测试中直接导入（因此相对导入带 .ts 扩展名）。
 */
import { EN } from "./i18n-en.ts";
import { JA } from "./i18n-ja.ts";
import { RU } from "./i18n-ru.ts";
import { TW } from "./i18n-zh-tw.ts";

/** 界面语言（简体中文为词条键语言，其余语言查对应字典） */
export type Lang = "zh" | "zh-TW" | "en" | "ja" | "ru";

export type LangPreference = "system" | Lang;

/** 支持的语言列表（设置页下拉的顺序） */
export const LANGS: readonly Lang[] = ["zh", "zh-TW", "en", "ja", "ru"];

export function isLang(value: unknown): value is Lang {
  return typeof value === "string" && (LANGS as readonly string[]).includes(value);
}

export function isLangPreference(value: unknown): value is LangPreference {
  return value === "system" || isLang(value);
}

/**
 * 把浏览器语言标签（zh-CN / zh-Hant-TW / ja-JP / ru-RU …）归一化为界面语言。
 * 无法识别的语言回退到简体中文（保持原有默认行为）。
 */
export function langFromTag(tag: string | undefined | null): Lang {
  const s = String(tag ?? "")
    .trim()
    .toLowerCase()
    .replace(/_/g, "-");
  if (!s) return "zh";
  if (s.startsWith("zh")) {
    // 繁体：zh-TW / zh-HK / zh-MO，或显式 Hant（zh-Hant、zh-Hant-TW）
    if (/(^zh-(tw|hk|mo))|hant/.test(s)) return "zh-TW";
    return "zh";
  }
  if (s.startsWith("ja")) return "ja";
  if (s.startsWith("ru")) return "ru";
  if (s.startsWith("en")) return "en";
  return "zh";
}

/** <html lang> 属性值 */
export function htmlLang(lang: Lang): string {
  switch (lang) {
    case "zh":
      return "zh-CN";
    case "zh-TW":
      return "zh-TW";
    case "en":
      return "en";
    case "ja":
      return "ja";
    case "ru":
      return "ru";
  }
}

/** Intl.DateTimeFormat / toLocaleTimeString 使用的区域码 */
export function localeTag(lang: Lang): string {
  switch (lang) {
    case "zh":
      return "zh-CN";
    case "zh-TW":
      return "zh-TW";
    case "en":
      return "en-US";
    case "ja":
      return "ja-JP";
    case "ru":
      return "ru-RU";
  }
}

const DICTS: Record<Exclude<Lang, "zh">, Record<string, string>> = {
  "zh-TW": TW,
  en: EN,
  ja: JA,
  ru: RU,
};

/** 翻译：以中文原文为 key，按语言查字典；支持 {name} 占位符 */
export function translate(lang: Lang, zh: string, vars?: Record<string, string | number | null | undefined>): string {
  let out = zh;
  if (lang !== "zh") {
    const hit = DICTS[lang]?.[zh];
    if (hit !== undefined) out = hit;
  }
  if (vars) {
    for (const [k, v] of Object.entries(vars)) {
      out = out.replaceAll(`{${k}}`, String(v));
    }
  }
  return out;
}

/** 服务端错误动态文案：正则捕获组与中文模板占位符的对应关系 */
const SERVER_ERROR_RULES: { re: RegExp; key: string; names: string[] }[] = [
  { re: /^JSON 解析失败：(.*)$/s, key: "JSON 解析失败：{error}", names: ["error"] },
  {
    re: /^项目级配置不能包含 (.*)（该设置只能写入用户级 settings.json）$/s,
    key: "项目级配置不能包含 {item}（该设置只能写入用户级 settings.json）",
    names: ["item"],
  },
  { re: /^备份文件无法解析：(.*)$/s, key: "备份文件无法解析：{error}", names: ["error"] },
  { re: /^备份内容无法写入当前作用域：(.*)$/s, key: "备份内容无法写入当前作用域：{error}", names: ["error"] },
  { re: /^本地路径不存在：(.*)$/s, key: "本地路径不存在：{path}", names: ["path"] },
  { re: /^仓库中不存在路径：(.*)$/s, key: "仓库中不存在路径：{path}", names: ["path"] },
  { re: /^技能名「(.*)」与 (.*) 重复$/s, key: "技能名「{name}」与 {other} 重复", names: ["name", "other"] },
  { re: /^技能「(.*)」不可安装：(.*)$/s, key: "技能「{name}」不可安装：{error}", names: ["name", "error"] },
  { re: /^未找到所选技能：(.*)$/s, key: "未找到所选技能：{list}", names: ["list"] },
  {
    re: /^技能已存在：(.*)。勾选「覆盖已存在的同名技能」后再安装。$/s,
    key: "技能已存在：{list}。勾选「覆盖已存在的同名技能」后再安装。",
    names: ["list"],
  },
  { re: /^技能「(.*)」已存在$/s, key: "技能「{name}」已存在", names: ["name"] },
  { re: /^技能名「(.*)」重复$/s, key: "技能名「{name}」重复", names: ["name"] },
  {
    re: /^未找到 pi 可执行文件「(.*?)」。请先安装 pi CLI，并确保 pi 在 PATH 中，或通过环境变量 PIWEB_PI_BIN 指定 pi 的路径。$/s,
    key: "未找到 pi 可执行文件「{path}」。请先安装 pi CLI，并确保 pi 在 PATH 中，或通过环境变量 PIWEB_PI_BIN 指定 pi 的路径。",
    names: ["path"],
  },
  {
    re: /^pi 可执行文件「(.*?)」没有执行权限。请检查文件权限，或通过环境变量 PIWEB_PI_BIN 指定正确的路径。$/s,
    key: "pi 可执行文件「{path}」没有执行权限。请检查文件权限，或通过环境变量 PIWEB_PI_BIN 指定正确的路径。",
    names: ["path"],
  },
  { re: /^pi 执行超时（(.*?)）。$/s, key: "pi 执行超时（{ms}）。", names: ["ms"] },
  { re: /^pi 运行失败（(.*?)，退出码 (.*?)）：(.*)$/s, key: "pi 运行失败（{name}，退出码 {code}）：{error}", names: ["name", "code", "error"] },
  { re: /^无法启动 pi（(.*?)）：(.*)$/s, key: "无法启动 pi（{error}）：{msg}", names: ["error", "msg"] },
  { re: /^git 执行失败：(.*)$/s, key: "git 执行失败：{error}", names: ["error"] },
];

/** 把服务端返回的中文错误文案翻译为目标语言（精确命中或按动态模板替换） */
export function translateServerErrorFor(lang: Lang, msg: string): string {
  if (lang === "zh") return msg;
  const exact = DICTS[lang]?.[msg];
  if (exact !== undefined) return exact;
  for (const rule of SERVER_ERROR_RULES) {
    const match = rule.re.exec(msg);
    if (!match) continue;
    const vars: Record<string, string> = {};
    rule.names.forEach((name, i) => {
      vars[name] = match[i + 1];
    });
    return translate(lang, rule.key, vars);
  }
  return msg;
}
