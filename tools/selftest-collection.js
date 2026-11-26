/**
 * tools/selftest-collection.js —— 集合链接公共模块的自测（纯函数，不发任何请求）
 *
 * 为什么单独做测试（2026-11-26）：
 *   lib/collection.js 的「什么算集合链接」是个正则判断题 —— 这种规则最容易静默出错：
 *   改一个词，audit 就认不出老的集合链接了，或者把场次链接误判成集合链接。
 *   一旦误判，audit 会给场次链接发「下架」建议，那是真事故。
 *   所以把它钉死在一组真实样本上（样本全部来自线上实际标题）。
 *
 * 用法:
 *   node tools/selftest-collection.js
 *   退出码 0 = 全过；1 = 有失败
 */
const c = require('../lib/collection');

let pass = 0, fail = 0;
function check(name, ok, detail) {
  if (ok) { pass++; console.log('  ✅ ' + name); }
  else { fail++; console.log('  ❌ ' + name + (detail ? '   → ' + detail : '')); }
}

console.log('════ lib/collection.js 自测 ════\n');

// ── ① 判定：集合链接 vs 场次链接 ──────────────────────────
// 样本来源：好易美代拍线上真实标题（2026-11-26 抓的）
console.log('① isCollection 判定');
const CASES = [
  // 集合链接（线上真实存在）
  ['【接代拍】专业团队接各种演出演唱会代拍代抢，大麦猫眼票星球携', true, '线上 1067404891764'],
  ['【必中代拍】全平台，大麦猫眼必中代拍！！！', true, '线上 1084656360876'],
  ['【全站全明星场次】均可代拍代抢，大麦/猫眼/票星球/纷玩岛/', true, '线上 1064991560610'],
  ['【接代抢】专业团队接各种演出大麦猫眼演唱会代抢，成功率极高！', true, '线上 1069906796571'],
  ['中国航展代拍稳中带飞', false, '无接单词 → 不算集合'],
  // 场次链接（必须被判成「不是集合」，否则 audit 会误给下架建议）
  ['【稳中代拍】福州周杰伦演唱会首开代拍 （可看评价） 高命中率', false, '带城市 福州'],
  ['【超强捡漏】广州徐良演唱会首开 全站全价位都可接！！！！！！', false, '带城市 广州'],
  ['【必中代拍】武汉周杰伦演唱会首开代拍', false, '带城市 武汉'],
  ['【必中代拍】接代拍大麦猫眼纷玩岛必中代抢前排秒付！！！', true, '线上 1077974620538'],
];
CASES.forEach(([t, want, why]) => {
  const got = c.isCollection(t);
  check((got ? '集合' : '场次') + ' ← ' + t.slice(0, 24) + '…（' + why + '）', got === want,
    '期望 ' + (want ? '集合' : '场次') + '，实际 ' + (got ? '集合' : '场次'));
});

// ── ② 相似度 ──────────────────────────────────────────────
console.log('\n② similarity（2-gram Jaccard）');
const same = c.similarity('【接代拍】专业团队接各种演出演唱会代拍代抢',
  '【接代拍】专业团队接各种演出演唱会代拍代抢');
check('完全相同的标题 = 1.00', Math.abs(same - 1) < 1e-9, '实际 ' + same);

// 线上实测：这两条相似度 1.00（标题一字不差）
const dup = c.similarity('【接代拍】专业团队接各种演出演唱会代拍代抢，大麦猫眼票星球携',
  '【接代拍】专业团队接各种演出演唱会代拍代抢，大麦猫眼票星球携');
check('线上那对完全重复的 = 1.00', Math.abs(dup - 1) < 1e-9, '实际 ' + dup);

const diff = c.similarity('【接代拍】专业团队接各种演出演唱会代拍代抢',
  '【必中代拍】全平台，大麦猫眼必中代拍！！！');
check('明显不同的两条 < 0.40', diff < 0.40, '实际 ' + diff.toFixed(2));

// 线上实测 0.74 的那一对（1085456521938 / 1084687591040）应该落在「重复」区间
const near = c.similarity('【必中代拍】接抢票代抢大麦/猫眼/纷玩岛候补/票星球/抖音所',
  '【必中代拍】接抢票代抢大麦/猫眼/纷玩岛候补/票星球所有都可');
check('线上 0.74 那对 > 0.60（会被判重复）', near > 0.60, '实际 ' + near.toFixed(2));

// ── ③ 标题拼装 ────────────────────────────────────────────
console.log('\n③ buildTitle（30 字硬上限）');
const b1 = c.buildTitle('【接代拍】', '专业团队接各种演出', '大麦猫眼票星球', '成功率极高！', 30);
check('常规组合不超 30 字且全保留', b1.text.length <= 30 && b1.level === 0,
  b1.text.length + ' 字 level=' + b1.level);

const b2 = c.buildTitle('【高命中代拍】', '专业团队接各种演出', '猫眼票星球纷玩岛', '成功率极高！', 30);
check('超长时降级但仍 ≤30 字', b2.text.length <= 30, b2.text.length + ' 字 level=' + b2.level);
check('降级后仍保留前缀+主体', b2.text.startsWith('【高命中代拍】') && b2.text.indexOf('专业团队') >= 0, b2.text);

// ── ④ 类目与版式常量 ──────────────────────────────────────
console.log('\n④ 常量');
check('创业培训 catId = 50023914', c.CATS.创业培训.catId === '50023914', c.CATS.创业培训.catId);
check('创业培训 channelCatId = 202155826', c.CATS.创业培训.channelCatId === '202155826', c.CATS.创业培训.channelCatId);
check('代购 catId = 50025461', c.CATS.代购.catId === '50025461', c.CATS.代购.catId);
check('版式 4 种', c.TEMPLATES.length === 4, String(c.TEMPLATES.length));
check('TITLE_MAX = 30', c.TITLE_MAX === 30, String(c.TITLE_MAX));

// ── 汇总 ──
console.log('\n════ 结果 ════');
console.log('  ' + pass + ' 通过 / ' + fail + ' 失败');

if (fail) {
  console.log('\n  ⚠️ 判定规则被改坏了会直接影响 audit 的「下架建议」——');
  console.log('     误判 = 给还在卖的场次链接发下架命令。改 lib/collection.js 前先跑这个。');
  process.exit(1);
}
console.log('  ✅ 公共模块没问题');
