/**
 * tools/collection-plan.js —— 生成「集合链接」上架方案（纯本地，不发任何请求）
 *
 * 集合链接 = 不绑具体场次、标题写宽泛接单话术的商品。靠标题词吃搜索流量。
 *
 * 这个工具只生成「方案文件」，不会发到闲鱼 —— 发不发、发几条、什么间隔，由
 * collection-run.js（下一步）读这个文件决定。这样「想发什么」和「怎么发」分开，
 * 方案可以先给人过一遍再执行。
 *
 * 为什么要矩阵组合而不是手写：
 *   7 条现有集合链接的标题重叠度极高（实测两对相似度 1.00 / 0.74），
 *   等于自己跟自己抢。手写很容易又写成同一个样子 —— 用矩阵 + 相似度闸门强制拉开。
 *
 * 用法:
 *   node tools/collection-plan.js                          # 生成 5 条，存到 publish-groups/collections/<时间>.json
 *   node tools/collection-plan.js --n=8                    # 生成 8 条
 *   node tools/collection-plan.js --n=5 --dry              # 只打印，不写文件
 *   node tools/collection-plan.js --respect-cat=8:2        # 创业培训:代购 比例（默认 8:2）
 *   node tools/collection-plan.js --max-sim=0.5            # 相似度闸门（默认 0.55，越小越分散）
 *
 * 约束（硬编码，不可关）:
 *   ① 标题 ≤ 30 字（闲鱼上限，超了直接丢弃该组合）
 *   ② 同批任意两条相似度 < maxSim
 *   ③ 和「线上已有的集合链接」也要错开（线上标题从 collection-state.json 或上架台账读）
 */
const fs = require('fs');
const path = require('path');

const A = {};
process.argv.slice(2).forEach((a, i, arr) => {
  if (!a.startsWith('--')) return;
  const eq = a.indexOf('=');
  if (eq > 2) A[a.slice(2, eq)] = a.slice(eq + 1);
  else A[a.slice(2)] = (arr[i + 1] && !arr[i + 1].startsWith('--')) ? arr[i + 1] : true;
});

const ROOT = path.join(__dirname, '..');
const N = Number(A.n || 5);
const MAXSIM = Number(A['max-sim'] || 0.55);
const DRY = !!A.dry;
const CATRATIO = String(A['respect-cat'] || '8:2');
// ── 公共定义（词库 / 相似度 / 标题拼装 / 类目 / 版式）──────
// 按 SSOT 纪律统一放 lib/collection.js —— audit 和 rotate 用的是同一份实现，
// 改判定规则只改一处，不会出现「audit 认得出、plan 躲不开」这种错位。
const {
  LIB, similarity: sim, buildTitle, CATS, TEMPLATES, TITLE_MAX,
} = require('../lib/collection');

const 类目池 = [CATS.创业培训, CATS.代购];

// 类目比例解析（"8:2" → 8 条创业培训 + 2 条代购）
function catPlan(n) {
  const [a, b] = CATRATIO.split(/[:：]/).map(Number);
  const total = (a || 0) + (b || 0) || 1;
  const nTrain = Math.round(n * (a || 0) / total);
  return { nTrain: nTrain, nShop: n - nTrain };
}

// ── 线上已有标题（用来错开）──────────────────────────────
function existingTitles() {
  const out = [];
  // ① audit 存的状态文件
  const st = path.join(ROOT, 'collection-state.json');
  if (fs.existsSync(st)) {
    try {
      const j = JSON.parse(fs.readFileSync(st, 'utf8'));
      (j.items || []).forEach((x) => { if (x.title) out.push(x.title); });
    } catch (e) { /* 忽略 */ }
  }
  // ② 上架台账里 kind=collection 的
  const led = path.join(ROOT, '上架台账.json');
  if (fs.existsSync(led)) {
    try {
      const j = JSON.parse(fs.readFileSync(led, 'utf8'));
      const items = Array.isArray(j) ? j : (j.items || []);
      items.forEach((x) => { if (x.kind === 'collection' && x.标题) out.push(x.标题); });
    } catch (e) { /* 忽略 */ }
  }
  return Array.from(new Set(out));
}

// ── 生成 ──────────────────────────────────────────────────
// 薄包装：真正「超长怎么降级」的规则在 lib/collection.js 的 buildTitle 里，
// rotate 换标题时用的是同一套，两处不会长出不一样的裁剪行为。
function build(prefix, body, plat, suffix) {
  return buildTitle(prefix, body, plat, suffix, TITLE_MAX).text;
}

(function main() {
  const existing = existingTitles();
  const plan = catPlan(N);
  const cats = [];
  for (let i = 0; i < plan.nTrain; i++) cats.push(类目池[0]);
  for (let i = 0; i < plan.nShop; i++) cats.push(类目池[1]);

  // 洗一遍词库，保证每次生成的组合不同
  const shuffle = (arr) => { const a = arr.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

  // ⚠️【2026-11-26 修】原来用四层嵌套顺序遍历取前 N 个，结果前 N 条前缀全一样
  //   （【接代拍】…【接代拍】…），只换后缀 —— 等于换个尾巴当新链接。
  //   改成：先把所有组合铺平、洗牌，再逐个过闸门。这样前缀/主体/平台都会散开。
  const all = [];
  for (const p of LIB.前缀) {
    for (const b of LIB.主体) {
      for (const l of LIB.平台) {
        for (const s of LIB.后缀) {
          // 语义重复闸门：「全平台代拍代抢」+「全平台」→「全平台…全平台」，读起来像写坏了
          if (/全平台|全站/.test(b) && /全平台|全站/.test(l)) continue;
          all.push({ p, b, l, s });
        }
      }
    }
  }
  const bag = shuffle(all);

  // 【2026-11-26 修】优先用 24–30 字的组合。
  //   为什么：publish-one 的 fitTitle 会给不足 30 字的标题补位，而补位词只有固定几个
  //   （' 全站全价位都可接' / ' 高命中率' / ' 秒付前排' …）。如果方案给的是 19 字标题，
  //   补完就变成「… 全站全价位都可接！！」—— 一批里好几条都被补成同一个尾巴，
  //   相似度反而被补位词拉上去。所以尽量让方案自己就凑到 24 字以上。
  const lenOf = (c) => build(c.p, c.b, c.l, c.s).length;
  const longFirst = bag.filter((c) => lenOf(c) >= 24);
  const shortRest = bag.filter((c) => lenOf(c) < 24);
  const ordered = longFirst.concat(shortRest);

  const picked = [];
  const rejected = { tooLong: 0, tooSimilar: 0, dupWord: 0 };
  const seenPrefix = {};
  for (const c of ordered) {
    if (picked.length >= N) break;
    const title = build(c.p, c.b, c.l, c.s);
    if (title.length > TITLE_MAX) { rejected.tooLong++; continue; }
    // 本批里同前缀最多 2 次（不然「【必中代拍】×5」观感极差）
    if ((seenPrefix[c.p] || 0) >= 2) { rejected.dupWord++; continue; }
    if (picked.some((x) => sim(x.title, title) > MAXSIM)) { rejected.tooSimilar++; continue; }
    if (existing.some((e) => sim(e, title) > MAXSIM)) { rejected.tooSimilar++; continue; }
    seenPrefix[c.p] = (seenPrefix[c.p] || 0) + 1;
    picked.push({ title: title, tpl: ['xuliang-v1', '__shoukai', 'tpl_redtext', 'hmd_yellow_3red'][picked.length % 4] });
  }

  if (!picked.length) {
    console.log('❌ 一条都没生成出来 —— 词库太窄或相似度闸门太严。');
    console.log('   试试 --max-sim=0.7，或扩充 LIB 里的词。');
    process.exit(1);
  }

  // 配类目 + 文案模板
  // ⚠️【2026-11-26 修】原来没给「文案模板id」，collection-run 只能一律用模板1 →
  //   一批链接的正文完全相同，等于把判重风险从标题转移到了正文。
  //   现在按顺序轮流分配（1..N 循环），同一批里正文尽量不撞。
  //   真实可用模板以店铺的 ~/.xianyu-templates.json 为准，这里只给「顺序」，
  //   publish-one 会拿它去文案池里找；找不到会自己回落随机。
  const 文案池 = (() => {
    try {
      const tf = path.join(require('os').homedir(), '.xianyu-templates.json');
      const j = JSON.parse(fs.readFileSync(tf, 'utf8'));
      const ids = (j.templates || []).map((t) => Number(t.id)).filter((n) => n > 0);
      return ids.length ? ids : [1, 2, 3, 4, 5];
    } catch (e) { return [1, 2, 3, 4, 5]; }
  })();

  const items = picked.map((x, i) => {
    const c = cats[i] || 类目池[0];
    return {
      key: 'c' + String(i + 1).padStart(2, '0'),
      标题: x.title,
      标题字数: x.title.length,
      类目: c.name,
      catId: c.catId,
      channelCatId: c.channelCatId,
      价格: 50,
      库存: 9999,
      主图版式: x.tpl,
      文案模板id: 文案池[i % 文案池.length],
      // 参考正文（真正发出去的是 publish-one 从模板库取的那份；
      // 这里留一份是为了人看方案时知道"大概长什么样"，不要拿它当权威）
      正文参考: '命中率超高 非常稳\n七级店铺+上千好评+战绩可查！！！\n\n接首开+捡漏回流+二开+三开\n专业设备 专业人员 专业代拍 没有任何风险 稳定出票\n\n问价方式（日期➕票面➕几张）\n\n代拍流程\n1.需要提供您的账号或者您的身份证信息\n2.若抢到票后因买家个人原因退票，代拍费不退！只退扣完手续费的票钱！\n3. 成功率杠杠滴，战绩超丰富，有需要的姐妹快来咨询哦',
    };
  });

  // ── 打印 ──
  console.log('════ 集合链接方案 ════');
  console.log('  条数: ' + items.length + '（要 ' + N + '）   类目配比: ' + plan.nTrain + ' 创业培训 / ' + plan.nShop + ' 代购');
  console.log('  相似度闸门: < ' + MAXSIM + '   和线上已有 ' + existing.length + ' 条错开');
  console.log('  过滤掉: 超长 ' + rejected.tooLong + ' 个组合，太像 ' + rejected.tooSimilar + ' 个组合，同前缀超限 ' + rejected.dupWord + ' 个');
  console.log('');
  items.forEach((it, i) => {
    console.log('  ' + String(i + 1).padStart(2) + '. [' + it.标题字数 + '字] ' + it.标题);
    console.log('      类目: ' + it.类目 + ' (' + it.catId + '/' + it.channelCatId + ')   版式: ' + it.主图版式 + '   ¥' + it.价格);
  });

  // 同批相似度自检
  let worst = 0, pair = '';
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      const s = sim(items[i].标题, items[j].标题);
      if (s > worst) { worst = s; pair = items[i].key + '↔' + items[j].key; }
    }
  }
  console.log('\n  同批最高相似度: ' + worst.toFixed(2) + '（' + (pair || '无对比') + '）' + (worst < MAXSIM ? ' ✅' : ' ⚠️'));

  if (DRY) {
    console.log('\n[--dry] 没写文件');
    return;
  }

  // ── 落盘 ──
  const dir = path.join(ROOT, 'publish-groups', 'collections');
  fs.mkdirSync(dir, { recursive: true });
  const d = new Date();
  const stamp = d.getFullYear() + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0') + '-' +
    String(d.getHours()).padStart(2, '0') + String(d.getMinutes()).padStart(2, '0');
  const file = path.join(dir, 'plan-' + stamp + '.json');
  fs.writeFileSync(file, JSON.stringify({ kind: 'collection', createdAt: d.toISOString(), n: items.length, maxSim: MAXSIM, items: items }, null, 2), 'utf8');
  console.log('\n已写: ' + path.relative(ROOT, file));
  console.log('下一步: node tools/collection-run.js --plan=' + path.relative(ROOT, file) + ' --dry   （先预演）');
})();
