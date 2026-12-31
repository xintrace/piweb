import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { copyToClipboard } from "../clipboard";
import { useT } from "../i18n";
import { CloseIcon } from "./Icons";

interface UpdateAsset {
  key: string;
  url: string;
  sha256: string;
  size?: number;
}

interface VersionEntry {
  current: string | null;
  latest: string | null;
  updateAvailable: boolean;
  /** 桌面 app 模式由服务端标记；浏览器/npm 模式下不存在 */
  mode?: "desktop";
  asset?: UpdateAsset;
  notes?: string;
  releaseUrl?: string;
}

interface VersionsPayload {
  station: VersionEntry;
  pi: VersionEntry;
  checkedAt: number;
}

type UpdatePhase = "idle" | "downloading" | "verifying" | "extracting" | "ready" | "restarting" | "error";

interface UpdateStatus {
  ok?: boolean;
  phase: UpdatePhase;
  version: string | null;
  received: number;
  total: number | null;
  error: string | null;
}

const STATION_UPGRADE_CMD = "npm install -g @xintrace/piweb@latest";
const PI_UPGRADE_CMD = "pi update";

function formatBytes(bytes: number | null | undefined): string {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return "";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function progressPercent(status: UpdateStatus | null): number | null {
  if (!status || status.phase !== "downloading" || !status.total || status.total <= 0) return null;
  return Math.max(0, Math.min(100, Math.floor((status.received / status.total) * 100)));
}

async function fetchVersions(force: boolean): Promise<VersionsPayload | null> {
  try {
    const res = await fetch(`/api/versions${force ? "?force=1" : ""}`, { cache: "no-store" });
    if (!res.ok) return null;
    return (await res.json()) as VersionsPayload;
  } catch {
    return null;
  }
}

async function fetchUpdateStatus(): Promise<UpdateStatus | null> {
  try {
    const res = await fetch("/api/update/status", { cache: "no-store" });
    if (!res.ok) return null;
    return (await res.json()) as UpdateStatus;
  } catch {
    return null;
  }
}

async function readError(res: Response, fallback: string): Promise<string> {
  try {
    const body = (await res.json()) as { error?: unknown };
    if (typeof body?.error === "string" && body.error.trim()) return body.error.trim();
  } catch {
    // 忽略非 JSON 响应
  }
  return fallback;
}

/** 只显示当前版本号的轻量摘要（设置页折叠分组标题用） */
export function VersionSummary() {
  const tr = useT();
  const [data, setData] = useState<VersionsPayload | null>(null);

  useEffect(() => {
    let alive = true;
    const timers: ReturnType<typeof setTimeout>[] = [];

    function loadOnce(attempt: number) {
      fetchVersions(false)
        .then((json) => {
          if (!alive || !json?.station || !json?.pi) return;
          setData(json);
          if ((json.station.latest === null || json.pi.latest === null) && attempt < 4) {
            const delays = [1500, 3500, 7000, 12000];
            timers.push(setTimeout(() => loadOnce(attempt + 1), delays[attempt] ?? 12000));
          }
        })
        .catch(() => {});
    }

    loadOnce(0);
    return () => {
      alive = false;
      timers.forEach(clearTimeout);
    };
  }, []);

  if (!data) return null;
  const stationVer = data.station.current ? `v${data.station.current}` : tr("未知");
  const piVer = data.pi.current ? `v${data.pi.current}` : tr("未知");
  return (
    <span className="version-summary">
      piweb {stationVer} · pi {piVer}
    </span>
  );
}

export function VersionStatus({
  compact = false,
  checkSignal = 0,
  listenShellCheck = true,
}: {
  compact?: boolean;
  /** 递增时强制执行一次「检查更新」并展开更新面板（设置页的「检查更新」按钮用） */
  checkSignal?: number;
  /** 是否监听桌面壳菜单的 piweb-check-updates 事件；设置页内实例关闭，避免同时弹出两个面板 */
  listenShellCheck?: boolean;
}) {
  const tr = useT();
  const [data, setData] = useState<VersionsPayload | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [checking, setChecking] = useState(false);
  const [checkError, setCheckError] = useState<string | null>(null);
  const [status, setStatus] = useState<UpdateStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const desktop = data?.station.mode === "desktop";

  useEffect(() => {
    let alive = true;
    const timers: ReturnType<typeof setTimeout>[] = [];

    function loadOnce(attempt: number) {
      fetchVersions(false)
        .then((json) => {
          if (!alive || !json?.station || !json?.pi) return;
          setData(json);
          // 远端 latest 尚未查到（冷启动预热中）时静默补拉，拿到后立即补上更新提示
          if ((json.station.latest === null || json.pi.latest === null) && attempt < 4) {
            const delays = [1500, 3500, 7000, 12000];
            timers.push(setTimeout(() => loadOnce(attempt + 1), delays[attempt] ?? 12000));
          }
        })
        .catch(() => {});
    }

    loadOnce(0);
    return () => {
      alive = false;
      timers.forEach(clearTimeout);
    };
  }, []);

  // 桌面模式：挂载或刷新后恢复服务端已有的更新状态（可能已在后台下载/准备好）
  useEffect(() => {
    if (!desktop) return;
    let alive = true;
    void fetchUpdateStatus().then((s) => {
      if (alive && s) setStatus(s);
    });
    return () => {
      alive = false;
    };
  }, [desktop]);

  // 下载/校验/解压/重启阶段轮询服务端进度
  const phase = status?.phase;
  useEffect(() => {
    if (phase !== "downloading" && phase !== "verifying" && phase !== "extracting" && phase !== "restarting") return;
    let alive = true;
    const timer = setInterval(
      () => {
        void fetchUpdateStatus().then((s) => {
          if (alive && s) setStatus(s);
        });
      },
      phase === "downloading" ? 500 : 1000,
    );
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [phase]);

  // 桌面 app 菜单「Check for Updates…」触发：强制刷新并打开更新面板
  useEffect(() => {
    if (!listenShellCheck) return;
    const onCheck = () => {
      void runCheck();
    };
    window.addEventListener("piweb-check-updates", onCheck);
    return () => window.removeEventListener("piweb-check-updates", onCheck);
  }, [tr, listenShellCheck]);

  // 设置页「检查更新」按钮：checkSignal 递增时执行同样的强制检查
  const lastSignalRef = useRef(checkSignal);
  useEffect(() => {
    if (checkSignal === lastSignalRef.current) return;
    lastSignalRef.current = checkSignal;
    if (checkSignal > 0) void runCheck();
  }, [checkSignal]);

  async function runCheck() {
    setOpen(true);
    setChecking(true);
    setCheckError(null);
    setActionError(null);
    try {
      const json = await fetchVersions(true);
      if (json?.station && json?.pi) setData(json);
      else setCheckError(tr("检查更新失败，请检查网络连接"));
    } finally {
      setChecking(false);
    }
  }

  async function copyCommand(key: string, cmd: string) {
    const ok = await copyToClipboard(cmd);
    if (ok) {
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((cur) => (cur === key ? null : cur)), 2000);
    }
  }

  async function startInstall() {
    setActionError(null);
    setBusy(true);
    try {
      const res = await fetch("/api/update/install", { method: "POST" });
      if (!res.ok) throw new Error(await readError(res, `${res.status}`));
      const json = (await res.json()) as UpdateStatus;
      if (json?.phase) setStatus(json);
    } catch (e) {
      setActionError(String((e as Error)?.message ?? e));
    } finally {
      setBusy(false);
    }
  }

  async function restartToUpdate() {
    setActionError(null);
    setBusy(true);
    try {
      const res = await fetch("/api/update/restart", { method: "POST" });
      if (!res.ok) throw new Error(await readError(res, `${res.status}`));
      const json = (await res.json()) as UpdateStatus;
      setStatus(json?.phase ? json : { phase: "restarting", version: null, received: 0, total: null, error: null });
    } catch (e) {
      const message = String((e as Error)?.message ?? e);
      setActionError(message);
      setStatus((cur) => (cur ? { ...cur, phase: "error", error: message } : cur));
    } finally {
      setBusy(false);
    }
  }

  const station = data?.station ?? null;

  function renderPiEntry(entry: VersionEntry) {
    const copied = copiedKey === "pi";
    return (
      <span className="version-item" key="pi">
        <span className="version-name">pi</span>
        <span className="version-current">{entry.current ? `v${entry.current}` : tr("未知")}</span>
        {entry.updateAvailable && entry.latest && (
          <button
            type="button"
            className={`version-link ${copied ? "copied" : ""}`}
            title={copied ? tr("已复制升级命令") : tr("点击复制升级命令：{cmd}", { cmd: PI_UPGRADE_CMD })}
            onClick={() => void copyCommand("pi", PI_UPGRADE_CMD)}
          >
            {copied ? tr("已复制命令") : tr("可升级至 {version}", { version: entry.latest })}
          </button>
        )}
      </span>
    );
  }

  function renderStationEntry() {
    if (!station) return null;
    const copied = copiedKey === "station";
    if (!desktop) {
      if (compact) return null;
      return (
        <span className="version-item" key="station">
          <span className="version-name">piweb</span>
          <span className="version-current">{station.current ? `v${station.current}` : tr("未知")}</span>
          {station.updateAvailable && station.latest && (
            <button
              type="button"
              className={`version-link ${copied ? "copied" : ""}`}
              title={copied ? tr("已复制升级命令") : tr("点击复制升级命令：{cmd}", { cmd: STATION_UPGRADE_CMD })}
              onClick={() => void copyCommand("station", STATION_UPGRADE_CMD)}
            >
              {copied ? tr("已复制命令") : tr("可升级至 {version}", { version: station.latest })}
            </button>
          )}
        </span>
      );
    }

    const active = status && ["downloading", "verifying", "extracting", "ready", "restarting"].includes(status.phase);
    let label: string | null = null;
    if (active) {
      if (status.phase === "downloading") {
        const pct = progressPercent(status);
        label = pct !== null ? tr("正在更新 {percent}%", { percent: pct }) : tr("正在下载更新…");
      } else if (status.phase === "verifying" || status.phase === "extracting") {
        label = tr("正在准备更新…");
      } else if (status.phase === "ready") {
        label = tr("新版本已就绪");
      } else if (status.phase === "restarting") {
        label = tr("正在重启并更新…");
      }
    }
    if (compact) {
      if (!station.updateAvailable || !station.latest) return null;
      return (
        <span className="version-item" key="station">
          <button
            type="button"
            className={`version-link ${label ? "updating" : ""}`}
            title={label ?? tr("点击查看更新")}
            onClick={() => setOpen(true)}
          >
            {label ?? tr("可升级至 {version}", { version: station.latest })}
          </button>
        </span>
      );
    }
    return (
      <span className="version-item" key="station">
        <span className="version-name">piweb</span>
        <span className="version-current">{station.current ? `v${station.current}` : tr("未知")}</span>
        {station.updateAvailable && station.latest && (
          <button
            type="button"
            className={`version-link ${label ? "updating" : ""}`}
            title={label ?? tr("点击查看更新")}
            onClick={() => setOpen((v) => !v)}
          >
            {label ?? tr("可升级至 {version}", { version: station.latest })}
          </button>
        )}
      </span>
    );
  }

  function renderUpdateBody() {
    if (checking) return <div className="update-pop-note">{tr("正在检查更新…")}</div>;
    if (checkError) {
      return (
        <div className="update-pop-error" role="alert">
          {checkError}
        </div>
      );
    }
    if (!data || !station) return null;

    if (!desktop) {
      if (station.updateAvailable && station.latest) {
        const copied = copiedKey === "station-pop";
        return (
          <div className="update-pop-section">
            <div className="update-pop-note">{tr("发现新版本 {version}", { version: station.latest })}</div>
            <div className="update-pop-actions">
              <button
                type="button"
                className="btn primary"
                onClick={() => void copyCommand("station-pop", STATION_UPGRADE_CMD)}
              >
                {copied ? tr("已复制命令") : tr("复制升级命令")}
              </button>
            </div>
          </div>
        );
      }
      return <div className="update-pop-note">{tr("已是最新版本")}</div>;
    }

    if (!station.updateAvailable || !station.latest) {
      return <div className="update-pop-note">{tr("已是最新版本")}</div>;
    }

    const version = station.latest;
    const asset = station.asset;
    const activeStatus = status && status.version === version ? status : null;
    const pct = progressPercent(activeStatus);
    const err = actionError ?? activeStatus?.error ?? null;
    const statusPhase = activeStatus?.phase ?? "idle";

    return (
      <div className="update-pop-section">
        <div className="update-pop-versions">
          <span>piweb</span>
          <span className="update-pop-version-arrow">
            v{station.current ?? "?"} → v{version}
          </span>
        </div>
        {station.notes && <div className="update-pop-notes">{station.notes}</div>}
        {asset?.size ? <div className="update-pop-meta">{tr("约 {size}", { size: formatBytes(asset.size) })}</div> : null}
        {!asset ? (
          <div className="update-pop-section">
            <div className="update-pop-note">{tr("当前平台没有可用的更新包，请前往发布页手动下载")}</div>
            {station.releaseUrl && (
              <a className="update-pop-link" href={station.releaseUrl} target="_blank" rel="noreferrer">
                {tr("查看发布页")}
              </a>
            )}
          </div>
        ) : (
          <>
            {statusPhase === "downloading" && (
              <>
                {pct !== null && (
                  <div
                    className="update-progress"
                    role="progressbar"
                    aria-valuenow={pct}
                    aria-valuemin={0}
                    aria-valuemax={100}
                  >
                    <div className="update-progress-fill" style={{ width: `${pct}%` }} />
                  </div>
                )}
                <div className="update-pop-note">
                  {pct !== null
                    ? tr("正在下载新版本… {percent}%{detail}", {
                        percent: pct,
                        detail: activeStatus?.total
                          ? ` (${formatBytes(activeStatus.received)} / ${formatBytes(activeStatus.total)})`
                          : "",
                      })
                    : tr("正在下载新版本…")}
                </div>
              </>
            )}
            {statusPhase === "verifying" && <div className="update-pop-note">{tr("正在校验更新包…")}</div>}
            {statusPhase === "extracting" && <div className="update-pop-note">{tr("正在准备新版本…")}</div>}
            {statusPhase === "ready" && (
              <div className="update-pop-note">{tr("新版本已就绪，重启 Pi Web 即可完成更新")}</div>
            )}
            {statusPhase === "restarting" && <div className="update-pop-note">{tr("正在重启并更新…")}</div>}
            {err && statusPhase !== "restarting" && (
              <div className="update-pop-error" role="alert">
                {tr("更新失败")}：{err}
              </div>
            )}
            <div className="update-pop-actions">
              {statusPhase === "ready" ? (
                <button type="button" className="btn primary" disabled={busy} onClick={() => void restartToUpdate()}>
                  {tr("重启并更新")}
                </button>
              ) : statusPhase === "downloading" ||
                statusPhase === "verifying" ||
                statusPhase === "extracting" ||
                statusPhase === "restarting" ? null : (
                <button type="button" className="btn primary" disabled={busy} onClick={() => void startInstall()}>
                  {err ? tr("重试") : tr("立即更新")}
                </button>
              )}
              <button type="button" className="btn" onClick={() => setOpen(false)}>
                {tr("稍后")}
              </button>
            </div>
          </>
        )}
      </div>
    );
  }

  const panel =
    open && typeof document !== "undefined"
      ? createPortal(
          <div className="version-update-pop" role="dialog" aria-label={tr("软件更新")}>
            <div className="update-pop-head">
              <span className="update-pop-title">{tr("软件更新")}</span>
              <button
                type="button"
                className="update-pop-close"
                aria-label={tr("关闭")}
                title={tr("关闭")}
                onClick={() => setOpen(false)}
              >
                <CloseIcon size={12} />
              </button>
            </div>
            {renderUpdateBody()}
          </div>,
          document.body,
        )
      : null;

  // 版本数据尚未拿到（或首次请求失败）时仍渲染面板，保证「检查更新」点击有可见反馈
  if (!data) {
    return <div className={`version-status${compact ? " compact" : ""}`}>{panel}</div>;
  }

  return (
    <div className={`version-status${compact ? " compact" : ""}`}>
      {renderStationEntry()}
      {!compact && (
        <>
          <span className="version-dot" aria-hidden="true">
            ·
          </span>
          {renderPiEntry(data.pi)}
        </>
      )}
      {panel}
    </div>
  );
}
