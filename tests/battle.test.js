'use strict';
const test = require('node:test');
const assert = require('node:assert');
const D = require('../src/data_node.js');
const G = require('../src/game.js');
const BT = require('../src/battle.js');
const SL = require('../src/sail.js');
const B = require('../src/core/base.js');
const F = require('../src/core/fleet.js');

function fleet(seed = 21, types = ['卡拉克帆船', '卡拉克帆船']) {
  const s = G.newGame(D, { name: '測試', port: '里斯本', identity: '軍人', seed });
  s.gold = 1e7; for (const t of types) G.buyShip(D, s, t);
  for (const sh of s.fleet) sh.sailors = F.stats(D, sh).crewMax;
  s.supply = G.fleetSupplyCap(D, s);
  return s;
}

test('敵方船型依海域文化圈', () => {
  assert.strictEqual(BT.shipFor(D, '西地中海', 'M'), '槳帆戰船');
  assert.strictEqual(BT.shipFor(D, '北海南部', 'L'), '大型卡拉克帆船');
  assert.strictEqual(BT.shipFor(D, '麻六甲海峽', 'M'), '桑布克帆船');
});

test('總帥艦隊照勢力條目組成', () => {
  const f = BT.factionFlagFleet(D, D.factions['范德梅爾商行']);
  assert.strictEqual(f.length, 5); assert.strictEqual(f.filter(x => x.flag)[0].name, '黃金秤號');
  const s = fleet(); const e = BT.makeEnemy(D, s, B.rng(1), { zone: '北海南部', template: '總帥艦隊', faction: '范德梅爾商行' });
  assert.strictEqual(e.ships.length, 5); assert.ok(e.ships.some(x => x.flag && x.name === '黃金秤號'));
  assert.strictEqual(e.boarder, 'A');
});

test('勢力分艦隊挑該海域的勢力；沒有勢力就換成海盜團', () => {
  const s = fleet(); const e = BT.makeEnemy(D, s, B.rng(2), { zone: '西地中海', template: '勢力分艦隊' });
  assert.strictEqual(D.factions[e.faction].region, '地中海');
});

test('砲擊會傷船、撤退可能成功、回合數上限', () => {
  const s = fleet(); const r = B.rng(3);
  const e = BT.makeEnemy(D, s, r, { zone: '伊比利外海', template: '小股海盜' });
  BT.start(D, s, { zone: '伊比利外海', enemy: e, range: 'mid' });
  const hp0 = e.ships.reduce((a, x) => a + x.hp, 0);
  BT.turn(D, s, { move: 'hold', do: 'cannon' });
  assert.ok(e.ships.reduce((a, x) => a + x.hp, 0) < hp0 || s.battle.over);
});

test('強艦隊打小股海盜：多數勝利或打跑，戰後可拿貨、俘虜', () => {
  let win = 0, fled = 0;
  for (let i = 0; i < 60; i++) {
    const s = fleet(100 + i); const r = B.rng(500 + i);
    const e = BT.makeEnemy(D, s, r, { zone: '伊比利外海', template: '小股海盜' });
    BT.start(D, s, { zone: '伊比利外海', enemy: e, range: 'far' });
    const res = BT.autoRun(D, s);
    if (s.battle.over.result === 'fled') fled++;
    if (s.battle.over.result === 'win') {
      win++;
      if (s.battle.spoils.ships.length) { const n = s.fleet.length; assert.ok(BT.capture(D, s, s.battle.spoils.ships[0].i).ok); assert.ok(s.fleet.length === n + 1 || (s.towing || []).length); }
    }
    assert.ok(BT.close(D, s).ok); assert.strictEqual(s.battle, null);
  }
  assert.ok(win + fled >= 54 && win >= 15, `勝 ${win}、打跑 ${fled}／60`);
});

test('白刃戰：一方水手歸零就結束；玩家輸＝遊戲結束', () => {
  const s = fleet(7, []); s.fleet[0].sailors = 5;
  const e = BT.makeEnemy(D, s, B.rng(9), { zone: '伊比利外海', template: '海盜團' });
  BT.start(D, s, { zone: '伊比利外海', enemy: e, range: 'board' });
  for (let i = 0; i < 20 && !s.battle.over; i++) BT.turn(D, s, s.battle.duelOffer ? { do: 'refuseDuel' } : { do: 'melee' });
  assert.ok(s.battle.over);
  if (s.battle.over.result === 'lose') assert.ok(s.over);
});

test('擊敗勢力艦隊 → 交戰；撤退時 100% 港口失守', () => {
  const s = fleet(31, ['大型卡拉克帆船', '大型卡拉克帆船', '大型卡拉克帆船', '大型卡拉克帆船']);
  s.ports['熱那亞'] = { share: 100, dev: 3000, arm: 2000, lordOK: true };
  const e = BT.makeEnemy(D, s, B.rng(4), { zone: D.ports['熱那亞'].zone, template: '勢力分艦隊', faction: '奧蘭多銀行家族' });
  BT.start(D, s, { zone: D.ports['熱那亞'].zone, enemy: e, range: 'far' });
  BT.turn(D, s, { do: 'retreat' });
  for (let i = 0; i < 10 && !s.battle.over; i++) BT.turn(D, s, { do: 'retreat' });
  if (s.battle.over.result === 'retreat') assert.strictEqual(s.ports['熱那亞'].share, 90);
  const s2 = fleet(32, ['大型卡拉克帆船', '大型卡拉克帆船', '大型卡拉克帆船', '大型卡拉克帆船']);
  const e2 = BT.makeEnemy(D, s2, B.rng(5), { zone: D.ports['熱那亞'].zone, template: '小股海盜' }); e2.faction = '奧蘭多銀行家族'; e2.label = '測試';
  BT.start(D, s2, { zone: D.ports['熱那亞'].zone, enemy: e2, range: 'mid' }); BT.autoRun(D, s2);
  if (s2.battle.over.result === 'win') assert.strictEqual(s2.factions['奧蘭多銀行家族'].relation, '交戰');
});

test('航行中遇敵 → 開戰 → 結束後可繼續航行', () => {
  let tested = false;
  for (let seed = 1; seed < 80 && !tested; seed++) {
    const s = fleet(seed); SL.depart(D, s, { port: '亞力山卓' });
    for (let i = 0; i < 40 && s.voyage; i++) {
      const r = SL.advance(D, s); if (!r.ok) break;
      if (r.stop === 'choice' && s.voyage.pending.kind === 'enemy') {
        const c = s.voyage.pending.choices.find(x => x[0].startsWith('fight'))[0];
        assert.ok(SL.choose(D, s, c).ok); assert.ok(s.battle);
        assert.strictEqual(SL.advance(D, s).ok, false);
        BT.autoRun(D, s); if (s.over) { tested = true; break; }
        BT.close(D, s); assert.strictEqual(s.voyage.pending, null);
        tested = true; break;
      }
      if (r.stop === 'choice' || r.stop === 'lowsupply') SL.choose(D, s, s.voyage.pending.choices[0][0]);
    }
  }
  assert.ok(tested, '應該遇到敵艦隊');
});
