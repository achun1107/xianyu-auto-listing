// 卖点三行·透明贴纸渲染器
// 逆向自老板给的两张参考图：
//   toon  = 奶油字面 + 红内描边 + 黑外描边，整组 -8° 倾斜（参考图1）
//   solid = 实心朱红、极粗黑体，整组 -2° 倾斜（参考图2）
//
// 用法：
//   node render-sticker.mjs --style=toon
//   node render-sticker.mjs --style=solid --lines='["包出票","不跑票","无票立赔"]' --out=samples/solid.png
//
// 输出：
//   <out>                 透明贴纸 PNG（已裁掉透明边，四周留 24px）
//   <out 前缀>-preview.png 白底预览图（方便在飞书里看）
//   <out 前缀>.json        尺寸/行文本/字号等元数据
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SVC = process.env.XIANYU_PLAYWRIGHT_SERVICE || '';
if (!SVC) {
  console.error('请设置环境变量 XIANYU_PLAYWRIGHT_SERVICE，指向 xianyu-playwright-service 目录（里面要有 node_modules/sharp 和 playwright）');
  process.exit(2);
}
const req = createRequire(SVC.replace(/\\/g, '/') + '/package.json');
const { chromium } = req('playwright');
const sharp = req('sharp');

const DEFAULTS = {
  toon: ['全网最低', '包出票', '信誉可查'],
  solid: ['包出票', '不跑票', '无票立赔'],
};

const arg = {};
for (const a of process.argv.slice(2)) {
  const i = a.indexOf('=');
  if (i > 0) arg[a.slice(0, i).replace(/^-+/, '')] = a.slice(i + 1);
}
const style = (arg.style || 'solid').toLowerCase();
if (!DEFAULTS[style]) {
  console.error('style 只支持 toon / solid');
  process.exit(2);
}
let lines = DEFAULTS[style];
if (arg.lines) {
  try { lines = JSON.parse(arg.lines); } catch (e) { console.error('--lines 必须是 JSON 数组'); process.exit(2); }
}
if (!Array.isArray(lines) || lines.length !== 3 || lines.some((x) => !String(x).trim())) {
  console.error('必须正好 3 行非空文本');
  process.exit(2);
}
lines = lines.map((x) => String(x).trim());

const out = path.resolve(arg.out || path.join(HERE, 'samples', `${style}-default.png`));
fs.mkdirSync(path.dirname(out), { recursive: true });

// 画布与版式参数（逆向自 1280×1687 / 1279×1707 的参考图，放大到 1440×1920）
const W = 1440, H = 1920, CX = W / 2, CY = H / 2;
const maxChars = Math.max(...lines.map((l) => [...l].length));
// 长句（如 11 字卖点）必须自动缩小，否则会超出画布被裁掉；留出旋转/描边空间
const SAFE_WIDTH = 1060;
const fontSize = Math.max(48, Math.min(360, Math.floor(SAFE_WIDTH / maxChars)));
const pitch = Math.round(fontSize * 1.28);
const rotate = style === 'toon' ? -8 : -2;

const fontFile = path.join(HERE, 'fonts', 'ZCOOLKuaiLe-Regular.ttf');
const fontUrl = 'file:///' + fontFile.replace(/\\/g, '/');
const fontFamily = style === 'toon'
  ? `'ZCOOL KuaiLe','Noto Sans SC','Microsoft YaHei',sans-serif`
  : `'Noto Sans SC','Microsoft YaHei','SimHei',sans-serif`;

function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }

function textBlock(line, y) {
  const common = `x="${CX}" y="${y}" font-size="${fontSize}" text-anchor="middle" dominant-baseline="middle" letter-spacing="2"`;
  if (style === 'toon') {
    return [
      `<text ${common} fill="#F0EFD8" stroke="#180000" stroke-width="34" stroke-linejoin="round" paint-order="stroke">${esc(line)}</text>`,
      `<text ${common} fill="#F0EFD8" stroke="#D81818" stroke-width="20" stroke-linejoin="round" paint-order="stroke">${esc(line)}</text>`,
      `<text ${common} fill="#F0EFD8">${esc(line)}</text>`,
    ].join('\n');
  }
  return `<text ${common} fill="#C00018" font-weight="900">${esc(line)}</text>`;
}

const ys = [CY - pitch, CY, CY + pitch];
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
<style>
@font-face { font-family: 'ZCOOL KuaiLe'; src: url('${fontUrl}') format('truetype'); }
</style>
<g transform="rotate(${rotate} ${CX} ${CY})" font-family="${fontFamily}">
${lines.map((l, i) => textBlock(l, ys[i])).join('\n')}
</g>
</svg>`;

const html = `<!doctype html><html><head><meta charset="utf-8">
<style>html,body{margin:0;padding:0;background:transparent;} svg{display:block}</style>
</head><body>${svg}</body></html>`;

const tmpHtml = path.join(HERE, 'samples', `.render-${style}.html`);
fs.writeFileSync(tmpHtml, html, 'utf8');

const browser = await chromium.launch({ headless: true });
let png;
try {
  const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
  await page.goto('file:///' + tmpHtml.replace(/\\/g, '/'), { waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(120);
  png = await page.screenshot({ omitBackground: true, type: 'png' });
} finally {
  await browser.close();
  try { fs.unlinkSync(tmpHtml); } catch {}
}

// 裁掉透明边 + 留 24px
const trimmed = await sharp(png).trim().toBuffer({ resolveWithObject: true });
const pad = 24;
const sticker = await sharp(trimmed.data).extend({
  top: pad, bottom: pad, left: pad, right: pad,
  background: { r: 0, g: 0, b: 0, alpha: 0 },
}).png().toBuffer();
const preview = await sharp(sticker).flatten({ background: '#FFFFFF' }).png().toBuffer();

const base = out.replace(/\.png$/i, '');
fs.writeFileSync(out, sticker);
fs.writeFileSync(base + '-preview.png', preview);

const meta = await sharp(sticker).metadata();
const info = {
  style, lines, canvas: { width: W, height: H }, fontSize, pitch, rotate,
  sticker: { width: meta.width, height: meta.height },
  trimmedBox: trimmed.info, colors: style === 'toon'
    ? { fill: '#F0EFD8', innerStroke: '#D81818', outerStroke: '#180000', background: 'transparent' }
    : { fill: '#C00018', background: 'transparent' },
  font: style === 'toon' ? 'ZCOOL KuaiLe' : 'Noto Sans SC 900',
};
fs.writeFileSync(base + '.json', JSON.stringify(info, null, 2) + '\n', 'utf8');
console.log(JSON.stringify(info));

