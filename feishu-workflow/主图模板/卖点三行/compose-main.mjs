// 主图合成：员工底图 + 三行卖点贴纸 → 闲鱼主图（3:4 或 1:1）
//
// 用法：
//   node compose-main.mjs --base=底图.jpg --style=toon --lines='["全网最低","包出票","信誉可查"]'
//   node compose-main.mjs --base=底图.jpg --style=solid --position=top --out=out/preview.jpg
//
// 规则：
//   - 底图接近方形（0.85–1.18）→ 1:1；竖图 → 3:4；横图 → 1:1（contain + 虚化背景）
//   - 贴纸宽度 = 画布宽 72%，默认底部居中，留 4.5% 边距；--position=top 可放顶部
//   - 输出 JPEG + json（比例/贴纸尺寸/位置）
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const STICKER = path.join(HERE, 'render-sticker.mjs');
const CACHE = path.join(HERE, 'cache');
const SVC = process.env.XIANYU_PLAYWRIGHT_SERVICE || '';
if (!SVC) {
  console.error('请设置环境变量 XIANYU_PLAYWRIGHT_SERVICE，指向 xianyu-playwright-service 目录（里面要有 node_modules/sharp 和 playwright）');
  process.exit(2);
}
const req = createRequire(SVC.replace(/\\/g, '/') + '/package.json');
const sharp = req('sharp');

const arg = {};
for (const a of process.argv.slice(2)) {
  const i = a.indexOf('=');
  if (i > 0) arg[a.slice(0, i).replace(/^-+/, '')] = a.slice(i + 1);
}
if (!arg.base) { console.error('缺少 --base=底图路径'); process.exit(2); }
const basePath = path.resolve(arg.base);
if (!fs.existsSync(basePath)) { console.error('底图不存在: ' + basePath); process.exit(2); }

const style = (arg.style || 'toon').toLowerCase();
if (!['toon', 'solid'].includes(style)) { console.error('style 只支持 toon / solid'); process.exit(2); }
let lines = null;
if (arg.lines) {
  try { lines = JSON.parse(arg.lines); } catch { console.error('--lines 必须是 JSON 数组'); process.exit(2); }
}
if (lines && (!Array.isArray(lines) || lines.length !== 3 || lines.some((x) => !String(x).trim()))) {
  console.error('--lines 必须正好 3 行'); process.exit(2);
}
const position = (arg.position || 'bottom').toLowerCase();
if (!['top', 'bottom'].includes(position)) { console.error('position 只支持 top / bottom'); process.exit(2); }
// 版式：bottom/top/band/center；不传时沿用 position
const layout = (arg.layout || position).toLowerCase();
if (!['bottom', 'top', 'band', 'center'].includes(layout)) { console.error('layout 只支持 bottom/top/band/center'); process.exit(2); }

const out = path.resolve(arg.out || path.join(HERE, 'samples', `main-${style}.jpg`));
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.mkdirSync(CACHE, { recursive: true });

// 贴纸缓存：同样风格+文案只渲染一次
const key = crypto.createHash('sha1').update(JSON.stringify({ style, lines, v: 2 })).digest('hex').slice(0, 12);
const stickerPath = path.join(CACHE, `${style}-${key}.png`);
if (!fs.existsSync(stickerPath)) {
  const args = [STICKER, `--style=${style}`, `--out=${stickerPath}`];
  if (lines) args.push(`--lines=${JSON.stringify(lines)}`);
  execFileSync(process.execPath, args, { stdio: 'inherit' });
}
const sticker = await sharp(stickerPath).metadata();
const stW = sticker.width, stH = sticker.height;

// 底图比例
const src = sharp(basePath).rotate();
const m = await src.metadata();
const r = m.width / m.height;
// 默认按底图选比例；可显式 --ratio=3:4 / 1:1
const ratio = (arg.ratio || (r < 0.85 ? '3:4' : '1:1')).toLowerCase();
if (!['3:4', '1:1'].includes(ratio)) { console.error('ratio 只支持 3:4 / 1:1'); process.exit(2); }
const W = 1440, H = ratio === '1:1' ? 1440 : 1920;
const fit = (arg.fit || (ratio === '1:1' && r > 1.18 ? 'contain' : 'cover')).toLowerCase();
if (!['cover', 'contain'].includes(fit)) { console.error('fit 只支持 cover / contain'); process.exit(2); }

// 画布：cover 或 contain + 背景（blur 默认；solid 用深色底）
let canvas;
if (fit === 'contain') {
  let bg;
  if (arg.bg === 'solid') {
    bg = await sharp({ create: { width: W, height: H, channels: 3, background: '#101014' } }).png().toBuffer();
  } else {
    bg = await src.clone().resize(W, H, { fit: 'cover' }).blur(26).modulate({ brightness: 0.55 }).toBuffer();
  }
  const fg = await src.clone().resize(W, H, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();
  canvas = await sharp(bg).composite([{ input: fg, left: 0, top: 0 }]).png().toBuffer();
} else {
  canvas = await src.resize(W, H, { fit: 'cover', position: 'centre' }).png().toBuffer();
}

// 贴纸缩放 + 定位
const scalePct = arg.scale ? Number(arg.scale) : 0.56; // 0.2–0.9
if (!(scalePct >= 0.2 && scalePct <= 0.9)) { console.error('--scale 需在 0.2–0.9'); process.exit(2); }
const targetW = Math.round(W * scalePct);
const scale = targetW / stW;
const sw = targetW, sh = Math.round(stH * scale);
const resizedSticker = await sharp(stickerPath).resize(sw, sh).png().toBuffer();
const pad = Math.round(H * 0.045);
const left = Math.round((W - sw) / 2);
let top;
const layers = [];
if (layout === 'band') {
  // 底部深色横幅（文字压在上面，不糊脸/不糊日期）
  const bandH = Math.min(H, sh + pad * 2);
  const bandTop = H - bandH;
  const bg = await sharp({ create: { width: W, height: bandH, channels: 4, background: { r: 10, g: 10, b: 14, alpha: 0.80 } } }).png().toBuffer();
  layers.push({ input: bg, left: 0, top: bandTop });
  const line = await sharp({ create: { width: W, height: 4, channels: 3, background: '#C9A063' } }).png().toBuffer();
  layers.push({ input: line, left: 0, top: bandTop });
  top = bandTop + pad;
} else if (layout === 'center') {
  const veil = await sharp({ create: { width: W, height: H, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0.32 } } }).png().toBuffer();
  layers.push({ input: veil, left: 0, top: 0 });
  top = Math.round((H - sh) / 2);
} else if (layout === 'top') {
  top = pad;
} else {
  top = H - sh - pad;
}
layers.push({ input: resizedSticker, left, top });

const final = await sharp(canvas)
  .composite(layers)
  .jpeg({ quality: 92, chromaSubsampling: '4:4:4' })
  .toBuffer();

fs.writeFileSync(out, final);
const info = {
  base: basePath, ratio, canvas: { width: W, height: H }, style,
  lines: lines || 'default', position, layout, sticker: { width: sw, height: sh, left, top }, out,
};
fs.writeFileSync(out.replace(/\.(jpe?g|png)$/i, '') + '.json', JSON.stringify(info, null, 2) + '\n', 'utf8');
console.log(JSON.stringify(info));

