import { useEffect, useRef, useState } from "react";
import { CloseIcon, PlusIcon, TerminalIcon } from "./Icons";
import { TerminalPane, type TerminalPaneHandle } from "./TerminalPane";
import { useT } from "../i18n";
import { TERMINAL_FONT_SIZE_DEFAULT } from "../stationPrefs";

interface TerminalPanelProps {
  cwd: string | null;
  /** 当前是否停留在「终端」页签；为 false 时隐藏但保持所有终端连接 */
  active: boolean;
  /** 框选终端输出后引用到输入框 */
  onQuote?: (text: string) => void;
  /** 终端字号（px） */
  fontSize?: number;
}

interface TerminalSlot {
  /** 同一 cwd 内稳定的终端槽位 id（同时作为 sessionStorage 恢复键的一部分） */
  id: string;
  /** 递增序号，用于标签显示「终端 N」 */
  seq: number;
}

interface StoredTerminals {
  slots: TerminalSlot[];
  activeId: string | null;
  nextSeq: number;
}

function storageKey(cwd: string) {
  return `piweb.terminals.${cwd}`;
}

function readStored(cwd: string | null): StoredTerminals | null {
  if (!cwd) return null;
  try {
    const raw = sessionStorage.getItem(storageKey(cwd));
    if (!raw) return null;
    const data = JSON.parse(raw) as Partial<StoredTerminals>;
    if (!Array.isArray(data.slots)) return null;
    const slots = data.slots.filter(
      (s): s is TerminalSlot =>
        Boolean(s) && typeof s.id === "string" && Number.isFinite(s.seq),
    );
    if (slots.length === 0) return null;
    const activeId = slots.some((s) => s.id === data.activeId) ? (data.activeId ?? null) : slots[0]!.id;
    const nextSeq = Math.max(Number(data.nextSeq) || 1, ...slots.map((s) => s.seq + 1));
    return { slots, activeId, nextSeq };
  } catch {
    return null;
  }
}

function writeStored(cwd: string | null, state: StoredTerminals) {
  if (!cwd) return;
  try {
    if (state.slots.length === 0) sessionStorage.removeItem(storageKey(cwd));
    else sessionStorage.setItem(storageKey(cwd), JSON.stringify(state));
  } catch {
    /* 本地存储不可用时忽略 */
  }
}

/**
 * 右侧面板终端：支持同时打开多个终端标签。
 * 每个终端是独立的 TerminalPane 实例，各自连接一个后端 PTY；
 * 关闭标签会销毁对应 PTY，切换标签或切到其它面板页签时保持连接。
 */
export function TerminalPanel({ cwd, active, onQuote, fontSize = TERMINAL_FONT_SIZE_DEFAULT }: TerminalPanelProps) {
  const tr = useT();
  const [slots, setSlots] = useState<TerminalSlot[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const nextSeqRef = useRef(1);
  const paneRefs = useRef(new Map<string, TerminalPaneHandle | null>());
  const prevScopeRef = useRef<{ cwd: string | null; active: boolean }>({ cwd: null, active: false });

  // 切换会话目录时恢复该目录上次的终端列表（没有则等终端页签激活时自动新建）
  const [scopeCwd, setScopeCwd] = useState<string | null>(null);
  if (scopeCwd !== cwd) {
    setScopeCwd(cwd);
    const stored = readStored(cwd);
    nextSeqRef.current = stored?.nextSeq ?? 1;
    setSlots(stored?.slots ?? []);
    setActiveId(stored?.activeId ?? null);
  }

  /** 新建一个终端标签并激活 */
  function createTerminal() {
    const seq = nextSeqRef.current;
    nextSeqRef.current = seq + 1;
    const id = `slot-${seq}`;
    setSlots((prev) => [...prev, { id, seq }]);
    setActiveId(id);
  }

  /** 关闭终端标签：通知后端销毁对应 PTY，并在需要时切换到相邻终端 */
  function closeTerminal(id: string) {
    paneRefs.current.get(id)?.close();
    paneRefs.current.delete(id);
    const idx = slots.findIndex((s) => s.id === id);
    const next = slots.filter((s) => s.id !== id);
    setSlots(next);
    if (activeId === id) {
      const fallback = next[idx] ?? next[idx - 1] ?? null;
      setActiveId(fallback?.id ?? null);
    }
  }

  // 终端页签首次激活，或切换到没有终端的会话时，自动打开一个终端
  useEffect(() => {
    const prev = prevScopeRef.current;
    prevScopeRef.current = { cwd, active };
    if (!cwd || !active) return;
    const becameActive = !prev.active || prev.cwd !== cwd;
    if (becameActive && slots.length === 0) createTerminal();
  }, [active, cwd, slots.length]);

  // 把当前目录的终端列表记到 sessionStorage，刷新页面后按槽位恢复保活终端
  useEffect(() => {
    if (!cwd || scopeCwd !== cwd) return;
    writeStored(cwd, { slots, activeId, nextSeq: nextSeqRef.current });
  }, [cwd, scopeCwd, slots, activeId]);

  return (
    <div className={`terminal-panel ${active ? "active" : ""}`}>
      <div className="term-tabbar">
        <div className="term-tabs-scroll" role="tablist" aria-label={tr("终端列表")}>
          {slots.map((slot) => {
            const on = slot.id === activeId;
            const label = tr("终端 {n}", { n: slot.seq });
            return (
              <div key={slot.id} className={`term-tab ${on ? "active" : ""}`}>
                <button
                  type="button"
                  role="tab"
                  aria-selected={on}
                  className="term-tab-main"
                  title={label}
                  onClick={() => setActiveId(slot.id)}
                >
                  <TerminalIcon size={12} />
                  <span className="term-tab-name">{label}</span>
                </button>
                <button
                  type="button"
                  className="term-tab-close"
                  aria-label={tr("关闭 {name}", { name: label })}
                  title={tr("关闭 {name}", { name: label })}
                  onClick={() => closeTerminal(slot.id)}
                >
                  <CloseIcon size={10} />
                </button>
              </div>
            );
          })}
        </div>
        <button
          type="button"
          className="icon-btn sm term-new-btn"
          aria-label={tr("新建终端")}
          title={tr("新建终端")}
          onClick={createTerminal}
        >
          <PlusIcon size={14} />
        </button>
      </div>
      {cwd && slots.length === 0 && (
        <div className="empty term-empty">
          <button type="button" className="btn" onClick={createTerminal}>
            <PlusIcon size={14} />
            {tr("新建终端")}
          </button>
        </div>
      )}
      {!cwd && <div className="empty">{tr("选择一个会话后可在此打开终端")}</div>}
      {cwd &&
        slots.map((slot) => (
          <TerminalPane
            key={`${cwd}:${slot.id}`}
            slotId={slot.id}
            cwd={cwd}
            active={active && activeId === slot.id}
            onQuote={onQuote}
            fontSize={fontSize}
            ref={(handle) => {
              if (handle) paneRefs.current.set(slot.id, handle);
              else paneRefs.current.delete(slot.id);
            }}
          />
        ))}
    </div>
  );
}
