/**
 * tools/collection-audit.js —— 只读：集合链接的曝光排名 + 重复检测 + 运维建议
 *
 * 什么是「集合链接」：
 *   不绑具体场次、标题写宽泛接单话术（「接各种演出演唱会代拍代抢」）的商品。
 *   它靠标题词吃搜索流量，靠咨询承接转换 —— 和「场次链接」是两条线。
 *
 * 这个工具干什么（全只读，不改线上任何东西）：
 *   ① 拉在售列表 → 筛出集合链接（标题有通用接单词 + 不含具体城市）
 *   ② 逐条抓真实浏览量 / 想要数（走商品详情页，每条 3-5 秒）
 *   ③ 两两算标题相似度（字符 2-gram Jaccard）→ 揪出「自己跟自己抢」的重复链接
 *   ④ 和上一次的快照比（collection-state.json）→ 算涨幅 → 出「维持 / 换标题 / 下架」建议
 *
 * 用法:
 *   node tools/collection-audit.js                        # 本机默认店铺
 *   node tools/collection-audit.js --store=好易美代拍
 *   node tools/collection-audit.js --no-save              # 不写状态文件（试跑）
 *   node tools/collection-audit.js --ids=1,2,3            # 只审指定几条
 *
 * 限额提醒：8093 的 req-gate 是 60 次 eval / 10 分钟，每条要 2 次。
 *   所以一次最多约 20 条比较稳；超了会自动等限流窗口（见 item-traffic.js 同款处理）。
 */
const fs = require('fs');
const path = require('path');
const agent = require('../lib/agent');
const { userIdOf } = require('../lib/user-id');

const A = {};
process.argv.slice(2).forEach((a, i, arr) => {
  if (!a.startsWith('--')) return;
  const eq = a.indexOf('=');
  if (eq > 2) A[a.slice(2, eq)] = a.slice(eq + 1);
  else A[a.slice(2)] = (arr[i + 1] && !arr[i + 1].startsWith('--')) ? arr[i + 1] : true;
});

const ROOT = path.join(__dirname, '..');
const STATE = path.join(ROOT, 'collection-state.json');
const USER_ID = userIdOf();

// ── 判定规则与相似度：统一在 lib/collection.js（SSOT）──────
// 原来 audit / plan 各写一份，改一处忘一处就会出现「audit 认得出、
// plan 生成时却躲不开」这种错位。现在两边 require 同一份。
const { isCollection, similarity } = require('../lib/collection');

// ── 在售列表 ──────────────────────────────────────────────
const LIST = `
  const API = 'mtop.idle.web.xyh.item.list';
  const BASE = { needGroupInfo: false, userId: ${JSON.stringify(USER_ID)}, pageSize: 20, groupName: '综合', groupId: 52785096, defaultGroup: true };
  const out = [];
  for (let p = 1; p <= 12; p++) {
    let r;
    try { r = await mtop.request({ api: API, v: '1.0', type: 'POST', data: Object.assign({}, BASE, { pageNumber: p }) }); }
    catch (e) { return JSON.stringify({ err: String((e && (e.ret || e.message)) || e) }); }
    if (!(r && r.ret && String(r.ret[0]).indexOf('SUCCESS') === 0)) return JSON.stringify({ ret: r && r.ret });
    const cards = ((r.data || {}).cardList) || [];
    if (!cards.length) break;
    cards.forEach(function (c) {
      const cd = c.cardData || {};
      if (!cd.id || String(cd.itemStatus) !== '0') return;
      out.push({ id: String(cd.id), title: String(cd.title || '') });
    });
    if (cards.length < 20) break;
  }
  return JSON.stringify({ items: out });
`;

// ── 抓一条的浏览量（带限流重试）──────────────────────────
async function trafficOf(id) {
  const nav = 'location.href=' + JSON.stringify('https://www.goofish.com/item?id=' + id) + '; "go"';
  const read = async () => {
    await agent.evalOnStore(nav, { timeout: 60000 });
    await agent.sleep(3500);
    return String(await agent.evalOnStore('document.body.innerText', { timeout: 60000 }) || '');
  };
  // 【2026-11-26 修·重要】把「9579」「1万」「1.2万」「2千」都解析成数字。
  //   原来的正则只认纯数字，于是「1万浏览」整条匹配失败 → 被当成抓不到 →
  //   一条 1万浏览 / 2719 人想要的爆款被记为「零曝光」，差点被当成废链接处理掉。
  //   闲鱼对 ≥10000 的计数就是显示「X万」，这个 bug 必须堵死。
  const toNum = (s) => {
    const t = String(s || '').replace(/,/g, '').trim();
    let m = t.match(/^([\d.]+)\s*万$/);
    if (m) return Math.round(Number(m[1]) * 10000);
    m = t.match(/^([\d.]+)\s*千$/);
    if (m) return Math.round(Number(m[1]) * 1000);
    m = t.match(/^([\d.]+)$/);
    if (m) return Math.round(Number(m[1]));
    return null;
  };
  // 「X浏览」后面 80 字内找「X人想要」—— 避免抓到「猜你喜欢」里别人的想要数
  const parse = (t) => {
    // ⚠️【2026-11-26 修】先判「页面是不是真的打开了」。
    //   登录态过期 / 网络异常时闲鱼会返回一个 737 字的错误页（「网络不见了 >ω< 快停止散发魅力…」），
    //   里面一个「浏览」都没有 —— 原来会把它当成 0 浏览，于是整张表全是 0，
    //   看起来像「所有链接都没流量」，实际是数据没抓到。宁可疑也不许错。
    // 注意：不能把「已下架」当错误页 —— 已下架的商品页仍然显示「1万浏览 / 2719人想要」，
    // 那正是判断「这条老链接值不值得改造」的关键数据。只有真正的网络错误页才排除。
    const looksLikeErrorPage = /网络不见了|快停止散发魅力|宝贝不存在|页面走丢了/.test(t);
    const tooShort = String(t || '').length < 1200;
    if (looksLikeErrorPage || tooShort) return { view: -1, want: -1, reason: looksLikeErrorPage ? '错误页/已下架' : '内容过短' };
    // 数字里可能带「万/千」，所以用 [\d.,万千]+ 而不是 [\d,.]+
    const pair = t.match(/([\d.,]+\s*[万千]?)\s*浏览[\s\S]{0,80}?([\d.,]+\s*[万千]?)\s*人想要/);
    if (pair) {
      const v = toNum(pair[1]), w = toNum(pair[2]);
      if (v != null) return { view: v, want: w == null ? 0 : w };
    }
    const mv = t.match(/([\d.,]+\s*[万千]?)\s*浏览/);
    if (mv) {
      const v = toNum(mv[1]);
      if (v != null) return { view: v, want: 0 };
    }
    return { view: -1, want: -1, reason: '没找到浏览数' };
  };
  try {
    return parse(await read());
  } catch (e) {
    const msg = String((e && e.message) || e);
    if (/req-gate/.test(msg)) {
      const m = msg.match(/暂停\s*(\d+)\s*秒/);
      const waitSec = (m ? Number(m[1]) : 60) + 3;
      console.log('限流，等 ' + waitSec + ' 秒…');
      await agent.sleep(waitSec * 1000);
      try { return parse(await read()); } catch (e2) { return { view: -1, want: -1 }; }
    }
    return { view: -1, want: -1 };
  }
}

(async () => {
  const l = await agent.mtop(LIST, { timeout: 180000 });
  let list = (typeof l === 'string' ? JSON.parse(l) : l).items || [];
  const total = list.length;

  // 只留集合链接
  let collections = list.filter((it) => isCollection(it.title));
  if (A.ids) {
    const want = String(A.ids).split(/[,，\s]+/).filter(Boolean);
    collections = collections.filter((it) => want.includes(String(it.id)));
  }

  if (!collections.length) {
    console.log('在售 ' + total + ' 条，但没认出任何集合链接。');
    console.log('（判定规则：标题含「接代拍/接代抢/必中/全站/各种演出/均可…」且不含具体城市）');
    return;
  }

  console.log('在售 ' + total + ' 条 → 集合链接 ' + collections.length + ' 条，逐条抓浏览量…\n');
  try {
    await agent.ready({ stores: [agent.STORE] });
    console.log('店铺上下文：' + agent.STORE);
  } catch (e) {
    console.log('⚠️ 拉起店铺页面失败（' + String(e.message || e).split('\n')[0] + '），继续试');
  }

  const rows = [];
  for (let i = 0; i < collections.length; i++) {
    const it = collections[i];
    process.stdout.write('[' + (i + 1) + '/' + collections.length + '] ' + it.id + ' … ');
    const t = await trafficOf(it.id);
    rows.push({ id: it.id, title: it.title, view: t.view, want: t.want, reason: t.reason || '' });
    if (t.view < 0) console.log('抓不到（' + (t.reason || '未知') + '）');
    else console.log(t.view + ' 浏览 / ' + t.want + ' 想要');
  }

  // ⚠️【2026-11-26】全挂的时候别只报「抓不到」——八成是登录态过期。
  //   闲鱼登录态掉了之后：mtop 列表还能凑合、商品详情页会变成「网络不见了」错误页。
  const failAll = rows.length > 0 && rows.every((r) => r.view < 0);
  if (failAll) {
    console.log('\n════ ⚠️ 一条都没抓到 —— 先查登录态 ════\n');
    console.log('  典型原因：闲鱼 cookie 过期（缺 cookie2），页面会返回「网络不见了」错误页。');
    console.log('  mtop 列表接口可能还能用，所以「店里有几条」看着正常，但浏览量一条都读不到。');
    console.log('\n  修：');
    console.log('    1) node tools/store-login.js --store=' + agent.STORE + '     # 扫码重新登录');
    console.log('    2) node tools/store-init.js --all                          # 复核（❌ 应为 0）');
    console.log('    3) 再跑本工具');
  }

  // ── 排名 ──
  const valid = rows.filter((r) => r.view >= 0).sort((a, b) => b.view - a.view);
  const failed = rows.filter((r) => r.view < 0);

  console.log('\n════ 集合链接排名（按浏览）════\n');
  console.log('  排名  浏览  想要  itemId          标题');
  valid.forEach((r, i) => {
    console.log('  ' + String(i + 1).padStart(3) + '  ' + String(r.view).padStart(5) + '  ' +
      String(r.want).padStart(4) + '  ' + r.id + '  ' + r.title.slice(0, 34));
  });
  if (failed.length) {
    console.log('\n  ⚠️ ' + failed.length + ' 条抓不到浏览量（限流或页面异常）：' + failed.map((r) => r.id).join(', '));
  }

  // ── 重复检测 ──
  console.log('\n════ 重复检测（相似度 > 0.60 视为自己跟自己抢）════\n');
  const dups = [];
  for (let i = 0; i < valid.length; i++) {
    for (let j = i + 1; j < valid.length; j++) {
      const s = similarity(valid[i].title, valid[j].title);
      if (s > 0.6) dups.push({ a: valid[i], b: valid[j], s: s });
    }
  }
  if (!dups.length) {
    console.log('  ✅ 没有高相似度的一对');
  } else {
    dups.sort((x, y) => y.s - x.s).forEach((d) => {
      const keep = d.a.view >= d.b.view ? d.a : d.b;
      const drop = keep === d.a ? d.b : d.a;
      console.log('  ' + d.a.id + ' ↔ ' + d.b.id + '  相似度 ' + d.s.toFixed(2));
      console.log('     保 ' + keep.id + '（' + keep.view + ' 浏览）  建议下架 ' + drop.id + '（' + drop.view + ' 浏览）');
    });
  }

  // ── 和历史比 ──
  let prev = null;
  if (fs.existsSync(STATE)) {
    try { prev = JSON.parse(fs.readFileSync(STATE, 'utf8')); } catch (e) { prev = null; }
  }
  const prevMap = {};
  if (prev && Array.isArray(prev.items)) prev.items.forEach((x) => { prevMap[x.id] = x; });

  console.log('\n════ 运维建议 ════\n');
  const advice = [];
  const now = Date.now();
  valid.forEach((r, i) => {
    const p = prevMap[r.id];
    let action = '维持';
    let why = '';
    if (r.view === 0) {
      action = '下架或换标题';
      why = '零曝光';
    } else if (p) {
      const grow = p.view > 0 ? (r.view - p.view) / p.view : (r.view > 0 ? 1 : 0);
      const days = Math.max(1, Math.round((now - (p.at || now)) / 86400000));
      if (days >= 7 && grow < 0.05) { action = '换标题'; why = days + ' 天只涨 ' + (grow * 100).toFixed(0) + '%'; }
      else { why = days + ' 天涨 ' + (grow * 100).toFixed(0) + '%'; }
    } else {
      why = '首次记录';
    }
    // 判重里被建议下架的，优先级更高
    const dupDrop = dups.find((d) => (d.a.id === r.id || d.b.id === r.id) && (d.a.id === r.id ? d.b : d.a).view >= r.view);
    if (dupDrop) { action = '下架（重复）'; why = '和 ' + (dupDrop.a.id === r.id ? dupDrop.b.id : dupDrop.a.id) + ' 高度重复'; }
    advice.push({ rank: i + 1, ...r, action: action, why: why });
    console.log('  ' + String(i + 1).padStart(2) + '. ' + r.id + '  ' + String(r.view).padStart(5) + ' 浏览  ' +
      action.padEnd(12) + '  ' + why + '  ' + r.title.slice(0, 28));
  });

  // ── 落状态 ──
  if (!A['no-save']) {
    if (!valid.length) {
      // ⚠️【2026-11-26 加】一条都没抓到就【不写】。
      //   否则会把上次的真数据用「全 0」覆盖掉 —— 而全 0 会被 rotate 当成
      //   「所有链接都零曝光」→ 建议全部换标题，那是基于假数据的破坏性建议。
      console.log('\n⚠️ 一条都没抓到 → 不写状态文件（保住上次的数据，等登录恢复再跑）');
    } else {
      const prevMap0 = {};
      (prev && prev.items || []).forEach((x) => { prevMap0[x.id] = x; });
      const items = valid.map((r) => {
        const old = prevMap0[r.id];
        const o = {
          id: r.id, title: r.title, view: r.view, want: r.want, at: now,
        };
        // 存上一次的值，rotate 靠它算涨幅（没有就留空，JSON 里自然不出现）
        if (old && typeof old.view === 'number' && old.view >= 0) {
          o.prevView = old.view;
          o.prevAt = old.at;
        }
        return o;
      });
      // 保留抓失败那几条的历史值，别把好数据冲掉
      const keepOld = (prev && prev.items || []).filter((x) => !items.some((y) => y.id === x.id));
      fs.writeFileSync(STATE, JSON.stringify({ store: agent.STORE, at: now, items: items.concat(keepOld) }, null, 2), 'utf8');
      console.log('\n已存 collection-state.json（' + items.length + ' 条本次数据 + ' + keepOld.length + ' 条历史保留）');
    }
  }

  // ── 汇总 ──
  const byAction = {};
  advice.forEach((a) => { byAction[a.action] = (byAction[a.action] || 0) + 1; });
  console.log('\n════ 汇总 ════');
  Object.keys(byAction).forEach((k) => console.log('  ' + k + ': ' + byAction[k] + ' 条'));
  console.log('\n下一步：');
  console.log('  · 换标题  → node tools/edit-item-title.js <itemId> --title="新标题" --apply');
  console.log('  · 下架    → node do-offshelf.js <itemId>');
  console.log('  · 保 itemId 比下架重发重要：重发会换 id，擦亮计划脱钩且删不掉');
})().catch((e) => { console.log('❌ ' + (e && e.message || e)); process.exit(1); });
