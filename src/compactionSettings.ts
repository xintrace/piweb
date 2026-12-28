import { fetchConfigSettings } from "./api";

/** pi 默认压缩配置（与 pi 的 DEFAULT_COMPACTION_SETTINGS 保持一致） */
export const DEFAULT_COMPACTION_SETTINGS: CompactionSettings = {
  enabled: true,
  reserveTokens: 16384,
  keepRecentTokens: 20000,
};

export interface CompactionSettings {
  enabled: boolean;
  reserveTokens: number;
  keepRecentTokens: number;
}

const CACHE_TTL_MS = 15000;
const cache = new Map<string, { at: number; value: CompactionSettings }>();

function isRecord(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === "object" && !Array.isArray(v);
}

function readNumber(v: unknown, fallback: number): number {
  return typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : fallback;
}

/**
 * 读取 pi 的 compaction 配置（user 设置 + project 设置，project 覆盖 user）。
 * 读取失败时回退到 pi 默认值（reserveTokens 16384 / keepRecentTokens 20000）。
 */
export async function loadCompactionSettings(cwd: string | null): Promise<CompactionSettings> {
  const defaults: CompactionSettings = { ...DEFAULT_COMPACTION_SETTINGS };
  if (!cwd) return defaults;
  const hit = cache.get(cwd);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.value;
  try {
    const res = await fetchConfigSettings(cwd);
    const userSettings = isRecord(res.user?.settings) ? res.user.settings : {};
    const projectSettings = isRecord(res.project?.settings) ? res.project.settings : {};
    const userCompaction = isRecord(userSettings.compaction) ? userSettings.compaction : {};
    const projectCompaction = isRecord(projectSettings.compaction) ? projectSettings.compaction : {};
    const merged: Record<string, unknown> = { ...userCompaction, ...projectCompaction };
    const value: CompactionSettings = {
      enabled: typeof merged.enabled === "boolean" ? merged.enabled : defaults.enabled,
      reserveTokens: readNumber(merged.reserveTokens, defaults.reserveTokens),
      keepRecentTokens: readNumber(merged.keepRecentTokens, defaults.keepRecentTokens),
    };
    cache.set(cwd, { at: Date.now(), value });
    return value;
  } catch {
    return defaults;
  }
}

/** pi 触发自动压缩的位置：可用上下文低于 reserveTokens 时压缩，即已用达到 window - reserveTokens */
export function usableContextTokens(
  contextWindow: number | null | undefined,
  reserveTokens: number,
): number | null {
  if (!contextWindow || contextWindow <= 0) return null;
  return Math.max(0, contextWindow - reserveTokens);
}

/** 按 pi 的压缩阈值判断占用状态：达到阈值将触发自动压缩（danger），接近阈值（剩余可用 < 10%）为 warn */
export function contextLevelOf(
  tokens: number | null | undefined,
  contextWindow: number | null | undefined,
  reserveTokens: number,
): "ok" | "warn" | "danger" {
  if (tokens == null || !contextWindow || contextWindow <= 0) return "ok";
  const usable = Math.max(1, contextWindow - reserveTokens);
  if (tokens >= usable) return "danger";
  if (tokens >= usable * 0.9) return "warn";
  return "ok";
}
