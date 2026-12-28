import { memo, useEffect, useId, useMemo, useRef } from "react";
import { Marked, Tokenizer } from "marked";
import DOMPurify from "dompurify";
import { copyToClipboard } from "./clipboard";
import { formatFileLinkTarget, parseFileLinkHref, parseInlinePathTarget } from "./fileLinks";
import { useT } from "./i18n";
import {
  closeMermaidLightbox,
  mountMermaidSvg,
  openMermaidLightbox,
  renderMermaid,
} from "./mermaid";
import {
  MERMAID_PREVIEW_HEIGHT_DEFAULT,
  clampMermaidPreviewHeight,
  clearMermaidPreviewHeight,
  isMermaidLang,
  mermaidErrorMessage,
  readMermaidPreviewHeight,
  saveMermaidPreviewHeight,
} from "./mermaidConfig";
import { splitMarkdownBlocks } from "./markdownBlocks";
import { THEME_CHANGE_EVENT } from "./stationPrefs";

// highlight.js 体积较大，按需加载（首次遇到代码块时才下载）
let hljsPromise: Promise<typeof import("highlight.js/lib/common")> | null = null;
function loadHljs() {
  hljsPromise ??= import("highlight.js/lib/common");
  return hljsPromise;
}

const md = new Marked({
  gfm: true,
  breaks: true,
  renderer: {
    // 外部链接新窗口打开，且不把 opener 交出去；file:// 本地文件链接交给应用内文件查看器
    link({ href, title, tokens }) {
      const text = this.parser.parseInline(tokens);
      const raw = href ?? "";
      const file = parseFileLinkHref(raw);
      if (file) {
        const attrs = [
          'href="#"',
          'class="file-link"',
          `data-file-path="${escapeAttr(file.path)}"`,
          file.line ? `data-file-line="${file.line}"` : "",
          file.endLine ? `data-file-end-line="${file.endLine}"` : "",
          `title="${escapeAttr(title || formatFileLinkTarget(file))}"`,
        ].filter(Boolean);
        return `<a ${attrs.join(" ")}>${text}</a>`;
      }
      const rawHref = /^(https?:|mailto:|#)/i.test(raw) ? raw : "#";
      const safe = escapeAttr(rawHref);
      return `<a href="${safe}"${title ? ` title="${escapeAttr(title)}"` : ""} target="_blank" rel="noreferrer noopener">${text}</a>`;
    },
    // 行内代码里的本地路径（如 outputs/a.xmind）渲染为可点击文件链接，保留代码样式
    codespan({ text }) {
      const target = parseInlinePathTarget(text);
      if (!target) return `<code>${escapeAttr(text)}</code>`;
      const attrs = [
        'href="#"',
        'class="file-link file-path-link"',
        `data-file-path="${escapeAttr(target.path)}"`,
        target.line ? `data-file-line="${target.line}"` : "",
        target.endLine ? `data-file-end-line="${target.endLine}"` : "",
        `title="${escapeAttr(formatFileLinkTarget(target))}"`,
      ].filter(Boolean);
      return `<a ${attrs.join(" ")}><code>${escapeAttr(text)}</code></a>`;
    },
  },
});

// GFM 裸链接默认只回退 ASCII 标点，会把紧跟的中文括号/句号/汉字或反引号吞进 URL，
// 导致端口或路径损坏（点击后导航失败甚至 about:blank#blocked）。截断到首个非 ASCII 或反引号前，
// 剩余字符仍留在源码里由 lexer 继续解析为普通文本或行内代码。
md.use({
  tokenizer: {
    url(src: string) {
      const token = Tokenizer.prototype.url.call(this, src);
      if (!token || token.type !== "link" || !token.autolink) return token;
      const match = /[^\x00-\x7F`]/.exec(token.raw);
      if (!match) return token;
      const clean = token.raw.slice(0, match.index);
      return {
        ...token,
        raw: clean,
        text: clean,
        href: clean,
        tokens: [{ type: "text", raw: clean, text: clean }],
      };
    },
  },
});

function escapeAttr(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** 把文本渲染为安全 HTML（截断流式时未闭合的代码块会自动补全由 marked 处理） */
export function renderMarkdown(text: string): string {
  const raw = md.parse(text, { async: false }) as string;
  return DOMPurify.sanitize(raw, { ADD_ATTR: ["target"] });
}

/**
 * 单个顶层块：memo 后已完成块在后续 token 到达时不再重新 parse / DOM 替换 / 高亮。
 * span.md-seg 使用 display: contents，不产生额外布局盒子，因此布局与整段渲染一致。
 */
const MarkdownSegment = memo(function MarkdownSegment({ text }: { text: string }) {
  const tr = useT();
  const html = useMemo(() => renderMarkdown(text), [text]);
  const ref = useRef<HTMLSpanElement>(null);
  // 用 DOMParser 解析已经 DOMPurify 清洗的 HTML 并挂载节点，避免直接写 innerHTML
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let cancelled = false;
    const doc = new DOMParser().parseFromString(html, "text/html");
    const nodes = Array.from(doc.body.childNodes).map((n) => document.importNode(n, true));
    el.replaceChildren(...nodes);
    // 代码块：包一层带语言标签与复制按钮的 header，并对已知语言做语法高亮；
    // mermaid 块额外提供缩略图预览、源码切换与放大查看
    const blocks: { code: HTMLElement; lang: string }[] = [];
    const mermaidBlocks: {
      block: HTMLElement;
      sourcePre: HTMLElement;
      preview: HTMLElement;
      thumb: HTMLElement;
      resize: HTMLElement;
      errorNote: HTMLElement;
      toggle: HTMLButtonElement;
      source: string;
    }[] = [];
    el.querySelectorAll("pre").forEach((pre) => {
      const code = pre.querySelector("code");
      if (!code || pre.parentElement?.classList.contains("code-block")) return;
      const langMatch = /(?:^|\s)language-([\w+#.-]+)/.exec(code.className);
      const lang = langMatch?.[1] ?? "";
      const mermaid = isMermaidLang(lang);
      const wrap = document.createElement("div");
      wrap.className = mermaid ? "code-block mermaid-block" : "code-block";
      const head = document.createElement("div");
      head.className = "code-head";
      const label = document.createElement("span");
      label.className = "code-lang";
      label.textContent = lang || "text";
      const actions = document.createElement("span");
      actions.className = "code-actions";
      let toggle: HTMLButtonElement | null = null;
      if (mermaid) {
        toggle = document.createElement("button");
        toggle.type = "button";
        toggle.className = "mermaid-toggle";
        toggle.hidden = true;
        toggle.textContent = tr("查看源码");
        actions.append(toggle);
      }
      const copy = document.createElement("button");
      copy.type = "button";
      copy.className = "code-copy";
      copy.textContent = tr("复制");
      actions.append(copy);
      head.append(label, actions);
      pre.parentNode?.insertBefore(wrap, pre);
      if (mermaid && toggle) {
        const sourcePre = pre as HTMLElement;
        sourcePre.classList.add("mermaid-source");
        const source = (code.textContent ?? "").replace(/\r\n?/g, "\n").trim();
        const errorNote = document.createElement("div");
        errorNote.className = "mermaid-error-note";
        errorNote.hidden = true;
        const preview = document.createElement("div");
        preview.className = "mermaid-preview";
        preview.hidden = true;
        const thumb = document.createElement("div");
        thumb.className = "mermaid-thumb";
        thumb.title = tr("点击放大查看");
        const resize = document.createElement("div");
        resize.className = "mermaid-resize";
        resize.title = tr("拖拽调整预览大小，双击恢复默认");
        resize.setAttribute("role", "separator");
        resize.setAttribute("aria-orientation", "horizontal");
        resize.setAttribute("aria-label", tr("调整 Mermaid 预览高度"));
        resize.tabIndex = 0;
        const resizeHint = document.createElement("span");
        resizeHint.className = "mermaid-resize-hint";
        resizeHint.textContent = tr("拖拽或 Shift+滚轮缩放");
        resize.append(resizeHint);
        preview.append(thumb, resize);
        // 每张图按源码 hash 记住手动调整过的高度
        const savedHeight = readMermaidPreviewHeight(source);
        if (savedHeight !== null) {
          wrap.style.setProperty("--mermaid-preview-h", `${savedHeight}px`);
          wrap.classList.add("is-resized");
        }
        wrap.append(head, errorNote, preview, sourcePre);
        mermaidBlocks.push({
          block: wrap,
          sourcePre,
          preview,
          thumb,
          resize,
          errorNote,
          toggle,
          source,
        });
      } else {
        wrap.append(head, pre);
        if (lang) blocks.push({ code, lang });
      }
    });
    if (blocks.length > 0) {
      void loadHljs()
        .then((mod) => {
          if (cancelled) return;
          const hljs = mod.default;
          for (const { code, lang } of blocks) {
            const source = code.textContent ?? "";
            if (source.length === 0 || source.length >= 60000) continue;
            if (!hljs.getLanguage(lang)) continue;
            try {
              hljs.highlightElement(code);
            } catch {
              // 高亮失败不影响文本展示
            }
          }
        })
        .catch(() => {
          // 代码高亮模块加载失败时保持未高亮文本
        });
    }
    // mermaid 代码块：防抖后渲染为缩略图，支持切换源码与点击放大
    const mermaidCleanups: (() => void)[] = [];
    for (const item of mermaidBlocks) {
      const { block, sourcePre, preview, thumb, resize, errorNote, toggle, source } = item;
      if (!source) continue;
      let disposed = false;
      let timer: number | null = null;
      let errorTimer: number | null = null;
      let controller: AbortController | null = null;

      // 拖拽预览底部手柄调整高度（上下键 24px 步进，Home/双击恢复默认）
      let drag: { pointerId: number; startY: number; startHeight: number; lastHeight: number } | null = null;
      const applyPreviewHeight = (height: number, persist: boolean) => {
        const clamped = clampMermaidPreviewHeight(height);
        block.style.setProperty("--mermaid-preview-h", `${clamped}px`);
        block.classList.add("is-resized");
        if (persist) saveMermaidPreviewHeight(source, clamped);
        return clamped;
      };
      const resetPreviewHeight = () => {
        block.style.removeProperty("--mermaid-preview-h");
        block.classList.remove("is-resized");
        clearMermaidPreviewHeight(source);
      };
      const onResizePointerDown = (e: PointerEvent) => {
        if (e.pointerType === "mouse" && e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        const startHeight = thumb.getBoundingClientRect().height;
        drag = { pointerId: e.pointerId, startY: e.clientY, startHeight, lastHeight: startHeight };
        resize.setPointerCapture(e.pointerId);
        block.classList.add("is-resizing");
      };
      const onResizePointerMove = (e: PointerEvent) => {
        if (!drag || e.pointerId !== drag.pointerId) return;
        e.preventDefault();
        drag.lastHeight = applyPreviewHeight(drag.startHeight + (e.clientY - drag.startY), false);
      };
      const onResizeEnd = (e: PointerEvent) => {
        if (!drag || e.pointerId !== drag.pointerId) return;
        const { pointerId, lastHeight } = drag;
        drag = null;
        block.classList.remove("is-resizing");
        if (resize.hasPointerCapture(pointerId)) resize.releasePointerCapture(pointerId);
        saveMermaidPreviewHeight(source, lastHeight);
      };
      const onResizeKeyDown = (e: KeyboardEvent) => {
        if (e.key !== "ArrowUp" && e.key !== "ArrowDown" && e.key !== "Home") return;
        e.preventDefault();
        if (e.key === "Home") {
          resetPreviewHeight();
          return;
        }
        const current = thumb.getBoundingClientRect().height || MERMAID_PREVIEW_HEIGHT_DEFAULT;
        applyPreviewHeight(current + (e.key === "ArrowDown" ? 24 : -24), true);
      };
      resize.addEventListener("pointerdown", onResizePointerDown);
      resize.addEventListener("pointermove", onResizePointerMove);
      resize.addEventListener("pointerup", onResizeEnd);
      resize.addEventListener("pointercancel", onResizeEnd);
      resize.addEventListener("dblclick", resetPreviewHeight);
      resize.addEventListener("keydown", onResizeKeyDown);
      // Shift + 滚轮：缩放聊天页预览（改变高度，图等比缩放），普通滚轮保持页面滚动
      let wheelSaveTimer: number | null = null;
      let wheelHeight = 0;
      const onPreviewWheel = (e: WheelEvent) => {
        if (!e.shiftKey) return;
        const delta = e.deltaY !== 0 ? e.deltaY : e.deltaX;
        if (!delta) return;
        e.preventDefault();
        const current = thumb.getBoundingClientRect().height || MERMAID_PREVIEW_HEIGHT_DEFAULT;
        wheelHeight = applyPreviewHeight(current * Math.exp(-delta * 0.0015), false);
        if (wheelSaveTimer !== null) window.clearTimeout(wheelSaveTimer);
        wheelSaveTimer = window.setTimeout(() => {
          wheelSaveTimer = null;
          saveMermaidPreviewHeight(source, wheelHeight);
        }, 200);
      };
      preview.addEventListener("wheel", onPreviewWheel, { passive: false });

      const clearErrorTimer = () => {
        if (errorTimer !== null) {
          window.clearTimeout(errorTimer);
          errorTimer = null;
        }
      };

      const showError = (msg: string) => {
        block.classList.remove("is-preview");
        block.classList.add("is-error");
        delete block.dataset.mode;
        preview.hidden = true;
        sourcePre.hidden = false;
        toggle.hidden = true;
        errorNote.hidden = false;
        errorNote.textContent = tr("Mermaid 渲染失败：{msg}", { msg });
      };

      const render = async () => {
        clearErrorTimer();
        controller?.abort();
        const ctrl = new AbortController();
        controller = ctrl;
        try {
          const result = await renderMermaid(source, { signal: ctrl.signal });
          if (disposed || ctrl.signal.aborted) return;
          const svgEl = mountMermaidSvg(thumb, result);
          if (!svgEl) throw new Error("invalid svg");
          block.classList.remove("is-error");
          errorNote.hidden = true;
          toggle.hidden = false;
          if (block.dataset.mode === "source") {
            block.classList.remove("is-preview");
            preview.hidden = true;
            sourcePre.hidden = false;
            toggle.textContent = tr("查看预览");
          } else {
            block.dataset.mode = "preview";
            block.classList.add("is-preview");
            preview.hidden = false;
            sourcePre.hidden = true;
            toggle.textContent = tr("查看源码");
          }
        } catch (err) {
          if (disposed || ctrl.signal.aborted) return;
          if (err instanceof DOMException && err.name === "AbortError") return;
          const msg = mermaidErrorMessage(err);
          // 延迟展示错误：流式输出中代码尚未写完时会短暂解析失败，
          // 若期间文本继续更新，effect 重建会清掉定时器，避免错误提示闪烁
          clearErrorTimer();
          errorTimer = window.setTimeout(() => {
            errorTimer = null;
            if (!disposed) showError(msg);
          }, 600);
        }
      };

      const schedule = (delay: number) => {
        if (timer !== null) window.clearTimeout(timer);
        timer = window.setTimeout(() => {
          timer = null;
          void render();
        }, delay);
      };

      // 初始先显示源码，稳定后渲染成功再切为缩略图（流式输出时不会闪烁半截图）
      schedule(140);
      const onThemeChange = () => schedule(0);
      window.addEventListener(THEME_CHANGE_EVENT, onThemeChange);
      mermaidCleanups.push(() => {
        disposed = true;
        controller?.abort();
        if (timer !== null) window.clearTimeout(timer);
        clearErrorTimer();
        if (wheelSaveTimer !== null) {
          window.clearTimeout(wheelSaveTimer);
          saveMermaidPreviewHeight(source, wheelHeight);
        }
        resize.removeEventListener("pointerdown", onResizePointerDown);
        resize.removeEventListener("pointermove", onResizePointerMove);
        resize.removeEventListener("pointerup", onResizeEnd);
        resize.removeEventListener("pointercancel", onResizeEnd);
        resize.removeEventListener("dblclick", resetPreviewHeight);
        resize.removeEventListener("keydown", onResizeKeyDown);
        preview.removeEventListener("wheel", onPreviewWheel);
        window.removeEventListener(THEME_CHANGE_EVENT, onThemeChange);
      });
    }

    return () => {
      cancelled = true;
      for (const cleanup of mermaidCleanups) cleanup();
    };
  }, [html, tr]);

  return <span className="md-seg" ref={ref} />;
});

export type OpenFileHandler = (path: string, line?: number, endLine?: number) => void;

/** 渲染 Markdown：按顶层块切分并 memo，流式更新只重算最后一个块 */
export const Markdown = memo(function Markdown({ text, onOpenFile }: { text: string; onOpenFile?: OpenFileHandler }) {
  const tr = useT();
  const ownerId = useId();
  const blocks = useMemo(() => splitMarkdownBlocks(text), [text]);

  // 仅当打开预览的本组件卸载时关闭弹层，避免其它消息卸载误关
  useEffect(() => () => closeMermaidLightbox(ownerId), [ownerId]);

  function onCopyClick(e: React.MouseEvent<HTMLDivElement>) {
    const target = e.target as HTMLElement;
    const fileLink = target.closest?.("a.file-link") as HTMLAnchorElement | null;
    if (fileLink) {
      // 本地文件链接不打开新标签页；没有打开能力时（如只读围观页）保持无操作
      e.preventDefault();
      const path = fileLink.dataset.filePath;
      if (!path || !onOpenFile) return;
      const line = Number(fileLink.dataset.fileLine) || undefined;
      const endLine = Number(fileLink.dataset.fileEndLine) || undefined;
      onOpenFile(path, line, endLine);
      return;
    }
    const toggle = target.closest?.(".mermaid-toggle") as HTMLButtonElement | null;
    if (toggle) {
      const block = toggle.closest(".mermaid-block") as HTMLElement | null;
      const preview = block?.querySelector(".mermaid-preview") as HTMLElement | null;
      const source = block?.querySelector(".mermaid-source") as HTMLElement | null;
      if (!block || !preview || !source) return;
      const toPreview = block.dataset.mode !== "preview";
      block.dataset.mode = toPreview ? "preview" : "source";
      block.classList.toggle("is-preview", toPreview);
      preview.hidden = !toPreview;
      source.hidden = toPreview;
      toggle.textContent = tr(toPreview ? "查看源码" : "查看预览");
      return;
    }
    const thumb = target.closest?.(".mermaid-thumb") as HTMLElement | null;
    if (thumb) {
      if (target.closest?.("a")) return;
      const block = thumb.closest(".mermaid-block");
      const svgEl = thumb.querySelector("svg");
      const source = block?.querySelector(".mermaid-source code")?.textContent ?? "";
      if (!svgEl || !source.trim()) return;
      openMermaidLightbox(source.replace(/\r\n?/g, "\n").trim(), svgEl.cloneNode(true) as Element, ownerId);
      return;
    }
    const btn = target.closest?.(".code-copy") as HTMLButtonElement | null;
    if (!btn) return;
    const code = btn.closest(".code-block")?.querySelector("pre code");
    const source = code?.textContent ?? "";
    if (!source) return;
    void copyToClipboard(source).then((ok) => {
      if (!ok) return;
      btn.textContent = tr("已复制");
      btn.classList.add("copied");
      window.setTimeout(() => {
        btn.textContent = tr("复制");
        btn.classList.remove("copied");
      }, 1500);
    });
  }

  return (
    <div className="md" onClick={onCopyClick}>
      {blocks.map((block, i) => (
        <MarkdownSegment key={i} text={block} />
      ))}
    </div>
  );
});
