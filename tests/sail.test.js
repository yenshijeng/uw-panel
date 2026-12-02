'use strict';
const test = require('node:test');
const assert = require('node:assert');
const D = require('../src/data_node.js');
const G = require('../src/game.js');
const SL = require('../src/sail.js');
const F = require('../src/core/fleet.js');
const BT = require('../src/battle.js');

function fresh(seed = 11, port = '里斯本') {
  const s = G.newGame(D, { name: '測試', port, identity: '探險家', seed });
  s.gold = 1e6; G.buySupply(D, s, G.fleetSupplyCap(D, s) - s.supply);
  return s;
}
// 一路推進到停止（自動處理抉擇：撤退／留下／照原定）
function runToEnd(s, limit = 50) {
  let r;
  for (let i = 0; i < limit; i++) {
    r = SL.advance(D, s);
    if (!r.ok) throw new Error(r.msg);
    if (r.stop === 'choice' && s.voyage.pending.kind === 'enemy') { SL.choose(D, s, 'flee'); if (s.battle) { BT.autoRun(D, s); if (s.over) return { stop: 'over' }; BT.close(D, s); } continue; }
    if (r.stop === 'choice' || r.stop === 'lowsupply') { const c = s.voyage.pending.choices[0][0]; SL.choose(D, s, c); continue; }
    return r;
  }
  throw new Error('沒有結束');
}

test('規劃：里斯本→倫敦有天數與補給需求', () => {
  const s = fresh(); const p = SL.plan(D, s, { port: '倫敦' });
  assert.ok(p.ok && p.days > 0 && p.need > 0);
});

test('出港→抵達倫敦：日期前進、補給減少、行情重擲', () => {
  const s = fresh(); const d0 = JSON.stringify(s.date), sup0 = s.supply;
  assert.ok(SL.depart(D, s, { port: '倫敦' }).ok);
  assert.strictEqual(s.loc.docked, false);
  const r = runToEnd(s);
  assert.strictEqual(r.stop, 'arrive'); assert.strictEqual(s.loc.port, '倫敦');
  assert.notStrictEqual(JSON.stringify(s.date), d0); assert.ok(s.supply < sup0);
  assert.strictEqual(s.seaDays, 0); assert.ok(s.visit && s.visit.port === '倫敦');
  assert.ok(s.zonesVisited.includes('北海南部'));
});

test('同海域港到港', () => {
  const s = fresh(3, '瓦倫西亞');
  SL.depart(D, s, { port: '馬賽' }); const r = runToEnd(s);
  assert.strictEqual(s.loc.port, '馬賽'); assert.strictEqual(r.stop, 'arrive');
});

test('長程：里斯本→卡利卡特（多段、會跨月）', () => {
  const s = fresh(5);
  G.buyShip(D, s, '卡拉克帆船'); G.hireSailors(D, s, 40); s.supply = G.fleetSupplyCap(D, s);
  SL.depart(D, s, { port: '卡利卡特' });
  const r = runToEnd(s, 200);
  assert.ok(r.stop === 'arrive' || r.stop === 'over', r.stop);
  if (r.stop === 'arrive') assert.ok(s.date.m > 1 || s.date.y > 1505);
});

test('補給不足會停下來問', () => {
  const s = fresh(7); s.supply = 40;
  SL.depart(D, s, { port: '卡利卡特' });
  let saw = false;
  for (let i = 0; i < 60; i++) {
    const r = SL.advance(D, s); if (!r.ok) break;
    if (r.stop === 'lowsupply') { saw = true; break; }
    if (r.stop === 'choice' && s.voyage.pending.kind === 'enemy') { SL.choose(D, s, 'flee'); if (s.battle) { BT.autoRun(D, s); if (s.over) return; BT.close(D, s); } continue; }
    if (r.stop === 'choice') { SL.choose(D, s, s.voyage.pending.choices[0][0]); continue; }
    break;
  }
  assert.ok(saw);
  assert.ok(SL.choose(D, s, 'divert').ok);
  assert.ok(s.voyage.dest.port);
});

test('海域目的地、探索發現新大陸港口', () => {
  const s = fresh(9);
  G.buyShip(D, s, '卡拉克帆船'); G.hireSailors(D, s, 40); s.supply = G.fleetSupplyCap(D, s);
  SL.depart(D, s, { zone: '大安地列斯' });
  const r = runToEnd(s, 200);
  if (r.stop === 'over') return;
  assert.strictEqual(r.stop, 'zone'); assert.strictEqual(s.loc.zone, '大安地列斯');
  const e = SL.explore(D, s); assert.ok(e.ok);
  assert.ok(s.discoveries.includes('古巴'));
  assert.ok(SL.setCourse(D, s, { port: '古巴' }).ok);
  const r2 = runToEnd(s); assert.strictEqual(s.loc.port, '古巴', r2.msg);
});

test('祈禱：出港士氣 +5（上限 100）', () => {
  const s = fresh(); s.morale = 80; assert.ok(SL.pray(D, s).ok); assert.strictEqual(SL.pray(D, s).ok, false);
  SL.depart(D, s, { port: '倫敦' }); assert.strictEqual(s.morale, 85);
});

test('叛亂：士氣低時船上事件變叛亂，處理後士氣 50', () => {
  const s = fresh(13); SL.depart(D, s, { port: '卡利卡特' });
  s.morale = 10; let saw = false;
  for (let i = 0; i < 80 && s.voyage; i++) {
    const r = SL.advance(D, s); if (!r.ok) break;
    if (r.stop === 'choice' && s.voyage.pending.kind === 'enemy') { SL.choose(D, s, 'flee'); if (s.battle) { BT.autoRun(D, s); if (s.over) break; BT.close(D, s); } s.morale = 10; continue; }
    if (r.stop === 'choice') { const k = s.voyage.pending.kind; if (k === 'mutiny') { saw = true; SL.choose(D, s, 'pay'); assert.strictEqual(s.morale, 50); break; } SL.choose(D, s, s.voyage.pending.choices[0][0]); s.morale = 10; continue; }
    if (r.stop === 'lowsupply') { SL.choose(D, s, 'go'); continue; }
    break;
  }
  assert.ok(saw, '應該遇到叛亂');
});

test('存檔可 JSON 來回（航行中）', () => {
  const s = fresh(); SL.depart(D, s, { port: '倫敦' });
  const t = JSON.parse(JSON.stringify(s)); const r = runToEnd(t); assert.strictEqual(t.loc.port, '倫敦', r.msg);
});
