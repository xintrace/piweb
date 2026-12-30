import { copyToClipboard } from "./clipboard";
import { t } from "./i18n";
import {
  buildMermaidConfig,
  mermaidErrorMessage,
  readMermaidPalette,
} from "./mermaidConfig";
import { THEME_CHANGE_EVENT } from "./stationPrefs";


export interface MermaidRenderResult {
  svg: string;
  width: number;
  height: number;
}

/** 当前主题标识：作为渲染缓存的键，主题切换后缓存自然失效 */
function currentThemeKey(): string {
  const root = document.documentElement;
  return root.dataset.theme || root.dataset.scheme || "light";
}

const MAX_CACHE_ENTRIES = 80;
const renderCache = new Map<string, MermaidRenderResult>();

function cacheGet(key: string): MermaidRenderResult | undefined {
  const hit = renderCache.get(key);
  if (!hit) return undefined;
  // 命中后移到末尾，近似 LRU
  renderCache.delete(key);
  renderCache.set(key, hit);
  return hit;
}

function cacheSet(key: string, value: MermaidRenderResult): void {
  if (renderCache.size >= MAX_CACHE_ENTRIES) {
    const oldest = renderCache.keys().next().value;
    if (oldest !== undefined) renderCache.delete(oldest);
  }
  renderCache.set(key, value);
}

let mermaidPromise: Promise<typeof import("mermaid")> | null = null;
function loadMermaid() {
  mermaidPromise ??= import("mermaid");
  return mermaidPromise;
}

// mermaid 渲染会共享内部状态，串行排队避免并发冲突
let renderQueue: Promise<void> = Promise.resolve();
let renderSeq = 0;

export interface RenderMermaidOptions {
  signal?: AbortSignal;
}

function abortError(): Error {
  return new DOMException("Mermaid render aborted", "AbortError");
}

/** 渲染 mermaid 源码为 SVG 字符串（带主题缓存与串行队列） */
export function renderMermaid(code: string, options: RenderMermaidOptions = {}): Promise<MermaidRenderResult> {
  const source = code.replace(/\r\n?/g, "\n").trim();
  if (!source) return Promise.reject(new Error("empty mermaid source"));
  const key = `${currentThemeKey()}\u0000${source}`;
  const cached = cacheGet(key);
  if (cached) return Promise.resolve(cached);
  if (options.signal?.aborted) return Promise.reject(abortError());

  const job = renderQueue.then(async () => {
    if (options.signal?.aborted) throw abortError();
    const hit = cacheGet(key);
    if (hit) return hit;
    const mod = await loadMermaid();
    const mermaid = mod.default ?? mod;
    const config = buildMermaidConfig(readMermaidPalette());
    const id = `piweb-mermaid-${++renderSeq}`;
    const result = await mermaid.render(id, source, { config });
    const rendered: MermaidRenderResult = {
      svg: result.svg,
      width: result.width,
      height: result.height,
    };
    cacheSet(key, rendered);
    return rendered;
  });
  // 队列不因单个失败而中断
  renderQueue = job.then(
    () => undefined,
    () => undefined,
  );
  return job;
}

/**
 * 把渲染结果挂载为 SVG 节点：用渲染尺寸覆盖 mermaid 的 width="100%" 与内联 max-width，
 * 让缩略图与放大预览都能通过 CSS 按比例缩放且小图不被放大。
 */
let mountSeq = 0;

/**
 * 把渲染结果挂载为 SVG 节点：用渲染尺寸覆盖 mermaid 的 width="100%" 与内联 max-width，
 * 让缩略图与放大预览都能通过 CSS 按比例缩放且小图不被放大。
 */
export function mountMermaidSvg(container: Element, result: MermaidRenderResult): SVGSVGElement | null {
  const doc = new DOMParser().parseFromString(result.svg, "text/html");
  const el = doc.querySelector("svg");
  if (!el) return null;
  const svgEl = document.importNode(el, true) as SVGSVGElement;
  svgEl.id = `piweb-mermaid-svg-${++mountSeq}`;
  if (result.width > 0) svgEl.setAttribute("width", String(result.width));
  if (result.height > 0) svgEl.setAttribute("height", String(result.height));
  svgEl.style.removeProperty("max-width");
  svgEl.style.removeProperty("width");
  svgEl.style.removeProperty("height");
  if (!svgEl.getAttribute("style")?.trim()) svgEl.removeAttribute("style");
  container.replaceChildren(svgEl);
  return svgEl;
}

let activeLightboxCleanup: (() => void) | null = null;
let activeLightboxOwner: string | null = null;

/** 关闭当前打开的 Mermaid 放大预览（若有）；传入 owner 时仅关闭该来源打开的弹层 */
export function closeMermaidLightbox(owner?: string): void {
  if (owner !== undefined && activeLightboxOwner !== owner) return;
  activeLightboxCleanup?.();
}

/**
 * 打开全屏 Mermaid 预览弹层：查看大图、切换原始大小、查看源码、复制源码。
 * 命令式创建 DOM（与 Markdown 命令式挂载方式一致），不依赖 React 状态。
 */
export function openMermaidLightbox(source: string, svgElement: Element, owner?: string): void {
  closeMermaidLightbox();
  activeLightboxOwner = owner ?? null;

  const overlay = document.createElement("div");
  overlay.className = "mermaid-modal";
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-modal", "true");
  overlay.setAttribute("aria-label", t("Mermaid 预览"));

  const panel = document.createElement("div");
  panel.className = "mermaid-modal-panel";

  const head = document.createElement("div");
  head.className = "mermaid-modal-head";
  const title = document.createElement("span");
  title.className = "mermaid-modal-title";
  title.textContent = t("Mermaid 预览");
  const actions = document.createElement("div");
  actions.className = "mermaid-modal-actions";

  const ZOOM_MIN = 0.05;
  const ZOOM_MAX = 4;
  const ZOOM_STEP = 0.25;

  const makeBtn = (label: string, cls = "mermaid-modal-btn") => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = cls;
    btn.textContent = label;
    return btn;
  };
  const zoomSlider = document.createElement("input");
  zoomSlider.type = "range";
  zoomSlider.className = "mermaid-modal-zoom-slider";
  zoomSlider.min = String(Math.round(ZOOM_MIN * 100));
  zoomSlider.max = String(Math.round(ZOOM_MAX * 100));
  zoomSlider.step = "1";
  zoomSlider.setAttribute("aria-label", t("缩放比例"));
  const zoomVal = document.createElement("span");
  zoomVal.className = "mermaid-modal-zoom-val";
  const fitBtn = makeBtn(t("适应窗口"));
  const sourceBtn = makeBtn(t("查看源码"));
  const copyBtn = makeBtn(t("复制"));
  const fullBtn = makeBtn(t("全屏"));
  const closeBtn = makeBtn(t("关闭"));
  const zoomGroup = document.createElement("span");
  zoomGroup.className = "mermaid-modal-zoom";
  zoomGroup.append(zoomSlider, zoomVal, fitBtn);
  actions.append(zoomGroup, sourceBtn, copyBtn, fullBtn, closeBtn);
  head.append(title, actions);

  const body = document.createElement("div");
  body.className = "mermaid-modal-body";
  const errorEl = document.createElement("div");
  errorEl.className = "mermaid-modal-error";
  errorEl.hidden = true;
  const preview = document.createElement("div");
  preview.className = "mermaid-modal-preview";
  preview.append(svgElement);
  const sourcePre = document.createElement("pre");
  sourcePre.className = "mermaid-modal-source";
  sourcePre.hidden = true;
  const codeEl = document.createElement("code");
  codeEl.textContent = source;
  sourcePre.append(codeEl);
  body.append(errorEl, preview, sourcePre);

  panel.append(head, body);
  overlay.append(panel);
  document.body.append(overlay);

  let showSource = false;
  let zoom: number | null = null;
  let currentSvg = svgElement as SVGElement;
  let disposed = false;
  let nativeFullscreen = false;

  // 适应窗口时图的实际显示比例：基于固定尺寸的弹层内容区，缩放时弹层大小不变
  const fitScale = () => {
    const naturalW = Number(currentSvg.getAttribute("width")) || 800;
    const naturalH = Number(currentSvg.getAttribute("height")) || 600;
    const cs = getComputedStyle(body);
    const padX = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
    const padY = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
    const availW = Math.max(100, body.clientWidth - padX);
    const availH = Math.max(100, body.clientHeight - padY);
    return Math.min(1, availW / naturalW, availH / naturalH);
  };

  const setZoomDisplay = (scale: number) => {
    const percent = Math.round(scale * 100);
    const minPercent = Math.round(ZOOM_MIN * 100);
    const maxPercent = Math.round(ZOOM_MAX * 100);
    zoomSlider.value = String(Math.min(maxPercent, Math.max(minPercent, percent)));
    zoomVal.textContent = `${percent}%`;
  };

  const applyZoom = () => {
    const naturalW = Number(currentSvg.getAttribute("width")) || 800;
    const naturalH = Number(currentSvg.getAttribute("height")) || 600;
    const scale = zoom ?? fitScale();
    currentSvg.style.width = `${Math.round(naturalW * scale)}px`;
    currentSvg.style.height = `${Math.round(naturalH * scale)}px`;
    currentSvg.style.maxWidth = "none";
    currentSvg.style.maxHeight = "none";
    currentSvg.style.margin = "0 auto";
    fitBtn.classList.toggle("on", zoom === null);
    setZoomDisplay(scale);
  };

  const setZoom = (next: number | null) => {
    if (next === null) {
      zoom = null;
    } else {
      zoom = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(next * 100) / 100));
    }
    applyZoom();
  };

  const setFullscreenState = (on: boolean) => {
    overlay.classList.toggle("is-fullscreen", on);
    fullBtn.textContent = t(on ? "退出全屏" : "全屏");
    fullBtn.setAttribute("aria-pressed", String(on));
    if (zoom === null) applyZoom();
  };

  const isFullscreen = () =>
    document.fullscreenElement === overlay || overlay.classList.contains("is-fullscreen");

  const enterFullscreen = async () => {
    if (typeof overlay.requestFullscreen === "function") {
      try {
        await overlay.requestFullscreen();
        return;
      } catch {
        // 浏览器拒绝或环境不支持时退回窗口内全屏
      }
    }
    setFullscreenState(true);
  };

  const exitFullscreen = async () => {
    if (document.fullscreenElement === overlay && typeof document.exitFullscreen === "function") {
      try {
        await document.exitFullscreen();
        return;
      } catch {
        // 忽略退出失败，继续清掉窗口内全屏状态
      }
    }
    setFullscreenState(false);
  };

  const onFullscreenChange = () => {
    if (document.fullscreenElement === overlay) {
      nativeFullscreen = true;
      setFullscreenState(true);
    } else if (nativeFullscreen) {
      nativeFullscreen = false;
      setFullscreenState(false);
    }
  };

  const close = () => {
    if (disposed) return;
    disposed = true;
    window.removeEventListener("keydown", onKeyDown);
    window.removeEventListener("resize", onWindowResize);
    window.removeEventListener(THEME_CHANGE_EVENT, onThemeChange);
    document.removeEventListener("fullscreenchange", onFullscreenChange);
    if (document.fullscreenElement === overlay && typeof document.exitFullscreen === "function") {
      void Promise.resolve(document.exitFullscreen()).catch(() => undefined);
    }
    overlay.remove();
    if (activeLightboxCleanup === close) {
      activeLightboxCleanup = null;
      activeLightboxOwner = null;
    }
  };

  const onWindowResize = () => {
    if (zoom === null) applyZoom();
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      if (isFullscreen()) {
        void exitFullscreen();
        return;
      }
      close();
      return;
    }
    if (showSource) return;
    if (e.key === "+" || e.key === "=") {
      e.preventDefault();
      setZoom((zoom ?? 1) + ZOOM_STEP);
    } else if (e.key === "-") {
      e.preventDefault();
      setZoom((zoom ?? 1) - ZOOM_STEP);
    } else if (e.key === "0") {
      e.preventDefault();
      setZoom(null);
    }
  };

  const onWheel = (e: WheelEvent) => {
    if (showSource || !(e.ctrlKey || e.metaKey || e.shiftKey)) return;
    const delta = e.deltaY !== 0 ? e.deltaY : e.deltaX;
    if (!delta) return;
    e.preventDefault();
    setZoom((zoom ?? 1) + (delta < 0 ? ZOOM_STEP : -ZOOM_STEP));
  };

  const refreshForTheme = async () => {
    try {
      const result = await renderMermaid(source);
      if (disposed) return;
      const el = mountMermaidSvg(preview, result);
      if (el) {
        currentSvg = el;
        applyZoom();
      }
      errorEl.hidden = true;
    } catch (err) {
      if (disposed) return;
      errorEl.textContent = t("Mermaid 渲染失败：{msg}", { msg: mermaidErrorMessage(err) });
      errorEl.hidden = false;
    }
  };

  const onThemeChange = () => {
    void refreshForTheme();
  };

  sourceBtn.addEventListener("click", () => {
    showSource = !showSource;
    preview.hidden = showSource;
    sourcePre.hidden = !showSource;
    sourceBtn.textContent = t(showSource ? "查看预览" : "查看源码");
  });

  zoomSlider.addEventListener("input", () => {
    setZoom(Number(zoomSlider.value) / 100);
  });
  fitBtn.addEventListener("click", () => setZoom(null));
  fullBtn.addEventListener("click", () => {
    if (isFullscreen()) void exitFullscreen();
    else void enterFullscreen();
  });
  overlay.addEventListener("wheel", onWheel, { passive: false });
  applyZoom();

  copyBtn.addEventListener("click", () => {
    void copyToClipboard(source).then((ok) => {
      if (!ok || disposed) return;
      copyBtn.textContent = t("已复制");
      copyBtn.classList.add("copied");
      window.setTimeout(() => {
        if (disposed) return;
        copyBtn.textContent = t("复制");
        copyBtn.classList.remove("copied");
      }, 1500);
    });
  });

  closeBtn.addEventListener("click", close);
  overlay.addEventListener("click", (e) => {
    if (e.target === overlay) close();
  });
  window.addEventListener("keydown", onKeyDown);
  window.addEventListener("resize", onWindowResize);
  window.addEventListener(THEME_CHANGE_EVENT, onThemeChange);
  document.addEventListener("fullscreenchange", onFullscreenChange);

  activeLightboxCleanup = close;
  closeBtn.focus();
}
