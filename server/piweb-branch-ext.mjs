// 通过 pi `-e` 注入到普通会话 host 的内部扩展：
// 供「编辑重发」在原会话文件内调用 navigateTree 移动 leaf，而不是 fork 出第二个会话文件、重建整个 runtime。
// 同时把被替换掉的旧分支从会话树里裁剪掉：编辑重发是「替换」而非「分叉」，
// 否则每次编辑都会在分支切换菜单里多留一条旧分支。

import { installQuestionnaireOverride } from "./piweb-questionnaire-ext.mjs";

// 把会话树裁剪到当前 leaf 所在的祖先链，删除其它所有条目（含被编辑消息及其旧回复）。
// 直接操作 pi SessionManager 的内部条目并重写文件，保证 host 内存与磁盘一致。
function pruneToCurrentLeaf(ctx) {
  const sm = ctx?.sessionManager;
  if (!sm || !Array.isArray(sm.fileEntries)) return false;
  if (typeof sm._buildIndex !== "function" || typeof sm._rewriteFile !== "function") return false;
  const entries = sm.fileEntries;
  const byId = new Map();
  for (const e of entries) {
    if (e && e.id) byId.set(e.id, e);
  }
  const keep = new Set();
  let cur = sm.leafId ?? null;
  while (cur && byId.has(cur) && !keep.has(cur)) {
    keep.add(cur);
    cur = byId.get(cur).parentId ?? null;
  }
  const next = entries.filter((e) => !e || e.type === "session" || !e.id || keep.has(e.id));
  if (next.length === entries.length) return false;
  const leafId = sm.leafId ?? null;
  sm.fileEntries = next;
  sm._buildIndex();
  // _buildIndex 会把 leafId 重置为最后一条条目，这里恢复导航后的 leaf
  sm.leafId = leafId;
  sm.sessionNameCache = undefined;
  sm._rewriteFile();
  return true;
}

export default function piwebBranchExtension(pi) {
  installQuestionnaireOverride(pi);
  pi.registerCommand("piweb:branch", {
    description: "piweb internal: branch from the parent of a user message",
    handler: async (args, ctx) => {
      const targetId = args.trim();
      if (!targetId) return;
      try {
        const result = await ctx.navigateTree(targetId, { summarize: false });
        if (result?.cancelled) {
          ctx.ui.notify("分支已取消", "warning");
          return;
        }
        pruneToCurrentLeaf(ctx);
      } catch (err) {
        ctx.ui.notify(err instanceof Error ? err.message : String(err), "error");
      }
    },
  });
}
