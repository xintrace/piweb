import { useEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { createWatchShareLink, fetchWatchShareLinks, revokeWatchShareLink, rotateOrRebuildWatchLink } from "../api";
import { formatRemainingCompact } from "../appHelpers";
import { copyDeferredToClipboard, copyToClipboard } from "../clipboard";
import { useRemoteSnapshot } from "../hooks/useRemote";
import { useT } from "../i18n";
import type { WatchLinkItem } from "../types";
import { CloseIcon, Share2Icon } from "./Icons";

interface SessionShareMenuProps {
  sessionFile: string;
  /** 当前会话标识：切换会话时自动收起并清空本次生成状态 */
  sessionKey: string;
  /** 已开启远程访问时的公网地址；为空时回退到当前页面地址 */
  remoteOrigin: string | null;
  onNotify: (
    text: string,
    type?: "info" | "warning" | "error",
    action?: { label: string; onClick: () => void },
  ) => void;
  onOpenSettings?: () => void;
}

const TTL_OPTIONS = [
  { hours: 1, label: "1 小时" },
  { hours: 24, label: "24 小时" },
  { hours: 72, label: "3 天" },
  { hours: 168, label: "7 天" },
] as const;

/** 会话右上角轻量分享入口：生成当前会话的只读围观链接并管理已有链接 */
export function SessionShareMenu({
  sessionFile,
  sessionKey,
  remoteOrigin,
  onNotify,
  onOpenSettings,
}: SessionShareMenuProps) {
  const tr = useT();
  const { data: remoteSnapshot } = useRemoteSnapshot();
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<CSSProperties | null>(null);
  const [ttlHours, setTtlHours] = useState(24);
  const [busy, setBusy] = useState(false);
  const [links, setLinks] = useState<WatchLinkItem[]>([]);
  const [created, setCreated] = useState<{ id: string; url: string } | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);

  const joinUrl = (remoteSnapshot?.remote.joinUrl || "").replace(/\/+$/, "");
  const publicOrigin = (remoteOrigin || "").replace(/\/+$/, "");
  // Radius 邀请链接（join URL）免对方 Radius 账号；只有旧版网关没给 joinUrl 时才退回白名单公网链接
  const useInviteLink = Boolean(joinUrl && publicOrigin);
  const shareBase = (publicOrigin || window.location.origin).replace(/\/+$/, "");
  const allowedCount = remoteSnapshot?.sharedUsers.length ?? 0;

  function close(returnFocus = false) {
    setOpen(false);
    if (returnFocus) triggerRef.current?.focus();
  }

  function showPopup() {
    const rect = triggerRef.current?.getBoundingClientRect();
    if (!rect) return;
    const width = Math.min(340, window.innerWidth - 16);
    const left = Math.min(Math.max(8, rect.right - width), Math.max(8, window.innerWidth - width - 8));
    const top = rect.bottom + 4;
    setPos({
      position: "fixed",
      left,
      top,
      width,
      maxHeight: Math.max(160, window.innerHeight - top - 12),
      zIndex: 320,
    });
    setOpen(true);
  }

  useEffect(() => {
    setOpen(false);
    setCreated(null);
    setCopiedId(null);
    setLinks([]);
  }, [sessionKey]);

  // 打开时加载当前会话的已有分享链接，并每 2 秒刷新观众数
  useEffect(() => {
    if (!open) return;
    let alive = true;
    const load = () => {
      void fetchWatchShareLinks()
        .then((r) => {
          if (!alive) return;
          // 旧版后端列表不返回明文 token，保留本页已拿到的 token 避免被轮询覆盖
          setLinks((prev) => {
            const known = new Map(prev.filter((x) => x.token).map((x) => [x.id, x.token]));
            return r.links
              .filter((l) => l.sessionFile === sessionFile)
              .map((l) => (l.token ? l : { ...l, token: known.get(l.id) ?? null }));
          });
        })
        .catch(() => {
          // 轮询失败不打断分享操作，下一次刷新会重试
        });
    };
    load();
    const timer = window.setInterval(load, 2000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [open, sessionFile]);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (triggerRef.current?.contains(target) || popRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        close(true);
      }
    };
    const onResize = () => close();
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey, true);
    window.addEventListener("resize", onResize);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey, true);
      window.removeEventListener("resize", onResize);
    };
  }, [open]);

  async function copyUrl(url: string, key: string) {
    const ok = await copyToClipboard(url);
    if (!ok) return;
    setCopiedId(key);
    window.setTimeout(() => setCopiedId((cur) => (cur === key ? null : cur)), 1600);
  }

  async function handleGenerate() {
    if (busy) return;
    setBusy(true);
    try {
      // 点击手势内同步发起创建并预占剪贴板，否则 await 网络请求后浏览器会拒绝写入剪贴板
      const linkPromise = createWatchShareLink({ sessionFile, ttlSeconds: ttlHours * 3600 });
      const urlPromise = linkPromise.then((link) => {
        const url = useInviteLink ? `${joinUrl}/${link.token}` : `${shareBase}${link.urlPath}`;
        setCreated({ id: link.id, url });
        setLinks((prev) => [
          { id: link.id, sessionFile, createdAt: Date.now(), expiresAt: link.expiresAt, viewers: 0, token: link.token },
          ...prev.filter((item) => item.id !== link.id),
        ]);
        return url;
      });
      const copyPromise = copyDeferredToClipboard(urlPromise);
      const link = await linkPromise;
      const ok = await copyPromise;
      if (ok) setCopiedId(link.id);
      const warn = !useInviteLink && Boolean(publicOrigin) && allowedCount === 0;
      const text = useInviteLink
        ? ok
          ? tr("已生成 Radius 邀请链接并复制，可直接发给朋友")
          : tr("已生成 Radius 邀请链接，请手动复制")
        : warn
          ? ok
            ? tr("已复制公网只读链接；当前白名单为空，其他人打开会被网关拦截")
            : tr("已生成公网只读链接；当前白名单为空，其他人打开会被网关拦截")
          : ok
            ? tr("已生成只读围观链接并复制，可直接发给朋友")
            : tr("已生成只读围观链接，请手动复制");
      onNotify(text, warn ? "warning" : undefined);
    } catch (err) {
      onNotify(
        tr("生成分享链接失败：{error}", { error: err instanceof Error ? err.message : String(err) }),
        "error",
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleCopyItem(item: WatchLinkItem) {
    if (item.token) {
      const url = useInviteLink ? `${joinUrl}/${item.token}` : `${shareBase}/watch/${item.token}`;
      await copyUrl(url, item.id);
      return;
    }
    if (busy) return;
    setBusy(true);
    try {
      // 必须在点击手势内同步发起轮换并预占剪贴板，否则 await 网络请求后浏览器会拒绝写入剪贴板
      const rotatedPromise = rotateOrRebuildWatchLink(item);
      const urlPromise = rotatedPromise.then((rotated) => {
        setLinks((prev) => {
          const updated: WatchLinkItem = {
            ...item,
            id: rotated.id,
            expiresAt: rotated.expiresAt,
            token: rotated.token,
          };
          if (prev.some((x) => x.id === item.id)) {
            return prev.map((x) => (x.id === item.id ? updated : x));
          }
          return [updated, ...prev.filter((x) => x.id !== rotated.id)];
        });
        return useInviteLink ? `${joinUrl}/${rotated.token}` : `${shareBase}${rotated.urlPath}`;
      });
      const copyPromise = copyDeferredToClipboard(urlPromise);
      const rotated = await rotatedPromise;
      const ok = await copyPromise;
      if (ok) setCopiedId(rotated.id);
      const suffix = rotated.legacy ? tr("（旧版后端不支持原地更新，建议重启 piweb 服务）") : "";
      onNotify(
        `${ok ? tr("已更新并复制该链接（条目不变）") : tr("已生成新的只读链接，请手动复制")}${suffix}`,
        ok ? undefined : "warning",
      );
    } catch (err) {
      onNotify(tr("生成分享链接失败：{error}", { error: err instanceof Error ? err.message : String(err) }), "error");
    } finally {
      setBusy(false);
    }
  }

  async function handleRevoke(id: string) {
    if (busy) return;
    setBusy(true);
    try {
      await revokeWatchShareLink(id);
      setLinks((prev) => prev.filter((item) => item.id !== id));
      setCreated((cur) => (cur?.id === id ? null : cur));
      onNotify(tr("已撤销该围观链接，对方页面会立即断开"));
    } catch (err) {
      onNotify(
        tr("撤销失败：{error}", { error: err instanceof Error ? err.message : String(err) }),
        "error",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button
        type="button"
        ref={triggerRef}
        className={`head-share-btn${open ? " active" : ""}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={tr("分享当前会话")}
        title={tr("分享当前会话")}
        onClick={() => (open ? close() : showPopup())}
      >
        <Share2Icon size={14} />
      </button>
      {open &&
        pos &&
        createPortal(
          <div
            ref={popRef}
            className="share-pop"
            role="dialog"
            aria-label={tr("分享当前会话")}
            style={pos}
          >
            <div className="share-pop-head">
              <span className="share-pop-title">
                <Share2Icon size={14} />
                <span>{tr("分享当前会话")}</span>
              </span>
              <button
                type="button"
                className="share-pop-close"
                aria-label={tr("关闭")}
                title={tr("关闭")}
                onClick={() => close(true)}
              >
                <CloseIcon size={12} />
              </button>
            </div>
            <p className="share-pop-desc">
              {tr("生成只读围观链接，对方只能观看，不能发言或操作终端。")}
            </p>
            {useInviteLink ? (
              <p className="share-pop-note">
                {tr("通过 Radius 邀请链接打开：对方可选自己的 Radius 账号，或无需账号继续观看。")}
              </p>
            ) : publicOrigin ? (
              <p className={`share-pop-note${allowedCount === 0 ? " warn" : ""}`}>
                {allowedCount === 0
                  ? tr("当前白名单为空：公网链接除你本人外都会被 Radius 网关拦截，请先在远程设置中添加对方的 Radius ID。")
                  : tr("公网链接需对方登录 Radius 且在允许名单中才能打开。")}
              </p>
            ) : (
              <p className="share-pop-note">
                {tr("当前为本机地址，只有这台电脑上的浏览器能打开。")}
              </p>
            )}
            <div className="share-pop-controls">
              <select
                className="share-pop-select"
                aria-label={tr("有效期")}
                title={tr("有效期")}
                value={ttlHours}
                onChange={(e) => setTtlHours(Number(e.target.value))}
              >
                {TTL_OPTIONS.map((opt) => (
                  <option key={opt.hours} value={opt.hours}>
                    {tr(opt.label)}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="btn primary share-pop-generate"
                disabled={busy}
                onClick={() => void handleGenerate()}
              >
                {busy ? tr("处理中…") : tr("生成并复制链接")}
              </button>
            </div>
            {created && (
              <div className="share-pop-created">
                <code className="share-pop-url" title={created.url}>
                  {created.url}
                </code>
                <button type="button" className="btn" onClick={() => void copyUrl(created.url, created.id)}>
                  {copiedId === created.id ? tr("已复制") : tr("复制链接")}
                </button>
              </div>
            )}
            <div className="share-pop-section">{tr("当前会话的分享链接")}</div>
            {links.length === 0 ? (
              <div className="share-pop-empty">{tr("暂无分享链接")}</div>
            ) : (
              <div className="share-pop-list">
                {links.map((item) => {
                  const url = item.token
                    ? (useInviteLink ? `${joinUrl}/${item.token}` : `${shareBase}/watch/${item.token}`)
                    : null;
                  const remainMs = item.expiresAt - Date.now();
                  return (
                    <div key={item.id} className="share-pop-item">
                      <div className="share-pop-item-main">
                        <div className="share-pop-item-meta">
                          <span className={`share-pop-viewers${item.viewers > 0 ? " on" : ""}`}>
                            {item.viewers > 0 ? `● ${tr("{n} 人正在看", { n: item.viewers })}` : tr("暂无观众")}
                          </span>
                          <span className={`share-pop-ttl${remainMs < 3600_000 ? " soon" : ""}`} title={new Date(item.expiresAt).toLocaleString()}>
                            {tr("剩余 {t}", { t: formatRemainingCompact(remainMs) })}
                          </span>
                        </div>
                        {url ? (
                          <div className="share-pop-item-url-row">
                            <code className="share-pop-url" title={url}>{url}</code>
                          </div>
                        ) : (
                          <span className="share-pop-expiry">{tr("点复制链接在原条目内更新，不新增")}</span>
                        )}
                      </div>
                      <div className="share-pop-item-actions">
                        <button
                          type="button"
                          className="btn share-pop-revoke"
                          disabled={busy}
                          onClick={() => void handleCopyItem(item)}
                        >
                          {copiedId === item.id ? tr("已复制") : tr("复制链接")}
                        </button>
                        <button
                          type="button"
                          className="btn share-pop-revoke"
                          disabled={busy}
                          onClick={() => void handleRevoke(item.id)}
                        >
                          {tr("撤销")}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
            {onOpenSettings && (
              <button
                type="button"
                className="share-pop-manage"
                onClick={() => {
                  close();
                  onOpenSettings();
                }}
              >
                {tr("在远程设置中管理全部分享")}
              </button>
            )}
          </div>,
          document.body,
        )}
    </>
  );
}
