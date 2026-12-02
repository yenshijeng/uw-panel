// 船與艦隊：艙格、載量、水手、火力、補給（R05、R06）
(function (root) {
  'use strict';
  const B = typeof module !== 'undefined' ? require('./base.js') : root.UW.core.base;

  // 新船的預設艙格【草案值，M3 修訂】：S 全貨艙；M 貨1糧1砲1；L 貨2糧1砲1；X 貨2糧1砲1兵1
  // （R05 船身自帶補給只有「水手上限 ×10 天」，沒有糧水庫的中大型船跑不了遠程）
  const DEFAULT_SLOTS = { S: ['cargo', 'cargo'], M: ['cargo', 'supply', 'gun'], L: ['cargo', 'cargo', 'supply', 'gun'], X: ['cargo', 'cargo', 'supply', 'gun', 'crew'] };

  function newShip(D, type, name) {
    const t = D.ships[type];
    if (!t) throw new Error('沒有這種船：' + type);
    return { type, name: name || t.name, hp: t.hp, slots: DEFAULT_SLOTS[t.size].slice(), cargo: {}, sailors: t.crewMin };
  }

  function stats(D, ship) {
    const t = D.ships[ship.type];
    const tbl = D.rules.slotTable[t.size];
    const n = k => ship.slots.filter(s => s === k).length;
    return {
      cargoCap: n('cargo') * t.slotCargo,
      crewMin: t.crewMin,
      crewMax: t.crewMax + n('crew') * tbl.crew,
      firepower: t.firepower + n('gun') * tbl.gun,
      supplyCap: t.crewMax * 10 + n('supply') * tbl.supply,
      hpMax: t.hp,
      speed: t.speed,
      rig: t.rig,
    };
  }

  const cargoUsed = (D, ship) => Object.entries(ship.cargo).reduce((a, [g, c]) => a + c.qty * D.goods[g].vol, 0);
  const cargoFree = (D, ship) => stats(D, ship).cargoCap - cargoUsed(D, ship);

  // 艦隊合計
  function fleetTotals(D, fleet) {
    const t = { sailors: 0, crewMin: 0, crewMax: 0, firepower: 0, supplyCap: 0, cargoCap: 0, cargoUsed: 0 };
    for (const s of fleet) {
      const st = stats(D, s);
      t.sailors += s.sailors; t.crewMin += st.crewMin; t.crewMax += st.crewMax;
      t.firepower += st.firepower; t.supplyCap += st.supplyCap; t.cargoCap += st.cargoCap; t.cargoUsed += cargoUsed(D, s);
    }
    return t;
  }

  // 水手不足的航速係數（R05）
  function crewShortFactor(D, fleet) {
    const t = fleetTotals(D, fleet);
    if (!t.crewMin) return 1;
    const ratio = t.sailors / t.crewMin;
    for (const [th, f] of D.rules.crewShortSpeed) if (ratio >= th) return f;
    return D.rules.crewShortSpeed[D.rules.crewShortSpeed.length - 1][1];
  }

  // 改裝（R05）：每格船價 5%、3 天
  function refitCost(D, ship, newSlots) {
    const t = D.ships[ship.type];
    if (newSlots.length !== t.slots) return { ok: false, reason: '艙格數不對' };
    const changed = newSlots.filter((s, i) => s !== ship.slots[i]).length;
    const st = stats(D, { ...ship, slots: newSlots });
    if (cargoUsed(D, ship) > st.cargoCap) return { ok: false, reason: '改完裝不下現有貨物' };
    if (ship.sailors > st.crewMax) return { ok: false, reason: '改完水手超過上限' };
    return { ok: true, changed, cost: changed * t.refitPerSlot, days: changed ? D.rules.refitDays : 0 };
  }

  function repairCost(D, ship) {
    const t = D.ships[ship.type]; const miss = t.hp - ship.hp;
    return { cost: miss * t.repairPerHp, days: miss <= 0 ? 0 : B.clamp(Math.ceil(miss / t.hp * 5), 1, 5) };
  }

  const api = { DEFAULT_SLOTS, newShip, stats, cargoUsed, cargoFree, fleetTotals, crewShortFactor, refitCost, repairCost };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.UW.core.fleet = api;
})(typeof window !== 'undefined' ? window : globalThis);
