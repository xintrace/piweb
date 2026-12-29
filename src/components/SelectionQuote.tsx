import { useCallback, useEffect, useRef, useState } from "react";
import { isCoarsePointer } from "../appHelpers";
import { useT } from "../i18n";
import { ChatIcon } from "./Icons";

/** 划选引用浮层：选中文本与按钮在视口内的定位 */
export interface SelectionQuotePopup {
  text: string;
  /** 浮层按钮中心点的视口横坐标 */
  left: number;
  /** 浮层按钮上沿的视口纵坐标 */
  top: number;
}

/** 根据选区的水平中心与上下边界，计算浮层在视口内的位置（上方放不下时改放下方） */
export function placeSelectionQuote(
  centerX: number,
  topY: number,
  bottomY: number,
): { left: number; top: number } {
  const half = 60;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const left = Math.min(Math.max(centerX, half), Math.max(vw - half, half));
  let top = topY > 42 ? topY - 34 : bottomY + 8;
  top = Math.min(Math.max(top, 4), Math.max(vh - 30, 4));
  return { left, top };
}

/**
 * 在某个 DOM 容器内框选文本后浮出「引用」按钮的通用逻辑。
 * 浮层用 fixed 定位（基于 viewport 坐标），跨消息流、文件查看器、Diff 面板通用。
 */
export function useDomSelectionQuote({
  root,
  onQuote,
  enabled = true,
}: {
  root: { current: HTMLElement | null };
  onQuote?: (text: string) => void;
  enabled?: boolean;
}) {
  const [popup, setPopup] = useState<SelectionQuotePopup | null>(null);
  const popupRef = useRef<SelectionQuotePopup | null>(null);
  const onQuoteRef = useRef(onQuote);
  onQuoteRef.current = onQuote;

  const clear = useCallback(() => {
    if (!popupRef.current) return;
    popupRef.current = null;
    setPopup(null);
  }, []);

  /** 鼠标松开/键盘选区变化时调用：读取当前 DOM 选区并决定是否显示浮层 */
  const capture = useCallback(() => {
    if (!enabled || !onQuoteRef.current) {
      clear();
      return;
    }
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
      clear();
      return;
    }
    const rootEl = root.current;
    const range = sel.getRangeAt(0);
    if (!rootEl || !rootEl.contains(range.commonAncestorContainer)) {
      clear();
      return;
    }
    const text = sel.toString().trim();
    const rect = range.getBoundingClientRect();
    if (!text || (rect.width === 0 && rect.height === 0)) {
      clear();
      return;
    }
    // 选区滚出可视视口（例如右侧面板收起或内容滚走）时不显示浮层
    if (rect.right < 0 || rect.left > window.innerWidth || rect.bottom < 0 || rect.top > window.innerHeight) {
      clear();
      return;
    }
    const next: SelectionQuotePopup = {
      text,
      ...placeSelectionQuote(rect.left + rect.width / 2, rect.top, rect.bottom),
    };
    popupRef.current = next;
    setPopup(next);
  }, [clear, enabled, root]);

  /** 点击浮层：把选中的文本交给输入框 */
  const apply = useCallback(() => {
    const cur = popupRef.current;
    if (!cur) return;
    popupRef.current = null;
    setPopup(null);
    window.getSelection()?.removeAllRanges();
    onQuoteRef.current?.(cur.text);
  }, []);

  // 选区被清空（点击别处、Esc）时收起浮层；Q 键引用、Esc 取消
  useEffect(() => {
    if (!popup) return;
    const onSelectionChange = () => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed) clear();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        clear();
        window.getSelection()?.removeAllRanges();
        return;
      }
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName ?? "";
      const editing =
        tag === "INPUT" ||
        tag === "TEXTAREA" ||
        Boolean(target?.isContentEditable) ||
        Boolean(target?.closest?.(".xterm"));
      if (!editing && !e.metaKey && !e.ctrlKey && !e.altKey && e.key.toLowerCase() === "q") {
        e.preventDefault();
        apply();
      }
    };
    document.addEventListener("selectionchange", onSelectionChange);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("selectionchange", onSelectionChange);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [popup, clear, apply]);

  // 触屏设备没有可靠的 mouseup/keyup：监听选区变化（防抖 260ms）后自动浮出引用按钮
  useEffect(() => {
    if (!enabled || !onQuote) return;
    if (typeof window === "undefined" || !isCoarsePointer()) return;
    let timer = 0;
    const schedule = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        const sel = window.getSelection();
        if (!sel || sel.isCollapsed) return;
        capture();
      }, 260);
    };
    document.addEventListener("selectionchange", schedule);
    document.addEventListener("touchend", schedule, { passive: true });
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("selectionchange", schedule);
      document.removeEventListener("touchend", schedule);
    };
  }, [enabled, onQuote, capture]);

  // 卸载时丢弃残留的浮层引用
  useEffect(
    () => () => {
      popupRef.current = null;
    },
    [],
  );

  return { popup, capture, clear, apply };
}

/** 划选引用按钮（fixed 定位，显示在选区上方/下方） */
export function SelectionQuoteButton({
  popup,
  onQuote,
  showKbd = true,
}: {
  popup: SelectionQuotePopup;
  onQuote: () => void;
  showKbd?: boolean;
}) {
  const tr = useT();
  return (
    <button
      type="button"
      className="selection-quote selection-quote-fixed"
      style={{ top: `${popup.top}px`, left: `${popup.left}px` }}
      title={showKbd ? tr("引用所选内容到输入框（快捷键 Q）") : tr("引用所选内容到输入框")}
      aria-label={tr("引用所选内容到输入框")}
      aria-keyshortcuts={showKbd ? "Q" : undefined}
      onPointerDown={(e) => e.preventDefault()}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onQuote}
    >
      <ChatIcon size={12} />
      {tr("引用")}
      {showKbd && <kbd className="selection-quote-kbd">Q</kbd>}
    </button>
  );
}
