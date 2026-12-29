import { useEffect, useMemo, useRef, useState } from "react";
import { chooseDirectory } from "../api";
import { useT } from "../i18n";
import { FolderIcon, FolderInputIcon, FolderOpenIcon, SearchIcon } from "./Icons";

interface MoveSessionDialogProps {
  count: number;
  /** 待移动会话所在的当前项目目录（全部相同时传入，用于标注「当前项目」并禁止原地移动） */
  currentCwd?: string | null;
  /** 候选项目目录（已有项目 + 默认目录等） */
  projectDirs: string[];
  defaultCwd?: string;
  busy?: boolean;
  onCancel: () => void;
  onConfirm: (cwd: string) => void;
}

function projectName(cwd: string): string {
  const parts = cwd.split("/").filter(Boolean);
  return parts[parts.length - 1] || cwd;
}

export function MoveSessionDialog({
  count,
  currentCwd,
  projectDirs,
  defaultCwd,
  busy = false,
  onCancel,
  onConfirm,
}: MoveSessionDialogProps) {
  const tr = useT();
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string>(currentCwd ? "" : (projectDirs[0] ?? ""));
  const [browsing, setBrowsing] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const normalizedQuery = query.trim();
  const isPathQuery = normalizedQuery.startsWith("/") || normalizedQuery.startsWith("~/") || normalizedQuery === "~";

  const candidates = useMemo(() => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const d of projectDirs) {
      if (d && !seen.has(d)) {
        seen.add(d);
        out.push(d);
      }
    }
    if (defaultCwd && !seen.has(defaultCwd)) out.unshift(defaultCwd);
    return out;
  }, [projectDirs, defaultCwd]);

  const filtered = useMemo(() => {
    const q = normalizedQuery.toLowerCase();
    return q ? candidates.filter((d) => d.toLowerCase().includes(q) || projectName(d).toLowerCase().includes(q)) : candidates;
  }, [candidates, normalizedQuery]);

  useEffect(() => {
    if (window.matchMedia?.("(pointer: coarse)").matches) return;
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onCancel();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel]);

  async function browse() {
    setBrowsing(true);
    try {
      const res = await chooseDirectory(tr("选择要移动到的项目目录"));
      if (!res.cancelled && res.path) {
        onConfirm(res.path);
      }
    } catch {
      // 原生选择器不可用时用户仍可直接输入路径
    } finally {
      setBrowsing(false);
    }
  }

  function submit() {
    if (busy) return;
    if (isPathQuery) {
      onConfirm(normalizedQuery);
      return;
    }
    const target = filtered.find((d) => d === selected && d !== currentCwd) ?? filtered.find((d) => d !== currentCwd);
    if (target) onConfirm(target);
  }

  const canSubmit = !busy && (isPathQuery || Boolean(selected && selected !== currentCwd));

  return (
    <div
      className="confirm-backdrop move-session-backdrop"
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !busy) onCancel();
      }}
    >
      <div className="confirm-box move-session-box" role="dialog" aria-modal="true" aria-label={tr("移动到项目")}>
        <div className="confirm-title">
          <FolderInputIcon size={15} />
          {tr("移动到项目")}
        </div>
        <div className="confirm-desc">
          {count === 1
            ? tr("选择目标项目目录，会话历史与标题保持不变。")
            : tr("将选中的 {n} 个会话移动到目标项目目录，会话历史保持不变。", { n: count })}
        </div>

        <div className="move-session-search">
          <SearchIcon size={13} />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                submit();
              }
            }}
            placeholder={tr("搜索项目，或输入 / ~/ 路径回车…")}
            aria-label={tr("搜索目标项目")}
          />
        </div>

        <div className="move-session-list" role="listbox" aria-label={tr("目标项目列表")}>
          {isPathQuery && (
            <button
              type="button"
              className={`move-session-item${normalizedQuery !== currentCwd ? " selected" : ""}`}
              onClick={() => {
                if (!busy) onConfirm(normalizedQuery);
              }}
            >
              <FolderIcon size={14} />
              <span className="move-session-item-name">{tr("移动到「{path}」", { path: normalizedQuery })}</span>
            </button>
          )}
          {filtered.map((dir) => {
            const isCurrent = dir === currentCwd;
            const isDefault = dir === defaultCwd;
            return (
              <button
                key={dir}
                type="button"
                role="option"
                aria-selected={selected === dir}
                className={`move-session-item${selected === dir && !isCurrent ? " selected" : ""}`}
                disabled={isCurrent || busy}
                title={dir}
                onClick={() => setSelected(dir)}
                onDoubleClick={() => {
                  if (!isCurrent && !busy) onConfirm(dir);
                }}
              >
                {selected === dir && !isCurrent ? <FolderOpenIcon size={14} /> : <FolderIcon size={14} />}
                <span className="move-session-item-text">
                  <span className="move-session-item-name">{projectName(dir)}</span>
                  <span className="move-session-item-path">{dir}</span>
                </span>
                {isCurrent && <span className="move-session-badge">{tr("当前项目")}</span>}
                {!isCurrent && isDefault && <span className="move-session-badge">{tr("默认")}</span>}
              </button>
            );
          })}
          {!isPathQuery && filtered.length === 0 && (
            <div className="move-session-empty">{tr("没有匹配的项目，可直接输入完整路径")}</div>
          )}
        </div>

        <div className="confirm-actions move-session-actions">
          <button type="button" className="confirm-btn" disabled={browsing || busy} onClick={() => void browse()}>
            {tr("浏览目录…")}
          </button>
          <span className="move-session-actions-spacer" />
          <button type="button" className="confirm-btn" disabled={busy} onClick={onCancel}>
            {tr("取消")}
          </button>
          <button type="button" className="confirm-btn move-session-confirm" disabled={!canSubmit} onClick={submit}>
            {busy ? tr("移动中…") : tr("移动")}
          </button>
        </div>
      </div>
    </div>
  );
}
