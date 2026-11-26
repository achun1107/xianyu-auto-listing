/**
 * tools/collection-rotate.js —— 集合链接的「换标题」轮换（第 ④ 段：防沉睡）
 *
 * 为什么需要它：
 *   集合链接靠标题词吃搜索流量，但一条链接长期不动，平台会认为沉底；
 *   而且一批链接里总有几条被挤到零曝光。此时正确做法不是「下架重发」，
 *   而是【原地换标题】—— 保 itemId，擦亮计划不脱钩。
 *
 * 它做什么（默认只出建议，不改线上）：
 *   ① 读 collection-state.json（collection-audit 每次跑都会更新）
 *   ② 挑出该换的三类：零曝光 / N 天涨幅低于阈值 / 和其它条高度重复且浏览更低
 *   ③ 用 lib/collection 的词库生成新标题（避开线上所有现有标题 + 本批互相避开）
 *   ④ 拼出一条可以直接复制的 edit-item-title 批量命令
 *
 * 用法:
 *   node tools/collection-rotate.js                      # 出建议
 *   node tools/collection-rotate.js --days=7 --min-grow=0.05
 *   node tools/collection-rotate.js --max=3              # 最多给 3 条换
 *   node tools/collection-rotate.js --save               # 顺便写 rotate-plan-<时间>.json
 *
 * ⚠️ 本工具【不会】自己调 edit-item-title —— 改线上标题会触发重新审核，
 *    必须由人看过新标题再执行。命令会打印出来，复制即可。
 *
 * 前置：先跑 node tools/collection-audit.js 才会有状态文件（首次直接跑会说"没有历史"）。
 */
const fs = require('fs');
const path = require('path');
const {
  isCollection, similarity, buildTitle, LIB, TEMPLATES, TITLE_MAX,
} = require('../lib/collection');

const A = {};
process.argv.slice(2).forEach((a, i, arr) => {
  if (!a.startsWith('--')) return;
  const eq = a.indexOf('=');
  if (eq > 2) A[a.slice(2, eq)] = a.slice(eq + 1);
  else A[a.slice(2)] = (arr[i + 1] && !arr[i + 1].startsWith('--')) ? arr[i + 1] : true;
});

const ROOT = path.join(__dirname, '..');
const STATE = path.join(ROOT, 'collection-state.json');
const DAYS = Number(A.days || 7);
const MIN_GROW = Number(A['min-grow'] || 0.05);
const MAXSIM = Number(A['max-sim'] || 0.55);
const MAX_N = Number(A.max || 5);
const SAVE = !!A.save;

if (!fs.existsSync(STATE)) {
  console.log('❌ 还没有历史数据：' + path.relative(ROOT, STATE));
  console.log('   先跑一次 node tools/collection-audit.js（它会把浏览量和时间戳存下来）');
  process.exit(1);
}

let st;
try {
  // 【2026-11-26 修】容忍 BOM —— PowerShell 的 Out-File -Encoding UTF8 会写 BOM，
  //   手工改状态文件调试时必然踩到，JSON.parse 会报 "Unexpected token ﻿"。
  let raw = fs.readFileSync(STATE, 'utf8');
  if (raw.charCodeAt(0) === 0xFEFF) raw = raw.slice(1);
  st = JSON.parse(raw);
} catch (e) { console.log('❌ 状态文件读不出来：' + e.message); process.exit(1); }

const items = (st.items || []).filter((x) => isCollection(x.title));
if (!items.length) {
  console.log('状态文件里没有集合链接（可能上次跑时全是场次链接，或判定规则改了）。');
  process.exit(0);
}

const now = Date.now();
const ageDays = (x) => Math.max(0, Math.round((now - (x.at || now)) / 86400000));

// ── 找重复对（保浏览高的，换浏览低的）────────────────────
const dupDrop = new Set();
const dupPairs = [];
for (let i = 0; i < items.length; i++) {
  for (let j = i + 1; j < items.length; j++) {
    const s = similarity(items[i].title, items[j].title);
    if (s > 0.6) {
      const keep = (items[i].view || 0) >= (items[j].view || 0) ? items[i] : items[j];
      const drop = keep === items[i] ? items[j] : items[i];
      dupDrop.add(drop.id);
      dupPairs.push({ a: items[i], b: items[j], s: s, keep: keep, drop: drop });
    }
  }
}

// ── 分类：谁该换 ──────────────────────────────────────────
const need = [];
items.forEach((x) => {
  const v = x.view;
  const d = ageDays(x);
  let reason = '';
  if (v < 0) reason = '';                          // 抓不到的先不管（多半是登录态问题）
  else if (dupDrop.has(x.id)) reason = '和另一条高度重复，且浏览更低';
  else if (v === 0) reason = '零曝光';
  else if (d >= DAYS) {
    const prev = x.prevView;
    if (prev != null && prev > 0) {
      const grow = (v - prev) / prev;
      if (grow < MIN_GROW) reason = d + ' 天只涨 ' + (grow * 100).toFixed(0) + '%';
    } else {
      reason = '已 ' + d + ' 天没记录过变化';
    }
  }
  if (reason) need.push({ id: x.id, title: x.title, view: v, age: d, reason: reason });
});

need.sort((a, b) => (a.view - b.view));   // 先救最惨的
const todo = need.slice(0, MAX_N);

console.log('════ 集合链接轮换建议 ════\n');
console.log('  状态文件: ' + path.relative(ROOT, STATE) + '（' + items.length + ' 条集合链接，' +
  (st.at ? new Date(st.at).toLocaleString('zh-CN') : '时间未知') + ' 抓的）');
console.log('  规则: 零曝光 / ' + DAYS + ' 天涨幅 <' + (MIN_GROW * 100) + '% / 重复且浏览低');
console.log('  待换: ' + need.length + ' 条（本次处理 ' + todo.length + ' 条）\n');

if (dupPairs.length) {
  console.log('  重复对：');
  dupPairs.forEach((d) => {
    console.log('     ' + d.a.id + ' ↔ ' + d.b.id + '  相似度 ' + d.s.toFixed(2) +
      '   保 ' + d.keep.id + '（' + (d.keep.view || 0) + '）换 ' + d.drop.id + '（' + (d.drop.view || 0) + '）');
  });
  console.log('');
}

if (!todo.length) {
  console.log('  ✅ 没有需要换标题的 —— 都在涨，或者刚记录还没到天数门槛。');
  process.exit(0);
}

// ── 生成新标题（避开线上全部标题 + 本批互避）──────────────
const allTitles = items.map((x) => x.title);
const shuffle = (arr) => {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
};

const picks = [];
const seenPrefix = {};
// 先铺平所有组合、洗牌，再按「长度 ≥24」优先 —— 和 collection-plan 同一套理由：
// 太短的标题会被 publish-one 用固定补位词补到 30（' 全站全价位都可接' 之类），
// 一批链接被补成同一个尾巴，相似度反而上去。
const allCombos = LIB.前缀.flatMap((p) =>
  LIB.主体.flatMap((b) => LIB.平台.flatMap((l) => LIB.后缀.map((s) => ({ p, b, l, s })))));
const lenOf = (c) => buildTitle(c.p, c.b, c.l, c.s, TITLE_MAX).text.length;
const bagR = shuffle(allCombos);
const orderedR = bagR.filter((c) => lenOf(c) >= 24).concat(bagR.filter((c) => lenOf(c) < 24));

for (const c of orderedR) {
  if (picks.length >= todo.length) break;
  if (/全平台|全站/.test(c.b) && /全平台|全站/.test(c.l)) continue;
  const built = buildTitle(c.p, c.b, c.l, c.s, TITLE_MAX);
  const t = built.text;
  if (t.length > TITLE_MAX) continue;
  if ((seenPrefix[c.p] || 0) >= 2) continue;
  // 避开「线上全部现有标题」（包括这次不换的那些）
  if (allTitles.some((x) => similarity(x, t) > MAXSIM)) continue;
  // 本批互避
  if (picks.some((x) => similarity(x.title, t) > MAXSIM)) continue;
  // 也别和「这条自己的原标题」太像（换了等于没换）
  const self = todo[picks.length];
  if (self && similarity(self.title, t) > 0.75) continue;
  seenPrefix[c.p] = (seenPrefix[c.p] || 0) + 1;
  picks.push({ title: t, len: t.length, tpl: TEMPLATES[picks.length % TEMPLATES.length] });
}

if (picks.length < todo.length) {
  console.log('  ⚠️ 词库能凑出的不重复标题不够（要 ' + todo.length + ' 只凑到 ' + picks.length + '）');
  console.log('     可以把 --max-sim 放宽到 0.65，或者扩 lib/collection.js 的词库。');
}

// ── 打印对照 ──────────────────────────────────────────────
console.log('  换法：\n');
todo.forEach((x, i) => {
  const p = picks[i];
  console.log('  ' + (i + 1) + '. ' + x.id + '   ' + x.view + ' 浏览   ' + x.reason);
  console.log('     旧: ' + x.title);
  if (p) {
    console.log('     新: ' + p.title + '  [' + p.len + '字]');
  } else {
    console.log('     新: （词库凑不出，见上面的警告）');
  }
  console.log('');
});

// ── 拼批量命令 ────────────────────────────────────────────
const usable = todo.filter((_, i) => picks[i]);
if (usable.length) {
  const ids = usable.map((x) => x.id).join(',');
  const titles = picks.slice(0, usable.length).map((p) => p.title).join('|');
  console.log('════ 可执行命令 ════\n');
  console.log('  # ① 先预演（不改线上）');
  console.log('  node tools/edit-item-title.js --store="' + (st.store || '好易美代拍') + '" --ids=' + ids);
  console.log('  node tools/edit-item-title.js --store="' + (st.store || '好易美代拍') + '" --ids=' + ids + ' --titles="' + titles + '"');
  console.log('');
  console.log('  # ② 看过没问题再真写（会自动回读校验 + 复查可投性）');
  console.log('  node tools/edit-item-title.js --store="' + (st.store || '好易美代拍') + '" --ids=' + ids + ' --titles="' + titles + '" --apply');
  console.log('');
  console.log('  ⚠️ 改标题会触发闲鱼重新审核（10–30 分钟）。批量改时建议一次 ≤3 条，改完隔天再看数据。');
}

// ── 落盘 ──
if (SAVE && picks.length) {
  const dir = path.join(ROOT, 'publish-groups', 'collections');
  fs.mkdirSync(dir, { recursive: true });
  const d = new Date();
  const stamp = d.getFullYear() + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0') + '-' +
    String(d.getHours()).padStart(2, '0') + String(d.getMinutes()).padStart(2, '0');
  const f = path.join(dir, 'rotate-' + stamp + '.json');
  fs.writeFileSync(f, JSON.stringify({
    kind: 'collection-rotate',
    createdAt: d.toISOString(),
    store: st.store,
    items: usable.map((x, i) => ({
      itemId: x.id, 旧标题: x.title, 新标题: picks[i].title,
      reason: x.reason, view: x.view, 版式: picks[i].tpl,
    })),
  }, null, 2), 'utf8');
  console.log('\n已写: ' + path.relative(ROOT, f));
}
