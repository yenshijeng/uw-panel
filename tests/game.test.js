'use strict';
const test = require('node:test');
const assert = require('node:assert');
const D = require('../src/data_node.js');
const G = require('../src/game.js');
const F = require('../src/core/fleet.js');

const fresh = (o = {}) => G.newGame(D, { name: '測試', port: '里斯本', identity: '探險家', seed: 7, ...o });

test('國籍解析', () => {
  assert.strictEqual(G.nationOf('葡萄牙'), '葡萄牙');
  assert.strictEqual(G.nationOf('拿坡里王國（亞拉岡）'), '亞拉岡');
  assert.strictEqual(G.nationOf('威尼斯共和國'), '威尼斯');
  assert.strictEqual(G.nationOf('日本（室町幕府）'), '日本');
  assert.strictEqual(G.nationOf('無'), null);
});

test('開局：本國小型船、水手、補給、行情', () => {
  const s = fresh();
  assert.strictEqual(s.fleet.length, 1);
  assert.strictEqual(D.ships[s.fleet[0].type].system, '伊比利亞系');
  assert.strictEqual(s.hero.nation, '葡萄牙');
  assert.ok(s.supply > 0 && s.visit && s.visit.port === '里斯本');
  assert.strictEqual(s.gold, G.START.gold);
});

test('身分：商人、貴族、海盜、軍人', () => {
  const m = fresh({ identity: '商人' });
  assert.strictEqual(m.ports['里斯本'].share, 5); assert.strictEqual(m.loans[0].amount, 10000);
  assert.strictEqual(fresh({ identity: '貴族' }).fame, 500);
  assert.strictEqual(fresh({ identity: '海盜' }).infamy, 10);
  assert.ok(fresh({ identity: '軍人' }).documents.some(d => d.type === '私掠許可'));
});

test('入港態度：例外、明朝、貴族、海盜', () => {
  const s = fresh();
  const ex = Object.values(D.ports).find(p => p.attitude.except.some(e => e.who === '葡萄牙人' && e.att === '刁難'));
  assert.strictEqual(G.attitudeFor(D, s, ex.name), '刁難');
  const ming = Object.values(D.ports).find(p => p.regime === '明朝');
  assert.strictEqual(G.attitudeFor(D, s, ming.name), '刁難');
  s.documents.push({ type: '明朝通商許可' });
  assert.strictEqual(G.attitudeFor(D, s, ming.name), '普通');
  assert.strictEqual(G.attitudeFor(D, fresh({ identity: '貴族' }), '里斯本'), '歡迎');
  assert.strictEqual(G.attitudeFor(D, fresh({ identity: '海盜' }), '里斯本'), '刁難');
});

test('史實變動：1505/7 後基爾瓦對葡萄牙人改普通', () => {
  const s = fresh();
  const before = G.attitudeFor(D, s, '基爾瓦');
  s.date = { y: 1505, m: 8, d: 1 };
  assert.strictEqual(G.attitudeFor(D, s, '基爾瓦'), '普通');
  assert.ok(before === '刁難' || before === '普通');
});

test('買進、賣出、均價與名聲', () => {
  const s = fresh(); s.gold = 100000;
  const g = D.ports['里斯本'].specialties[0].good;
  const r = G.buy(D, s, g, 30); assert.ok(r.ok, r.msg);
  assert.strictEqual(G.totalCargo(s, g), 30);
  const sum = G.cargoSummary(D, s)[0]; assert.strictEqual(sum.qty, 30);
  // 換到塞維亞賣（不同港）
  G.enterPort(D, s, '塞維亞');
  const q = G.sellQuote(D, s, g, 30);
  if (q.ok) { const r2 = G.sell(D, s, g, 30); assert.ok(r2.ok); assert.strictEqual(G.totalCargo(s, g), 0); }
});

test('買超過貨艙或金錢會擋', () => {
  const s = fresh(); s.gold = 10;
  const g = D.ports['里斯本'].specialties[0].good;
  assert.strictEqual(G.buy(D, s, g, 5).ok, false);
  s.gold = 1e7; assert.strictEqual(G.buy(D, s, g, 100000).ok, false);
});

test('補給：容量、價格、柑橘需知識', () => {
  const s = fresh(); s.supply = 0;
  assert.strictEqual(G.buySupply(D, s, 100, true).ok, false);
  const r = G.buySupply(D, s, 100); assert.ok(r.ok); assert.strictEqual(s.supply, 100);
  assert.strictEqual(G.buySupply(D, s, 1e6).ok, false);
});

test('停泊等待：日期前進、跨月記錄', () => {
  const s = fresh();
  G.wait(D, s, 40);
  assert.deepStrictEqual(s.date, { y: 1505, m: 2, d: 10 });
  assert.ok(s.recent.some(e => e.text.includes('2 月')));
});

test('造船廠：清單、買船、賣船、修理、改裝', () => {
  const s = fresh(); s.gold = 500000;
  const list = G.shipyardList(D, s).map(t => t.name);
  assert.ok(list.includes('卡拉克帆船') && !list.includes('蓋倫帆船'));
  assert.ok(G.buyShip(D, s, '卡拉克帆船', '聖瑪莉亞號').ok);
  assert.strictEqual(s.fleet.length, 2);
  assert.ok(G.hireSailors(D, s, 30).ok);
  s.fleet[1].hp -= 20;
  const d0 = { ...s.date };
  assert.ok(G.repair(D, s, 1).ok); assert.strictEqual(s.fleet[1].hp, 60);
  assert.notDeepStrictEqual(s.date, d0);
  assert.ok(G.refit(D, s, 1, ['cargo', 'cargo', 'cargo']).ok);
  assert.strictEqual(F.stats(D, s.fleet[1]).cargoCap, 300);
  assert.ok(G.sellShip(D, s, 1).ok); assert.strictEqual(s.fleet.length, 1);
  assert.strictEqual(G.sellShip(D, s, 0).ok, false);
});

test('中港只賣小型船', () => {
  const p = Object.values(D.ports).find(x => x.size === 'medium' && x.shipyard && x.shipyard.mode !== 'repair' && x.attitude.default === '普通');
  const s = fresh(); G.enterPort(D, s, p.name, { force: true });
  assert.ok(G.shipyardList(D, s).every(t => t.size === 'S'));
});

test('水手：先補到操船下限、上限擋下', () => {
  const s = fresh(); s.gold = 1e6;
  G.buyShip(D, s, '卡拉克帆船');
  G.hireSailors(D, s, 25);
  assert.ok(s.fleet[1].sailors >= 20);
  assert.strictEqual(G.hireSailors(D, s, 9999).ok, false);
});

test('夥伴：名聲門檻、招募、任命', () => {
  const p = Object.values(D.ports).find(x => x.companions.length && x.attitude.default !== '禁止');
  const s = fresh(); G.enterPort(D, s, p.name, { force: true });
  const list = G.recruitable(D, s);
  const c = list.find(x => x.gate === 0) || list[0];
  if (c.gate > 0) { assert.strictEqual(G.recruit(D, s, c.name).ok, false); s.fame = c.gate; }
  assert.ok(G.recruit(D, s, c.name).ok);
  const role = Object.keys(c.roles)[0];
  assert.ok(G.setRole(D, s, role, c.name).ok);
  assert.strictEqual(G.roleGrade(D, s, role), c.roles[role]);
});

test('主計：補給打折、大量賣出折扣減半', () => {
  const s = fresh(); s.supply = 0;
  s.companions.push({ name: 'X', roles: { 主計: 'S' } }); s.roles['主計'] = 'X';
  const r = G.buySupply(D, s, 200); assert.ok(r.ok, r.msg);
  assert.ok(r.msg.includes('花費 180'), r.msg);
});

test('商館：打聽同海域、投資、90% 上限、借款', () => {
  const s = fresh(); s.gold = 1e7;
  assert.strictEqual(G.inquire(D, s, '倫敦').ok, false);
  assert.ok(G.inquire(D, s, '塞維亞').ok); assert.ok(s.inquiries['塞維亞']);
  const r = G.invest(D, s, 2500 * 95); assert.ok(r.ok, r.msg);
  assert.strictEqual(s.ports['里斯本'].share, 90);
  assert.ok(s.ports['里斯本'].dev > D.ports['里斯本'].dev);
  const lim = G.loanLimit(D, s); assert.ok(lim > 0);
  assert.ok(G.borrow(D, s, lim, 6).ok);
  assert.strictEqual(G.borrow(D, s, 1, 6).ok, false);
  assert.ok(G.repay(D, s, 0, lim).ok); assert.strictEqual(s.loans.length, 0);
});

test('沒發現的港口不能入港', () => {
  const s = fresh();
  assert.strictEqual(G.enterPort(D, s, '古巴').ok, false);
});
