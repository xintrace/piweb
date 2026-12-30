import type { SessionSummary } from "./types";

/** 会话是否进行中（运行中或等待用户确认/输入） */
export function isSessionInProgress(s: SessionSummary): boolean {
  return Boolean(s.running || s.needsInput);
}

/**
 * 合并视图排序（不区分项目）：
 * 进行中的会话全部排在最前，组内保持输入顺序（运行中的会话 mtime 会随流式输出
 * 持续变化，按 mtime 重排会导致列表上下跳动）；其余按最近更新时间（mtime）降序。
 */
export function sortMergedSessions(list: SessionSummary[]): SessionSummary[] {
  const inputOrder = new Map<SessionSummary, number>();
  list.forEach((s, i) => {
    inputOrder.set(s, i);
  });
  return [...list].sort((a, b) => {
    const pa = isSessionInProgress(a) ? 1 : 0;
    const pb = isSessionInProgress(b) ? 1 : 0;
    if (pa !== pb) return pb - pa;
    if (pa === 1) return (inputOrder.get(a) ?? 0) - (inputOrder.get(b) ?? 0);
    return b.mtime - a.mtime;
  });
}

export type SessionDateLang = "zh" | "en";

export interface MergedSessionGroup {
  /** 分组标识：in-progress 或本地日期 y-m-d */
  key: string;
  label: string;
  sessions: SessionSummary[];
}

/** 把时间戳折算为本地自然日序号，避免夏令时导致的天数误差 */
function dayNumber(t: number): number {
  const d = new Date(t);
  return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86_400_000;
}

/** 日期分组标题：今天 / 昨天 / 星期几（最近一周）/ 月日（更早，跨年带年份） */
export function sessionDateLabel(mtime: number, now: number, lang: SessionDateLang): string {
  const diff = dayNumber(now) - dayNumber(mtime);
  if (diff === 0) return lang === "en" ? "Today" : "今天";
  if (diff === 1) return lang === "en" ? "Yesterday" : "昨天";
  const locale = lang === "en" ? "en-US" : "zh-CN";
  const d = new Date(mtime);
  if (diff > 1 && diff < 7) {
    return new Intl.DateTimeFormat(locale, { weekday: "long" }).format(d);
  }
  const sameYear = d.getFullYear() === new Date(now).getFullYear();
  return new Intl.DateTimeFormat(
    locale,
    sameYear
      ? { month: "long", day: "numeric" }
      : { year: "numeric", month: "long", day: "numeric" },
  ).format(d);
}

/**
 * 会话行的相对时间短标签：刚刚 / N 分钟前 / N 小时前 / 昨天 / N 天前 / 月日。
 * 用于侧边栏会话标题下的第二行元信息（比日期分组标题更精确到“最近活跃”）。
 */
export function sessionRelativeTime(mtime: number, now: number, lang: SessionDateLang): string {
  const min = Math.floor((now - mtime) / 60_000);
  if (min < 1) return lang === "en" ? "just now" : "刚刚";
  if (min < 60) return lang === "en" ? `${min}m ago` : `${min} 分钟前`;
  const dayDiff = dayNumber(now) - dayNumber(mtime);
  if (dayDiff === 0) {
    const hours = Math.floor(min / 60);
    return lang === "en" ? `${hours}h ago` : `${hours} 小时前`;
  }
  if (dayDiff === 1) return lang === "en" ? "Yesterday" : "昨天";
  if (dayDiff < 7) return lang === "en" ? `${dayDiff}d ago` : `${dayDiff} 天前`;
  const d = new Date(mtime);
  const sameYear = d.getFullYear() === new Date(now).getFullYear();
  const locale = lang === "en" ? "en-US" : "zh-CN";
  return new Intl.DateTimeFormat(
    locale,
    sameYear ? { month: "numeric", day: "numeric" } : { year: "numeric", month: "numeric", day: "numeric" },
  ).format(d);
}

/**
 * 合并视图分组：进行中的会话单独置顶为一组，其余按本地自然日分组，
 * 日期分组按最近时间降序，组内会话按时间降序。
 */
export function groupMergedSessions(
  list: SessionSummary[],
  now: number,
  lang: SessionDateLang,
): MergedSessionGroup[] {
  const sorted = sortMergedSessions(list);
  const groups: MergedSessionGroup[] = [];
  const inProgress = sorted.filter(isSessionInProgress);
  if (inProgress.length > 0) {
    groups.push({
      key: "in-progress",
      label: lang === "en" ? "In progress" : "进行中",
      sessions: inProgress,
    });
  }
  const byDay = new Map<string, MergedSessionGroup>();
  for (const s of sorted) {
    if (isSessionInProgress(s)) continue;
    const d = new Date(s.mtime);
    const key = `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
    const existing = byDay.get(key);
    if (existing) existing.sessions.push(s);
    else {
      byDay.set(key, {
        key,
        label: sessionDateLabel(s.mtime, now, lang),
        sessions: [s],
      });
    }
  }
  for (const group of byDay.values()) groups.push(group);
  return groups;
}
