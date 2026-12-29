/** 会话路由：把当前会话同步到 URL 路径 `/session/<id>`，刷新/分享链接可回到同一会话。 */

export interface SessionRoute {
  /** 会话 id（已解码） */
  id: string;
  /** 历史分支 leafId（可选） */
  leaf: string | null;
}

/** 从 pathname 解析 `/session/<id>`；不是会话路径时返回 null */
export function parseSessionPath(pathname: string): SessionRoute | null {
  const match = pathname.match(/^\/session\/([^/]+)\/?$/);
  if (!match) return null;
  try {
    const id = decodeURIComponent(match[1]!);
    return id ? { id, leaf: null } : null;
  } catch {
    return null;
  }
}

/** 解析当前地址的会话路由（含 `?leaf=` 分支参数） */
export function readSessionRoute(search?: string, pathname?: string): SessionRoute | null {
  const p = pathname ?? window.location.pathname;
  const s = search ?? window.location.search;
  const route = parseSessionPath(p);
  if (!route) return null;
  const leaf = new URLSearchParams(s).get("leaf");
  return { id: route.id, leaf: leaf || null };
}

/** 会话路由对应的相对 URL（含可选的 leaf 查询参数） */
export function sessionPathFor(id: string, leaf?: string | null): string {
  const base = `/session/${encodeURIComponent(id)}`;
  return leaf ? `${base}?leaf=${encodeURIComponent(leaf)}` : base;
}

export interface SessionRouteUpdateInput {
  pathname: string;
  search: string;
  /** 当前激活会话 id（草稿 id 视为未落盘） */
  activeId: string | null;
  /** 正在查看的历史分支 leafId（可选） */
  leaf: string | null;
  /** 地址栏当前记录的正式会话 id（用于区分 push 与 replace） */
  prevUrlSessionId: string | null;
  /** 会话 id 别名解析（草稿落盘换 id 时用于原地替换历史项） */
  resolveId?: (id: string) => string;
  isDraft: (id: string) => boolean;
}

export interface SessionRouteUpdate {
  method: "push" | "replace" | "none";
  url: string;
  nextUrlSessionId: string | null;
}

function isNonSessionPage(pathname: string): boolean {
  return (
    pathname.startsWith("/watch/") ||
    pathname.startsWith("/_piweb/invite/") ||
    /^\/settings(?:\/|$)/.test(pathname)
  );
}

/**
 * 计算地址栏同步策略：
 * - 草稿未落盘：不改地址栏（保留原会话 URL，刷新后仍回到原会话）；
 * - 正式会话 A → 正式会话 B：pushState（浏览器前进/后退可切换会话）；
 * - 初次默认选中、查看分支、草稿落盘换 id：replaceState（原地修正 URL）。
 */
export function computeSessionRouteUpdate(input: SessionRouteUpdateInput): SessionRouteUpdate {
  const { pathname, search, activeId, leaf, prevUrlSessionId, isDraft } = input;
  const resolveId = input.resolveId ?? ((id: string) => id);
  const currentUrl = `${pathname}${search}`;
  const noop = (nextUrlSessionId: string | null): SessionRouteUpdate => ({ method: "none", url: currentUrl, nextUrlSessionId });

  if (isNonSessionPage(pathname)) return noop(prevUrlSessionId);
  if (activeId && isDraft(activeId)) return noop(prevUrlSessionId);

  const targetId = activeId ? resolveId(activeId) : null;
  const prevResolved = prevUrlSessionId ? resolveId(prevUrlSessionId) : null;

  // 地址栏里的旧 id 已有正式映射且当前正停留在它上面：原地替换，不新增历史项
  if (prevUrlSessionId && prevResolved !== prevUrlSessionId && targetId === prevResolved) {
    const url = sessionPathFor(prevResolved!);
    return url === currentUrl ? noop(prevResolved) : { method: "replace", url, nextUrlSessionId: prevResolved };
  }

  const targetUrl = targetId ? sessionPathFor(targetId, leaf) : "/";
  if (targetUrl === currentUrl) return noop(targetId);

  const shouldPush = targetId !== null && prevUrlSessionId !== null && prevUrlSessionId !== targetId;
  return { method: shouldPush ? "push" : "replace", url: targetUrl, nextUrlSessionId: targetId };
}
