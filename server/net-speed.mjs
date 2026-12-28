import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";

/** 物理网卡名过滤：排除回环、隧道与虚拟接口，避免同一流量被重复计数 */
function isPhysicalIface(name) {
  return /^(en|eth|wl|wlan|enp|ens|eno)/i.test(name);
}

/** 解析 macOS `netstat -ibn` 输出，返回物理网卡的累计收发字节数 */
export function parseDarwinNetstat(text) {
  let rx = 0;
  let tx = 0;
  for (const line of text.split("\n")) {
    const tokens = line.trim().split(/\s+/);
    if (tokens.length < 10) continue;
    const linkIdx = tokens.findIndex((t) => t.startsWith("<Link#"));
    if (linkIdx < 0) continue;
    if (!isPhysicalIface(tokens[0])) continue;
    // 地址列可能为空；取 <Link#> 之后的数字，最后 7 列依次为 Ipkts Ierrs Ibytes Opkts Oerrs Obytes Coll
    const nums = tokens.slice(linkIdx + 1).map(Number).filter((n) => Number.isFinite(n));
    if (nums.length < 7) continue;
    const seven = nums.slice(-7);
    rx += seven[2];
    tx += seven[5];
  }
  return { rx, tx };
}

/** 解析 Linux `/proc/net/dev`，返回物理网卡的累计收发字节数 */
export function parseProcNetDev(text) {
  let rx = 0;
  let tx = 0;
  for (const line of text.split("\n")) {
    const idx = line.indexOf(":");
    if (idx < 0) continue;
    const name = line.slice(0, idx).trim();
    if (!isPhysicalIface(name)) continue;
    const cols = line.slice(idx + 1).trim().split(/\s+/).map(Number);
    if (cols.length < 9 || !Number.isFinite(cols[0]) || !Number.isFinite(cols[8])) continue;
    rx += cols[0];
    tx += cols[8];
  }
  return { rx, tx };
}

async function readCounters() {
  if (process.platform === "linux") {
    return parseProcNetDev(await readFile("/proc/net/dev", "utf8"));
  }
  if (process.platform === "darwin") {
    const out = await new Promise((resolve, reject) => {
      execFile("netstat", ["-ibn"], { timeout: 2000, maxBuffer: 2 * 1024 * 1024 }, (err, stdout) => {
        if (err) reject(err);
        else resolve(String(stdout));
      });
    });
    return parseDarwinNetstat(out);
  }
  return null;
}

let last = null;
let cached = null;
let inflight = null;

/** 采样网卡计数差值，返回上传/下载字节每秒；平台不支持或首次采样返回 null */
export async function getNetSpeed() {
  const now = Date.now();
  if (cached && now - cached.at < 800) return cached.value;
  if (inflight) return inflight;
  inflight = (async () => {
    try {
      const counters = await readCounters();
      if (!counters) return null;
      const prev = last;
      last = { ...counters, at: now };
      if (!prev) return null;
      const dt = Math.max(0.001, (now - prev.at) / 1000);
      const value = {
        up: Math.max(0, (counters.tx - prev.tx) / dt),
        down: Math.max(0, (counters.rx - prev.rx) / dt),
      };
      cached = { at: now, value };
      return value;
    } catch {
      return null;
    } finally {
      inflight = null;
    }
  })();
  return inflight;
}
