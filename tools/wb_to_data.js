#!/usr/bin/env node
// 世界書匯出 → data/*.json（M1 一次性轉換；之後數字以 data 為準）
// 用法：node tools/wb_to_data.js backup/worldbook_YYYY-MM-DD.json
'use strict';
const fs = require('fs');
const path = require('path');

const src = process.argv[2] || 'backup/worldbook_2026-12-01.json';
const OUT = path.join(__dirname, '..', 'data');
const wb = JSON.parse(fs.readFileSync(src, 'utf8'));
const entries = Object.values(wb.entries);
const problems = [];

const num = s => Number(String(s).replace(/,/g, ''));
const lines = t => t.split('\n').map(s => s.trim()).filter(Boolean);
const byPrefix = p => entries.filter(e => e.comment.startsWith(p));
const after = (ln, key) => ln.slice(ln.indexOf(key) + key.length);
const list = s => s.split('、').map(x => x.trim()).filter(Boolean);

// ---------- 商品 ----------
const goods = {};
const categories = {};
for (const e of byPrefix('商品｜')) {
  const L = lines(e.content);
  const m = L[0].match(/商品類別：(.+?)（類別組 (\w)｜每單位體積 (\d+)）/);
  if (!m) { problems.push(['商品標頭', e.comment]); continue; }
  const [, cat, group, vol] = m;
  categories[cat] = { group, vol: +vol, goods: [] };
  for (const ln of L.slice(2)) {
    const g = ln.match(/^- (.+?)：基準價 ([\d,]+)(.*)$/);
    if (!g) { problems.push(['商品行', e.comment, ln]); continue; }
    const [, name, base, rest] = g;
    const item = { name, cat, base: num(base), vol: +vol };
    const sp = rest.match(/(\d+) 天腐壞/); if (sp) item.spoil = +sp[1];
    if (rest.includes('解鎖')) item.unlock = 'newworld';
    goods[name] = item;
    categories[cat].goods.push(name);
  }
}

// ---------- 船型 ----------
const ships = {};
for (const e of byPrefix('船型｜')) {
  const L = lines(e.content);
  const h = L[0].match(/^(.+?)（(.+?)｜(.+?)｜(.+?)）/);
  const s = L[1].match(/艙格 (\d+)（貨艙每格 (\d+)）｜耐久 (\d+)｜水手 (\d+)–(\d+)｜船速 ([\d.]+)｜基本火力 (\d+)｜自帶補給 ([\d,]+) 人天/);
  const p = L[2].match(/價格 ([\d,]+)｜賣出 ([\d,]+)｜修理每點耐久 ([\d,]+)｜改裝每格 ([\d,]+)/);
  if (!h || !s || !p) { problems.push(['船型', e.comment]); continue; }
  const sizeMap = { 小型: 'S', 中型: 'M', 大型: 'L', 終極: 'X' };
  const rigMap = { 橫帆: 'square', 縱帆: 'lateen', 槳帆: 'oar' };
  ships[h[1]] = {
    name: h[1], system: h[2], size: sizeMap[h[3]] || h[3], rig: rigMap[h[4]] || h[4],
    slots: +s[1], slotCargo: +s[2], hp: +s[3], crewMin: +s[4], crewMax: +s[5],
    speed: +s[6], firepower: +s[7], supply: num(s[8]),
    price: num(p[1]), sell: num(p[2]), repairPerHp: num(p[3]), refitPerSlot: num(p[4]),
    obtain: after(L.find(x => x.startsWith('取得：')) || '取得：', '取得：'),
    note: after(L.find(x => x.startsWith('特色：')) || '特色：', '特色：'),
  };
}

// ---------- 海域 ----------
const WIND = { 順: 'tail', 側: 'beam', 逆側: 'close', 逆: 'head' };
const zones = {};
const discoveries = {};
const treasureSpots = {};
for (const e of byPrefix('海域｜')) {
  const L = lines(e.content);
  const h = L[0].match(/^(.+?)（(.+?)｜危險度：(.+?)）/);
  if (!h) { problems.push(['海域標頭', e.comment]); continue; }
  const z = { name: h[1], region: h[2], danger: { 安全: 'safe', 普通: 'normal', 危險: 'danger' }[h[3]] || h[3],
    ports: [], villages: [], winds: [], exits: [], notes: [] };
  let mode = '';
  for (const ln of L.slice(1)) {
    if (ln.startsWith('港口：')) {
      const [pp, vv] = ln.split('｜');
      const clean = a => a.map(x => x.replace(/（.+?）/g, '').trim());
      z.ports = after(pp, '港口：') === '無' ? [] : clean(list(after(pp, '港口：')));
      z.villages = !vv || after(vv, '補給村：') === '無' ? [] : clean(list(after(vv, '補給村：')));
      // 「港口：好望角（補給村）」這種寫法：歸到補給村
      for (const x of list(after(pp, '港口：'))) if (x.includes('補給村')) { const n = x.replace(/（.+?）/g, ''); z.ports = z.ports.filter(y => y !== n); z.villages.push(n); }
    } else if (ln.startsWith('盛行風')) {
      z.winds = after(ln, '）：').split('／');
    } else if (ln.startsWith('出口')) mode = 'exit';
    else if (ln.startsWith('【隱藏】發現物')) mode = 'disc';
    else if (ln.startsWith('【隱藏】遺跡與寶')) mode = 'ruin';
    else if (ln.startsWith('備註：')) { z.notes.push(after(ln, '備註：')); }
    else if (ln.startsWith('- ') && mode === 'exit') {
      const x = ln.match(/^- →(.+?) (\d+) 天｜(.+)$/);
      if (!x) { problems.push(['出口', z.name, ln]); continue; }
      const w = x[3].split('／').map(s => WIND[s]);
      if (w.length !== 4 || w.some(v => !v)) problems.push(['出口風向', z.name, ln]);
      z.exits.push({ to: x[1], days: +x[2], wind: w });
    } else if (ln.startsWith('- ') && mode === 'disc') {
      const x = ln.match(/^- (.+?)（(.+?)｜(.+?)｜(一般|大) ([\d,]+)）：(.*)$/);
      if (!x) { problems.push(['發現物', z.name, ln]); continue; }
      const d = { name: x[1], kind: x[2], zone: z.name, region: z.region,
        big: x[4] === '大', reward: num(x[5]), desc: x[6] };
      if (x[3] === '隨機') d.mode = 'random';
      else { d.mode = 'clue'; d.clue = x[3].replace(/^線索：/, ''); }
      discoveries[d.name] = d;
    } else if (ln.startsWith('- ') && mode === 'ruin') {
      const t = ln.match(/^- 寶物地點「(.+?)」（需酒館女郎(.+?)告知；打撈 (\d+) 天，得「(.+?)」）/);
      const r = ln.match(/^- 遺跡「(.+?)」/);
      if (t) treasureSpots[t[1]] = { name: t[1], zone: z.name, region: z.region, girl: t[2], days: +t[3], treasure: t[4] };
      else if (r) z.ruins = (z.ruins || []).concat(r[1]);
      else problems.push(['遺跡寶物行', z.name, ln]);
    } else problems.push(['海域未知行', z.name, ln]);
  }
  zones[z.name] = z;
}

// ---------- 港口 ----------
const SIZE = { 補給村: 'village', 走私港: 'smuggler', 隱藏港: 'hidden', 小港: 'small', 中港: 'medium', 大港: 'large', 首都級: 'capital' };
const DEMAND = { 瘋狂: 'craze', 大量: 'high', 降低: 'low', 拒收: 'refuse' };
const ports = {};
for (const e of byPrefix('港口｜')) {
  const L = lines(e.content);
  const h = L[0].match(/^(.+?)（(.+?)｜(.+?)）(【需發現】)?/);
  if (!h) { problems.push(['港口標頭', e.comment]); continue; }
  const p = { name: h[1], zone: h[2], region: h[3], needDiscover: !!h[4],
    specialties: [], devUnlock: [], demand: {}, shares: {}, notes: [], tavern: [], companions: [], history: [] };
  for (const ln of L.slice(1)) {
    if (ln.startsWith('規模：')) {
      const m = ln.match(/規模：(\d) 級（(.+?)）｜政權：(.+?)｜文化圈：(.+)$/);
      if (!m) { problems.push(['規模', p.name, ln]); continue; }
      p.level = +m[1]; p.size = SIZE[m[2]] || m[2]; p.regime = m[3]; p.culture = m[4];
    } else if (ln.startsWith('入港態度：')) {
      const parts = after(ln, '入港態度：').split('｜');
      p.attitude = { default: parts[0], except: parts.slice(1).map(s => {
        const m = s.match(/^(.+?)：(歡迎|普通|刁難|禁止)(.*)$/);
        if (!m) { problems.push(['入港態度', p.name, s]); return { raw: s }; }
        return { who: m[1], att: m[2], note: m[3].replace(/[（）()]/g, '') || undefined };
      }) };
    } else if (ln.startsWith('設施：')) {
      p.facilities = list(after(ln, '設施：'));
      const y = p.facilities.find(f => f.startsWith('造船廠'));
      if (y) {
        const m = y.match(/造船廠（(.+?)）/);
        const inner = m ? m[1] : '';
        p.shipyard = { systems: [], mode: 'full' };
        if (inner.includes('只能修理')) p.shipyard.mode = 'repair';
        else if (inner.includes('只賣小型')) p.shipyard.mode = 'small';
        p.shipyard.systems = (inner.match(/[一-鿿・]+系/g) || []);
      }
    } else if (ln.startsWith('特產（基準價）：')) {
      for (const it of list(after(ln, '：'))) {
        const m = it.match(/^(.+?)(（城）)?\s*([\d,]+)$/);
        if (!m) { problems.push(['特產', p.name, it]); continue; }
        p.specialties.push({ good: m[1].trim(), base: num(m[3]), city: !!m[2] });
      }
    } else if (/^發展度 [\d,]+ 以上加賣：/.test(ln)) {
      const m = ln.match(/^發展度 ([\d,]+) 以上加賣：(.+)$/);
      for (const it of list(m[2])) {
        const g = it.match(/^(.+?)(（城）)?\s*([\d,]+)$/);
        if (!g) { problems.push(['加賣', p.name, it]); continue; }
        p.devUnlock.push({ dev: num(m[1]), good: g[1].trim(), base: num(g[3]), city: !!g[2] });
      }
    } else if (ln.startsWith('【隱藏】需求：')) {
      for (const seg of after(ln, '：').split('｜')) {
        const m = seg.match(/^(瘋狂|大量|降低|拒收) (.+)$/);
        if (!m) { problems.push(['需求', p.name, seg]); continue; }
        for (const c of list(m[2])) p.demand[c] = DEMAND[m[1]];
      }
    } else if (ln.startsWith('初始發展度')) {
      const m = ln.match(/初始發展度 ([\d,]+)｜初始武裝度 ([\d,]+)/);
      p.dev = num(m[1]); p.arm = num(m[2]);
    } else if (ln.startsWith('勢力份額：')) {
      for (const it of list(after(ln, '：'))) {
        const m = it.match(/^(.+?) (\d+)%$/);
        if (m) p.shares[m[1]] = +m[2]; else problems.push(['份額', p.name, it]);
      }
    } else if (ln.startsWith('領主：') || ln.startsWith('首領：')) {
      const [who, task] = ln.split('｜');
      p.lord = { kind: who.startsWith('領主') ? 'lord' : 'chief', name: who.slice(3) };
      if (task) p.lord.task = parseTask(after(task, '90% 任務：'), p.name);
    } else if (ln.startsWith('備註：')) p.notes.push(after(ln, '備註：'));
    else if (ln.startsWith('酒館人物：')) p.tavern = list(after(ln, '：')).map(s => {
      const m = s.match(/^(.+?)「(.+?)」$/); return m ? { role: m[1], name: m[2] } : { raw: s };
    });
    else if (ln.startsWith('可招募夥伴：')) p.companions = list(after(ln, '：')).map(s => s.replace(/[「」]/g, ''));
    else if (ln.startsWith('史實變動：')) {
      const m = ln.match(/史實變動：(\d+)\/(\d+) 起(.+)$/);
      p.history.push(m ? { y: +m[1], m: +m[2], text: m[3] } : { raw: ln });
    } else problems.push(['港口未知行', p.name, ln]);
  }
  ports[p.name] = p;
}

function parseTask(s, pn) {
  let m;
  if ((m = s.match(/^納貢，([\d,]+) 金/))) return { type: 'tribute', gold: num(m[1]) };
  if ((m = s.match(/^運貨，(.+?) ([\d,]+) 單位/))) return { type: 'deliver', good: m[1], qty: num(m[2]) };
  if ((m = s.match(/^獻寶，(.+?) ([\d,]+) 單位(（(.+?)的城市特產）)?/))) return { type: 'treasure', good: m[1], qty: num(m[2]), from: m[4] };
  if ((m = s.match(/^討伐，(.+)$/))) return { type: 'subdue', target: m[1] };
  if ((m = s.match(/^護送.*?到(.+?)港?(（.*）)?$/))) return { type: 'escort', to: m[1] };
  problems.push(['任務', pn, s]);
  return { raw: s };
}

// 補給村：多數只寫在海域條目裡，這裡補成最小的港口紀錄
for (const z of Object.values(zones)) for (const v of z.villages) {
  if (ports[v]) { ports[v].size = ports[v].size || 'village'; continue; }
  ports[v] = { name: v, zone: z.name, region: z.region, needDiscover: false, level: 1, size: 'village',
    regime: '無', culture: '無', attitude: { default: '普通', except: [] }, facilities: ['碼頭'],
    specialties: [], devUnlock: [], demand: {}, shares: {}, notes: [], tavern: [], companions: [], history: [], generated: true };
}

// 座標（tools/port_coords.json）
{
  const coords = JSON.parse(fs.readFileSync(path.join(__dirname, 'port_coords.json'), 'utf8'));
  for (const p of Object.values(ports)) { if (coords[p.name]) p.pos = coords[p.name]; else problems.push(['缺座標', p.name]); }
}

// ---------- 勢力 ----------
const factions = {};
for (const e of byPrefix('勢力｜')) {
  const L = lines(e.content);
  const h = L[0].match(/^(.+?)（(.+?)｜(.+?)勢力｜規模：(.)）/);
  if (!h) { problems.push(['勢力', e.comment]); continue; }
  const f = { name: h[1], region: h[2], type: h[3], scale: { 小: 'S', 中: 'M', 大: 'L' }[h[4]], shares: {}, subfleets: [] };
  let sub = false;
  for (const ln of L.slice(1)) {
    if (ln.startsWith('根據地：')) f.base = after(ln, '：').replace(/（.+）/, '');
    else if (ln.startsWith('總帥：')) f.leader = after(ln, '：');
    else if (ln.startsWith('總帥艦隊')) f.flagFleet = after(ln, '）：');
    else if (ln.startsWith('分艦隊')) sub = true;
    else if (sub && ln.startsWith('- ')) { if (!ln.includes('無')) f.subfleets.push(ln.slice(2)); }
    else if (ln.startsWith('初始港口份額：')) {
      sub = false;
      for (const it of list(after(ln, '：'))) { const m = it.match(/^(.+?) (\d+)%$/); if (m) f.shares[m[1]] = +m[2]; }
    } else if (ln.startsWith('與主角的關係：')) f.relations = after(ln, '：');
    else if (ln.startsWith('總帥戰利品：')) f.loot = (ln.match(/「(.+?)」/) || [])[1];
    else if (ln.startsWith('性格：')) f.personality = after(ln, '：');
    else if (ln.startsWith('目標：')) f.goal = after(ln, '：');
  }
  factions[f.name] = f;
}

// ---------- 夥伴 ----------
const ROLES = ['副官', '航海長', '主計', '砲術長', '衝鋒隊長', '船醫', '參謀', '瞭望手', '僚艦艦長'];
const companions = {};
for (const e of byPrefix('夥伴｜')) {
  const L = lines(e.content);
  const h = L[0].match(/^夥伴：(.+?)（(.+?)）(【可發展感情】)?/);
  if (!h) { problems.push(['夥伴', e.comment]); continue; }
  const c = { name: h[1], profile: h[2], romance: !!h[3] || e.content.includes('可發展感情'), roles: {} };
  for (const ln of L.slice(1)) {
    if (ln.startsWith('擅長：')) {
      const [sk, pay] = after(ln, '：').split('｜');
      for (const it of list(sk)) { const m = it.match(/^(.+?) ([CBAS])$/); if (m && ROLES.includes(m[1])) c.roles[m[1]] = m[2]; else problems.push(['夥伴擅長', c.name, it]); }
      const pm = (pay || '').match(/月薪 ([\d,]+)/); if (pm) c.pay = num(pm[1]);
    } else if (ln.startsWith('招募：')) c.recruit = after(ln, '：');
    else if (ln.startsWith('劇情鉤：')) c.hook = after(ln, '：');
  }
  c.text = e.content;
  companions[c.name] = c;
}

// ---------- 酒館女郎、情報提供者 ----------
const girls = {}, informants = {};
for (const e of byPrefix('人物｜')) {
  const L = lines(e.content);
  const name = e.comment.slice(3);
  if (L[0].startsWith('情報提供者：')) {
    const h = L[0].match(/^情報提供者：(.+?)（(.+?)酒館｜負責(.+?)）/);
    const it = { name, port: h && h[2], region: h && h[3], romance: L[0].includes('可發展感情'), clues: [], text: e.content };
    for (const ln of L) {
      let m;
      if ((m = ln.match(/^- 發現物線索「(.+?)」：([\d,]+) 金/))) it.clues.push({ discovery: m[1], price: num(m[2]) });
      else if ((m = ln.match(/目前的目標是「(.+?)」(.+?)，出沒於(.+?)，規模比照「(.+?)」，懸賞 ([\d,]+) 金/))) it.bounty = { name: `「${m[1]}」${m[2]}`, zone: m[3], template: m[4], reward: num(m[5]) };
      else if ((m = ln.match(/^懸賞目標的戰利品：.+?取得「(.+?)」/))) { it.bounty = it.bounty || {}; it.bounty.loot = m[1]; }
    }
    if (!h) problems.push(['情報提供者', name]);
    informants[name] = it;
  } else {
    const g = { name, romance: e.content.includes('可發展感情'), text: e.content };
    const lk = L.find(x => x.startsWith('喜好的寶物：'));
    if (lk) {
      const m = lk.match(/喜好的寶物：(.+?)類/); g.likes = m && m[1];
      const r = lk.match(/遺跡地圖「(.+?)」/); if (r) g.gives = { type: 'ruinMap', name: r[1] };
      const t = lk.match(/寶物地點「(.+?)」/); if (t) g.gives = { type: 'treasureSpot', name: t[1] };
    } else problems.push(['女郎喜好', name]);
    girls[name] = g;
  }
}
for (const p of Object.values(ports)) for (const t of p.tavern) if (girls[t.name]) girls[t.name].port = p.name;

// ---------- 遺跡 ----------
const ruins = {};
for (const e of byPrefix('遺跡｜')) {
  const L = lines(e.content);
  const h = L[0].match(/^遺跡：(.+?)（(.+?)）/);
  const r = { name: h ? h[1] : e.comment.slice(3), zone: h && h[2], text: e.content };
  const t = L.find(x => x.startsWith('試煉'));
  if (t) { const m = t.match(/^試煉（(.+?)）/); r.trial = { 謎題: 'puzzle', 戰鬥: 'battle', 抉擇: 'choice' }[m && m[1]]; }
  const ans = e.content.match(/【隱藏答案：(.+?)】/); if (ans) r.answer = ans[1];
  const res = L.find(x => x.startsWith('結果：')); if (res) {
    r.result = after(res, '：');
    const f = res.match(/名聲 \+([\d,]+)/); if (f) r.fame = num(f[1]);
  }
  const src2 = (L.find(x => x.startsWith('進入條件：')) || '').match(/地圖來源：(.+?)。?$/); if (src2) r.mapSource = src2[1];
  ruins[r.name] = r;
}

// ---------- 寶物、強化物、特殊物品 ----------
const treasures = {}, boosters = {}, specials = {};
for (const e of byPrefix('寶物｜')) {
  const cat = e.comment.slice(3);
  for (const ln of lines(e.content).slice(1)) {
    const m = ln.match(/^- (.+?)：變賣 ([\d,]+)｜取得：(.+?)｜(.+)$/);
    if (!m) { problems.push(['寶物', cat, ln]); continue; }
    treasures[m[1]] = { name: m[1], cat, sell: num(m[2]), source: parseSource(m[3]), desc: m[4] };
  }
}
for (const e of byPrefix('物品｜')) {
  let sp = false;
  for (const ln of lines(e.content).slice(1)) {
    if (ln.startsWith('特殊物品')) { sp = true; continue; }
    let m;
    if (!sp && (m = ln.match(/^- (.+?)（(.+?)）：取得：(.+?)｜(.+)$/))) boosters[m[1]] = { name: m[1], role: m[2], source: parseSource(m[3]), desc: m[4] };
    else if (sp && (m = ln.match(/^- (.+?)：取得：(.+?)｜效果：(.+)$/))) specials[m[1]] = { name: m[1], source: parseSource(m[2]), effect: m[3] };
    else problems.push(['物品', ln]);
  }
}
function parseSource(s) {
  let m;
  if ((m = s.match(/^遺跡：(.+?)(（([AB])）)?$/))) return { type: 'ruin', name: m[1], branch: m[3] };
  if ((m = s.match(/^寶物地點：(.+)$/))) return { type: 'spot', name: m[1] };
  if ((m = s.match(/^擊敗(.+?)總帥/))) return { type: 'faction', name: m[1] };
  if ((m = s.match(/^懸賞：(.+)$/))) return { type: 'bounty', name: m[1] };
  if ((m = s.match(/^古董商（([\d,]+) 金）/))) return { type: 'antique', price: num(m[1]) };
  if (s.startsWith('古董商／隨機')) return { type: 'random' };
  problems.push(['取得方式', s]);
  return { raw: s };
}

// ---------- 規則常數（R03–R21 的數字，手抄一次，之後以此為準） ----------
const rules = JSON.parse(fs.readFileSync(path.join(__dirname, 'rules_seed.json'), 'utf8'));

// ---------- 輸出 ----------
fs.mkdirSync(OUT, { recursive: true });
const out = { goods, categories, ships, zones, ports, discoveries, treasureSpots, factions, companions, girls, informants, ruins, treasures, boosters, specials, rules };
for (const [k, v] of Object.entries(out)) fs.writeFileSync(path.join(OUT, k + '.json'), JSON.stringify(v, null, 1));
const counts = Object.fromEntries(Object.entries(out).map(([k, v]) => [k, Object.keys(v).length]));
console.log(JSON.stringify(counts));
fs.writeFileSync(path.join(OUT, '_parse_problems.json'), JSON.stringify(problems, null, 1));
console.log('problems:', problems.length);
for (const p of problems.slice(0, 40)) console.log(' ', p.join(' | '));
