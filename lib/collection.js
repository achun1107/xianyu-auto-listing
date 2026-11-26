/**
 * lib/collection.js —— 集合链接的公共定义（唯一实现，三处工具共用）
 *
 * 为什么要抽出来（2026-11-26，按 AGENTS.md 的 SSOT 纪律）：
 *   「什么算集合链接」「标题相似度怎么算」「标题怎么拼」这三件事，
 *   collection-plan / collection-run / collection-audit 都要用。
 *   如果各写一份，改一处忘一处是必然的 —— 比如 audit 的判定规则变了，
 *   plan 生成时就不会按同一套标准避开重复。
 *
 * 集合链接 vs 场次链接：
 *   集合链接  不绑具体场次，标题写「接各种演出演唱会代拍代抢」这类宽泛话术
 *   场次链接  绑具体城市+明星+场次，挂该场次的海报
 *   两者吃的是不同的搜索词，不能混。
 */

// ── 判定 ──────────────────────────────────────────────────
// 有这些词 = 在接各种场次
const COLLECT_HINT = /接代拍|接代抢|必中|全站|全平台|各种演出|均可代拍|所有都可|各类|任选|场次均可|全明星/;
// 有这些 = 已经绑了具体城市（那就是场次链接，不归集合链接管）
const CITY_HINT = /北京|上海|广州|深圳|杭州|成都|武汉|福州|南京|重庆|西安|长沙|郑州|天津|苏州|厦门|青岛|合肥|昆明|宁波|无锡|佛山|东莞|三亚|南宁|贵阳|太原|石家庄|沈阳|哈尔滨|长春|济南|南昌|珠海|澳门|香港|台北|泉州|温州|常州|徐州|烟台|洛阳/;

/** 这条商品算不算「集合链接」 */
function isCollection(title) {
  const t = String(title || '');
  return COLLECT_HINT.test(t) && !CITY_HINT.test(t);
}

// ── 相似度：字符 2-gram Jaccard ────────────────────────────
// 为什么不用编辑距离：中文标题同义换词（「接代拍」↔「接代抢」）编辑距离很大，
// 但搜索引擎看的是词重叠 —— 2-gram 更接近平台判重的观感。
function bigrams(s) {
  const t = String(s || '').replace(/[\s【】\[\]（）()!！?？~～/、,，.。:：-]/g, '');
  const out = new Set();
  for (let i = 0; i < t.length - 1; i++) out.add(t.slice(i, i + 2));
  return out;
}

function similarity(a, b) {
  const A = bigrams(a), B = bigrams(b);
  if (!A.size || !B.size) return 0;
  let inter = 0;
  A.forEach((g) => { if (B.has(g)) inter++; });
  return inter / (A.size + B.size - inter);
}

// ── 标题拼装 ──────────────────────────────────────────────
const TITLE_MAX = 30;
const TITLE_SOFT_MIN = 24;   // 低于这个长度 publish-one 会用固定补位词补到 30，容易撞尾巴

/**
 * 拼一条标题，超长时逐级降级（保留信息量大的前段）。
 * 返回 { text, level }：level 0=全带上，1=砍后缀，2=只留前缀+主体。
 */
function buildTitle(prefix, body, plat, suffix, max) {
  const M = max || TITLE_MAX;
  let t = prefix + body + plat + suffix;
  if (t.length <= M) return { text: t, level: 0 };
  t = prefix + body + plat;
  if (t.length <= M) return { text: t, level: 1 };
  t = prefix + body;
  if (t.length <= M) return { text: t, level: 2 };
  return { text: t.slice(0, M), level: 3 };
}

// ── 词库 ──────────────────────────────────────────────────
// 结构从现有集合链接的标题反推： 【前缀】主体+平台+后缀
// 前缀交代「卖什么」，主体拉宽范围，平台吃「大麦/猫眼/纷玩岛」这类搜索词。
const LIB = {
  前缀: ['【接代拍】', '【必中代拍】', '【接代抢】', '【全站可接】', '【高命中代拍】', '【代拍帮抢】'],
  主体: ['专业团队接各种演出', '演唱会代拍代抢', '全平台代拍代抢', '接抢票代抢', '各类演出代拍', '门票代拍帮抢'],
  平台: ['大麦猫眼票星球', '大麦/猫眼/纷玩岛', '大麦猫眼秀动', '全平台', '大麦猫眼纷玩岛', '猫眼票星球纷玩岛'],
  后缀: ['成功率极高！', '前排秒付！', '可看评价', '稳中带飞', '候补可接', ''],
};

// ── 类目 ──────────────────────────────────────────────────
// 集合链接实测挂这两个，不挂「演出票代拍」（那是场次链接的地盘，且审核严）
const CATS = {
  创业培训: { name: '创业/副业培训', catId: '50023914', channelCatId: '202155826' },
  代购: { name: '代购', catId: '50025461', channelCatId: '201456914' },
};

// ── 主图版式 ──────────────────────────────────────────────
// 4 种轮换，避免一批图长得一样
const TEMPLATES = ['xuliang-v1', '__shoukai', 'tpl_redtext', 'hmd_yellow_3red'];

module.exports = {
  isCollection,
  COLLECT_HINT,
  CITY_HINT,
  bigrams,
  similarity,
  buildTitle,
  LIB,
  CATS,
  TEMPLATES,
  TITLE_MAX,
  TITLE_SOFT_MIN,
};
