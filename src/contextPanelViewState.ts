/** 文件查看器中的一个定位请求（来自 file:// 链接的 #Lx-Ly 锚点） */
export interface PanelLocate {
  line: number;
  endLine?: number;
  tick: number;
}

/** 文件查看器的显示模式 */
export type PanelViewerMode = "content" | "preview" | "diff";

/** 右侧文件面板中打开的一个文件标签页 */
export interface PanelFileTab {
  path: string;
  /** FileViewer 的读取基准目录；null 表示跟随当前会话 cwd（打开 cwd 外的绝对路径文件时为 "/"） */
  viewerCwd: string | null;
  locate: PanelLocate | null;
  /** 当前查看模式；null/缺省表示按文件类型决定默认模式 */
  mode?: PanelViewerMode | null;
  /** 外部模式请求的递增标记：变化时让已挂载的查看器切到 mode */
  modeTick?: number;
}

/** 标签页身份：同一路径在不同读取基准下视为不同标签页 */
export function fileTabId(path: string, viewerCwd: string | null): string {
  return `${viewerCwd ?? "\u0000"}\u0001${path}`;
}

/**
 * 打开或激活文件标签页。
 * 已存在相同标签页时更新其定位信息并复用（不重复追加），否则追加到末尾。
 */
export function openFileTab(
  tabs: PanelFileTab[],
  next: PanelFileTab,
): { tabs: PanelFileTab[]; activeKey: string } {
  const key = fileTabId(next.path, next.viewerCwd);
  const idx = tabs.findIndex((t) => fileTabId(t.path, t.viewerCwd) === key);
  if (idx < 0) {
    return { tabs: [...tabs, next], activeKey: key };
  }
  const prev = tabs[idx];
  const nextMode = next.mode ?? null;
  const modeChanged = nextMode !== (prev.mode ?? null);
  const updated = tabs.slice();
  updated[idx] = {
    ...prev,
    locate: next.locate,
    mode: nextMode,
    // 显式指定模式（如从 Diff 页签点击）时递增 tick，让已挂载的查看器切到目标模式
    ...(nextMode || modeChanged ? { modeTick: (prev.modeTick ?? 0) + 1 } : {}),
  };
  return { tabs: updated, activeKey: key };
}

/**
 * 关闭一个文件标签页。
 * 若关闭的是当前激活标签页，优先激活右侧相邻标签页，其次左侧；全部关闭后回到文件列表（activeKey 为 null）。
 */
export function closeFileTab(
  tabs: PanelFileTab[],
  activeKey: string | null,
  closingKey: string,
): { tabs: PanelFileTab[]; activeKey: string | null } {
  const idx = tabs.findIndex((t) => fileTabId(t.path, t.viewerCwd) === closingKey);
  if (idx < 0) {
    return { tabs, activeKey };
  }
  const next = tabs.filter((_, i) => i !== idx);
  if (activeKey !== closingKey) {
    return { tabs: next, activeKey };
  }
  const fallback = next[idx] ?? next[idx - 1] ?? null;
  return {
    tabs: next,
    activeKey: fallback ? fileTabId(fallback.path, fallback.viewerCwd) : null,
  };
}

/** 右侧文件面板按会话保存的查看状态 */
export interface PanelViewerState {
  cwd: string | null;
  dir: string;
  /** Diff 页签当前选中的变更文件 */
  diffPath: string | null;
  /** 文件页签打开的文件标签页（按打开顺序排列） */
  tabs: PanelFileTab[];
  /** 当前激活的标签页 id；null 表示正在显示文件列表 */
  activeKey: string | null;
}

export type PanelViewerSnapshot = Omit<PanelViewerState, "cwd">;

/**
 * 按会话 id 隔离右侧文件面板的查看状态。
 * 同一项目下多个会话 cwd 相同，切换会话时也应恢复各自打开的文件，而不是串用上一个会话的。
 */
export class PanelViewStateStore {
  private byKey = new Map<string, PanelViewerState>();

  private keyOf(sessionKey: string | null, cwd: string | null): string {
    return sessionKey ? `session:${sessionKey}` : `cwd:${cwd ?? ""}`;
  }

  /** 切换会话时保存旧会话的当前查看状态（幂等，可在渲染期间重复调用） */
  save(sessionKey: string | null, cwd: string | null, snapshot: PanelViewerSnapshot): void {
    this.byKey.set(this.keyOf(sessionKey, cwd), {
      ...snapshot,
      cwd,
      // 复制标签页时保持原有字段形状（仅深拷贝 locate），避免给未设置模式的标签页补出空字段
      tabs: snapshot.tabs.map((t) => ({ ...t, locate: t.locate ? { ...t.locate } : null })),
    });
  }

  /**
   * 读取目标会话的查看状态。
   * 草稿转正后 id 变化时，通过 sessionAliases（旧 id -> 新 id）把草稿下保存的状态迁移到新 id。
   * 若会话 cwd 已改变（如草稿中途切换目录），不恢复旧目录下的状态。
   */
  lookup(
    sessionKey: string | null,
    cwd: string | null,
    sessionAliases?: ReadonlyMap<string, string>,
  ): PanelViewerSnapshot | null {
    const key = this.keyOf(sessionKey, cwd);
    let hit = this.byKey.get(key);

    if (!hit && sessionKey && sessionAliases) {
      for (const [from, to] of sessionAliases) {
        if (to !== sessionKey || from === sessionKey) continue;
        const fromKey = this.keyOf(from, null);
        const legacy = this.byKey.get(fromKey);
        if (legacy) {
          this.byKey.delete(fromKey);
          this.byKey.set(key, legacy);
          hit = legacy;
          break;
        }
      }
    }

    if (!hit || hit.cwd !== cwd) return null;
    const activeKey =
      hit.activeKey && hit.tabs.some((t) => fileTabId(t.path, t.viewerCwd) === hit.activeKey)
        ? hit.activeKey
        : null;
    return {
      dir: hit.dir,
      diffPath: hit.diffPath,
      tabs: hit.tabs.map((t) => ({ ...t, locate: t.locate ? { ...t.locate } : null })),
      activeKey,
    };
  }
}
