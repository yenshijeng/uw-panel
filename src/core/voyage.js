// 航行：航路、天數、風向、補給、壞血病、士氣、腐壞、事件類型（R06、R07、R08）
(function (root) {
  'use strict';
  const isNode = typeof module !== 'undefined';
  const B = isNode ? require('./base.js') : root.UW.core.base;
  const F = isNode ? require('./fleet.js') : root.UW.core.fleet;


  function scurvyFactor(D, days, immune) {
    if (immune) return 1;
    let f = 1; for (const [d, v] of D.rules.scurvy) if (days >= d) f = v; return f;
  }

  // 艦隊在某風向下的速度（取最慢的船）
  function fleetWindSpeed(D, fleet, wind) {
    let min = Infinity;
    for (const s of fleet) { const t = D.ships[s.type]; min = Math.min(min, D.rules.windFactor[t.rig][wind] * t.speed); }
    return min;
  }

  // ctx: { navigator:'C'|..|null, towing:n, seaDays, citrus, specialSpeed(1.05), visited:Set }
  function legDays(D, fleet, edge, seasonIdx, ctx = {}) {
    const wind = edge.wind[seasonIdx];
    let factor = fleetWindSpeed(D, fleet, wind);
    if (ctx.navigator) factor *= D.rules.navigator[ctx.navigator];
    if (ctx.specialSpeed) factor *= ctx.specialSpeed;
    let pen = F.crewShortFactor(D, fleet) * scurvyFactor(D, ctx.seaDays || 0, ctx.citrus) * Math.max(0, 1 - D.rules.towPenaltyPerShip * (ctx.towing || 0));
    pen = Math.max(D.rules.minSpeedFactor, pen);
    factor *= pen;
    let days = edge.days / factor;
    if (!ctx.navigator && ctx.visited && !ctx.visited.has(edge.to)) days *= D.rules.noNavigatorFirstVisit;
    return { days: Math.max(1, Math.round(days)), wind, factor: Math.round(factor * 100) / 100 };
  }

  // 海域圖最短天數（Dijkstra）；回傳 [{from,to,days,wind}]
  function planRoute(D, fleet, fromZone, toZone, seasonIdx, ctx = {}) {
    if (fromZone === toZone) return { legs: [], days: 0 };
    const dist = { [fromZone]: 0 }, prev = {}, done = new Set();
    const q = [fromZone];
    while (q.length) {
      q.sort((a, b) => dist[a] - dist[b]);
      const z = q.shift(); if (done.has(z)) continue; done.add(z);
      if (z === toZone) break;
      for (const e of D.zones[z].exits) {
        const d = dist[z] + legDays(D, fleet, e, seasonIdx, { ...ctx, visited: null }).days;
        if (dist[e.to] == null || d < dist[e.to]) { dist[e.to] = d; prev[e.to] = { z, e }; q.push(e.to); }
      }
    }
    if (dist[toZone] == null) return null;
    const legs = []; let c = toZone;
    while (c !== fromZone) { const p = prev[c]; legs.unshift({ from: p.z, to: c, edge: p.e }); c = p.z; }
    return { legs, days: dist[toZone] };
  }

  // 兩點大圓距離（浬）
  function nm(a, b) {
    const r = Math.PI / 180, [l1, o1] = a, [l2, o2] = b;
    const c = Math.sin(l1 * r) * Math.sin(l2 * r) + Math.cos(l1 * r) * Math.cos(l2 * r) * Math.cos((o2 - o1) * r);
    return 3440 * Math.acos(Math.min(1, Math.max(-1, c)));
  }
  // 同海域港到港的基準天數＝距離 ÷ nmPerDay（最少 1 天）
  function sameZoneBaseDays(D, a, b) {
    return Math.max(1, Math.round(nm(D.ports[a].pos, D.ports[b].pos) / D.rules.nmPerDay));
  }

  function portRoute(D, fleet, fromPort, toPort, seasonIdx, ctx = {}) {
    const a = D.ports[fromPort].zone, b = D.ports[toPort].zone;
    if (a === b) {
      // 海域內沒有風向表，一律當側風；照樣套船速、航海長、水手不足、壞血病；不算迷航
      const edge = { to: a, days: sameZoneBaseDays(D, fromPort, toPort), wind: ['beam', 'beam', 'beam', 'beam'] };
      const l = legDays(D, fleet, edge, seasonIdx, { ...ctx, visited: null });
      return { legs: [], days: l.days, sameZone: true, baseDays: edge.days };
    }
    return planRoute(D, fleet, a, b, seasonIdx, ctx);
  }

  // 事件類型（R08）：每進入一格擲一次
  function rollEventType(D, r, zone, ctx = {}) {
    const w = { ...D.rules.eventWeights };
    const dm = D.rules.eventDangerMod[D.zones[zone].danger] || 0;
    w.encounter += dm; w.none -= dm;
    if (ctx.lookout) { w.discover += 5; w.none -= 5; }
    if (ctx.discoverBonus) { w.discover += ctx.discoverBonus; w.none -= ctx.discoverBonus; }
    if (ctx.morale != null && ctx.morale < D.rules.morale.mutinyBelow) { /* 船上事件改成叛亂，由 M3 的事件表處理 */ }
    return r.weighted(w);
  }

  // 一天的消耗（會改 state）：state = { fleet, supply, seaDays, morale, citrus }
  // 回傳當天發生的數值事件
  function dayTick(D, state, ctx = {}) {
    const out = [];
    const t = F.fleetTotals(D, state.fleet);
    const need = Math.ceil(t.sailors * (ctx.consumeMod || 1));
    if (state.supply >= need) state.supply -= need;
    else {
      state.supply = 0;
      let rate = D.rules.starveLossPerDay; if (ctx.surgeon) rate /= 2;
      let lost = 0;
      for (const s of state.fleet) { const l = Math.ceil(s.sailors * rate); s.sailors -= l; lost += l; }
      out.push({ type: 'starve', lost });
    }
    state.seaDays++;
    // 腐壞（R04）：超過天數，該商品全部腐壞
    for (const s of state.fleet) for (const g of Object.keys(s.cargo)) {
      const sp = D.goods[g].spoil;
      if (sp && state.seaDays > sp) { out.push({ type: 'spoil', ship: s.name, good: g, qty: s.cargo[g].qty }); delete s.cargo[g]; }
    }
    return out;
  }

  // 進入新海域格時的士氣（R06）
  function enterZoneMorale(D, state, ctx = {}) {
    const M = D.rules.morale;
    if (ctx.noMoraleDecay) return 0;
    if (state.seaDays >= M.decayAfterDays) {
      const d = ctx.mate ? M.decayPerZoneWithMate : M.decayPerZone;
      state.morale = Math.max(0, state.morale - d); return -d;
    }
    return 0;
  }

  const api = { nm, sameZoneBaseDays, scurvyFactor, fleetWindSpeed, legDays, planRoute, portRoute, rollEventType, dayTick, enterZoneMorale };
  if (isNode && module.exports) module.exports = api;
  else root.UW.core.voyage = api;
})(typeof window !== 'undefined' ? window : globalThis);
