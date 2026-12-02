// 海戰（M4）：敵艦隊產生、回合結算、自動戰鬥、戰後（R09、R10、R20）
(function (root) {
  'use strict';
  const isNode = typeof module !== 'undefined' && module.exports;
  const C = isNode ? { base: require('./core/base.js'), fleet: require('./core/fleet.js') } : root.UW.core;
  const G = isNode ? require('./game.js') : root.UW.game;
  const B = C.base, F = C.fleet;
  const ok = (msg, extra) => Object.assign({ ok: true, msg }, extra || {});
  const no = msg => ({ ok: false, msg });
  const N = G.fmtN;
  const RANGES = ['far', 'mid', 'board'];
  const RANGE_NAME = { far: '遠距', mid: '中距', board: '接舷' };

  // ---------- 敵方船型：依海域文化圈 ----------
  const REGION_SYS = {
    北海: ['北海系', '伊比利亞系'], 地中海: ['地中海系', '伊比利亞系'], 非洲: ['伊比利亞系', '伊斯蘭・印度洋系'],
    新大陸: ['伊比利亞系'], 印度洋: ['伊斯蘭・印度洋系'], 東南亞: ['東南亞系', '伊斯蘭・印度洋系'],
    東亞: ['明朝系', '日本系'], 北太平洋: ['日本系', '明朝系'],
  };
  const JAPAN_ZONES = ['玄界灘', '瀨戶內海', '日本東海岸', '蝦夷海域'];
  function shipFor(D, zone, size) {
    const z = D.zones[zone]; let sys = REGION_SYS[z.region] || ['伊比利亞系'];
    if (JAPAN_ZONES.includes(zone)) sys = ['日本系', '明朝系'];
    for (const s of sys) { const t = Object.values(D.ships).find(x => x.system === s && x.size === size); if (t) return t.name; }
    return Object.values(D.ships).find(x => x.size === size && x.system === '伊比利亞系').name;
  }

  // 範本（R20）：船＝[大小, 艙格配置]；crew＝水手比例；beh＝行為
  const TEMPLATES = {
    小股海盜: { ships: r => Array.from({ length: r.int(1, 2) }, () => ['S', ['gun', 'cargo']]), crew: 0.6, beh: 'pirate', morale: 80, boarder: null, gunner: null, gold: [500, 2000], fame: [20, 40] },
    海盜團: { ships: () => [['M', ['gun', 'crew', 'cargo']], ['M', ['gun', 'crew', 'cargo']], ['S', ['gun', 'cargo']]], crew: 0.7, beh: 'pirate', morale: 80, boarder: 'C', gunner: null, gold: [3000, 8000], fame: [50, 80] },
    海盜提督: { ships: r => [['M', ['gun', 'crew', 'cargo']], ['M', ['gun', 'crew', 'cargo']], ...Array.from({ length: r.int(1, 3) }, () => ['L', ['gun', 'gun', 'crew', 'cargo']])], crew: 0.8, beh: 'admiral', morale: 80, boarder: 'B|A', gunner: 'C', gold: [8000, 20000], fame: [100, 200] },
    商船: { ships: r => Array.from({ length: r.int(1, 3) }, () => [r.chance(0.5) ? 'S' : 'M', null]), crew: 0.5, beh: 'merchant', morale: 100, boarder: null, gunner: null, gold: [300, 1500], fame: [0, 0], cargo: true },
    商會護衛船隊: { ships: r => [...Array.from({ length: r.int(1, 2) }, () => ['M', ['cargo', 'cargo', 'gun']]), ...Array.from({ length: r.int(1, 2) }, () => ['L', ['cargo', 'cargo', 'cargo', 'gun']])], crew: 0.7, beh: 'escort', morale: 100, boarder: 'C', gunner: 'C', gold: [1000, 3000], fame: [30, 50], cargo: true },
    勢力分艦隊: { ships: r => [['M', ['gun', 'gun', 'crew']], ['M', ['gun', 'gun', 'crew']], ...Array.from({ length: r.int(1, 2) }, () => ['L', ['gun', 'gun', 'crew', 'cargo']])], crew: 0.75, beh: 'fleet', morale: 100, boarder: 'B', gunner: 'B', gold: [3000, 6000], fame: [50, 50] },
    總帥艦隊: { ships: null, crew: 0.85, beh: 'fleet', morale: 100, boarder: 'A', gunner: 'A', gold: [10000, 20000], fame: [500, 500] },
    守護者: { ships: null, crew: 1, beh: 'fleet', morale: 100, boarder: null, gunner: null, gold: [0, 0], fame: [0, 0] }, // 遺跡試煉；獎勵由 world.js 發
    海軍追捕艦隊: { ships: (r, s) => s.infamy >= 60 ? [['M', ['gun', 'gun', 'crew']], ['M', ['gun', 'gun', 'crew']], ['L', ['gun', 'gun', 'gun', 'crew']], ['L', ['gun', 'gun', 'gun', 'crew']], ['L', ['gun', 'gun', 'gun', 'crew']]] : [['M', ['gun', 'gun', 'crew']], ['M', ['gun', 'gun', 'crew']], ['M', ['gun', 'gun', 'crew']]], crew: 0.75, beh: 'navy', morale: 100, boarder: 'B', gunner: 'B', gold: [0, 0], fame: [10, 10], infamy: 5 },
  };

  function makeShip(D, type, slots, crewRate, name) {
    const t = D.ships[type];
    const sh = { type, name: name || t.name, hp: t.hp, slots: (slots || F.DEFAULT_SLOTS[t.size]).slice(0, t.slots), cargo: {} };
    while (sh.slots.length < t.slots) sh.slots.push('cargo');
    const st = F.stats(D, sh);
    sh.sailors = Math.max(t.crewMin, Math.round(st.crewMax * crewRate));
    return sh;
  }

  // 解析勢力總帥艦隊：「卡拉克帆船 2＋大型卡拉克帆船 2＋旗艦「黃金秤號」（大型卡拉克帆船，砲座 2）」
  function factionFlagFleet(D, f) {
    const out = []; const parts = f.flagFleet.split('＋');
    for (const p of parts) {
      let m = p.match(/^旗艦「(.+?)」（(.+?)(?:，(.+))?）/);
      if (m) {
        const type = m[2]; const t = D.ships[type]; const slots = [];
        const extra = m[3] || ''; const g = (extra.match(/砲座 (\d)/) || [])[1] | 0, c = (extra.match(/水兵室 (\d)/) || [])[1] | 0;
        for (let i = 0; i < g; i++) slots.push('gun'); for (let i = 0; i < c; i++) slots.push('crew');
        while (slots.length < t.slots) slots.push(slots.length % 2 ? 'gun' : 'cargo');
        out.push({ type, slots, name: m[1], flag: true }); continue;
      }
      m = p.match(/^(.+?) (\d)$/);
      if (m) for (let i = 0; i < +m[2]; i++) out.push({ type: m[1], slots: null });
    }
    return out;
  }

  // 產生敵艦隊。opt：{ zone, template, faction }
  function makeEnemy(D, s, r, opt) {
    let tplName = opt.template;
    const z = D.zones[opt.zone];
    let faction = opt.faction || null;
    if ((tplName === '勢力分艦隊' || tplName === '總帥艦隊') && !faction) {
      const fs = Object.values(D.factions).filter(f => f.region === z.region && !(s.factions[f.name] && s.factions[f.name].destroyed));
      if (!fs.length) tplName = '海盜團'; else faction = r.pick(fs).name;
    }
    const tpl = TEMPLATES[tplName];
    let specs;
    if (tplName === '總帥艦隊') specs = factionFlagFleet(D, D.factions[faction]);
    else specs = tpl.ships(r, s).map(([size, slots]) => ({ type: shipFor(D, opt.zone, size), slots }));
    const ships = specs.map((x, i) => makeShip(D, x.type, x.slots, tpl.crew, x.name || `${x.type}${i + 1}`));
    if (tplName === '總帥艦隊') ships.find((x, i) => specs[i].flag).flag = true; else ships.sort((a, b) => D.ships[b.type].hp - D.ships[a.type].hp)[0].flag = true;
    const pickG = g => !g ? null : g.includes('|') ? r.pick(g.split('|')) : g;
    if (tpl.cargo) for (const sh of ships) fillCargo(D, r, sh, opt.zone);
    let label = tplName;
    if (faction) label = `${faction}${tplName === '總帥艦隊' ? '總帥艦隊' : '分艦隊'}`;
    if (tplName === '商船') label = '商船隊';
    return { template: tplName, label, faction, beh: tpl.beh, morale: tpl.morale, boarder: pickG(tpl.boarder), gunner: pickG(tpl.gunner), ships };
  }
  function fillCargo(D, r, sh, zone) {
    const reg = D.zones[zone].region;
    const pool = Object.values(D.ports).filter(p => p.region === reg).flatMap(p => p.specialties.map(x => x.good)).filter(g => !D.goods[g].unlock);
    if (!pool.length) return;
    let free = F.cargoFree(D, sh);
    for (let k = 0; k < 2 && free > 0; k++) {
      const g = r.pick(pool); const n = Math.floor(free * r.range(0.3, 0.6) / D.goods[g].vol); if (n <= 0) continue;
      const c = sh.cargo[g] || (sh.cargo[g] = { qty: 0, cost: 0 }); c.qty += n; c.cost += Math.round(n * D.goods[g].base * 0.6); free -= n * D.goods[g].vol;
    }
  }
  const enemySummary = (D, e) => {
    const c = {}; for (const sh of e.ships) c[sh.type] = (c[sh.type] || 0) + 1;
    return Object.entries(c).map(([t, n]) => `${t}×${n}`).join('、');
  };

  // ---------- 開戰 ----------
  // opt：{ zone, enemy, range, ambush }。ambush＝沒有瞭望手又遇到海盜：第一回合只有對方開火
  function start(D, s, opt) {
    const e = opt.enemy;
    s.battle = {
      zone: opt.zone, enemy: e, range: opt.range || 'far', round: 0, log: [], auto: false, over: null,
      start: { sailors: F.fleetTotals(D, s.fleet).sailors, enemySailors: e.ships.reduce((a, x) => a + x.sailors, 0), ships: s.fleet.length },
      lost: 0, duelOffer: false,
    };
    blog(s, `與${e.label}（${enemySummary(D, e)}）交戰，${RANGE_NAME[s.battle.range]}開始。`);
    if (opt.ambush) {
      blog(s, '沒有瞭望手，被對方搶先開火！');
      enemyCannon(D, s, B.rng(s.rng));
    }
    return ok(`海戰開始：${e.label}`);
  }
  function blog(s, t) { s.battle.log.push(`R${s.battle.round} ${t}`); if (s.battle.log.length > 80) s.battle.log.shift(); }

  // ---------- 數值 ----------
  const alive = ships => ships.filter(x => x.hp > 0 && x.sailors > 0);
  const totalFire = (D, ships) => alive(ships).reduce((a, x) => a + F.stats(D, x).firepower, 0);
  const slowest = (D, ships) => Math.min(...alive(ships).map(x => D.ships[x.type].speed));
  const sumCrew = ships => alive(ships).reduce((a, x) => a + x.sailors, 0);
  function myCoef(D, s, kind) { const g = G.roleGrade(D, s, kind === 'gun' ? '砲術長' : '衝鋒隊長'); return D.rules[kind === 'gun' ? 'gunner' : 'boarder'][g || 'none']; }
  const theirCoef = (D, e, kind) => D.rules[kind === 'gun' ? 'gunner' : 'boarder'][(kind === 'gun' ? e.gunner : e.boarder) || 'none'];
  const hasToken = (s, n) => (s.tokens || []).some(t => (t.name || t) === n);
  function rangeFactor(D, range, s) {
    if (range === 'far' && s && hasToken(s, '希臘火噴管')) return 0.9;
    return D.rules.battle.rangeFactor[range] || 0;
  }
  function meleePower(D, s, side) {
    if (side === 'me') {
      let p = sumCrew(s.fleet) * s.morale / 100 * myCoef(D, s, 'melee');
      if (s.hero.identity === '軍人') p *= 1.1;
      if (s.card === 'story' && s.hero.name === '扎伊娜') p *= 1.1;
      return p;
    }
    const e = s.battle.enemy;
    return sumCrew(e.ships) * e.morale / 100 * theirCoef(D, e, 'melee');
  }

  // 砲擊一艘船
  function hitShip(D, s, ship, dmg, mine, flagGuard) {
    let d = dmg;
    if (!mine && ship.flag && hasToken(s, '鐵木船殼')) d *= 0.7;
    d = Math.max(1, Math.round(d));
    ship.hp = Math.max(0, ship.hp - d);
    let crew = Math.round(d * D.rules.battle.crewLossFromHp);
    if (!mine) crew = Math.round(crew * (1 - captainCut(D, s, ship)));
    crew = Math.min(ship.sailors, crew); ship.sailors -= crew;
    return { d, crew, sunk: ship.hp <= 0 };
  }
  function captainCut(D, s, ship) { if (ship.flag) return 0; const g = G.roleGrade(D, s, '僚艦艦長'); return g ? D.rules.captain[g] : 0; }

  function myCannon(D, s, r, targetIdx) {
    const b = s.battle, e = b.enemy;
    if (b.range === 'board') return blog(s, '已經接舷，不能砲擊。');
    const targets = alive(e.ships); if (!targets.length) return;
    const t = e.ships[targetIdx] && e.ships[targetIdx].hp > 0 && e.ships[targetIdx].sailors > 0 ? e.ships[targetIdx] : targets.sort((a, b2) => a.hp - b2.hp)[0];
    let dmg = totalFire(D, s.fleet) / D.rules.battle.gunDiv * rangeFactor(D, b.range, s) * myCoef(D, s, 'gun') * r.range(...D.rules.battle.rand);
    if (s.card === 'story' && s.hero.name === '迪奧戈') dmg *= 1.1;
    const h = hitShip(D, s, t, dmg, true);
    blog(s, `我方砲擊「${t.name}」：耐久 −${h.d}、水手 −${h.crew}${h.sunk ? '，擊沉！' : ''}`);
    if (h.sunk) b.sunkEnemy = (b.sunkEnemy || 0) + 1;
  }
  function enemyTarget(D, s) {
    const e = s.battle.enemy; const mine = alive(s.fleet); if (!mine.length) return null;
    if (e.beh === 'pirate' || e.beh === 'admiral') return mine.sort((a, b) => F.cargoUsed(D, b) - F.cargoUsed(D, a))[0];
    if (e.beh === 'navy') return mine.find(x => x.flag) || mine[0];
    return mine.sort((a, b) => a.hp - b.hp)[0];
  }
  function enemyCannon(D, s, r) {
    const b = s.battle, e = b.enemy;
    if (b.range === 'board' || !totalFire(D, e.ships)) return;
    const t = enemyTarget(D, s); if (!t) return;
    const dmg = totalFire(D, e.ships) / D.rules.battle.gunDiv * rangeFactor(D, b.range) * theirCoef(D, e, 'gun') * r.range(...D.rules.battle.rand);
    const h = hitShip(D, s, t, dmg, false);
    b.lost += h.crew;
    blog(s, `敵方砲擊「${t.name}」：耐久 −${h.d}、水手 −${h.crew}${h.sunk ? '，沉沒了！' : ''}`);
    if (h.sunk) sinkMine(D, s, t);
  }
  function sinkMine(D, s, ship) {
    const idx = s.fleet.indexOf(ship); if (idx < 0) return;
    const surv = Math.floor(ship.sailors / 2) + Math.floor((ship.lastCrew || 0) / 2);
    s.fleet.splice(idx, 1);
    let left = surv; for (const o of s.fleet) { const k = Math.min(F.stats(D, o).crewMax - o.sailors, left); o.sailors += k; left -= k; }
    if (ship.flag && s.fleet.length) s.fleet[0].flag = true;
    s.supply = Math.min(s.supply, G.fleetSupplyCap(D, s));
    G.log(s, `「${ship.name}」在海戰中沉沒，船上貨物全部損失。`, 'narrate');
  }

  // 白刃戰：雙方同時算損失，依各船水手比例分攤
  function melee(D, s) {
    const b = s.battle, e = b.enemy;
    const pm = meleePower(D, s, 'me'), pe = meleePower(D, s, 'enemy');
    const lossMe = Math.round(pe * D.rules.battle.meleeLoss), lossE = Math.round(pm * D.rules.battle.meleeLoss);
    const spread = (ships, loss, mine) => {
      const al = alive(ships); const tot = sumCrew(ships); if (!tot) return 0; let done = 0;
      al.forEach((x, i) => { let k = i === al.length - 1 ? loss - done : Math.round(loss * x.sailors / tot); if (mine) k = Math.round(k * (1 - captainCut(D, s, x))); k = Math.min(x.sailors, Math.max(0, k)); x.sailors -= k; done += k; });
      return done;
    };
    const a = spread(s.fleet, lossMe, true), c = spread(e.ships, lossE, false);
    b.lost += a;
    blog(s, `白刃戰：我方戰力 ${Math.round(pm)}、敵方 ${Math.round(pe)}；我方水手 −${a}、敵方 −${c}`);
  }

  // ---------- 距離：雙方意圖 → 新距離 ----------
  function moveRange(D, s, mine) {
    const b = s.battle, e = b.enemy;
    const intent = enemyIntent(D, s);
    let i = RANGES.indexOf(b.range);
    const dm = { closer: 1, hold: 0, away: -1 }[mine] || 0, de = { closer: 1, hold: 0, away: -1 }[intent] || 0;
    let step;
    if (dm === de) step = dm;
    else if (dm === 0 || de === 0) step = dm + de; // 一方不動，另一方照意圖
    else step = slowest(D, s.fleet) >= slowest(D, e.ships) ? dm : de; // 一進一退：快的一方說了算
    i = B.clamp(i + step, 0, 2);
    b.range = RANGES[i];
    return intent;
  }
  function enemyIntent(D, s) {
    const b = s.battle, e = b.enemy;
    const pm = meleePower(D, s, 'me'), pe = meleePower(D, s, 'enemy');
    const fm = totalFire(D, s.fleet), fe = totalFire(D, e.ships);
    if (e.beh === 'merchant') return 'away';
    if (e.beh === 'pirate' || e.beh === 'admiral') return pe >= pm * 0.8 ? 'closer' : (fe > fm ? 'hold' : 'away');
    if (e.beh === 'escort') return b.range === 'far' ? 'hold' : (pe > pm ? 'closer' : 'away');
    if (e.beh === 'navy') return b.range === 'far' ? 'closer' : (pe > pm * 1.2 ? 'closer' : 'hold');
    // fleet
    if (pe > pm * 1.1) return 'closer';
    return b.range === 'far' ? 'closer' : 'hold';
  }
  // 敵方逃跑判定
  function enemyWantsFlee(D, s) {
    const e = s.battle.enemy;
    if (e.beh === 'merchant') return true;
    const pm = meleePower(D, s, 'me'), pe = meleePower(D, s, 'enemy');
    const hpE = alive(e.ships).reduce((a, x) => a + x.hp / D.ships[x.type].hp, 0) / Math.max(1, alive(e.ships).length);
    const crewE = sumCrew(e.ships) / Math.max(1, s.battle.start.enemySailors);
    if (hpE > 0.7 && crewE > 0.7) return false; // 還沒吃虧就不逃
    if (e.beh === 'pirate') return (pe < pm * 0.4 && (hpE < 0.5 || crewE < 0.5)) || hpE < 0.3;
    if (e.beh === 'admiral') return pe < pm * 0.35 && hpE < 0.4;
    if (e.beh === 'escort') return hpE < 0.3;
    return false; // 勢力艦隊、海軍死戰
  }
  function retreatRate(D, s, who) {
    const b = s.battle, e = b.enemy;
    const mine = slowest(D, s.fleet), theirs = slowest(D, e.ships);
    const diff = who === 'me' ? mine - theirs : theirs - mine;
    let r = D.rules.battle.retreatBase + diff + (D.rules.battle.retreatRange[b.range] || 0);
    if (who === 'me' && hasToken(s, '滿者伯夷之舵')) r += 0.2;
    return B.clamp(r, ...D.rules.battle.retreatClamp);
  }

  // ---------- 一回合 ----------
  // act：{ move:'closer'|'hold'|'away', do:'cannon'|'melee'|'retreat'|'duel'|'wait', target }
  function turn(D, s, act) {
    const b = s.battle; if (!b || b.over) return no('不在海戰中');
    if (b.duelOffer && act.do !== 'acceptDuel' && act.do !== 'refuseDuel') return no('對方提出單挑，先回應');
    const r = B.rng(s.rng);
    try {
      b.round++;
      if (act.do === 'refuseDuel') { b.duelOffer = false; s.morale = Math.max(0, s.morale - 10); blog(s, '拒絕單挑，士氣 −10。'); }
      else if (act.do === 'acceptDuel' || act.do === 'duel') {
        if (b.range !== 'board') return no('只有接舷時才能單挑');
        b.duelOffer = false;
        const res = duel(D, s, r); if (res) return res;
      }
      if (act.do === 'retreat') {
        const rate = retreatRate(D, s, 'me');
        if (r.chance(rate)) return finish(D, s, 'retreat', `撤退成功（${Math.round(rate * 100)}%）`);
        blog(s, `撤退失敗（${Math.round(rate * 100)}%）`);
      } else if (act.do !== 'acceptDuel' && act.do !== 'refuseDuel') {
        moveRange(D, s, act.move || 'hold');
      }
      b.pursuing = act.move === 'closer' || act.do === 'melee';
      // 雙方行動
      if (act.do === 'cannon') myCannon(D, s, r, act.target);
      const boardNow = b.range === 'board';
      if (boardNow && (act.do === 'melee' || enemyIntent(D, s) === 'closer' || act.do === 'cannon')) melee(D, s);
      else enemyCannon(D, s, r);
      // 敵方提出單挑
      if (b.range === 'board' && !b.over && (b.enemy.boarder === 'A' || b.enemy.boarder === 'S') && r.chance(0.15) && sumCrew(b.enemy.ships) && sumCrew(s.fleet)) {
        b.duelOffer = true; blog(s, '敵方衝鋒隊長站上船舷，提出單挑！');
      }
      // 結算勝負
      const end = checkEnd(D, s, r); if (end) return end;
      if (b.round >= 30) return finish(D, s, 'draw', '雙方都打不下去，各自脫離。');
      return ok(`第 ${b.round} 回合（${RANGE_NAME[b.range]}）`);
    } finally { s.rng = r.state; }
  }
  function duel(D, s, r) {
    const b = s.battle;
    const mine = G.roleGrade(D, s, '衝鋒隊長') || (s.hero.role === '衝鋒隊長' ? 'B' : 'C');
    const heroG = s.card === 'story' && s.hero.name === '扎伊娜' ? 'A' : mine;
    const their = b.enemy.boarder || 'C';
    const g = 'CBAS';
    const rate = B.clamp(0.5 + (g.indexOf(heroG) - g.indexOf(their)) * D.rules.battle.duelStep, ...D.rules.battle.duelClamp);
    if (r.chance(rate)) {
      for (const x of b.enemy.ships) x.sailors = 0;
      blog(s, `單挑獲勝（${Math.round(rate * 100)}%）！敵方投降。`);
      return finish(D, s, 'win', '單挑獲勝，敵方投降');
    }
    for (const x of s.fleet) x.sailors = 0;
    blog(s, `單挑落敗（${Math.round(rate * 100)}%）……`);
    return finish(D, s, 'lose', '單挑落敗');
  }
  function checkEnd(D, s, r) {
    const b = s.battle, e = b.enemy;
    if (!s.fleet.length) return finish(D, s, 'lose', '全艦隊沉沒');
    if (!sumCrew(s.fleet)) return finish(D, s, 'lose', '白刃戰戰敗');
    if (!alive(e.ships).length) return finish(D, s, 'win', '敵艦隊失去戰力');
    if (b.round >= 2 && enemyWantsFlee(D, s)) {
      const rate = Math.max(D.rules.battle.retreatClamp[0], retreatRate(D, s, 'enemy') - (b.pursuing ? 0.25 : 0));
      if (r.chance(rate)) return finish(D, s, 'fled', `${e.label}逃走了`);
      blog(s, `${e.label}想逃，沒逃掉`);
    }
    return null;
  }

  // ---------- 結束與戰後 ----------
  function finish(D, s, result, why) {
    const b = s.battle, e = b.enemy; b.over = { result, why };
    const r = B.rng(s.rng);
    const out = [];
    if (result === 'lose') {
      s.over = { date: B.fmt(s.date), reason: why === '單挑落敗' ? '單挑落敗' : (s.fleet.length ? '白刃戰戰敗' : '全艦隊沉沒') };
      G.log(s, `海戰敗北（${why}），遊戲結束。`, 'narrate');
      s.rng = r.state; return ok(`戰敗：${why}`, { stop: 'over' });
    }
    // 船醫：損失的水手部分歸隊
    const sg = G.roleGrade(D, s, '船醫');
    if (sg && b.lost) {
      let back = Math.floor(b.lost * D.rules.surgeon[sg]);
      for (const x of s.fleet) { const k = Math.min(F.stats(D, x).crewMax - x.sailors, back); x.sailors += k; back -= k; }
      out.push(`船醫救回 ${Math.floor(b.lost * D.rules.surgeon[sg]) - back} 人`);
    }
    if (result === 'win') {
      s.morale = Math.min(100, s.morale + D.rules.morale.win);
      const tpl = TEMPLATES[e.template];
      const gold = r.int(tpl.gold[0], tpl.gold[1]); s.gold += gold; if (gold) out.push(`戰利金 ${N(gold)}`);
      const fame = r.int(tpl.fame[0], tpl.fame[1]); s.fame += fame; if (fame) out.push(`名聲 +${fame}`);
      if (tpl.infamy) { s.infamy += tpl.infamy; out.push(`惡名 +${tpl.infamy}`); }
      if (e.template === '商船' && !s.documents.some(d => d.type === '私掠許可')) { const add = s.hero.identity === '貴族' ? 20 : 10; s.infamy += add; out.push(`劫掠商船，惡名 +${add}`); }
      if (e.faction) {
        const f = s.factions[e.faction] || (s.factions[e.faction] = { relation: '中立', fleetsBeaten: 0 });
        f.relation = '交戰'; f.fleetsBeaten = (f.fleetsBeaten || 0) + 1; out.push(`與${e.faction}進入交戰`);
        if (e.template === '總帥艦隊') {
          f.leaderBeaten = true;
          const loot = D.factions[e.faction].loot;
          if (loot && !s.items.some(x => x.name === loot)) { s.items.push({ name: loot }); out.push(`取得「${loot}」`); }
        }
      }
      for (const x of G.runHooks('battleWin', D, s, e, b.zone)) out.push(x);
      // 戰利品：可取得的貨物與可俘虜的船
      b.spoils = {
        cargo: e.ships.filter(x => x.hp > 0).flatMap(x => Object.entries(x.cargo).map(([g, c]) => ({ good: g, qty: c.qty }))),
        ships: e.template === '守護者' ? [] : e.ships.map((x, i) => ({ i, type: x.type, name: x.name, hp: x.hp })).filter(x => x.hp > 0),
      };
      G.log(s, `擊敗${e.label}（${b.round} 回合）。${out.join('、')}。`, 'narrate');
    } else if (result === 'retreat' || result === 'fled' || result === 'draw') {
      if (result === 'retreat') s.morale = Math.max(0, s.morale + D.rules.morale.lose);
      // 失守（R11）：對勢力艦隊撤退時，該海域 100% 的港口降為 90%
      if (result === 'retreat' && e.faction) {
        const reg = D.zones[b.zone].region; const dropped = [];
        for (const [pn, st] of Object.entries(s.ports)) if (D.ports[pn].region === reg && st.share >= 100) { st.share = 90; dropped.push(pn); }
        if (dropped.length) out.push(`失守：${dropped.join('、')} 降為 90%`);
      }
      G.log(s, `與${e.label}的海戰：${why}。${out.join('、')}`, 'narrate');
    }
    s.rng = r.state;
    return ok(`${{ win: '勝利', retreat: '撤退', fled: '敵方逃走', draw: '脫離' }[result]}：${why}${out.length ? '。' + out.join('、') : ''}`, { stop: 'battleEnd' });
  }

  // 拿貨：裝得下多少拿多少
  function takeCargo(D, s) {
    const b = s.battle; if (!b || !b.over || !b.spoils) return no('沒有戰利品');
    const got = [];
    for (const c of b.spoils.cargo) {
      if (c.qty <= 0) continue;
      const vol = D.goods[c.good].vol;
      let left = c.qty;
      for (const sh of s.fleet) { const n = Math.min(left, Math.floor(F.cargoFree(D, sh) / vol)); if (n <= 0) continue; const x = sh.cargo[c.good] || (sh.cargo[c.good] = { qty: 0, cost: 0 }); x.qty += n; left -= n; }
      if (left < c.qty) got.push(`${c.good}${c.qty - left}`);
      c.qty = left;
    }
    return got.length ? ok(`取得貨物：${got.join('、')}`) : no('貨艙裝不下');
  }
  // 俘虜（R10）：艦隊未滿 5 艘就編入，船上沒有水手要自己調；滿了就拖曳
  function capture(D, s, i) {
    const b = s.battle; if (!b || !b.over || !b.spoils) return no('沒有可俘虜的船');
    const sp = b.spoils.ships.find(x => x.i === i); if (!sp) return no('這艘船不能俘虜');
    const src = b.enemy.ships[i];
    const sh = { type: src.type, name: src.name, hp: src.hp, slots: src.slots.slice(), cargo: {}, sailors: 0 };
    b.spoils.ships = b.spoils.ships.filter(x => x.i !== i);
    if (s.fleet.length < D.rules.fleetMax) { s.fleet.push(sh); G.log(s, `俘虜「${sh.name}」，編入艦隊（要調派水手才能航行）。`, 'digest'); return ok(`「${sh.name}」編入艦隊。到艦隊頁調派水手（至少 ${D.ships[sh.type].crewMin} 人）。`); }
    s.towing = s.towing || []; s.towing.push(sh);
    G.log(s, `俘虜「${sh.name}」，艦隊已滿，拖曳回港。`, 'digest');
    return ok(`「${sh.name}」拖曳中：航速每艘 −20%，到港後賣掉。`);
  }
  function close(D, s) {
    const b = s.battle; if (!b || !b.over) return no('海戰還沒結束');
    const res = b.over.result;
    s.lastBattle = { label: b.enemy.label, result: res, rounds: b.round, date: B.fmt(s.date), log: b.log.slice(-12) };
    s.battle = null;
    if (s.voyage) s.voyage.pending = null;
    return ok('回到航行。', { result: res });
  }

  // ---------- 自動戰鬥：簡單的電腦判斷 ----------
  function autoAct(D, s) {
    const b = s.battle, e = b.enemy;
    if (b.duelOffer) {
      const mine = G.roleGrade(D, s, '衝鋒隊長') || 'C';
      return { do: 'CBAS'.indexOf(mine) >= 'CBAS'.indexOf(e.boarder || 'C') ? 'acceptDuel' : 'refuseDuel' };
    }
    const pm = meleePower(D, s, 'me'), pe = meleePower(D, s, 'enemy');
    const fm = totalFire(D, s.fleet), fe = totalFire(D, e.ships);
    const hpMe = alive(s.fleet).reduce((a, x) => a + x.hp / D.ships[x.type].hp, 0) / Math.max(1, alive(s.fleet).length);
    if ((hpMe < 0.3 && pm < pe) || (pm < pe * 0.5 && fm < fe * 0.6)) return { do: 'retreat' };
    if (pm > pe * 1.1) return b.range === 'board' ? { do: 'melee' } : { move: 'closer', do: 'cannon' }; // 白刃占優：追上去接舷
    if (b.range === 'board') return pm >= pe ? { do: 'melee' } : { do: 'retreat' };
    if (fm >= fe) return { move: 'hold', do: 'cannon' };
    return { move: pm >= pe ? 'closer' : 'away', do: 'cannon' };
  }
  function autoRun(D, s, maxRounds = 40) {
    let r; for (let i = 0; i < maxRounds && s.battle && !s.battle.over; i++) { r = turn(D, s, autoAct(D, s)); if (!r.ok) break; }
    return r || no('沒有在打');
  }

  const api = { TEMPLATES, RANGE_NAME, makeEnemy, enemySummary, start, turn, autoAct, autoRun, takeCargo, capture, close, retreatRate, meleePower, totalFire, shipFor, factionFlagFleet };
  if (isNode) module.exports = api; else root.UW.battle = api;
})(typeof window !== 'undefined' ? window : globalThis);
