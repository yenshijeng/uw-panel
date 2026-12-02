// 遊戲狀態操作（不碰畫面）。每個動作：檢查 → 改 save → 回傳 {ok, msg}。
// 瀏覽器：window.UW.game；Node：require。
(function (root) {
  'use strict';
  const isNode = typeof module !== 'undefined' && module.exports;
  const C = isNode ? {
    base: require('./core/base.js'), econ: require('./core/econ.js'),
    fleet: require('./core/fleet.js'), voyage: require('./core/voyage.js'),
  } : root.UW.core;
  const B = C.base, E = C.econ, F = C.fleet;

  const SAVE_VER = 1;
  // M5 掛勾：world.js 註冊（跨月、海戰勝利、到港、進入海域）
  const hooks = { month: [], battleWin: [], arrive: [], zoneEnter: [] };
  function runHooks(name, ...args) { const out = []; for (const h of hooks[name]) { const r = h(...args); if (r) out.push(r); } return out; }
  const ok = (msg, extra) => Object.assign({ ok: true, msg }, extra || {});
  const no = msg => ({ ok: false, msg });
  const fmtN = n => Number(n).toLocaleString('en-US');

  // ---------------- 開局 ----------------
  // 開局資產【草案值】：自訂人物 3,000 金＋一艘本國文化圈的小型船，水手到操船下限 ×1.5，補給 30 天
  const START = { gold: 3000, supplyDays: 30, crewMul: 1.5, merchantDebt: 10000, merchantShare: 5, nobleFame: 500, pirateInfamy: 10 };
  const IDENTITIES = ['商人', '探險家', '軍人', '海盜', '貴族'];

  // 國籍：從港口政權取出（「拿坡里王國（亞拉岡）」→ 亞拉岡；「威尼斯共和國」→ 威尼斯）
  function nationOf(regime) {
    if (!regime || regime === '無') return null;
    const m = regime.match(/（(.+?)）/);
    let n = m && /^(亞拉岡|阿茲特克屬地|室町幕府)$/.test(m[1]) ? m[1] : regime.replace(/（.+?）/, '');
    n = n.replace(/(共和國|王國|帝國|蘇丹國|同盟)$/, '');
    if (n === '室町幕府') n = '日本';
    return n;
  }

  // 船系 → 文化圈對應（開局送的小型船）
  function startShipFor(D, port) {
    const sys = (port.shipyard && port.shipyard.systems[0]) || null;
    const small = Object.values(D.ships).filter(s => s.size === 'S');
    return (sys && small.find(s => s.system === sys)) || small.find(s => s.name === '卡拉維爾帆船');
  }

  function newGame(D, o) {
    const port = D.ports[o.port];
    if (!port) throw new Error('沒有這個港口');
    const ship = F.newShip(D, o.shipType || startShipFor(D, port).name, o.shipName);
    const t = D.ships[ship.type];
    ship.sailors = Math.min(F.stats(D, ship).crewMax, Math.ceil(t.crewMin * START.crewMul));
    ship.flag = true;
    const s = {
      ver: SAVE_VER, created: Date.now(), rev: 0, rng: (o.seed >>> 0) || ((Math.random() * 2 ** 31) | 0),
      card: o.card || 'custom',
      hero: { name: o.name || '無名船長', gender: o.gender || '', identity: o.identity || '商人', nation: o.nation || nationOf(port.regime), home: port.name, role: o.role || '主計' },
      date: { ...D.rules.start }, loc: { port: port.name, zone: port.zone, docked: true },
      gold: START.gold, fame: 0, infamy: 0, loans: [],
      fleet: [ship], supply: 0, citrusSupply: false, seaDays: 0, morale: D.rules.morale.start,
      companions: [], roles: {}, items: [], documents: [], tokens: [], knowledge: [],
      ports: {}, visited: [port.name], zonesVisited: [port.zone], inquiries: {},
      factions: {}, discoveries: [], ruinsDone: [], cluesHeld: [], girlsGifted: [], bounties: [],
      visit: null, voyage: null, battle: null, busyUntil: null,
      tradeProfit: 0, recent: [], log: [],
    };
    s.supply = Math.min(fleetSupplyCap(D, s), s.fleet[0].sailors * START.supplyDays);
    const id = s.hero.identity;
    if (id === '商人') {
      s.ports[port.name] = portState(D, port.name, { share: START.merchantShare });
      s.loans.push({ amount: START.merchantDebt, from: port.name, rate: D.rules.loan.monthlyRate, due: addMonths(s.date, 12), note: '開局債務' });
    }
    if (id === '貴族') s.fame = START.nobleFame;
    if (id === '海盜') s.infamy = START.pirateInfamy;
    if (id === '軍人') s.documents.push({ type: '私掠許可', nation: s.hero.nation });
    enterPort(D, s, port.name, { silent: true });
    log(s, `${s.hero.name}（${id}・${s.hero.nation || '無國籍'}）在${port.name}開始航海人生。`, 'narrate');
    return s;
  }

  function addMonths(d, n) { let m = d.m + n, y = d.y; while (m > 12) { m -= 12; y++; } return { y, m, d: 1 }; }

  function portState(D, name, init) {
    const p = D.ports[name];
    return Object.assign({ share: 0, dev: p.dev || 0, arm: p.arm || 0, lordOK: false }, init || {});
  }

  // ---------------- 紀錄 ----------------
  // level: silent（只記紀錄頁）／digest（併入下一次交給 AI）／narrate（要交給 AI 演出）
  function log(s, text, level) {
    const e = { date: B.fmt(s.date), text, level: level || 'silent' };
    s.log.push(e); if (s.log.length > 200) s.log.splice(0, s.log.length - 200);
    if (e.level !== 'silent') { s.recent.push(e); if (s.recent.length > 8) s.recent.shift(); }
  }

  // ---------------- 職位 ----------------
  function roleGrade(D, s, role) {
    const who = s.roles[role];
    if (who === '__hero') return 'B';
    if (!who) return null;
    const c = s.companions.find(x => x.name === who);
    if (!c || c.unpaid) return null;
    return c.roles[role] || 'C';
  }
  function setRole(D, s, role, who) {
    if (who && who !== '__hero' && !s.companions.some(c => c.name === who)) return no('沒有這位夥伴');
    for (const [r, w] of Object.entries(s.roles)) if (w === who && r !== role && who !== '__hero') delete s.roles[r];
    if (who === '__hero') for (const [r, w] of Object.entries(s.roles)) if (w === '__hero' && r !== role) delete s.roles[r];
    if (who) s.roles[role] = who; else delete s.roles[role];
    return ok(who ? `${who === '__hero' ? s.hero.name : who} 擔任${role}。` : `${role}改為空缺。`);
  }
  const purserRate = (D, s) => { const g = roleGrade(D, s, '主計'); return g ? D.rules.purser[g] : 0; };

  // ---------------- 入港態度（R12、R21） ----------------
  const ATT = ['禁止', '刁難', '普通', '歡迎'];
  function attitudeFor(D, s, portName) {
    const p = D.ports[portName];
    let a = p.attitude.default;
    const me = s.hero.nation;
    const pn = nationOf(p.regime);
    for (const e of p.attitude.except) {
      const who = e.who || '';
      if (who === '所有人') a = e.att;
      else if (who.startsWith('所有外國人')) { if (me !== pn) a = e.att; }
      else if (me && who.split('、').some(w => w.replace(/人$/, '') === me)) a = e.att;
    }
    // 明朝：外國人刁難；有通商許可改普通
    if (pn === '明朝' && me !== '明朝') a = s.documents.some(d => d.type === '明朝通商許可') ? '普通' : '刁難';
    // 史實變動
    for (const h of p.history || []) {
      if (B.dateNum(s.date) < h.y * 10000 + h.m * 100 + 1 || !h.text) continue;
      const m1 = h.text.match(/對(.+?)人改為(歡迎|普通|刁難|禁止)/g) || [];
      for (const seg of m1) { const mm = seg.match(/對(.+?)人改為(.+)/); if (mm && mm[1] === me) a = mm[2]; }
    }
    // 身分
    if (s.hero.identity === '貴族' && me && pn === me) a = '歡迎';
    if (s.hero.identity === '海盜' && p.size !== 'village' && a !== '禁止') a = ATT[Math.max(1, ATT.indexOf(a) - 1)];
    if (s.infamy >= 60 && p.size !== 'village' && a !== '禁止') a = ATT[Math.min(ATT.indexOf(a), 1)];
    const fl = s.flags || {};
    if (fl.mingTomb && pn === '明朝' && a !== '禁止') a = ATT[Math.max(1, ATT.indexOf(a) - 1)];
    if (portName === '佛羅里達') { if (fl.floridaBanned) a = '禁止'; else if (fl.floridaFriend && a !== '禁止') a = ATT[Math.min(3, ATT.indexOf(a) + 1)]; }
    return a;
  }
  const attMul = (D, a) => D.rules.attitude[a] || 1;

  // ---------------- 入港 ----------------
  function enterPort(D, s, name, opt = {}) {
    const p = D.ports[name];
    if (p.needDiscover && !s.discoveries.includes(name) && !opt.force) return no(`${name}尚未發現，不能入港。`);
    const a = attitudeFor(D, s, name);
    if (a === '禁止') return no(`${name}禁止你入港。`);
    const r = B.rng(s.rng);
    s.visit = E.rollVisit(D, name, r, { portState: s.ports[name], knowledge: s.knowledge, mingLicense: s.documents.some(d => d.type === '明朝通商許可') });
    s.rng = r.state;
    s.loc = { port: name, zone: p.zone, docked: true };
    s.seaDays = 0; s.morale = D.rules.morale.start;
    if (!s.visited.includes(name)) s.visited.push(name);
    if (!opt.silent) log(s, `入港：${name}（入港態度：${a}）`, 'narrate');
    return ok(`抵達${name}。`);
  }

  // ---------------- 艦隊工具 ----------------
  const fleetSupplyCap = (D, s) => s.fleet.reduce((a, sh) => a + F.stats(D, sh).supplyCap, 0);
  const totalCargo = (s, g) => s.fleet.reduce((a, sh) => a + (sh.cargo[g] ? sh.cargo[g].qty : 0), 0);
  function cargoSummary(D, s) {
    const m = {};
    for (const sh of s.fleet) for (const [g, c] of Object.entries(sh.cargo)) {
      const x = m[g] || (m[g] = { good: g, qty: 0, cost: 0, contra: false, ships: [] });
      x.qty += c.qty; x.cost += c.cost; x.contra = x.contra || !!c.contra; x.ships.push(sh.name);
    }
    for (const x of Object.values(m)) x.avg = x.qty ? Math.round(x.cost / x.qty) : 0;
    return Object.values(m);
  }
  function busy(s) { return s.busyUntil && B.dateNum(s.date) < B.dateNum(s.busyUntil); }

  // 讓日子往前走（停泊等待、修理、改裝）。不扣補給（停泊中）；月結在 M5 接上。
  function passDays(D, s, n, why) {
    const r = B.addDays(s.date, n);
    s.date = r.date;
    for (const m of r.monthsCrossed) { if (hooks.month.length) runHooks('month', D, s, m); else log(s, `進入 ${m.y} 年 ${m.m} 月`, 'digest'); }
    if (why) log(s, `${why}，過了 ${n} 天。`, 'silent');
    return r;
  }

  // ---------------- 交易所 ----------------
  function buyQuote(D, s, good, qty) {
    if (!s.visit) return no('不在港口');
    const mod = s.hero.identity && s.card === 'story' && s.hero.name === '克勞斯' ? 0.95 : 1;
    return E.buyQuote(D, s.visit, good, qty, { buyMod: mod });
  }
  function maxBuy(D, s, good) {
    const g = D.goods[good]; if (!s.visit || s.visit.buy[good] == null) return 0;
    const free = s.fleet.reduce((a, sh) => a + F.cargoFree(D, sh), 0);
    return Math.max(0, Math.min(s.visit.supplyLeft[good], Math.floor(free / g.vol), Math.floor(s.gold / (buyQuote(D, s, good, 1).unit || 1))));
  }
  function buy(D, s, good, qty) {
    qty = Math.floor(qty); if (!(qty > 0)) return no('數量要大於 0');
    const g = D.goods[good];
    const free = s.fleet.reduce((a, sh) => a + F.cargoFree(D, sh), 0);
    if (qty * g.vol > free) return no(`貨艙不夠：最多再裝 ${Math.floor(free / g.vol)} 單位。`);
    const q = buyQuote(D, s, good, qty); if (!q.ok) return no(q.reason + (q.max != null ? `（剩 ${q.max}）` : ''));
    if (q.total > s.gold) return no(`金錢不足：需要 ${fmtN(q.total)}。`);
    E.doBuy(D, s.visit, good, qty, {});
    s.gold -= q.total;
    let left = qty;
    for (const sh of s.fleet) {
      if (!left) break;
      const n = Math.min(left, Math.floor(F.cargoFree(D, sh) / g.vol)); if (n <= 0) continue;
      const c = sh.cargo[good] || (sh.cargo[good] = { qty: 0, cost: 0 });
      c.qty += n; c.cost += Math.round(q.total * n / qty); if (s.visit.contraband) c.contra = true;
      left -= n;
    }
    log(s, `在${s.loc.port}買進${good} ${qty} 單位，單價 ${q.unit}，共 ${fmtN(q.total)}。`);
    return ok(`買進${good} ${qty}，花費 ${fmtN(q.total)}。`);
  }
  function sellQuote(D, s, good, qty) {
    if (!s.visit) return { ok: false, reason: '不在港口' };
    return E.sellQuote(D, s.visit, good, qty, { purser: !!roleGrade(D, s, '主計') });
  }
  function sell(D, s, good, qty) {
    qty = Math.floor(qty); if (!(qty > 0)) return no('數量要大於 0');
    const have = totalCargo(s, good); if (qty > have) return no(`只有 ${have} 單位。`);
    const q = sellQuote(D, s, good, qty); if (!q.ok) return no(q.reason);
    E.doSell(D, s.visit, good, qty, { purser: !!roleGrade(D, s, '主計') });
    let left = qty, cost = 0;
    for (const sh of s.fleet) {
      const c = sh.cargo[good]; if (!c || !left) continue;
      const n = Math.min(left, c.qty); const part = Math.round(c.cost * n / c.qty);
      c.qty -= n; c.cost -= part; cost += part; left -= n;
      if (!c.qty) delete sh.cargo[good];
    }
    s.gold += q.total;
    const profit = q.total - cost;
    const before = Math.floor(Math.max(0, s.tradeProfit) / D.rules.famePerTradeProfit);
    s.tradeProfit += profit;
    const gain = Math.floor(Math.max(0, s.tradeProfit) / D.rules.famePerTradeProfit) - before;
    if (gain > 0) s.fame += gain;
    log(s, `在${s.loc.port}賣出${good} ${qty} 單位，收入 ${fmtN(q.total)}（${profit >= 0 ? '獲利' : '虧損'} ${fmtN(Math.abs(profit))}）${q.over ? `，其中 ${q.over} 單位超過供給上限打折` : ''}。`);
    return ok(`賣出${good} ${qty}，收入 ${fmtN(q.total)}，${profit >= 0 ? '獲利' : '虧損'} ${fmtN(Math.abs(profit))}${gain > 0 ? `，名聲 +${gain}` : ''}。`, { profit });
  }

  // ---------------- 碼頭 ----------------
  function supplyPrice(D, s, citrus) {
    let u = D.rules.supplyCostPerManDay * attMul(D, attitudeFor(D, s, s.loc.port));
    if (citrus) u *= 1 + D.rules.citrusSupplyMarkup;
    return u * (1 - purserRate(D, s));
  }
  function buySupply(D, s, qty, citrus) {
    qty = Math.floor(qty); if (!(qty > 0)) return no('數量要大於 0');
    if (citrus && !s.knowledge.includes('柑橘')) return no('還沒有柑橘的知識。');
    const room = fleetSupplyCap(D, s) - s.supply;
    if (qty > room) return no(`糧水庫只剩 ${fmtN(room)} 人天的空間。`);
    const cost = Math.round(qty * supplyPrice(D, s, citrus));
    if (cost > s.gold) return no(`金錢不足：需要 ${fmtN(cost)}。`);
    if (s.supply > 0 && s.citrusSupply !== !!citrus) {
      // 混裝時以「全部是不是含柑橘」為準：新舊不同時，整批改成新買的種類（簡化）
    }
    s.gold -= cost; s.supply += qty; s.citrusSupply = !!citrus;
    log(s, `補給 ${fmtN(qty)} 人天${citrus ? '（含柑橘）' : ''}，花費 ${fmtN(cost)}。`);
    return ok(`補給 +${fmtN(qty)} 人天，花費 ${fmtN(cost)}。`);
  }
  function wait(D, s, n) {
    n = Math.floor(n); if (!(n >= 1 && n <= 90)) return no('等待 1–90 天');
    if (!s.loc.docked) return no('只能在港內等待');
    passDays(D, s, n, `在${s.loc.port}停泊等待`);
    return ok(`在${s.loc.port}等了 ${n} 天，今天是 ${B.fmt(s.date)}。`);
  }

  // ---------------- 造船廠 ----------------
  function shipyardList(D, s) {
    const p = D.ports[s.loc.port]; const y = p.shipyard;
    if (!y || y.mode === 'repair') return [];
    return Object.values(D.ships).filter(t => t.size !== 'X' && y.systems.includes(t.system) && (y.mode === 'full' ? true : t.size === 'S')
      && !(p.size === 'medium' && t.size !== 'S'));
  }
  const shipPrice = (D, s, t) => Math.round(t.price * attMul(D, attitudeFor(D, s, s.loc.port)));
  function buyShip(D, s, type, name) {
    const t = D.ships[type];
    if (!shipyardList(D, s).includes(t)) return no('這裡不賣這種船');
    if (s.fleet.length >= D.rules.fleetMax) return no(`艦隊最多 ${D.rules.fleetMax} 艘`);
    const price = shipPrice(D, s, t); if (price > s.gold) return no(`金錢不足：需要 ${fmtN(price)}。`);
    const sh = F.newShip(D, type, name && name.trim() ? name.trim() : `${t.name}${s.fleet.length + 1}號`);
    sh.sailors = 0;
    s.gold -= price; s.fleet.push(sh);
    log(s, `在${s.loc.port}買下${t.name}「${sh.name}」，${fmtN(price)} 金。`, 'digest');
    return ok(`買下「${sh.name}」。記得去酒館招募水手。`);
  }
  function sellShip(D, s, idx) {
    const sh = s.fleet[idx]; if (!sh) return no('沒有這艘船');
    if (s.fleet.length === 1) return no('不能賣掉最後一艘船');
    if (Object.keys(sh.cargo).length) return no('先把這艘船的貨賣掉或移走');
    const t = D.ships[sh.type];
    const price = Math.round(t.sell * sh.hp / t.hp);
    // 水手移到其他船，裝不下的解散
    let crew = sh.sailors;
    s.fleet.splice(idx, 1);
    for (const o of s.fleet) { const room = F.stats(D, o).crewMax - o.sailors; const n = Math.min(room, crew); o.sailors += n; crew -= n; }
    if (sh.flag) s.fleet[0].flag = true;
    s.gold += price;
    s.supply = Math.min(s.supply, fleetSupplyCap(D, s));
    log(s, `賣掉「${sh.name}」，得 ${fmtN(price)} 金${crew ? `，${crew} 名水手解散` : ''}。`, 'digest');
    return ok(`賣掉「${sh.name}」，得 ${fmtN(price)}。`);
  }
  function repairQuote(D, s, idx) {
    const sh = s.fleet[idx]; const r = F.repairCost(D, sh);
    return { cost: Math.round(r.cost * attMul(D, attitudeFor(D, s, s.loc.port))), days: r.days };
  }
  function repair(D, s, idx) {
    const p = D.ports[s.loc.port]; if (!p.shipyard) return no('這裡沒有造船廠');
    const sh = s.fleet[idx]; const q = repairQuote(D, s, idx);
    if (!q.days) return no('不需要修理');
    if (q.cost > s.gold) return no(`金錢不足：需要 ${fmtN(q.cost)}。`);
    s.gold -= q.cost; sh.hp = D.ships[sh.type].hp;
    passDays(D, s, q.days, `修理「${sh.name}」`);
    return ok(`「${sh.name}」修好了，花 ${fmtN(q.cost)}、${q.days} 天。`);
  }
  function refit(D, s, idx, slots) {
    const p = D.ports[s.loc.port]; if (!p.shipyard || p.shipyard.mode === 'repair') return no('這裡不能改裝');
    const sh = s.fleet[idx]; const q = F.refitCost(D, sh, slots);
    if (!q.ok) return no(q.reason); if (!q.changed) return no('沒有改動');
    const cost = Math.round(q.cost * attMul(D, attitudeFor(D, s, s.loc.port)));
    if (cost > s.gold) return no(`金錢不足：需要 ${fmtN(cost)}。`);
    s.gold -= cost; sh.slots = slots.slice();
    s.supply = Math.min(s.supply, fleetSupplyCap(D, s));
    passDays(D, s, q.days, `改裝「${sh.name}」`);
    return ok(`「${sh.name}」改裝完成：${q.changed} 格，花 ${fmtN(cost)}、${q.days} 天。`);
  }
  function renameShip(D, s, idx, name) { const sh = s.fleet[idx]; if (!sh || !name.trim()) return no('名字不能空白'); sh.name = name.trim().slice(0, 16); return ok('已改名'); }
  function setFlag(D, s, idx) { s.fleet.forEach((x, i) => { x.flag = i === idx; }); return ok(`「${s.fleet[idx].name}」成為旗艦。`); }

  // ---------------- 酒館 ----------------
  function hireSailors(D, s, n) {
    n = Math.floor(n); if (!(n > 0)) return no('人數要大於 0');
    const room = s.fleet.reduce((a, sh) => a + F.stats(D, sh).crewMax - sh.sailors, 0);
    if (n > room) return no(`船上只剩 ${room} 個位子。`);
    const cost = n * D.rules.sailorCost; if (cost > s.gold) return no(`金錢不足：需要 ${fmtN(cost)}。`);
    s.gold -= cost;
    // 先補到各船操船下限，再平均補滿
    let left = n;
    for (const sh of s.fleet) { const need = Math.max(0, D.ships[sh.type].crewMin - sh.sailors); const k = Math.min(need, left); sh.sailors += k; left -= k; }
    for (const sh of s.fleet) { const k = Math.min(F.stats(D, sh).crewMax - sh.sailors, left); sh.sailors += k; left -= k; }
    log(s, `招募水手 ${n} 人，${fmtN(cost)} 金。`);
    return ok(`招募水手 ${n} 人，花費 ${fmtN(cost)}。`);
  }
  function moveSailors(D, s, from, to, n) {
    const a = s.fleet[from], b = s.fleet[to]; n = Math.floor(n);
    if (!a || !b || from === to || !(n > 0)) return no('參數錯誤');
    if (n > a.sailors) return no('水手不夠');
    if (b.sailors + n > F.stats(D, b).crewMax) return no(`「${b.name}」放不下`);
    a.sailors -= n; b.sailors += n; return ok(`調了 ${n} 名水手到「${b.name}」。`);
  }
  function dismissSailors(D, s, idx, n) {
    const a = s.fleet[idx]; n = Math.floor(n); if (!a || !(n > 0) || n > a.sailors) return no('參數錯誤');
    a.sailors -= n; return ok(`解散 ${n} 名水手。`);
  }
  const fameLevel = (D, fame) => D.rules.fame.filter(([, th]) => fame >= th).pop()[0];
  const infamyLevel = (D, v) => D.rules.infamy.filter(([, th]) => v >= th).pop()[0];
  const bestGrade = c => Object.values(c.roles).sort((a, b) => 'SABC'.indexOf(a) - 'SABC'.indexOf(b))[0];
  const GATE = { C: 0, B: 500, A: 6000, S: 15000 };
  function recruitable(D, s) {
    const p = D.ports[s.loc.port];
    const extra = Object.entries(s.unlockedCompanions || {}).filter(([, port]) => port === p.name).map(([n]) => n);
    return [...new Set((p.companions || []).concat(extra))].filter(n => (!/遺跡|選 A|戰鬥勝利/.test(D.companions[n].recruit || '') || (s.unlockedCompanions || {})[n]) && !s.companions.some(c => c.name === n) && !(s.departed || []).includes(n)).map(n => {
      const c = D.companions[n]; const g = bestGrade(c);
      return { name: n, grade: g, roles: c.roles, pay: c.pay, gate: GATE[g], can: s.fame >= GATE[g], profile: c.profile, hook: c.hook, romance: c.romance };
    });
  }
  function recruit(D, s, name) {
    const r = recruitable(D, s).find(x => x.name === name); if (!r) return no('這裡沒有這位夥伴');
    if (!r.can) return no(`名聲不夠：需要「${fameLevel(D, r.gate)}」（${fmtN(r.gate)}）。`);
    s.companions.push({ name, roles: { ...D.companions[name].roles }, pay: r.pay, booster: null, joined: B.fmt(s.date) });
    log(s, `${name}加入艦隊。`, 'narrate');
    return ok(`${name}加入了！到「艦隊」頁任命職位。`);
  }
  function tavernPeople(D, s) {
    const p = D.ports[s.loc.port];
    return (p.tavern || []).map(t => ({ ...t, girl: D.girls[t.name] || null, informant: D.informants[t.name] || null }));
  }
  // 請喝一杯（R17）：付錢，交給 AI 演出傳聞
  function buyDrink(D, s, who) {
    const cost = 50; if (s.gold < cost) return no('錢不夠');
    s.gold -= cost; log(s, `在${s.loc.port}的酒館請${who}喝一杯（50 金），想聽傳聞。`, 'narrate');
    return ok(`請${who}喝了一杯。這段交給 AI 演出（M6 接上）。`);
  }

  // ---------------- 商館 ----------------
  function inquire(D, s, target) {
    const p = D.ports[s.loc.port]; if (!(p.facilities || []).includes('商館')) return no('這裡沒有商館');
    const r = E.inquire(D, s.loc.port, target, { merchant: s.hero.identity === '商人', free: s.card === 'story' && s.hero.name === '露琪亞', attitude: attitudeFor(D, s, s.loc.port) });
    if (!r.ok) return no(r.reason);
    if (r.cost > s.gold) return no(`金錢不足：需要 ${fmtN(r.cost)}。`);
    s.gold -= r.cost; s.inquiries[target] = { date: B.fmt(s.date), demand: r.demand };
    log(s, `在${s.loc.port}商館打聽${target}的需求（${fmtN(r.cost)} 金）。`);
    return ok(`打聽到${target}的需求，記在帳簿。`, { demand: r.demand });
  }
  function investQuote(D, s, portName, amount) {
    const p = D.ports[portName]; const per = D.rules.investPer1pct[p.level] || 0;
    if (!per) return { ok: false, reason: '這個港口不能投資' };
    if (attitudeFor(D, s, portName) === '禁止') return { ok: false, reason: '入港態度「禁止」的港口不能投資' };
    const st = s.ports[portName] || portState(D, portName);
    const pct = Math.floor(amount / per);
    if (pct < 1) return { ok: false, reason: `至少 ${fmtN(per)} 金（1%）` };
    const cap = st.lordOK ? 100 : D.rules.shareCap;
    const gainPct = Math.min(pct, Math.max(0, cap - st.share));
    const used = pct * per;
    const pay = Math.round(used * (1 - purserRate(D, s)));
    return { ok: true, per, pct, gainPct, used, pay, devGain: Math.floor(used / D.rules.investStatPer), cap };
  }
  function invest(D, s, amount) {
    const p = D.ports[s.loc.port];
    if (!(p.facilities || []).some(f => f === '商館' || f === '交易所')) return no('這裡不能投資');
    if ((p.facilities || []).includes('商館') === false && !(p.facilities || []).includes('交易所')) return no('這裡不能投資');
    const q = investQuote(D, s, s.loc.port, Math.floor(amount)); if (!q.ok) return no(q.reason);
    if (q.pay > s.gold) return no(`金錢不足：實付 ${fmtN(q.pay)}。`);
    const st = s.ports[s.loc.port] || (s.ports[s.loc.port] = portState(D, s.loc.port));
    s.gold -= q.pay; st.share += q.gainPct; st.dev += q.devGain;
    log(s, `投資${s.loc.port} ${fmtN(q.used)} 金（實付 ${fmtN(q.pay)}）：佔有率 +${q.gainPct}% → ${st.share}%、發展度 +${q.devGain}。`, 'digest');
    return ok(`佔有率 ${st.share}%（+${q.gainPct}%）、發展度 ${fmtN(st.dev)}${q.gainPct < q.pct ? `；已到上限 ${q.cap}%，其餘只加發展度` : ''}。`);
  }
  function loanLimit(D, s) {
    const ships = s.fleet.reduce((a, sh) => a + D.ships[sh.type].price, 0);
    const owed = s.loans.reduce((a, l) => a + l.amount, 0);
    return Math.max(0, Math.floor(ships * D.rules.loan.limitRate) - owed);
  }
  function borrow(D, s, amount, months) {
    amount = Math.floor(amount); months = Math.floor(months);
    if (!(D.ports[s.loc.port].facilities || []).includes('商館')) return no('這裡沒有商館');
    if (!(amount > 0)) return no('金額要大於 0');
    const [a, b] = D.rules.loan.months; if (months < a || months > b) return no(`期限 ${a}–${b} 個月`);
    if (amount > loanLimit(D, s)) return no(`最多還能借 ${fmtN(loanLimit(D, s))}。`);
    s.gold += amount; s.loans.push({ amount, from: s.loc.port, rate: D.rules.loan.monthlyRate, due: addMonths(s.date, months) });
    log(s, `向${s.loc.port}商館借 ${fmtN(amount)}，${months} 個月，月息 3%。`, 'digest');
    return ok(`借到 ${fmtN(amount)}，${B.fmt(addMonths(s.date, months))} 到期。`);
  }
  function repay(D, s, idx, amount) {
    const l = s.loans[idx]; if (!l) return no('沒有這筆借款');
    amount = Math.min(Math.floor(amount), l.amount); if (!(amount > 0)) return no('金額要大於 0');
    if (amount > s.gold) return no('錢不夠');
    s.gold -= amount; l.amount -= amount;
    if (!l.amount) s.loans.splice(idx, 1);
    log(s, `還款 ${fmtN(amount)}。`);
    return ok(l.amount ? `還了 ${fmtN(amount)}，剩 ${fmtN(l.amount)}。` : '這筆借款已還清。');
  }

  // ---------------- 宗教設施（R13、R06） ----------------
  function donate(D, s, amount) {
    amount = Math.floor(amount / 1000) * 1000; if (amount < 1000) return no('以 1,000 金為單位');
    if (amount > s.gold) return no('錢不夠');
    const down = Math.min(s.infamy, amount / 1000 * 5);
    s.gold -= amount; s.infamy -= down;
    return ok(`捐獻 ${fmtN(amount)}，惡名 −${down}。`);
  }

  const api = {
    SAVE_VER, hooks, runHooks, START, IDENTITIES, ATT, nationOf, startShipFor, newGame, portState, log, roleGrade, setRole,
    attitudeFor, enterPort, fleetSupplyCap, totalCargo, cargoSummary, busy, passDays,
    buyQuote, maxBuy, buy, sellQuote, sell, supplyPrice, buySupply, wait,
    shipyardList, shipPrice, buyShip, sellShip, repairQuote, repair, refit, renameShip, setFlag,
    hireSailors, moveSailors, dismissSailors, fameLevel, infamyLevel, recruitable, recruit, tavernPeople, buyDrink,
    inquire, investQuote, invest, loanLimit, borrow, repay, donate, fmtN,
  };
  if (isNode) module.exports = api; else root.UW.game = api;
})(typeof window !== 'undefined' ? window : globalThis);
