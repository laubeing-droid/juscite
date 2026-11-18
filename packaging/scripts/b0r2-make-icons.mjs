#!/usr/bin/env node
/**
 * b0r2-make-icons.mjs — B0-R2 图标换装资产生成（ISSUES-02 关账）。
 *
 * 素材：工作区商标包 00-masters-svg/01-mark-graphic-bw.svg（CNIPA 锁定构图
 * 黑白主标，透明底 #111111），只换装不改构图。
 * 工具链：asar-src 内置 @napi-rs/canvas（win32-x64 二进制）SVG→PNG。
 * 产物：
 *   1. juscite-mark-bw-1024.png  —— 窗口/托盘/通知/应用内 logo 资产
 *      （原位替换 out/main/chunks/juscite-GmuWCdKI.png 与
 *       out/renderer/assets/juscite-GmuWCdKI.png，文件名不动=JS 引用零改动）
 *   2. icon.ico —— 多尺寸（256/128/64/48/32/16，PNG-in-ICO）供
 *      rcedit 写入 app-dir/Juscite.exe 与 electron-builder 安装器图标。
 *
 * 退出码 0 = 全部产物生成并抽验通过。
 */
import { readFileSync, writeFileSync, statSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const p = (...seg) => join(REPO, ...seg);
const SVG = p('..', 'juscite-trademark-2026-11-06-wordmark-oneline', '00-masters-svg', '01-mark-graphic-bw.svg');
const CANVAS_MOD = p('packaging', 'out', 'asar-src', 'juscite', 'node_modules', '@napi-rs', 'canvas', 'index.js');
const OUT_PNG = p('packaging', 'out', 'b0r2-assets', 'juscite-mark-bw-1024.png');
const OUT_ICO = p('packaging', 'out', 'b0r2-assets', 'icon.ico');

const { createCanvas, loadImage } = await import(
  new URL('file://' + CANVAS_MOD.split('\\').join('/')).href
);

const svgBuf = readFileSync(SVG);
const img = await loadImage(svgBuf);
if (img.width !== 1024 || img.height !== 1024) {
  throw new Error(`svg intrinsic size ${img.width}x${img.height} != 1024x1024`);
}

const renderPng = (size) => {
  const canvas = createCanvas(size, size);
  const ctx = canvas.getContext('2d');
  ctx.drawImage(img, 0, 0, size, size);
  return canvas.toBuffer('image/png');
};

const png1024 = renderPng(1024);
mkdirSync(dirname(OUT_PNG), { recursive: true });
writeFileSync(OUT_PNG, png1024);

// PNG-in-ICO multi-size icon (Vista+; electron-builder 与 rcedit 均收)
const SIZES = [256, 128, 64, 48, 32, 16];
const blobs = SIZES.map((s) => renderPng(s));
const header = Buffer.alloc(6);
header.writeUInt16LE(0, 0); // reserved
header.writeUInt16LE(1, 2); // type: icon
header.writeUInt16LE(SIZES.length, 4);
const entries = [];
let offset = 6 + 16 * SIZES.length;
SIZES.forEach((s, i) => {
  const e = Buffer.alloc(16);
  e.writeUInt8(s >= 256 ? 0 : s, 0); // width (0 = 256)
  e.writeUInt8(s >= 256 ? 0 : s, 1); // height
  e.writeUInt8(0, 2); // palette
  e.writeUInt8(0, 3); // reserved
  e.writeUInt16LE(1, 4); // planes
  e.writeUInt16LE(32, 6); // bpp
  e.writeUInt32LE(blobs[i].length, 8);
  e.writeUInt32LE(offset, 12);
  entries.push(e);
  offset += blobs[i].length;
});
writeFileSync(OUT_ICO, Buffer.concat([header, ...entries, ...blobs]));

// ---- 抽验：重读并断言 ----
const pngBack = readFileSync(OUT_PNG);
if (pngBack.readUInt32BE(16) !== 1024 || pngBack.readUInt32BE(20) !== 1024) {
  throw new Error('PNG dims mismatch');
}
const icoBack = readFileSync(OUT_ICO);
if (icoBack.readUInt16LE(2) !== 1 || icoBack.readUInt16LE(4) !== SIZES.length) {
  throw new Error('ICO header invalid');
}
const sha = (b) => createHash('sha256').update(b).digest('hex');
console.log(`B0R2-ICONS-OK`);
console.log(`png  ${OUT_PNG} ${pngBack.length}B sha256=${sha(pngBack)}`);
console.log(`ico  ${OUT_ICO} ${icoBack.length}B sha256=${sha(icoBack)} sizes=${SIZES.join('/')}`);
