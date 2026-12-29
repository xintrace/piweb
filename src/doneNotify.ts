import type { DoneSoundMode } from "./stationPrefs";

/** 两次完成提示音的最小间隔，避免多个会话同时结束连响 */
export const DONE_SOUND_MIN_INTERVAL_MS = 1500;

/** 纯函数：根据偏好、页面是否在后台与节流时间判断本次是否应播放提示音 */
export function shouldPlayDoneSound(
  mode: DoneSoundMode,
  inBackground: boolean,
  now: number,
  lastPlayedAt: number,
): boolean {
  if (mode === "off") return false;
  if (mode === "background" && !inBackground) return false;
  if (lastPlayedAt > 0 && now - lastPlayedAt < DONE_SOUND_MIN_INTERVAL_MS) return false;
  return true;
}

type AudioContextCtor = typeof AudioContext;

function getAudioContextCtor(): AudioContextCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as Window & { webkitAudioContext?: AudioContextCtor };
  return window.AudioContext ?? w.webkitAudioContext ?? null;
}

let sharedCtx: AudioContext | null = null;
let lastPlayedAt = 0;

function getSharedAudioContext(): AudioContext | null {
  if (sharedCtx) return sharedCtx;
  const Ctor = getAudioContextCtor();
  if (!Ctor) return null;
  try {
    sharedCtx = new Ctor();
  } catch {
    sharedCtx = null;
  }
  return sharedCtx;
}

function scheduleTone(ctx: AudioContext, freq: number, startAt: number, duration: number, peak: number): void {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = "sine";
  osc.frequency.setValueAtTime(freq, startAt);
  gain.gain.setValueAtTime(0.0001, startAt);
  gain.gain.exponentialRampToValueAtTime(peak, startAt + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.0001, startAt + duration);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(startAt);
  osc.stop(startAt + duration + 0.03);
}

/**
 * 播放任务完成提示音（清脆的「叮-咚」双音，无需外部音频文件）。
 * @param force 为 true 时跳过节流（设置页「试听」使用）
 */
export function playDoneSound(force = false): void {
  const now = Date.now();
  if (!force && !shouldPlayDoneSound("always", false, now, lastPlayedAt)) return;
  const ctx = getSharedAudioContext();
  if (!ctx) return;
  if (ctx.state === "suspended") {
    ctx.resume().catch(() => {});
  }
  const t0 = ctx.currentTime + 0.02;
  scheduleTone(ctx, 783.99, t0, 0.18, 0.14);
  scheduleTone(ctx, 1046.5, t0 + 0.11, 0.38, 0.16);
  lastPlayedAt = now;
}

/** 在用户手势（点击/按键）中预热并解锁 AudioContext，避免浏览器自动播放策略拦截提示音 */
export function primeDoneSound(): void {
  const ctx = getSharedAudioContext();
  if (ctx && ctx.state === "suspended") ctx.resume().catch(() => {});
}

const ICON_SIZE = 64;

let doneIconDataUrl: string | null = null;
let doneIconPromise: Promise<string> | null = null;
let desiredTabDone = false;

interface IconLinkSnapshot {
  href: string | null;
  type: string | null;
  sizes: string | null;
}

// 按元素记录初始属性，原地改 href（不删除/新建节点，避免 Chrome 图标缓存与增删竞态）
const iconSnapshots = new WeakMap<HTMLLinkElement, IconLinkSnapshot>();

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`failed to load icon: ${src}`));
    img.src = src;
  });
}

function drawCheckBadge(ctx: CanvasRenderingContext2D): void {
  const cx = ICON_SIZE * 0.73;
  const cy = ICON_SIZE * 0.73;
  const r = ICON_SIZE * 0.235;
  // 白底衬圈，把绿标与黑色 π 笔画隔开
  ctx.beginPath();
  ctx.arc(cx, cy, r + ICON_SIZE * 0.05, 0, Math.PI * 2);
  ctx.fillStyle = "#ffffff";
  ctx.fill();
  // 绿色圆底
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = "#16a34a";
  ctx.fill();
  // 白色对勾
  ctx.beginPath();
  ctx.moveTo(cx - r * 0.46, cy + r * 0.03);
  ctx.lineTo(cx - r * 0.1, cy + r * 0.38);
  ctx.lineTo(cx + r * 0.5, cy - r * 0.32);
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = ICON_SIZE * 0.058;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.stroke();
}

function buildDoneIconDataUrl(): Promise<string> {
  if (doneIconDataUrl) return Promise.resolve(doneIconDataUrl);
  if (doneIconPromise) return doneIconPromise;
  doneIconPromise = (async () => {
    const canvas = document.createElement("canvas");
    canvas.width = ICON_SIZE;
    canvas.height = ICON_SIZE;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("2d context unavailable");
    try {
      const img = await loadImage("/icon-192.png").catch(() => loadImage("/favicon.png"));
      ctx.drawImage(img, 0, 0, ICON_SIZE, ICON_SIZE);
    } catch {
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, ICON_SIZE, ICON_SIZE);
      ctx.fillStyle = "#111111";
      ctx.font = "bold 42px serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("π", ICON_SIZE / 2, ICON_SIZE / 2 + 2);
    }
    drawCheckBadge(ctx);
    doneIconDataUrl = canvas.toDataURL("image/png");
    return doneIconDataUrl;
  })().finally(() => {
    doneIconPromise = null;
  });
  return doneIconPromise;
}

function applyFaviconHref(href: string, snapshotMode: "done" | "default"): void {
  const links = Array.from(document.querySelectorAll<HTMLLinkElement>('link[rel~="icon"]'));
  if (!links.length && snapshotMode === "done") {
    // 极端情况下页面原本没有 icon link 时才补一个
    const link = document.createElement("link");
    link.rel = "icon";
    document.head.appendChild(link);
    links.push(link);
  }
  for (const link of links) {
    let snap = iconSnapshots.get(link);
    if (!snap && link.getAttribute("href") !== doneIconDataUrl) {
      snap = {
        href: link.getAttribute("href"),
        type: link.getAttribute("type"),
        sizes: link.getAttribute("sizes"),
      };
      iconSnapshots.set(link, snap);
    }
    if (snapshotMode === "done") {
      link.setAttribute("type", "image/png");
      link.setAttribute("sizes", `${ICON_SIZE}x${ICON_SIZE}`);
      link.setAttribute("href", href);
    } else {
      if (snap) {
        if (snap.href === null) link.removeAttribute("href");
        else link.setAttribute("href", snap.href);
        if (snap.type === null) link.removeAttribute("type");
        else link.setAttribute("type", snap.type);
        if (snap.sizes === null) link.removeAttribute("sizes");
        else link.setAttribute("sizes", snap.sizes);
      } else {
        link.setAttribute("href", href);
      }
    }
  }
}

/**
 * 切换浏览器 tab 的 favicon：任务在后台完成时显示「原图标 + 绿色对勾角标」，
 * 用户切回标签页（已读）后原地恢复默认 favicon。
 */
export function setTabDoneFavicon(active: boolean): Promise<void> | void {
  if (typeof document === "undefined") return;
  desiredTabDone = active;
  if (!active) {
    applyFaviconHref("/favicon.png", "default");
    return;
  }
  if (doneIconDataUrl) {
    applyFaviconHref(doneIconDataUrl, "done");
    return;
  }
  return buildDoneIconDataUrl()
    .then((href) => {
      if (desiredTabDone) applyFaviconHref(href, "done");
    })
    .catch(() => {});
}
