'use strict';
const test = require('node:test');
const assert = require('node:assert');
const D = require('../src/data_node.js');
const B = require('../src/core/base.js');
const E = require('../src/core/econ.js');
const F = require('../src/core/fleet.js');
const V = require('../src/core/voyage.js');

test('亂數可重現、狀態可存', () => {
  const a = B.rng(42), b = B.rng(42);
  for (let i = 0; i < 5; i++) assert.strictEqual(a.next(), b.next());
  const c = B.rng(a.state); assert.strictEqual(c.next(), a.next());
});

test('日期跨月、季節', () => {
  const r = B.addDays({ y: 1505, m: 1, d: 30 }, 3);
  assert.deepStrictEqual(r.date, { y: 1505, m: 2, d: 2 });
  assert.deepStrictEqual(r.monthsCrossed, [{ y: 1505, m: 2 }]);
  assert.strictEqual(B.addDays({ y: 1505, m: 12, d: 31 }, 1).date.y, 1506);
  assert.strictEqual(B.season({ m: 7 }), 2);
  assert.strictEqual(B.fmt({ y: 1505, m: 1, d: 1 }), '1505/01/01');
});

test('里斯本行情：買價落在比例區間、拒收與首都例外', () => {
  const v = E.rollVisit(D, '里斯本', B.rng(1));
  for (const s of D.ports['里斯本'].specialties) {
    const g = D.goods[s.good]; const grp = D.rules.buyRatio[D.categories[g.cat].group];
    const [a, b] = s.city ? grp.city : grp.region;
    assert.ok(v.buy[s.good] >= Math.round(g.base * a) - 1 && v.buy[s.good] <= Math.round(g.base * b) + 1, s.good);
  }
  // 里斯本是首都：拒收的調味料改用首都價
  assert.ok(v.sell['調味料'].capital);
  assert.strictEqual(E.unitSellPrice(D, v, '食鹽'), Math.round(46 * D.rules.buyRatio.D.region[0] * 0.5));
  // 瘋狂香辛料
  const m = v.sell['香辛料'].mult; assert.ok(m >= 1.8 && m <= 2.0);
});

test('非首都：特產同類拒收', () => {
  const p = Object.values(D.ports).find(x => x.size === 'medium' && x.specialties.length);
  const v = E.rollVisit(D, p.name, B.rng(2));
  const cat = D.goods[p.specialties[0].good].cat;
  assert.strictEqual(v.sell[cat], null);
  assert.strictEqual(E.sellQuote(D, v, p.specialties[0].good, 10).ok, false);
});

test('供給上限：規模、城市特產 +2 級、走私港 4 級', () => {
  const p = D.ports['里斯本'];
  assert.strictEqual(E.supplyCap(D, p, p.specialties[0]), 1000);
  const city = Object.values(D.ports).find(x => x.level === 4 && x.specialties.some(s => s.city));
  assert.strictEqual(E.supplyCap(D, city, city.specialties.find(s => s.city)), D.rules.supplyByLevel[6]);
  assert.strictEqual(E.supplyCap(D, D.ports['雙嶼'], D.ports['雙嶼'].specialties[0]), 200);
});

test('大量賣出：超過上限的部分打折，且以停泊累計', () => {
  const v = E.rollVisit(D, '里斯本', B.rng(3));
  const q1 = E.doSell(D, v, '胡椒' in D.goods ? '胡椒' : Object.keys(D.goods).find(g => D.goods[g].cat === '香辛料'), 900);
  assert.strictEqual(q1.over, 0);
  const g = Object.keys(v.sold)[0];
  const q2 = E.sellQuote(D, v, g, 200);
  assert.strictEqual(q2.full, 100); assert.strictEqual(q2.over, 100);
  assert.strictEqual(q2.total, 100 * q2.unit + Math.floor(100 * q2.unit * 0.9));
  const q3 = E.sellQuote(D, v, g, 200, { purser: true });
  assert.ok(q3.rate > 0.9);
});

test('買入：供給不足擋下、成交後扣供給', () => {
  const v = E.rollVisit(D, '里斯本', B.rng(4));
  const g = D.ports['里斯本'].specialties[0].good;
  assert.strictEqual(E.buyQuote(D, v, g, 5000).ok, false);
  E.doBuy(D, v, g, 300); assert.strictEqual(v.supplyLeft[g], 700);
});

test('新大陸商品發現前不賣', () => {
  const p = Object.values(D.ports).find(x => x.specialties.some(s => D.goods[s.good].unlock));
  const g = p.specialties.find(s => D.goods[s.good].unlock).good;
  assert.strictEqual(E.rollVisit(D, p.name, B.rng(5)).buy[g], undefined);
  assert.ok(E.rollVisit(D, p.name, B.rng(5), { knowledge: [g] }).buy[g] > 0);
});

test('發展度加賣只看帳簿裡的港口', () => {
  const p = Object.values(D.ports).find(x => x.devUnlock.length);
  const u = p.devUnlock[0];
  assert.strictEqual(E.rollVisit(D, p.name, B.rng(6)).buy[u.good] === undefined || p.specialties.some(s => s.good === u.good), true);
  assert.ok(E.rollVisit(D, p.name, B.rng(6), { portState: { dev: u.dev } }).buy[u.good] > 0);
});

test('打聽只限同一海域', () => {
  assert.strictEqual(E.inquire(D, '里斯本', '倫敦').ok, D.ports['倫敦'].region === '地中海');
  const r = E.inquire(D, '里斯本', '塞維亞', { merchant: true });
  assert.ok(r.ok); assert.strictEqual(r.cost, 250); assert.strictEqual(r.demand['香辛料'], 'craze');
});

test('船：預設艙格、載量、火力、改裝', () => {
  const s = F.newShip(D, '卡拉克帆船');
  const st = F.stats(D, s);
  assert.strictEqual(st.cargoCap, 100); assert.strictEqual(st.firepower, 5 + 20); assert.strictEqual(st.supplyCap, 600 + 2000);
  const rc = F.refitCost(D, s, ['cargo', 'cargo', 'cargo']);
  assert.strictEqual(rc.changed, 2); assert.strictEqual(rc.cost, 2400);
  s.cargo['小麥'] = { qty: 50, cost: 1000 };
  assert.strictEqual(F.cargoUsed(D, s), 100);
  assert.strictEqual(F.refitCost(D, s, ['supply', 'gun', 'gun']).ok, false);
});

test('水手不足降速', () => {
  const s = F.newShip(D, '卡拉克帆船'); s.sailors = 10; // 下限 20
  assert.strictEqual(F.crewShortFactor(D, [s]), 0.7);
  s.sailors = 5; assert.strictEqual(F.crewShortFactor(D, [s]), 0.5);
});

test('航段天數：風向、航海長、迷航', () => {
  const fleet = [F.newShip(D, '卡拉克帆船')]; fleet[0].sailors = 60;
  const e = { to: 'X', days: 10, wind: ['tail', 'head', 'beam', 'close'] };
  assert.strictEqual(V.legDays(D, fleet, e, 0).days, Math.round(10 / (1.2 * 1.0)));
  assert.strictEqual(V.legDays(D, fleet, e, 1).days, 20);
  assert.strictEqual(V.legDays(D, fleet, e, 0, { navigator: 'S' }).days, Math.round(10 / (1.2 * 1.15)));
  assert.strictEqual(V.legDays(D, fleet, e, 2, { visited: new Set() }).days, 12);
});

test('壞血病與含柑橘補給', () => {
  assert.strictEqual(V.scurvyFactor(D, 39), 1);
  assert.strictEqual(V.scurvyFactor(D, 55), 0.8);
  assert.strictEqual(V.scurvyFactor(D, 90), 0.7);
  assert.strictEqual(V.scurvyFactor(D, 90, true), 1);
});

test('航路：里斯本→倫敦、里斯本→泉州都找得到', () => {
  const fleet = [F.newShip(D, '卡拉克帆船')]; fleet[0].sailors = 60;
  const a = V.portRoute(D, fleet, '里斯本', '倫敦', 0);
  assert.ok(a && a.days > 0 && a.days < 40, JSON.stringify(a && a.days));
  const b = V.portRoute(D, fleet, '里斯本', '泉州', 0);
  assert.ok(b && b.legs.length > 10);
});

test('同海域港到港按距離', () => {
  assert.strictEqual(V.sameZoneBaseDays(D, '蒙巴薩', '麻林地'), 1);
  assert.strictEqual(V.sameZoneBaseDays(D, '瓦倫西亞', '馬賽'), 4);
  assert.strictEqual(V.sameZoneBaseDays(D, '貝魯特', '班加西'), 10);
  const fleet = [F.newShip(D, '卡拉克帆船')]; fleet[0].sailors = 60;
  const r = V.portRoute(D, fleet, '瓦倫西亞', '馬賽', 0);
  assert.ok(r.sameZone); assert.strictEqual(r.days, 4); // 卡拉克橫帆側風 1.0 × 船速 1.0
});

test('買價比例採方案②', () => {
  assert.deepStrictEqual(D.rules.buyRatio.A.city, [0.35, 0.45]);
  assert.deepStrictEqual(D.rules.buyRatio.E.region, [0.70, 0.80]);
});

test('每日消耗、斷糧、腐壞', () => {
  const s = F.newShip(D, '卡拉克帆船'); s.sailors = 40; s.cargo['魚肉'] = { qty: 10, cost: 100 };
  const st = { fleet: [s], supply: 50, seaDays: 15, morale: 100 };
  const ev = V.dayTick(D, st);
  assert.strictEqual(st.supply, 10);
  assert.ok(ev.some(x => x.type === 'spoil'));
  V.dayTick(D, st);
  assert.strictEqual(st.supply, 0); assert.strictEqual(s.sailors, 38);
});

test('事件比重：危險海域遭遇變多', () => {
  const r = B.rng(9); const zs = Object.values(D.zones);
  const safe = zs.find(z => z.danger === 'safe').name, dang = zs.find(z => z.danger === 'danger').name;
  const cnt = (z) => { let n = 0; for (let i = 0; i < 4000; i++) if (V.rollEventType(D, r, z) === 'encounter') n++; return n / 4000; };
  const a = cnt(safe), b = cnt(dang);
  assert.ok(Math.abs(a - 0.10) < 0.03 && Math.abs(b - 0.25) < 0.03, `${a} ${b}`);
});
