#!/usr/bin/env node
// data/*.json 交叉檢查。exit code 1 = 有錯誤；警告不擋。
'use strict';
const D = require('../src/data_node.js');
const { ruinRules, goods, categories, ships, zones, ports, discoveries, treasureSpots, factions, companions, girls, informants, ruins, treasures, boosters, specials } = D;
const err = [], warn = [];
const E = (...a) => err.push(a.join(' | '));
const W = (...a) => warn.push(a.join(' | '));

// 海域
for (const z of Object.values(zones)) {
  if (z.winds.length !== 4) E('盛行風不是四季', z.name);
  for (const p of [...z.ports, ...z.villages]) {
    if (!ports[p]) E('海域列的港口不存在', z.name, p);
    else if (ports[p].zone !== z.name) E('港口海域不一致', p, ports[p].zone, '≠', z.name);
  }
  for (const x of z.exits) {
    const t = zones[x.to];
    if (!t) { E('出口指向不存在的海域', z.name, x.to); continue; }
    const back = t.exits.find(y => y.to === z.name);
    if (!back) E('出口單向', z.name, '→', x.to);
    else if (back.days !== x.days) W('來回天數不同', z.name, x.to, x.days, back.days);
  }
  for (const r of z.ruins || []) if (!ruins[r]) E('海域列的遺跡不存在', z.name, r);
}
// 連通
{
  const start = '伊比利外海'; const seen = new Set([start]); const q = [start];
  while (q.length) { const z = q.shift(); for (const x of zones[z].exits) if (!seen.has(x.to)) { seen.add(x.to); q.push(x.to); } }
  for (const z of Object.keys(zones)) if (!seen.has(z)) E('海域不連通', z);
}
// 港口
const catNames = new Set(Object.keys(categories));
for (const p of Object.values(ports)) {
  if (!zones[p.zone]) E('港口的海域不存在', p.name, p.zone);
  else if (![...zones[p.zone].ports, ...zones[p.zone].villages].includes(p.name)) E('海域沒列這個港口', p.zone, p.name);
  if (!p.level) E('沒有規模', p.name);
  if (!Array.isArray(p.pos) || p.pos.length !== 2 || Math.abs(p.pos[0]) > 70 || Math.abs(p.pos[1]) > 180) E('座標缺少或超出範圍', p.name);
  for (const s of [...p.specialties, ...p.devUnlock]) {
    const g = goods[s.good];
    if (!g) E('特產商品不存在', p.name, s.good);
    else if (g.base !== s.base) E('特產基準價和商品表不同', p.name, s.good, s.base, g.base);
  }
  for (const c of Object.keys(p.demand)) if (!catNames.has(c)) E('需求類別不存在', p.name, c);
  // 拒收須含所有本港特產的類別（首都級例外）
  if (p.size !== 'capital') for (const s of p.specialties) {
    const c = goods[s.good] && goods[s.good].cat;
    if (c && p.demand[c] && p.demand[c] !== 'refuse') E('特產同類卻不是拒收', p.name, s.good, c, p.demand[c]);
  }
  for (const f of Object.keys(p.shares)) {
    if (!factions[f]) E('份額的勢力不存在', p.name, f);
    else if (factions[f].shares[p.name] !== p.shares[f]) E('港口與勢力份額不同', p.name, f, p.shares[f], factions[f].shares[p.name]);
  }
  if (p.shipyard) for (const s of p.shipyard.systems) if (!Object.values(ships).some(x => x.system === s)) E('造船廠船系不存在', p.name, s);
  if (p.lord && p.lord.task) {
    const t = p.lord.task;
    if (t.raw) E('任務無法解析', p.name, t.raw);
    if ((t.type === 'deliver' || t.type === 'treasure') && !goods[t.good]) E('任務商品不存在', p.name, t.good);
    if (t.type === 'escort' && !ports[t.to]) E('護送目的港不存在', p.name, t.to);
    if (t.type === 'treasure') {
      const fp = ports[t.from];
      if (!fp) E('獻寶來源港不存在', p.name, t.from);
      else if (!fp.specialties.some(s => s.good === t.good && s.city)) E('獻寶商品不是來源港的城市特產', p.name, t.good, t.from);
      else if (fp.region === p.region) E('獻寶商品來自同一海域', p.name, t.from);
    }
  }
  if (p.level >= 2 && p.dev == null) E('缺初始發展度', p.name);
  if (p.level >= 2 && !p.lord) W('沒有領主或首領', p.name);
  for (const c of p.companions) if (!companions[c]) E('可招募夥伴不存在', p.name, c);
  for (const t of p.tavern) if (!girls[t.name] && !informants[t.name]) E('酒館人物不存在', p.name, t.name || t.raw);
}
// 勢力
for (const f of Object.values(factions)) {
  if (!ports[f.base]) E('根據地不存在', f.name, f.base);
  for (const p of Object.keys(f.shares)) if (!ports[p]) E('勢力份額港口不存在', f.name, p);
  if (f.loot && !treasures[f.loot] && !boosters[f.loot]) E('總帥戰利品不存在', f.name, f.loot);
}
// 發現物
for (const d of Object.values(discoveries)) {
  if (d.mode !== 'clue') continue;
  const m = d.clue.match(/^(.+?)(酒館|學會)$/);
  if (m) { if (!ports[m[1]]) E('線索港不存在', d.name, d.clue); }
  else if (!/^情報提供者（.+）$/.test(d.clue)) E('線索來源格式', d.name, d.clue);
}
for (const i of Object.values(informants)) {
  if (!ports[i.port]) E('情報提供者駐港不存在', i.name, i.port);
  for (const c of i.clues) {
    const d = discoveries[c.discovery];
    if (!d) { if (!ruins[c.discovery]) E('情報提供者賣的發現物不存在', i.name, c.discovery); continue; }
    const expect = Math.max(300, Math.round(d.reward * 0.3));
    if (c.price !== expect) W('線索價格不是報酬×30%', i.name, c.discovery, c.price, expect);
  }
  if (i.bounty && i.bounty.loot && !treasures[i.bounty.loot] && !boosters[i.bounty.loot]) E('懸賞戰利品不存在', i.name, i.bounty.loot);
  if (i.bounty && i.bounty.zone && !zones[i.bounty.zone]) E('懸賞目標海域不存在', i.name, i.bounty.zone);
}
// 女郎
for (const g of Object.values(girls)) {
  if (!g.port) E('女郎沒有駐港', g.name);
  if (!g.likes || !['珠寶', '工藝品', '書畫', '樂器', '宗教器物', '奇珍異獸', '古代遺物', '異國織品'].includes(g.likes)) E('女郎喜好類別', g.name, g.likes);
  if (g.gives) {
    if (g.gives.type === 'ruinMap' && !ruins[g.gives.name]) E('女郎給的遺跡不存在', g.name, g.gives.name);
    if (g.gives.type === 'treasureSpot' && !treasureSpots[g.gives.name]) E('女郎給的寶物地點不存在', g.name, g.gives.name);
  } else W('女郎沒有贈送項目', g.name);
}
for (const t of Object.values(treasureSpots)) {
  if (!treasures[t.treasure]) E('寶物地點的寶物不存在', t.name, t.treasure);
  if (!Object.values(girls).some(g => g.gives && g.gives.name === t.name)) E('寶物地點沒有女郎告知', t.name);
}
// 遺跡
for (const r of Object.values(ruins)) {
  if (!zones[r.zone]) E('遺跡海域不存在', r.name, r.zone);
  else if (!(zones[r.zone].ruins || []).includes(r.name)) E('海域條目沒列遺跡', r.name, r.zone);
  if (!r.trial) E('遺跡沒有試煉', r.name);
}
// 物品來源
for (const it of [...Object.values(treasures), ...Object.values(boosters), ...Object.values(specials)]) {
  const s = it.source;
  if (s.type === 'ruin' && !ruins[s.name]) E('物品來源遺跡不存在', it.name, s.name);
  if (s.type === 'spot' && !treasureSpots[s.name]) E('物品來源寶物地點不存在', it.name, s.name);
  if (s.type === 'faction' && !factions[s.name]) E('物品來源勢力不存在', it.name, s.name);
  if (s.type === 'bounty' && !Object.values(informants).some(i => i.bounty && i.bounty.name === s.name)) E('物品來源懸賞不存在', it.name, s.name);
}
// 夥伴
for (const c of Object.values(companions)) {
  if (!Object.keys(c.roles).length) E('夥伴沒有擅長', c.name);
  const best = Object.values(c.roles).sort((a, b) => 'SABC'.indexOf(a) - 'SABC'.indexOf(b))[0];
  if (c.pay !== D.rules.pay[best]) W('夥伴月薪和最高等級不符', c.name, c.pay, best);
  const inPort = Object.values(ports).some(p => p.companions.includes(c.name));
  if (!inPort && !/初始夥伴|遺跡/.test(c.recruit || '')) W('共同夥伴沒有駐港', c.name, c.recruit);
}
// 船
for (const s of Object.values(ships)) {
  if (s.crewMin > s.crewMax) E('船水手上下限顛倒', s.name);
  if (Math.abs(s.price * D.rules.repairPerHpRate - s.repairPerHp) > 0.5) W('修理費和規則不同', s.name, s.repairPerHp, Math.floor(s.price * D.rules.repairPerHpRate));
  if (Math.round(s.price * D.rules.refitRate) !== s.refitPerSlot) W('改裝費和規則不同', s.name);
  if (s.slots !== { S: 2, M: 3, L: 4, X: 5 }[s.size]) E('艙格數和級別不符', s.name);
}

// 遺跡規則
for (const [n, rr] of Object.entries(ruinRules)) {
  if (n.startsWith('_')) continue;
  if (!ruins[n]) { E('遺跡規則的遺跡不存在', n); continue; }
  const rws = rr.kind === 'choice' ? Object.values(rr.options).map(o => o.reward || (o.escort && o.escort.reward) || {}) : [rr.reward];
  for (const rw of rws) {
    for (const it of rw.items || []) if (!treasures[it] && !boosters[it] && !specials[it]) E('遺跡獎勵物品不存在', n, it);
    if (rw.companion) { if (!companions[rw.companion.name]) E('遺跡夥伴不存在', n, rw.companion.name); if (!ports[rw.companion.port]) E('遺跡夥伴的港口不存在', n, rw.companion.port); }
  }
  if (rr.kind === 'choice') for (const o of Object.values(rr.options)) { if (o.cost && !goods[o.cost.good]) E('遺跡抉擇的商品不存在', n, o.cost.good); if (o.escort && !ports[o.escort.to]) E('遺跡護送港不存在', n, o.escort.to); }
}
for (const n of Object.keys(ruins)) if (!ruinRules[n]) E('遺跡沒有試煉規則', n);

console.log(`錯誤 ${err.length}、警告 ${warn.length}`);
for (const x of err) console.log('✗', x);
for (const x of warn) console.log('△', x);
process.exit(err.length ? 1 : 0);
