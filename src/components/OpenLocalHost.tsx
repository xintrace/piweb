import { useEffect, useRef, useState } from "react";
import { GlobeIcon } from "./Icons";
import { useT, t } from "../i18n";
import { openLocalBrowserRequest } from "../openLocalBrowser";
import { describeLocalOpenError, openInCurrentDevice, type HostNotifyFn } from "../openLocalActions";
import { isAllowedOpenUrl, shortenOpenUrl } from "../openUrlPrompt";

const DIALOG_EVENT = "piweb:open-local-host-dialog";

export function requestOpenLocalHostDialog(initialUrl?: string) {
  window.dispatchEvent(new CustomEvent<{ initialUrl?: string }>(DIALOG_EVENT, { detail: { initialUrl } }));
}

/** 触发按钮：顶栏放主入口，终端工具栏放带终端最近 URL 预填的入口 */
export function OpenLocalHostButton({
  getSuggestedUrl,
  label,
}: {
  getSuggestedUrl?: () => string | null;
  label?: string;
}) {
  const tr = useT();
  return (
    <button
      type="button"
      className="open-local-btn"
      title={tr("在主机浏览器打开链接（也可按住 Alt/Option 点击消息里的链接）")}
      aria-label={tr("在主机浏览器打开链接")}
      onClick={() => requestOpenLocalHostDialog(getSuggestedUrl?.() ?? undefined)}
    >
      <GlobeIcon size={14} />
      <span className="open-local-btn-text">{label ?? tr("在主机打开")}</span>
    </button>
  );
}

/** 弹出输入框确认在主机（piweb 服务器本机）浏览器打开的链接；失败时展示原因与「在当前设备打开」 */
export function OpenLocalHostDialog({ notify }: { notify: HostNotifyFn }) {
  const tr = useT();
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [canFallbackLocal, setCanFallbackLocal] = useState(false);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const dirtyRef = useRef(false);

  useEffect(() => {
    const onOpen = (ev: Event) => {
      const initial = (ev as CustomEvent<{ initialUrl?: string }>).detail?.initialUrl?.trim() ?? "";
      dirtyRef.current = false;
      setUrl(initial);
      setError(null);
      setCanFallbackLocal(false);
      setBusy(false);
      setOpen(true);
      if (!initial && typeof navigator !== "undefined" && navigator.clipboard?.readText) {
        navigator.clipboard
          .readText()
          .then((text) => {
            const candidate = (text ?? "").trim();
            if (!dirtyRef.current && isAllowedOpenUrl(candidate)) setUrl(candidate);
          })
          .catch(() => {
            // 无剪贴板权限时静默跳过，用户手动粘贴即可
          });
      }
    };
    window.addEventListener(DIALOG_EVENT, onOpen);
    return () => window.removeEventListener(DIALOG_EVENT, onOpen);
  }, []);

  useEffect(() => {
    if (!open) return;
    inputRef.current?.focus();
    inputRef.current?.select();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setOpen(false);
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [open]);

  if (!open) return null;

  async function submit() {
    if (busy) return;
    const target = url.trim();
    if (!isAllowedOpenUrl(target)) {
      setError(tr("请输入以 http:// 或 https:// 开头的链接"));
      setCanFallbackLocal(false);
      return;
    }
    setBusy(true);
    setError(null);
    setCanFallbackLocal(false);
    try {
      await openLocalBrowserRequest(target);
      setOpen(false);
      notify(tr("已在主机浏览器打开：{url}", { url: shortenOpenUrl(target, 72) }), "info");
    } catch (err) {
      setError(describeLocalOpenError(err));
      setCanFallbackLocal(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="open-local-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) setOpen(false); }}>
      <div className="open-local-modal" role="dialog" aria-modal="true" aria-label={tr("在主机浏览器打开链接")}>
        <h3 className="open-local-title">{tr("在主机浏览器打开链接")}</h3>
        <p className="open-local-desc">{tr("链接将在 pi 所在的这台电脑的默认浏览器中打开，不会打开当前设备的标签页。")}</p>
        <input
          ref={inputRef}
          className="open-local-input"
          type="url"
          inputMode="url"
          value={url}
          placeholder="https://…"
          autoComplete="off"
          spellCheck={false}
          onChange={(e) => {
            dirtyRef.current = true;
            setUrl(e.target.value);
            if (error) setError(null);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              void submit();
            }
          }}
        />
        {error && <div className="open-local-error">{error}</div>}
        <div className="open-local-actions">
          {canFallbackLocal && (
            <button
              type="button"
              className="open-local-btn-ghost"
              onClick={() => {
                openInCurrentDevice(url.trim());
                setOpen(false);
              }}
            >
              {tr("在当前设备打开")}
            </button>
          )}
          <div className="open-local-actions-right">
            <button type="button" className="open-local-btn-ghost" onClick={() => setOpen(false)}>
              {tr("取消")}
            </button>
            <button type="button" className="open-local-btn-primary" disabled={busy} onClick={() => void submit()}>
              {busy ? t("正在打开…") : tr("在主机打开")}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
