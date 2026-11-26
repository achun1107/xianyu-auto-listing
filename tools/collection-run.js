/**
 * tools/collection-run.js —— 按方案批量上架「集合链接」（不绑具体场次、标题写宽泛接单话术）
 *
 * 它不重复造发布轮子：真正发布还是走 publish-one.js，本工具只负责
 *   ① 读方案 → ② 给每条套上正确的环境变量 → ③ 按间隔串行调用 → ④ 解析结果 / 汇总 / 停手
 *
 * 为什么用「全国 全站」当城市/明星：
 *   这是仓库里已有的集合链接约定（台账里 3 条就是这么发的，标题由 KUN_TITLE 直接给）。
 *   publish-one.js 已为此加了三处配合：
 *     · KUN_TITLE     直接给标题（不再套 {城市}{明星} 模板）
 *     · KUN_CAT       按条覆盖类目（集合链接挂「创业/副业培训」或「代购」，不是演出票代拍）
 *     · resolveAddr   「全国」不当真实城市 → 用账号默认定位（不会变成"全国标题挂深圳区"）
 *   底图固定用店铺白底图（集合链接不该挂某个具体场次的海报，会误导）。
 *
 * 用法:
 *   node tools/collection-run.js --plan=publish-groups/collections/plan-xxx.json --dry
 *        # 只跑第一条、只出图不发布，用来看参数对不对
 *   node tools/collection-run.js --plan=... --limit=1
 *        # 真发 1 条试水
 *   node tools/collection-run.js --plan=...
 *        # 按方案全部发（默认上限 5 条、间隔 600 秒）
 *
 * 可选:
 *   --gap=600        两条之间隔多少秒（默认 600，和 publish-batch 一致）
 *   --limit=5        本次最多发几条（默认 5；方案里有 8 条也只发前 5）
 *   --baseImg=...    覆盖底图（默认用店铺版式目录里的白底）
 *   --no-verify      发完不跑 verify-published 复核（默认会跑，等 10 分钟太长可关）
 *
 * ⚠️ 默认不跳过间隔。真要连发请显式 --gap=0，并且心里有数：平台判重/风控都由此而来。
 */
const fs = require('fs');
const path = require('path');
const http = require('http');
const { execFileSync } = require('child_process');
const { ROOT, STORE: ENV_STORE, NODE: ENV_NODE } = require('../lib/env');

const A = {};
process.argv.slice(2).forEach((a, i, arr) => {
  if (!a.startsWith('--')) return;
  const eq = a.indexOf('=');
  if (eq > 2) A[a.slice(2, eq)] = a.slice(eq + 1);
  else A[a.slice(2)] = (arr[i + 1] && !arr[i + 1].startsWith('--')) ? arr[i + 1] : true;
});

const NODE = ENV_NODE.path;
const STORE = A.store || ENV_STORE;
const DRY = !!A.dry;
const LIMIT = Number(A.limit || 5);
const GAP_SEC = A.gap != null ? Number(A.gap) : 600;
const NO_VERIFY = !!A['no-verify'];
const TITLE_MAX = 30;

function die(msg) { console.log('❌ ' + msg); process.exit(1); }

// ── 方案文件 ──────────────────────────────────────────────
let planFile = A.plan;
if (!planFile) {
  const dir = path.join(ROOT, 'publish-groups', 'collections');
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => /^plan-.*\.json$/.test(f)).sort() : [];
  if (!files.length) die('没有方案文件。先跑：node tools/collection-plan.js --n=5');
  planFile = path.join(dir, files[files.length - 1]);
  console.log('没指定 --plan，用最新的：' + path.relative(ROOT, planFile));
}
if (!fs.existsSync(planFile)) die('方案文件不存在：' + planFile);

const plan = JSON.parse(fs.readFileSync(planFile, 'utf8'));
if (!plan || !Array.isArray(plan.items) || !plan.items.length) die('方案文件里没有 items');

let items = plan.items.slice(0, LIMIT);
if (DRY) items = items.slice(0, 1);

// ── 发前校验（宁可拦在本地，不要发出去才发现）──────���──────
const problems = [];
items.forEach((it, i) => {
  const n = i + 1;
  if (!it.标题) problems.push('第 ' + n + ' 条没有标题');
  else if (String(it.标题).length > TITLE_MAX) problems.push('第 ' + n + ' 条标题 ' + String(it.标题).length + ' 字，超过 ' + TITLE_MAX);
  if (!it.catId || !it.channelCatId) problems.push('第 ' + n + ' 条缺类目（catId / channelCatId）');
  if (!it.价格) problems.push('第 ' + n + ' 条没有价格');
});
if (problems.length) {
  console.log('❌ 方案有问题，先改方案再发：');
  problems.forEach((p) => console.log('   · ' + p));
  process.exit(1);
}

// 底图：集合链接固定白底（不用场次海报）
const BASE_IMG = A.baseImg || path.join('publish-assets', STORE, '版式', '白底-1440x1920.png');
if (!A.baseImg && !fs.existsSync(path.join(ROOT, BASE_IMG))) {
  die('找不到白底图：' + BASE_IMG + '。用 --baseImg=<路径> 指定，或先跑 node tools/make-base-img.js');
}

console.log('════ 集合链接批量上架 ════');
console.log('  店铺: ' + STORE);
console.log('  方案: ' + path.relative(ROOT, planFile) + '（共 ' + plan.items.length + ' 条）');
console.log('  本次: ' + items.length + ' 条' + (DRY ? '（--dry：只跑第一条且不发布）' : ''));
console.log('  间隔: ' + GAP_SEC + ' 秒   底图: ' + BASE_IMG);

// ⚠️【2026-11-26 加】发之前必须让操作者知道：线索类目的商品发完改不了。
//   实测报错：FAIL_BIZ_LEAD_ITEM_NOT_SUPPORT_CURRENT_EDIT_PATH::
//            线索宝贝类目，禁止当前链路编辑
//   集合链接默认挂「创业/副业培训」(50023914)，正好是线索类目 → edit 接口一律拒绝。
//   影响：collection-rotate 的换标题对这批链接无效，只能去闲鱼 App 改。
const leadCats = items.filter((it) => String(it.catId) === '50023914');
if (leadCats.length) {
  console.log('');
  console.log('  ⚠️ 本批有 ' + leadCats.length + ' 条挂「创业/副业培训」(50023914) —— 线索类目');
  console.log('     这类商品【发出去之后接口改不了】（edit 接口会被平台拒绝）：');
  console.log('     · rotate 换标题对它们无效，只能去闲鱼 App 编辑');
  console.log('     · 所以发之前请把标题/主图/价格确认好，基本等于定稿');
}
console.log('');

// ── 预热 8093（懒启动 + 空闲 20 分钟回收，publish-one 依赖它）──
function post(p, body, timeoutMs) {
  return new Promise((resolve) => {
    const data = JSON.stringify(body);
    const req = http.request({ host: '127.0.0.1', port: 8093, path: p, method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) }, timeout: timeoutMs || 120000 },
      (res) => { let s = ''; res.on('data', (c) => (s += c)); res.on('end', () => { try { resolve(JSON.parse(s)); } catch (e) { resolve({ ok: false, raw: s.slice(0, 200) }); } }); });
    req.on('error', (e) => resolve({ ok: false, error: e.message }));
    req.on('timeout', () => { req.destroy(); resolve({ ok: false, error: 'timeout' }); });
    req.write(data); req.end();
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  console.log('预热店铺页面…');
  const warm = await post('/api/agent/start-one', { name: STORE }, 180000);
  console.log('  ' + (warm && warm.ok ? '✅ 就绪' : '⚠️ 没就绪：' + JSON.stringify(warm).slice(0, 120)));
  console.log('');

  const results = [];
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    const n = i + 1;
    console.log('── [' + n + '/' + items.length + '] ' + it.标题);

    // 环境变量：中文已验证能被子进程正确读到（2026-11-26 实测）
    const env = Object.assign({}, process.env, {
      XY_STORE: STORE,
      KUN_TITLE: it.标题,
      KUN_CAT: it.catId + ':' + it.channelCatId + ':' + (it.类目 || ''),
      KUN_TITLE_TPL_ID: String(it.文案模板id || 1),
      KUN_MAIN_TPL: it.主图版式 || 'tpl_redtext',
      KUN_BASE_IMG: BASE_IMG,
    });

    const argv = ['publish-one.js', '全国', '全站', '首开'];
    if (it.价格) argv.push('--price=' + it.价格);
    if (DRY) argv.push('--dry');

    let out = '';
    let ok = true;
    try {
      // 【2026-11-26 加】timeout —— 原来没设，publish-one 万一卡在出图/上传就会永远挂着，
      //   而本工具是串行的，一条挂住整批都停。单条正常 40–90 秒，给 5 分钟很宽裕。
      out = execFileSync(NODE, argv, {
        cwd: ROOT, env: env, encoding: 'utf8',
        maxBuffer: 32 * 1024 * 1024,
        timeout: 300000,
        killSignal: 'SIGTERM',
      });
    } catch (e) {
      ok = false;
      out = String((e.stdout || '') + '\n' + (e.stderr || ''));
      if (e.killed || /ETIMEDOUT|timed out/i.test(String(e.message || ''))) {
        console.log('  ⏱ 超时（5 分钟）—— 这条可能卡在出图或上传，先看 8093 状态再重试');
      }
    }

    // 解析 itemId
    const m = out.match(/item\?id=(\d{6,})/) || out.match(/"itemId"\s*:\s*"(\d{6,})"/);
    const itemId = m ? m[1] : '';
    const rejected = /-9|FAIL_|已删除|审核未过|PUBLISH_REJECT/.test(out);
    const published = /已发布|SUCCESS::调用成功/.test(out);

    if (DRY) {
      console.log(out.split('\n').filter((l) => /类目|标题\(|底图|主图  |所在地|文案 |分类/.test(l)).map((l) => '   ' + l.trim()).join('\n'));
      console.log('  [--dry] 没发布');
    } else if (itemId && published) {
      console.log('  ✅ ' + itemId + (rejected ? '（待审核，留意 -9）' : ''));
    } else if (!ok) {
      console.log('  ❌ 发布失败（保留原始输出前 6 行）：');
      out.split('\n').filter((l) => l.trim()).slice(-6).forEach((l) => console.log('     ' + l.trim().slice(0, 110)));
    } else {
      console.log('  ⚠️ 没解析到 itemId，看原始输出：');
      out.split('\n').filter((l) => l.trim()).slice(-6).forEach((l) => console.log('     ' + l.trim().slice(0, 110)));
    }

    results.push({ key: it.key, 标题: it.标题, itemId: itemId, ok: !!itemId && published, rejected: rejected });

    // 间隔（最后一条不用等）
    if (!DRY && i < items.length - 1 && GAP_SEC > 0) {
      console.log('  等 ' + GAP_SEC + ' 秒再发下一条…');
      await sleep(GAP_SEC * 1000);
    }
    console.log('');
  }

  if (DRY) {
    console.log('════ --dry 结束 ════');
    console.log('  参数看着对就真发：node tools/collection-run.js --plan=' + path.relative(ROOT, planFile) + ' --limit=1');
    return;
  }

  // ── 汇总 ──
  const good = results.filter((r) => r.ok && !r.rejected);
  const pending = results.filter((r) => r.ok && r.rejected);
  const bad = results.filter((r) => !r.ok);

  console.log('════ 汇总 ════');
  console.log('  成功 ' + good.length + ' · 待审 ' + pending.length + ' · 失败 ' + bad.length);
  results.forEach((r) => {
    const tag = (r.ok && !r.rejected) ? '✅' : (r.ok ? '⏳' : '❌');
    console.log('   ' + tag + ' ' + (r.itemId || '—').padEnd(14) + ' ' + r.标题);
  });

  if (bad.length) {
    console.log('\n  失败的那几条：先看是不是标题/内容撞了已发的，或类目被要求补资质。');
    console.log('  重试前请先 node tools/collection-audit.js 看看线上现在有几条、相似度多少。');
  }
  if (pending.length) {
    console.log('\n  待审的那些：-9 是「审核中」不是失败，10–30 分钟自己转正 —— 别急着补发。');
  }

  // ── 复核（可选）──
  if (!NO_VERIFY && results.some((r) => r.itemId)) {
    const ids = results.filter((r) => r.itemId).map((r) => r.itemId);
    console.log('\n跑一次复核（会等平台审核，约 10 分钟）：node tools/verify-published.js ' + ids.join(' '));
    console.log('  不想等就加 --no-verify 跳过。');
  }
})().catch((e) => { console.log('❌ ' + (e && e.message || e)); process.exit(1); });
