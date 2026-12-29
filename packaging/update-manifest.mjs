#!/usr/bin/env node
// 生成桌面 app 的更新清单 latest.json（供 GitHub Release 上传，app 端检测更新使用）。
//
// 用法：
//   node packaging/update-manifest.mjs \
//     --base-url https://github.com/xintrace/piweb/releases/download/v0.3.0/ \
//     [--notes-file notes.md] [--version 0.3.0] \
//     packaging/macos/out/piweb-macos-arm64.zip packaging/macos/out/piweb-macos-x64.zip \
//     packaging/windows/out/piweb-windows-x64.zip
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

/** 从构建产物文件名映射平台/架构 key（与 server/versions.mjs selectUpdateAsset 对应） */
export function assetKeyForFile(fileName) {
  const name = basename(fileName);
  let m = name.match(/^piweb-macos-(arm64|x64)\.zip$/);
  if (m) return `darwin-${m[1]}`;
  m = name.match(/^piweb-windows-(arm64|x64)\.zip$/);
  if (m) return `win32-${m[1]}`;
  return null;
}

async function sha256File(path) {
  const hash = createHash("sha256");
  await new Promise((resolvePromise, reject) => {
    const stream = createReadStream(path);
    stream.on("error", reject);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("end", resolvePromise);
  });
  return hash.digest("hex");
}

export async function buildUpdateManifest({ version, baseUrl, notes = "", files = [] }) {
  if (!version) throw new Error("version is required");
  const prefix = `${String(baseUrl || "").replace(/\/+$/, "")}/`;
  const assets = {};
  for (const file of files) {
    const name = basename(file);
    const key = assetKeyForFile(name);
    if (!key) throw new Error(`无法识别安装包文件名：${name}`);
    if (assets[key]) throw new Error(`重复的平台安装包：${key}`);
    const st = await stat(file);
    assets[key] = {
      url: `${prefix}${encodeURIComponent(name)}`,
      sha256: await sha256File(file),
      size: st.size,
    };
  }
  if (Object.keys(assets).length === 0) throw new Error("至少需要一个安装包");
  return {
    version: String(version).trim().replace(/^v/i, ""),
    notes: String(notes || "").trim(),
    assets,
  };
}

async function main() {
  const args = process.argv.slice(2);
  const opts = { files: [] };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--version") opts.version = args[++i];
    else if (arg === "--base-url") opts.baseUrl = args[++i];
    else if (arg === "--notes") opts.notes = args[++i];
    else if (arg === "--notes-file") opts.notes = await readFile(args[++i], "utf8");
    else if (arg.startsWith("-")) {
      console.error(`unknown option: ${arg}`);
      process.exit(1);
    } else opts.files.push(arg);
  }
  const root = join(dirname(fileURLToPath(import.meta.url)), "..");
  const version = opts.version || JSON.parse(await readFile(join(root, "package.json"), "utf8")).version;
  const manifest = await buildUpdateManifest({
    version,
    baseUrl: opts.baseUrl,
    notes: opts.notes,
    files: opts.files,
  });
  process.stdout.write(`${JSON.stringify(manifest, null, 2)}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await main();
}
