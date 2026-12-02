// 交易所：每次入港的行情、買賣、大量賣出（R03、R04）
(function (root) {
  'use strict';
  const B = typeof module !== 'undefined' ? require('./base.js') : root.UW.core.base;

  // 供給上限（R03）：依港口規模；城市特產高兩級；走私港比照 4 級
  function supplyCap(D, port, spec) {
    let lv = port.size === 'smuggler' ? D.rules.smugglerSupplyLevel : port.level;
    if (spec && spec.city) lv += D.rules.citySupplyBonusLevels;
    return D.rules.supplyByLevel[Math.min(8, Math.max(1, lv))];
  }

  // 這個港口在玩家眼中是否「已解鎖」某商品（新大陸發現前不賣）
  const goodAvailable = (D, name, ctx) => !(D.goods[name].unlock && !(ctx.knowledge || []).includes(name));

  // 入港時擲一次行情；停泊期間固定（存在 save.visit）
  // ctx: { portState:{dev}, knowledge:[], mingLicense }
  function rollVisit(D, portName, r, ctx = {}) {
    const port = D.ports[portName];
    const R = D.rules;
    const v = { port: portName, buy: {}, sell: {}, supplyLeft: {}, sold: {}, contraband: false };
    // 可買的商品：特產＋（帳簿裡發展度達標的）加賣
    const dev = ctx.portState && ctx.portState.dev;
    const list = port.specialties.concat(port.devUnlock.filter(u => dev != null && dev >= u.dev));
    for (const s of list) {
      if (!goodAvailable(D, s.good, ctx)) continue;
      const g = D.goods[s.good];
      const grp = R.buyRatio[D.categories[g.cat].group];
      const [a, b] = s.city ? grp.city : grp.region;
      v.buy[s.good] = Math.max(1, B.round(g.base * r.range(a, b)));
      v.supplyLeft[s.good] = supplyCap(D, port, s);
    }
    // 賣價倍率：每個類別擲一次
    for (const cat of Object.keys(D.categories)) {
      const lvl = port.demand[cat] || 'normal';
      if (lvl === 'refuse') {
        v.sell[cat] = port.size === 'capital' ? { capital: true } : null;
      } else {
        const [a, b] = R.demand[lvl];
        v.sell[cat] = { mult: Math.round(r.range(a, b) * 100) / 100 };
      }
    }
    if (port.size === 'smuggler') v.contraband = true;
    if (/明/.test(port.regime || '') && !ctx.mingLicense) v.contraband = true;
    return v;
  }

  // 一單位的賣價（不含大量賣出折扣）；null＝拒收
  function unitSellPrice(D, visit, good) {
    const g = D.goods[good]; const s = visit.sell[g.cat];
    if (!s) return null;
    if (s.capital) return Math.max(1, B.round(g.base * D.rules.buyRatio[D.categories[g.cat].group].region[0] * D.rules.capitalSameCatFactor));
    return Math.max(1, B.round(g.base * s.mult));
  }

  // 估算賣出 qty 單位的收入。大量賣出以「這次停泊累計賣出量」計算，避免拆單規避。
  // opts: { purser: true/false }
  function sellQuote(D, visit, good, qty, opts = {}) {
    const unit = unitSellPrice(D, visit, good);
    if (unit == null) return { ok: false, reason: '拒收' };
    const port = D.ports[visit.port];
    const spec = port.specialties.find(s => s.good === good);
    const cap = supplyCap(D, port, spec);
    const already = visit.sold[good] || 0;
    const full = Math.max(0, Math.min(qty, cap - already));
    const over = qty - full;
    let rate = D.rules.bulkSellRate[port.size] ?? 0.6;
    if (opts.purser) rate = 1 - (1 - rate) / 2;
    const total = full * unit + Math.floor(over * unit * rate);
    return { ok: true, unit, full, over, rate, total };
  }

  function buyQuote(D, visit, good, qty, opts = {}) {
    const unit0 = visit.buy[good];
    if (unit0 == null) return { ok: false, reason: '本港不賣' };
    if (qty > visit.supplyLeft[good]) return { ok: false, reason: '供給不足', max: visit.supplyLeft[good] };
    const unit = Math.max(1, B.round(unit0 * (opts.buyMod || 1)));
    return { ok: true, unit, total: unit * qty };
  }

  // 實際成交（會改 visit）
  function doBuy(D, visit, good, qty, opts) {
    const q = buyQuote(D, visit, good, qty, opts); if (!q.ok) return q;
    visit.supplyLeft[good] -= qty; return q;
  }
  function doSell(D, visit, good, qty, opts) {
    const q = sellQuote(D, visit, good, qty, opts); if (!q.ok) return q;
    visit.sold[good] = (visit.sold[good] || 0) + qty; return q;
  }

  // 打聽（R03）：同一海域內一港的全部需求度
  function inquire(D, fromPort, targetPort, opts = {}) {
    const a = D.ports[fromPort], b = D.ports[targetPort];
    if (!b) return { ok: false, reason: '沒有這個港口' };
    if (a.region !== b.region) return { ok: false, reason: '只能打聽同一海域的港口' };
    let cost = D.rules.inquiryCost;
    if (opts.merchant) cost /= 2;
    if (opts.free) cost = 0;
    if (opts.attitude) cost = B.round(cost * (D.rules.attitude[opts.attitude] || 1));
    const demand = {};
    for (const cat of Object.keys(D.categories)) demand[cat] = b.demand[cat] || 'normal';
    return { ok: true, cost, demand };
  }

  const api = { supplyCap, rollVisit, unitSellPrice, sellQuote, buyQuote, doBuy, doSell, inquire, goodAvailable };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.UW.core.econ = api;
})(typeof window !== 'undefined' ? window : globalThis);
