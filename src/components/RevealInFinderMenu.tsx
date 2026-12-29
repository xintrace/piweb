import { useCallback, useEffect, useState, type MouseEvent } from "react";
import { openInSystem, revealInFinder } from "../api";
import { copyToClipboard } from "../clipboard";
import { useT } from "../i18n";
import { CopyIcon, ExternalLinkIcon, FolderOpenIcon } from "./Icons";

interface RevealMenuState {
  cwd: string;
  path: string;
  x: number;
  y: number;
  busy?: boolean;
  error?: string | null;
}

/** 文件名右键菜单：在主机 Finder / 资源管理器中定位文件 */
export function useRevealInFinderMenu() {
  const tr = useT();
  const [menu, setMenu] = useState<RevealMenuState | null>(null);

  const openRevealMenuAt = useCallback((x: number, y: number, cwd: string | null, path: string) => {
    if (!cwd) return;
    setMenu({ cwd, path, x, y });
  }, []);

  const openRevealMenu = useCallback((e: MouseEvent, cwd: string | null, path: string) => {
    if (!cwd) return;
    e.preventDefault();
    e.stopPropagation();
    openRevealMenuAt(e.clientX, e.clientY, cwd, path);
  }, [openRevealMenuAt]);

  const closeMenu = useCallback(() => setMenu(null), []);

  useEffect(() => {
    if (!menu) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        closeMenu();
      }
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("blur", closeMenu);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("blur", closeMenu);
    };
  }, [menu, closeMenu]);

  async function runMenuAction(action: (cwd: string, path: string) => Promise<void>) {
    if (!menu || menu.busy) return;
    setMenu({ ...menu, busy: true, error: null });
    try {
      await action(menu.cwd, menu.path);
      setMenu(null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setMenu((m) => (m ? { ...m, busy: false, error: msg } : m));
    }
  }

  async function handleCopyPath() {
    if (!menu) return;
    const ok = await copyToClipboard(menu.path);
    if (ok) {
      setMenu(null);
      return;
    }
    setMenu((m) => (m ? { ...m, busy: false, error: "COPY_FAILED" } : m));
  }

  const menuElement = menu ? (
    <div className="menu-backdrop" onScroll={closeMenu}>
      <button
        type="button"
        className="menu-backdrop-hit"
        aria-label={tr("关闭菜单")}
        onMouseDown={closeMenu}
        onContextMenu={(e) => {
          e.preventDefault();
          closeMenu();
        }}
      />
      <div
        className="ctx-menu reveal-menu"
        role="menu"
        style={{
          left: Math.max(8, Math.min(menu.x, window.innerWidth - 240)),
          top: Math.max(8, Math.min(menu.y, window.innerHeight - 160)),
        }}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          className="ctx-menu-item"
          role="menuitem"
          disabled={menu.busy}
          onClick={() => void handleCopyPath()}
        >
          <CopyIcon size={14} />
          {tr("复制路径")}
        </button>
        <button
          type="button"
          className="ctx-menu-item"
          role="menuitem"
          disabled={menu.busy}
          onClick={() => void runMenuAction(openInSystem)}
        >
          <ExternalLinkIcon size={14} />
          {tr("用默认应用打开")}
        </button>
        <button
          type="button"
          className="ctx-menu-item"
          role="menuitem"
          disabled={menu.busy}
          onClick={() => void runMenuAction(revealInFinder)}
        >
          <FolderOpenIcon size={14} />
          {tr("在 Finder 中打开")}
        </button>
        {menu.error && (
          <div className="reveal-menu-error">
            {menu.error === "COPY_FAILED"
              ? tr("复制失败")
              : menu.error === "RESTART_REQUIRED"
                ? tr("服务未更新，请重启 piweb 服务后重试")
                : tr("打开失败：{error}", { error: menu.error })}
          </div>
        )}
      </div>
    </div>
  ) : null;

  return { openRevealMenu, openRevealMenuAt, menuElement };
}
