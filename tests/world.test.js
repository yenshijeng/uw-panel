'use strict';
const test = require('node:test');
const assert = require('node:assert');
const D = require('../src/data_node.js');
const G = require('../src/game.js');
const W = require('../src/world.js');
const BT = require('../src/battle.js');
const SL = require('../src/sail.js');
const B = require('../src/core/base.js');
const F = require('../src/core/fleet.js');
const fresh = (o = {}) => { const s = G.newGame(D, { name: '測試', port: '里斯本', identity: '探險家', seed: 5, ...o }); s.gold = 1e7; return s; };

test('月結：薪水、利息、分紅、反擊', () => {
  const s = fresh();
  s.companions.push({ name: 'A', roles: { 主計: 'B' }, pay: 300 });
  s.loans.push({ amount: 10000, from: '里斯本', rate: 0.03, due: { y: 1506, m: 1, d: 1 } });
  s.ports['里斯本'] = { share: 100, dev: 4000, arm: 3000, lordOK: true };
  s.ports['塞維亞'] = { share: 70, dev: 3000, arm: 2000, lordOK: false };
  const g0 = s.gold;
  G.wait(D, s, 31);
  assert.strictEqual(s.gold, g0 - 300 - 300 + 4000);
  assert.ok(s.ports['塞維亞'].share <= 67 && s.ports['塞維亞'].share >= 65);
  assert.ok(s.lastMonth && s.lastMonth.m === 2);
});

test('月結：錢不夠發薪 → 暫停職位，補發恢復', () => {
  const s = fresh(); s.gold = 100;
  s.companions.push({ name: 'A', roles: { 主計: 'B' }, pay: 300 }); s.roles['主計'] = 'A';
  G.wait(D, s, 31);
  assert.ok(s.companions[0].unpaid); assert.strictEqual(G.roleGrade(D, s, '主計'), null);
  s.gold = 1000; assert.ok(W.payOwed(D, s).ok); assert.strictEqual(G.roleGrade(D, s, '主計'), 'B');
});

test('月結：借款逾期扣押最貴的非旗艦', () => {
  const s = fresh(); G.buyShip(D, s, '卡拉克帆船');
  s.loans.push({ amount: 5000, from: '里斯本', rate: 0.03, due: { y: 1505, m: 2, d: 1 } });
  G.wait(D, s, 31);
  assert.strictEqual(s.fleet.length, 1); assert.strictEqual(s.loans.length, 0);
});

test('領主府：任務（納貢、運貨）、刁難加倍、領主認可後可破 90%', () => {
  const s = fresh();
  const p = Object.values(D.ports).find(x => x.lord && x.lord.task && x.lord.task.type === 'tribute' && G.attitudeFor(D, s, x.name) === '普通' && !x.needDiscover);
  G.enterPort(D, s, p.name, { force: true });
  const t = W.task(D, s); assert.strictEqual(t.gold, p.lord.task.gold);
  assert.ok(W.acceptTask(D, s).ok); assert.ok(W.submitTask(D, s).ok);
  assert.ok(s.ports[p.name].lordOK);
  const per = D.rules.investPer1pct[p.level];
  G.invest(D, s, per * 100); assert.strictEqual(s.ports[p.name].share, 100);
  const hard = Object.values(D.ports).find(x => x.lord && x.lord.task && x.lord.task.type === 'deliver' && G.attitudeFor(D, s, x.name) === '刁難' && !x.needDiscover);
  if (hard) { G.enterPort(D, s, hard.name, { force: true }); assert.strictEqual(W.task(D, s).qty, hard.lord.task.qty * 2); }
});

test('討伐任務：在同一海域打贏同級以上海盜就完成', () => {
  const s = fresh();
  const p = Object.values(D.ports).find(x => x.lord && x.lord.task && x.lord.task.type === 'subdue' && G.attitudeFor(D, s, x.name) === '普通');
  G.enterPort(D, s, p.name, { force: true }); W.acceptTask(D, s);
  const t = s.tasks[p.name];
  const e = BT.makeEnemy(D, s, B.rng(1), { zone: p.zone, template: t.template });
  for (const sh of e.ships) sh.sailors = 0; // 直接讓對方失去戰力
  for (let i = 0; i < 2; i++) G.buyShip(D, s, '大型卡拉克帆船');
  for (const sh of s.fleet) sh.sailors = F.stats(D, sh).crewMax;
  BT.start(D, s, { zone: p.zone, enemy: e, range: 'mid' }); BT.turn(D, s, { do: 'cannon' });
  assert.ok(s.ports[p.name].lordOK, '應該完成');
});

test('護送任務：到目的港前必定遇敵一次，抵達完成', () => {
  const s = fresh();
  const p = D.ports['西拉克薩']; G.enterPort(D, s, p.name, { force: true });
  for (let i = 0; i < 2; i++) G.buyShip(D, s, '大型卡拉克帆船');
  for (const sh of s.fleet) sh.sailors = F.stats(D, sh).crewMax; s.supply = G.fleetSupplyCap(D, s);
  assert.ok(W.acceptTask(D, s).ok);
  SL.depart(D, s, { port: '班加西' });
  let fought = false;
  for (let i = 0; i < 20 && s.voyage; i++) {
    const r = SL.advance(D, s); if (!r.ok) break;
    if (r.stop === 'choice' && s.voyage.pending.kind === 'enemy') { if (s.voyage.pending.enemy.escortFight) fought = true; SL.choose(D, s, 'fight'); BT.autoRun(D, s); if (s.over) return; BT.close(D, s); continue; }
    if (r.stop === 'choice' || r.stop === 'lowsupply') SL.choose(D, s, s.voyage.pending.choices[0][0]);
  }
  assert.ok(fought, '應該遇到護送戰');
  if (s.loc.port === '班加西') assert.ok(s.ports['西拉克薩'].lordOK);
});

test('私掠許可、赦免狀、宣戰、停戰', () => {
  const s = fresh(); s.infamy = 40;
  assert.ok(W.buyLicense(D, s).ok); assert.ok(s.documents.some(d => d.type === '私掠許可' && d.nation === '葡萄牙'));
  assert.ok(W.buyPardon(D, s).ok); assert.strictEqual(s.infamy, 10);
  assert.ok(W.declareWar(D, s, '奧蘭多銀行家族').ok); assert.strictEqual(W.rel(s, '奧蘭多銀行家族'), '交戰');
  assert.strictEqual(W.ceasefire(D, s, '奧蘭多銀行家族').ok, false);
  G.enterPort(D, s, '熱那亞', { force: true }); assert.ok(W.ceasefire(D, s, '奧蘭多銀行家族').ok);
  assert.strictEqual(W.rel(s, '奧蘭多銀行家族'), '敵對');
});

test('攻打港口：武裝度低的港口打得下，奪得 10%', () => {
  const s = fresh(); for (let i = 0; i < 4; i++) G.buyShip(D, s, '大型卡拉克帆船');
  for (const sh of s.fleet) { sh.slots = sh.slots.map(() => 'gun'); sh.sailors = F.stats(D, sh).crewMax; }
  const target = Object.values(D.ports).filter(p => W.hasLord(p) && !p.needDiscover).sort((a, b) => a.arm - b.arm)[0];
  s.loc = { port: null, zone: target.zone, docked: false }; s.visit = null;
  const r = W.attackPort(D, s, target.name, 'mid'); assert.ok(r.ok, r.msg);
  if (/攻下/.test(r.msg)) assert.strictEqual(s.ports[target.name].share, 10);
});

test('情報提供者：線索、懸賞；懸賞目標出現並擊敗', () => {
  const s = fresh(); const i = Object.values(D.informants)[0];
  G.enterPort(D, s, i.port, { force: true });
  assert.ok(W.buyClue(D, s, i.clues[0].discovery).ok); assert.ok(s.cluesHeld.includes(i.clues[0].discovery));
  assert.ok(W.buyBounty(D, s).ok); assert.strictEqual(s.bounties.length, 1);
  // 進入出沒海域，強迫遇上
  W.DRAFT.bountyEncounter = 1;
  const ev = G.runHooks('zoneEnter', D, s, B.rng(2), s.bounties[0].zone)[0]; W.DRAFT.bountyEncounter = 0.4;
  assert.ok(ev && ev.enemy.bounty);
  for (const sh of ev.enemy.ships) sh.sailors = 0;
  BT.start(D, s, { zone: s.bounties[0].zone, enemy: ev.enemy, range: 'mid' }); BT.turn(D, s, { do: 'cannon' });
  assert.strictEqual(s.bounties.length, 0); assert.ok(s.items.some(x => x.name === i.bounty.loot));
  assert.ok(W.currentBounty(D, s, i).gen === 1);
});

test('女郎送禮：第一次送對類別給遺跡地圖或寶物地點', () => {
  const s = fresh(); const g = D.girls['溫妮弗雷德・索恩'];
  G.enterPort(D, s, g.port, { force: true });
  const item = Object.values(D.treasures).find(t => t.cat === g.likes);
  s.items.push({ name: item.name, cat: item.cat });
  assert.ok(W.gift(D, s, g.name, item.name).ok); assert.ok(s.cluesHeld.includes('阿瓦隆修道院地窖'));
});

test('遺跡：謎題答對得獎勵；答錯三次鎖住', () => {
  const s = fresh(); s.cluesHeld.push('鄭和醫官墓');
  s.loc = { port: null, zone: D.ruins['鄭和醫官墓'].zone, docked: false };
  assert.ok(W.ruinsHere(D, s).length === 1);
  assert.ok(/不對/.test(W.ruinAnswer(D, s, '鄭和醫官墓', '香蕉').msg));
  assert.ok(/答對/.test(W.ruinAnswer(D, s, '鄭和醫官墓', '是檸檬吧').msg));
  assert.ok(s.knowledge.includes('柑橘') && s.items.some(x => x.name === '鄭和航海醫書'));
  const s2 = fresh(); s2.cluesHeld.push('薩格里什密室'); s2.loc = { port: null, zone: D.ruins['薩格里什密室'].zone, docked: false };
  for (let i = 0; i < 3; i++) W.ruinAnswer(D, s2, '薩格里什密室', '南');
  assert.strictEqual(W.ruinAnswer(D, s2, '薩格里什密室', '北').ok, false);
});

test('遺跡：抉擇與白刃戰；夥伴解鎖', () => {
  const s = fresh(); s.cluesHeld.push('南宋皇陵'); s.loc = { port: null, zone: D.ruins['南宋皇陵'].zone, docked: false };
  assert.ok(W.ruinStart(D, s, '南宋皇陵', 'A').ok); assert.strictEqual(s.unlockedCompanions['趙靜淵'], '杭州');
  const s2 = fresh(); s2.cluesHeld.push('熊野水軍隱砦');
  for (let i = 0; i < 2; i++) G.buyShip(D, s2, '大型卡拉克帆船'); for (const sh of s2.fleet) sh.sailors = F.stats(D, sh).crewMax;
  s2.loc = { port: null, zone: D.ruins['熊野水軍隱砦'].zone, docked: false };
  assert.ok(W.ruinStart(D, s2, '熊野水軍隱砦').ok); assert.strictEqual(s2.battle.range, 'board');
  for (let i = 0; i < 20 && !s2.battle.over; i++) BT.turn(D, s2, s2.battle.duelOffer ? { do: 'refuseDuel' } : { do: 'melee' });
  if (s2.battle.over.result === 'win') { assert.ok(s2.ruinsDone.includes('熊野水軍隱砦')); assert.ok(s2.unlockedCompanions['波切玄蕃']); assert.strictEqual(s2.battle.spoils.ships.length, 0); }
});

test('寶物地點：打撈 3 天得寶物', () => {
  const s = fresh(); const t = Object.values(D.treasureSpots)[0]; s.cluesHeld.push(t.name);
  s.loc = { port: null, zone: t.zone, docked: false }; s.visit = null;
  assert.ok(W.salvage(D, s, t.name).ok); assert.ok(s.items.some(x => x.name === t.treasure));
});

test('王宮、學會：報告、贊助人、遺跡地圖', () => {
  const s = fresh(); s.fame = 2500;
  const d1 = Object.values(D.discoveries).find(d => !d.big), d2 = Object.values(D.discoveries).find(d => d.big);
  s.discoveries.push(d1.name, d2.name);
  assert.ok(W.becomePatron(D, s).ok); assert.strictEqual(s.patron, '葡萄牙');
  const g0 = s.gold; assert.ok(W.report(D, s, 'palace').ok);
  assert.strictEqual(s.gold - g0, Math.round(d2.reward * 1.5 * 1.2));
  const acad = Object.values(D.ports).find(p => (p.facilities || []).some(f => /學會|書庫/.test(f)) && p.region === '地中海');
  G.enterPort(D, s, acad.name, { force: true });
  assert.ok(W.report(D, s, 'academy').ok); assert.ok(W.buyRuinMap(D, s).ok);
});

test('古董商與職位強化物', () => {
  const s = fresh(); const a = W.antiqueStock(D, s);
  assert.ok(a.treasures.length >= 2);
  assert.ok(W.buyAntique(D, s, a.treasures[0]).ok);
  if (a.booster) {
    const b = a.booster; assert.ok(W.buyAntique(D, s, b).ok);
    const role = D.boosters[b].role; s.companions.push({ name: 'X', roles: { [role]: 'B' }, pay: 300 });
    assert.ok(W.useBooster(D, s, b, 'X').ok); assert.strictEqual(s.companions[0].roles[role], 'A');
  }
  assert.ok(W.sellAntique(D, s, s.items.find(x => D.treasures[x.name]).name).ok);
});

test('終極船：門檻不足擋下、投資後可建造', () => {
  const s = fresh(); const u = W.ultimateList(D, s).find(x => x.type === '蓋倫帆船');
  assert.ok(u && !u.ok);
  s.ports['里斯本'] = { share: 50, dev: 6000, arm: 5000, lordOK: false };
  assert.ok(W.buildUltimate(D, s, '蓋倫帆船', '聖克里斯多福號').ok);
});
