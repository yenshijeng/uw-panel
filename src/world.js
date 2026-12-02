// M5：月結、領主府與任務、勢力（宣戰／停戰／攻打港口／勢力宣戰事件）、酒館人物、計謀、
//     王宮、學會、古董商、強化物、終極船、遺跡、寶物地點、懸賞（R11–R18）
(function (root) {
  'use strict';
  const isNode = typeof module !== 'undefined' && module.exports;
  const C = isNode ? { base: require('./core/base.js'), fleet: require('./core/fleet.js'), econ: require('./core/econ.js') } : root.UW.core;
  const G = isNode ? require('./game.js') : root.UW.game;
  const BT = isNode ? require('./battle.js') : root.UW.battle;
  const B = C.base, F = C.fleet;
  const ok = (msg, extra) => Object.assign({ ok: true, msg }, extra || {});
  const no = msg => ({ ok: false, msg });
  const N = G.fmtN;
  const GR = 'CBAS';

  // 草案值（M5 新定）
  const DRAFT = {
    licensePrice: 5000,        // 私掠許可
    pardonPrice: 10000,        // 赦免狀：每張惡名 −30（R13）
    factionWarChance: 0.3,     // 條件成立時，每月勢力宣戰事件的機率（全地圖最多一場）
    bountyEncounter: 0.4,      // 進入懸賞目標出沒的海域時遇上的機率
    newBountyReward: [0.8, 1.3],
    salvageDays: 3,
  };

  const LORD_NAMES = ['領主府', '總督府', '府衙', '奉行所'];
  const CHIEF_NAMES = ['鎮長府', '謝赫宅', '酋長屋', '頭人屋', '庄屋', '村長宅'];
  const facNames = p => (p.facilities || []).map(f => f.replace(/（.+）/, ''));
  const hasLord = p => facNames(p).some(f => LORD_NAMES.includes(f));
  const hasChief = p => facNames(p).some(f => CHIEF_NAMES.includes(f));
  const st = (D, s, n) => s.ports[n] || (s.ports[n] = G.portState(D, n));
  const mainRival = (D, n) => { const sh = D.ports[n].shares; let best = null; for (const [f, v] of Object.entries(sh)) if (!best || v > sh[best]) best = f; return best; };
  const mainPort = (D, f) => { const sh = D.factions[f].shares; let best = null; for (const [p, v] of Object.entries(sh)) if (!best || v > sh[best]) best = p; return best; };
  const rel = (s, f) => (s.factions[f] && s.factions[f].relation) || '中立';
  const setRel = (s, f, r) => { (s.factions[f] = s.factions[f] || { relation: '中立', fleetsBeaten: 0 }).relation = r; };
  const fl = s => (s.flags = s.flags || {});
  function addItem(D, s, name) { if (!name) return ''; if (s.items.some(x => x.name === name)) return ''; s.items.push({ name, cat: (D.treasures[name] || {}).cat }); return `取得「${name}」`; }
  function giveReward(D, s, rw) {
    const out = [];
    for (const it of rw.items || []) { const t = addItem(D, s, it); if (t) out.push(t); }
    for (const k of rw.knowledge || []) if (!s.knowledge.includes(k)) { s.knowledge.push(k); out.push(`學到秘密知識「${k}」`); }
    if (rw.gold) { s.gold += rw.gold; out.push(`${N(rw.gold)} 金`); }
    if (rw.fame) { s.fame += rw.fame; out.push(`名聲 +${rw.fame}`); }
    if (rw.infamy) { const v = s.hero.identity === '貴族' ? rw.infamy * 2 : rw.infamy; s.infamy += v; out.push(`惡名 +${v}`); }
    if (rw.flag) fl(s)[rw.flag] = true;
    if (rw.companion) { (s.unlockedCompanions = s.unlockedCompanions || {})[rw.companion.name] = rw.companion.port; out.push(`${rw.companion.name}願意加入（到${rw.companion.port}酒館邀請）`); }
    return out;
  }

  // ================= 月結（R11、R12、R14、R15） =================
  function monthEnd(D, s, ym) {
    const lines = [];
    const r = B.rng(s.rng);
    // 1. 薪水
    let pay = 0; for (const c of s.companions) pay += c.pay || 0;
    if (pay) {
      if (s.gold >= pay) { s.gold -= pay; for (const c of s.companions) c.unpaid = false; lines.push(`薪水 −${N(pay)}`); }
      else {
        const unpaid = [];
        for (const c of s.companions) { if (s.gold >= c.pay) { s.gold -= c.pay; c.unpaid = false; } else { c.unpaid = true; c.owed = (c.owed || 0) + c.pay; unpaid.push(c.name); } }
        lines.push(`錢不夠發薪：${unpaid.join('、')}暫停職位效果（到酒館補發）`);
      }
    }
    // 2. 借款利息與到期
    for (let i = s.loans.length - 1; i >= 0; i--) {
      const l = s.loans[i]; const it = Math.ceil(l.amount * l.rate);
      if (s.gold >= it) { s.gold -= it; lines.push(`利息 −${N(it)}`); } else { l.amount += it; lines.push(`付不出利息 ${N(it)}，併入本金`); }
      if (B.dateNum(s.date) >= B.dateNum(l.due)) {
        if (s.fleet.length > 1) {
          const cands = s.fleet.filter(x => !x.flag).sort((a, b) => D.ships[b.type].price - D.ships[a.type].price);
          const lost = cands[0]; s.fleet.splice(s.fleet.indexOf(lost), 1);
          if (lost.flag) s.fleet[0].flag = true;
          s.loans.splice(i, 1);
          lines.push(`借款逾期，「${lost.name}」被${l.from}商館扣押，債務一筆勾銷`);
          G.log(s, `借款逾期，「${lost.name}」被扣押。`, 'narrate');
        } else {
          // 只剩一艘船：沒收現金、延長 3 個月【草案】
          const take = Math.min(s.gold, l.amount); s.gold -= take; l.amount -= take;
          l.due = { y: l.due.y + (l.due.m + 3 > 12 ? 1 : 0), m: (l.due.m + 2) % 12 + 1, d: 1 };
          if (!l.amount) s.loans.splice(i, 1);
          lines.push(`借款逾期，只剩一艘船：沒收現金 ${N(take)}，期限延長 3 個月`);
        }
      }
    }
    // 3. 分紅、4. 反擊
    let div = 0; const hit = [];
    for (const [pn, ps] of Object.entries(s.ports)) {
      if (ps.share >= 100) { div += ps.dev; continue; }
      if (ps.share >= 50) {
        if (ps.slandered) { ps.slandered = false; continue; }
        const d = r.int(...D.rules.counterattack); ps.share = Math.max(0, ps.share - d); hit.push(`${pn} −${d}%`);
      }
    }
    if (div) { s.gold += div; lines.push(`分紅 +${N(div)}`); }
    if (hit.length) lines.push(`反擊：${hit.join('、')}`);
    // 5. 勢力關係：在某勢力的主要港口佔有率 ≥50% → 敵對
    for (const f of Object.keys(D.factions)) {
      if (s.factions[f] && s.factions[f].destroyed) continue;
      const mp = mainPort(D, f); const ps = s.ports[mp];
      if (ps && ps.share >= 50 && ['中立', '友好', '同盟'].includes(rel(s, f))) { setRel(s, f, '敵對'); lines.push(`${f}因${mp}的佔有率轉為敵對`); }
    }
    // 6. 勢力宣戰事件（全地圖一個月最多一場）
    const cands = [];
    for (const [pn, ps] of Object.entries(s.ports)) {
      if (ps.share < 50) continue; const f = mainRival(D, pn);
      if (f && ['敵對', '交戰'].includes(rel(s, f)) && !(s.factions[f] && s.factions[f].destroyed)) cands.push({ port: pn, faction: f });
    }
    if (cands.length && r.chance(DRAFT.factionWarChance)) {
      const c = r.pick(cands); const ps = s.ports[c.port];
      const atk = D.rules.factionAttack[D.factions[c.faction].scale];
      if (ps.arm >= atk) lines.push(`${c.faction}進攻${c.port}，被武裝度 ${N(ps.arm)} 擋下（攻擊值 ${N(atk)}）`);
      else if (D.ports[c.port].region === D.zones[s.loc.zone].region && !s.battle) {
        s.pendingDefense = { port: c.port, faction: c.faction, atk };
        lines.push(`${c.faction}進攻${c.port}！艦隊就在同一片海域，可以回去迎戰`);
      } else { ps.share = Math.max(0, ps.share - 10); lines.push(`${c.faction}攻下${c.port}的據點，佔有率 −10%`); }
    }
    s.rng = r.state;
    s.lastMonth = { y: ym.y, m: ym.m, lines };
    G.log(s, `【${ym.y} 年 ${ym.m} 月月結】${lines.join('；') || '無事'}`, lines.some(x => /扣押|進攻|攻下|逾期|轉為敵對/.test(x)) ? 'narrate' : 'digest');
    return lines;
  }
  // 勢力宣戰：迎戰或放棄
  function defend(D, s, fight) {
    const p = s.pendingDefense; if (!p) return no('沒有要處理的進攻');
    s.pendingDefense = null;
    if (!fight) { const ps = s.ports[p.port]; ps.share = Math.max(0, ps.share - 10); G.log(s, `放棄迎戰，${p.port}佔有率 −10%。`, 'digest'); return ok(`${p.port}佔有率 −10%。`); }
    const r = B.rng(s.rng);
    const e = BT.makeEnemy(D, s, r, { zone: s.loc.zone, template: '勢力分艦隊', faction: p.faction }); s.rng = r.state;
    e.defense = p.port;
    BT.start(D, s, { zone: s.loc.zone, enemy: e, range: 'far' });
    return ok(`迎戰${p.faction}的分艦隊！`, { battle: true });
  }

  // ================= 領主府／首領處所（R11、R12、R13） =================
  function lordHere(D, s) { const p = D.ports[s.loc.port]; return { p, lord: hasLord(p), chief: hasChief(p) }; }
  function task(D, s, portName) {
    const p = D.ports[portName || s.loc.port]; if (!p.lord || !p.lord.task) return null;
    const t = { ...p.lord.task }; const hard = G.attitudeFor(D, s, p.name) === '刁難';
    if (hard) { if (t.gold) t.gold *= 2; if (t.qty) t.qty *= 2; t.hard = true; }
    if (t.type === 'subdue') {
      const m = t.target.match(/(小股海盜|海盜團|海盜提督)/); t.template = m ? m[1] : '海盜團';
      if (hard) t.template = { 小股海盜: '海盜團', 海盜團: '海盜提督', 海盜提督: '海盜提督' }[t.template];
    }
    t.text = { tribute: `納貢 ${N(t.gold)} 金`, deliver: `交付${t.good} ${t.qty} 單位`, treasure: `獻上${t.good} ${t.qty} 單位（${t.from}的城市特產）`, subdue: `討伐本海域的${t.template}`, escort: `護送領主的船到${t.to}（途中必定遇敵一次）` }[t.type];
    return t;
  }
  function acceptTask(D, s) {
    const { p, lord, chief } = lordHere(D, s); if (!lord && !chief) return no('這裡沒有領主府');
    const ps = st(D, s, p.name); if (ps.lordOK) return no('已經得到領主認可');
    const t = task(D, s); if (!t) return no('這裡沒有任務');
    s.tasks = s.tasks || {};
    if (s.tasks[p.name]) return no('任務已經接下了');
    s.tasks[p.name] = { type: t.type, template: t.template, to: t.to, region: p.region, accepted: B.fmt(s.date) };
    if (t.type === 'escort') s.escort = { from: p.name, to: t.to, fought: false, kind: 'lord', template: t.hard ? '海盜團' : '小股海盜' };
    G.log(s, `接下${p.name}領主的任務：${t.text}。`, 'narrate');
    return ok(`接下任務：${t.text}`);
  }
  function completeTask(D, s, pn, why) {
    const ps = st(D, s, pn); ps.lordOK = true; s.fame += 100;
    if (s.tasks) delete s.tasks[pn];
    G.log(s, `完成${pn}領主的任務（${why}），得到領主認可：佔有率可以突破 90%。名聲 +100。`, 'narrate');
    return `${pn}領主認可（名聲 +100）`;
  }
  // 在領主府交付（納貢、運貨、獻寶）
  function submitTask(D, s) {
    const { p } = lordHere(D, s); const t = task(D, s); const tk = s.tasks && s.tasks[p.name];
    if (!t || !tk) return no('還沒接任務');
    if (t.type === 'tribute') { if (s.gold < t.gold) return no(`需要 ${N(t.gold)} 金`); s.gold -= t.gold; return ok(completeTask(D, s, p.name, '納貢')); }
    if (t.type === 'deliver' || t.type === 'treasure') {
      const have = G.totalCargo(s, t.good); if (have < t.qty) return no(`${t.good}只有 ${have}，需要 ${t.qty}`);
      let left = t.qty; for (const sh of s.fleet) { const c = sh.cargo[t.good]; if (!c || !left) continue; const n = Math.min(left, c.qty); c.cost -= Math.round(c.cost * n / c.qty); c.qty -= n; left -= n; if (!c.qty) delete sh.cargo[t.good]; }
      return ok(completeTask(D, s, p.name, t.type === 'deliver' ? '運貨' : '獻寶'));
    }
    return no('這個任務要在外面完成');
  }
  function militaryInvest(D, s, amount) {
    const { p, lord, chief } = lordHere(D, s); if (!lord && !chief) return no('這裡沒有領主府');
    const q = G.investQuote(D, s, p.name, Math.floor(amount)); if (!q.ok) return no(q.reason);
    if (q.pay > s.gold) return no(`金錢不足：實付 ${N(q.pay)}`);
    const ps = st(D, s, p.name); s.gold -= q.pay; ps.share += q.gainPct; ps.arm += q.devGain;
    G.log(s, `軍事投資${p.name} ${N(q.used)}：佔有率 +${q.gainPct}% → ${ps.share}%、武裝度 +${q.devGain}。`, 'digest');
    return ok(`佔有率 ${ps.share}%、武裝度 ${N(ps.arm)}`);
  }
  function buyLicense(D, s) {
    const { p, lord } = lordHere(D, s); if (!lord) return no('只有領主府發私掠許可');
    if (G.attitudeFor(D, s, p.name) === '刁難') return no('入港態度「刁難」，不發私掠許可');
    const nation = G.nationOf(p.regime);
    if (s.documents.some(d => d.type === '私掠許可' && d.nation === nation)) return no('已經有這國的私掠許可');
    if (s.gold < DRAFT.licensePrice) return no(`需要 ${N(DRAFT.licensePrice)} 金`);
    s.gold -= DRAFT.licensePrice; s.documents.push({ type: '私掠許可', nation });
    G.log(s, `取得${nation}的私掠許可。`, 'narrate');
    return ok(`取得${nation}的私掠許可：劫掠商船不增加惡名。`);
  }
  function buyPardon(D, s) {
    const { p, lord } = lordHere(D, s); if (!lord) return no('只有領主府發赦免狀');
    if (G.attitudeFor(D, s, p.name) === '刁難') return no('入港態度「刁難」，不發赦免狀');
    if (!s.infamy && !(s.flags && s.flags.mingTomb)) return no('你沒有惡名');
    if (s.gold < DRAFT.pardonPrice) return no(`需要 ${N(DRAFT.pardonPrice)} 金`);
    s.gold -= DRAFT.pardonPrice; s.infamy = Math.max(0, s.infamy - 30); if (s.flags) s.flags.mingTomb = false;
    return ok(`買下赦免狀，惡名 −30（現在 ${s.infamy}）。`);
  }
  function declareWar(D, s, f) {
    const { p, lord } = lordHere(D, s); if (!lord || !['large', 'capital'].includes(p.size)) return no('要在大港以上的領主府宣戰');
    if (!D.factions[f] || (s.factions[f] && s.factions[f].destroyed)) return no('沒有這個勢力');
    if (rel(s, f) === '交戰') return no('已經在交戰');
    setRel(s, f, '交戰'); G.log(s, `在${p.name}向${f}宣戰。`, 'narrate');
    return ok(`向${f}宣戰。`);
  }
  // 停戰（R12）：到該勢力根據地的酒館
  function ceasefireCost(D, s, f) {
    const reg = D.factions[f].region; let v = 0;
    for (const [pn, ps] of Object.entries(s.ports)) if (D.ports[pn].region === reg) v += ps.dev * ps.share / 100;
    return Math.round(v * 3);
  }
  function ceasefire(D, s, f) {
    if (rel(s, f) !== '交戰') return no('沒有在交戰');
    if (D.factions[f].base !== s.loc.port) return no(`要到${f}的根據地${D.factions[f].base}`);
    const cost = ceasefireCost(D, s, f); if (s.gold < cost) return no(`停戰金 ${N(cost)}`);
    s.gold -= cost; setRel(s, f, '敵對'); G.log(s, `付了 ${N(cost)} 停戰金，與${f}停戰。`, 'narrate');
    return ok(`與${f}停戰（${N(cost)} 金），關係回到敵對。`);
  }

  // 攻打港口（R12）：港口是固定砲台，只打砲戰
  function canAttack(D, s, pn) {
    const p = D.ports[pn]; if (!hasLord(p)) return { ok: false, reason: '只能攻打有領主府的港口' };
    if (p.zone !== s.loc.zone || s.loc.docked) return { ok: false, reason: '要在這片海域的海上' };
    const f = mainRival(D, pn); return { ok: true, faction: f, war: f ? rel(s, f) === '交戰' : false };
  }
  function attackPort(D, s, pn, range) {
    const c = canAttack(D, s, pn); if (!c.ok) return no(c.reason);
    const ps = st(D, s, pn); const r = B.rng(s.rng); const log = [];
    const fire = ps.arm / D.rules.battle.fortFireDiv; let fort = ps.arm / D.rules.battle.fortHpDiv;
    const rf = D.rules.battle.rangeFactor[range === 'mid' ? 'mid' : 'far'];
    const gc = D.rules.gunner[G.roleGrade(D, s, '砲術長') || 'none'];
    if (!c.war && c.faction) { const add = s.hero.identity === '貴族' ? 40 : 20; s.infamy += add; setRel(s, c.faction, '交戰'); log.push(`不宣而戰，惡名 +${add}，與${c.faction}交戰`); }
    let round = 0, result = null;
    while (round < 30) {
      round++;
      const myFire = s.fleet.filter(x => x.hp > 0).reduce((a, x) => a + F.stats(D, x).firepower, 0);
      const dmg = myFire / D.rules.battle.gunDiv * rf * gc * r.range(...D.rules.battle.rand);
      fort -= dmg;
      if (fort <= 0) { result = 'win'; break; }
      const alive = s.fleet.filter(x => x.hp > 0); if (!alive.length) { result = 'lose'; break; }
      const t = alive.sort((a, b) => a.hp - b.hp)[0];
      const d = Math.max(1, Math.round(fire / D.rules.battle.gunDiv * rf * r.range(...D.rules.battle.rand)));
      t.hp = Math.max(0, t.hp - d); t.sailors = Math.max(0, t.sailors - Math.round(d * 0.5));
      if (t.hp <= 0) { log.push(`「${t.name}」被岸砲擊沉`); s.fleet.splice(s.fleet.indexOf(t), 1); if (!s.fleet.length) { result = 'lose'; break; } if (!s.fleet.some(x => x.flag)) s.fleet[0].flag = true; }
      const hpRate = s.fleet.reduce((a, x) => a + x.hp / D.ships[x.type].hp, 0) / s.fleet.length;
      if (hpRate < 0.3) { result = 'retreat'; break; }
    }
    s.rng = r.state;
    if (result === 'win') {
      const cap = ps.lordOK ? 100 : D.rules.shareCap; const g = Math.min(D.rules.battle.fortCapture, Math.max(0, cap - ps.share));
      ps.share += g; log.push(`第 ${round} 回合打垮城防，佔有率 +${g}% → ${ps.share}%`);
      for (const f of Object.values(D.factions)) if (f.base === pn && s.factions[f.name] && s.factions[f.name].leaderBeaten && !s.factions[f.name].destroyed && ps.share >= 50) log.push(destroyFaction(D, s, f.name));
      G.log(s, `攻打${pn}成功。${log.join('；')}`, 'narrate');
      return ok(`攻下${pn}！${log.join('；')}`);
    }
    if (result === 'lose') { s.over = { date: B.fmt(s.date), reason: '全艦隊沉沒' }; G.log(s, `攻打${pn}，全艦隊沉沒。`, 'narrate'); return ok('全艦隊沉沒……', { stop: 'over' }); }
    s.morale = Math.max(0, s.morale + D.rules.morale.lose);
    G.log(s, `攻打${pn}失利，撤退。${log.join('；')}`, 'narrate');
    return ok(`攻打${pn}失利（城防還剩 ${Math.max(0, Math.round(fort))}），撤退。${log.join('；')}`);
  }

  // ================= 酒館：情報提供者、女郎、計謀、補發薪水 =================
  function informantHere(D, s) { return Object.values(D.informants).find(i => i.port === s.loc.port) || null; }
  const infoDiscount = (D, s) => (s.fame >= 6000 ? 0.8 : 1);
  function buyClue(D, s, name) {
    const i = informantHere(D, s); if (!i) return no('這裡沒有情報提供者');
    const c = i.clues.find(x => x.discovery === name); if (!c) return no('他不賣這條線索');
    if (s.cluesHeld.includes(name)) return no('已經有這條線索');
    const price = Math.round(c.price * infoDiscount(D, s)); if (s.gold < price) return no(`需要 ${N(price)} 金`);
    s.gold -= price; s.cluesHeld.push(name);
    const d = D.discoveries[name] || D.ruins[name];
    G.log(s, `向${i.name}買下「${name}」的線索（${N(price)} 金）。`, 'narrate');
    return ok(`取得線索「${name}」：到${d.zone}探索。`);
  }
  function buyHint(D, s) {
    const i = informantHere(D, s); if (!i) return no('這裡沒有情報提供者');
    const price = Math.round(300 * infoDiscount(D, s)); if (s.gold < price) return no(`需要 ${price} 金`);
    const pool = Object.values(D.discoveries).filter(d => d.region === i.region && d.mode === 'random' && !s.discoveries.includes(d.name) && !(s.hints || []).includes(d.name));
    if (!pool.length) return no('這一區已經沒有他知道的東西了');
    const r = B.rng(s.rng); const d = r.pick(pool); s.rng = r.state;
    s.gold -= price; (s.hints = s.hints || []).push(d.name); (s.notes = s.notes || []).push(`${i.name}：${d.zone}有尚未發現的東西。`);
    return ok(`${i.name}說：「${d.zone}那一帶，還有沒人報告過的東西。」`);
  }
  function buyShares(D, s) {
    const i = informantHere(D, s); if (!i) return no('這裡沒有情報提供者');
    const price = Math.round(2000 * infoDiscount(D, s)); if (s.gold < price) return no(`需要 ${N(price)} 金`);
    const fs = Object.values(D.factions).filter(f => f.region === i.region && ['敵對', '交戰'].includes(rel(s, f.name)));
    if (!fs.length) return no('這一區沒有和你敵對的勢力');
    s.gold -= price; s.intel = s.intel || {};
    for (const f of fs) s.intel[f.name] = { date: B.fmt(s.date), shares: { ...f.shares } };
    return ok(`買到${fs.map(f => f.name).join('、')}在本區各港的份額（記在帳簿）。`);
  }
  function buyBounty(D, s) {
    const i = informantHere(D, s); if (!i) return no('這裡沒有情報提供者');
    const b = currentBounty(D, s, i); if (!b) return no('目前沒有懸賞目標');
    if ((s.bounties || []).some(x => x.name === b.name)) return no('已經知道這個目標了');
    const price = Math.round(500 * infoDiscount(D, s)); if (s.gold < price) return no(`需要 ${price} 金`);
    s.gold -= price; (s.bounties = s.bounties || []).push({ ...b, informant: i.name });
    G.log(s, `向${i.name}買下懸賞目標${b.name}的情報（出沒於${b.zone}，懸賞 ${N(b.reward)}）。`, 'narrate');
    return ok(`懸賞目標：${b.name}，出沒於${b.zone}，懸賞 ${N(b.reward)} 金。`);
  }
  function currentBounty(D, s, i) {
    const gen = (s.bountyGen || {})[i.name] || 0;
    if (gen === 0) return { ...i.bounty, gen };
    const r = B.rng((s.rng ^ (gen * 7919)) >>> 0);
    const zones = Object.values(D.zones).filter(z => z.region === i.region && z.danger !== 'safe');
    const z = zones.length ? r.pick(zones) : D.zones[i.bounty.zone];
    return { name: `無名海盜頭目（第 ${gen + 1} 代）`, zone: z.name, template: i.bounty.template, reward: Math.round(i.bounty.reward * r.range(...DRAFT.newBountyReward) / 100) * 100, loot: null, gen };
  }
  // 女郎（R17）
  function girlHere(D, s) { return Object.values(D.girls).filter(g => g.port === s.loc.port); }
  function gift(D, s, girl, item) {
    const g = D.girls[girl]; if (!g || g.port !== s.loc.port) return no('她不在這裡');
    const idx = s.items.findIndex(x => x.name === item); if (idx < 0) return no('你沒有這件寶物');
    const t = D.treasures[item]; if (!t || t.cat !== g.likes) return no(`她喜歡的是${g.likes}類`);
    s.items.splice(idx, 1);
    const first = !s.girlsGifted.includes(girl); if (first) s.girlsGifted.push(girl);
    let extra = '';
    if (first && g.gives && !s.cluesHeld.includes(g.gives.name)) {
      s.cluesHeld.push(g.gives.name);
      const z = g.gives.type === 'ruinMap' ? D.ruins[g.gives.name].zone : D.treasureSpots[g.gives.name].zone;
      extra = g.gives.type === 'ruinMap' ? `，她交給你遺跡地圖「${g.gives.name}」（${z}）` : `，她告訴你寶物地點「${g.gives.name}」（${z}）`;
    }
    G.log(s, `把「${item}」送給${girl}${extra}。`, 'narrate');
    return ok(`送出「${item}」${extra || '，她很高興'}。`);
  }
  // 計謀（R14）
  function scheme(D, s, kind) {
    const g = G.roleGrade(D, s, '參謀'); if (!g) return no('需要參謀');
    const pn = s.loc.port; const ps = s.ports[pn];
    if (!ps || !ps.share) return no('要先在這港有佔有率');
    if (s.gold < D.rules.scheme.cost) return no(`需要 ${N(D.rules.scheme.cost)} 金`);
    s.gold -= D.rules.scheme.cost;
    const r = B.rng(s.rng); let rate = D.rules.strategist[g]; if (s.card === 'story' && s.hero.name === '露琪亞') rate += 0.15;
    const win = r.chance(rate); s.rng = r.state;
    const rival = mainRival(D, pn);
    if (win) {
      if (kind === 'slander') { ps.slandered = true; G.log(s, `在${pn}中傷對手成功：下次月結不受反擊。`, 'digest'); return ok('中傷成功：下次月結這港不受反擊。'); }
      const cap = ps.lordOK ? 100 : D.rules.shareCap; const gn = Math.min(D.rules.scheme.bribeShare, Math.max(0, cap - ps.share)); ps.share += gn;
      G.log(s, `在${pn}收買成功：佔有率 +${gn}%。`, 'digest'); return ok(`收買成功：佔有率 +${gn}% → ${ps.share}%。`);
    }
    if (rival) { const order = ['同盟', '友好', '中立', '敵對', '交戰']; const cur = rel(s, rival); const nx = order[Math.min(4, order.indexOf(cur) + 1)]; setRel(s, rival, nx); }
    G.log(s, `在${pn}的計謀失敗${rival ? `，與${rival}的關係惡化` : ''}。`, 'narrate');
    return ok(`計謀失敗${rival ? `，與${rival}的關係降一級（${rel(s, rival)}）` : ''}。`);
  }
  function payOwed(D, s) {
    const owed = s.companions.filter(c => c.unpaid).reduce((a, c) => a + (c.owed || c.pay), 0);
    if (!owed) return no('沒有欠薪');
    if (s.gold < owed) return no(`欠薪共 ${N(owed)}`);
    s.gold -= owed; for (const c of s.companions) { c.unpaid = false; c.owed = 0; }
    return ok(`補發欠薪 ${N(owed)}，夥伴恢復職位效果。`);
  }

  // ================= 王宮、學會（R16） =================
  function reportable(D, s, where) {
    s.reported = s.reported || [];
    const out = [];
    for (const n of s.discoveries) {
      if (s.reported.includes(n)) continue;
      const d = D.discoveries[n];
      if (d) { if ((where === 'palace') === !!d.big) out.push({ name: n, reward: d.reward, big: d.big }); }
      else if (D.ports[n] && where === 'academy') out.push({ name: n, reward: D.rules.report.portDiscovery, port: true });
    }
    return out;
  }
  function report(D, s, where) {
    const p = D.ports[s.loc.port]; const f = facNames(p);
    if (where === 'palace' && !f.includes('王宮')) return no('這裡沒有王宮');
    if (where === 'academy' && !f.some(x => x === '學會' || x === '書庫')) return no('這裡沒有學會或書庫');
    const list = reportable(D, s, where); if (!list.length) return no('沒有可以報告的發現');
    const nation = G.nationOf(p.regime);
    let mul = 1; if (s.patron && s.patron === nation) mul *= D.rules.report.patronBonus;
    if (s.hero.identity === '探險家') mul *= D.rules.report.explorerBonus;
    if (s.card === 'story' && s.hero.name === '優素福') mul *= 1.2;
    let gold = 0, fame = 0;
    for (const x of list) { gold += Math.round(x.reward * mul); fame += x.big ? 100 : 20; s.reported.push(x.name); }
    s.gold += gold; s.fame += fame;
    G.log(s, `在${p.name}${where === 'palace' ? '王宮' : '學會'}報告 ${list.length} 項發現，報酬 ${N(gold)}、名聲 +${fame}。`, 'narrate');
    return ok(`報告 ${list.length} 項：報酬 ${N(gold)}${mul > 1 ? `（×${mul.toFixed(2)}）` : ''}、名聲 +${fame}。`);
  }
  function becomePatron(D, s) {
    const p = D.ports[s.loc.port]; if (!facNames(p).includes('王宮')) return no('這裡沒有王宮');
    if (s.fame < 2000) return no('名聲要「知名」以上');
    if (s.patron) return no(`已經有贊助人（${s.patron}）`);
    const nation = G.nationOf(p.regime); s.patron = nation; s.gold += D.rules.report.patronGrant;
    G.log(s, `${nation}王宮成為你的贊助人，資助 ${N(D.rules.report.patronGrant)} 金。`, 'narrate');
    return ok(`${nation}成為贊助人：資助 1 萬金；之後向${nation}報告報酬 ×1.5。`);
  }
  function title(D, s) {
    const p = D.ports[s.loc.port]; if (!facNames(p).includes('王宮')) return no('這裡沒有王宮');
    if (s.fame < 15000) return no('名聲要「傳奇」');
    const nation = G.nationOf(p.regime); if (s.documents.some(d => d.type === '爵位' && d.nation === nation)) return no('已經受封');
    s.documents.push({ type: '爵位', nation }); G.log(s, `受${nation}國王冊封爵位。`, 'narrate');
    return ok(`受${nation}冊封爵位。`);
  }
  function buyRuinMap(D, s) {
    const p = D.ports[s.loc.port]; if (!facNames(p).some(x => x === '學會' || x === '書庫')) return no('這裡沒有學會或書庫');
    const list = Object.values(D.ruins).filter(r => D.zones[r.zone].region === p.region && !s.cluesHeld.includes(r.name) && !s.ruinsDone.includes(r.name));
    if (!list.length) return no('這一區沒有可賣的遺跡地圖');
    if (s.gold < 3000) return no('需要 3,000 金');
    s.gold -= 3000; s.cluesHeld.push(list[0].name);
    return ok(`買到遺跡地圖「${list[0].name}」（${list[0].zone}）。`);
  }

  // ================= 古董商、強化物（R18） =================
  function antiqueStock(D, s) {
    const p = D.ports[s.loc.port]; if (!facNames(p).includes('古董商') || !s.visit) return null;
    if (!s.visit.antique) {
      const r = B.rng(s.rng);
      const owned = new Set(s.items.map(x => x.name).concat(s.soldTreasures || []));
      const pool = Object.values(D.treasures).filter(t => t.source.type === 'random' && !owned.has(t.name));
      const n = r.int(...D.rules.antique.showTreasures); const tr = [];
      for (let i = 0; i < n && pool.length; i++) tr.push(pool.splice(Math.floor(r.next() * pool.length), 1)[0].name);
      const bp = Object.values(D.boosters).filter(b => b.source.type === 'antique' && !owned.has(b.name) && !(s.usedBoosters || []).includes(b.name));
      s.visit.antique = { treasures: tr, booster: bp.length ? r.pick(bp).name : null };
      s.rng = r.state;
    }
    return s.visit.antique;
  }
  function buyAntique(D, s, name) {
    const a = antiqueStock(D, s); if (!a) return no('這裡沒有古董商');
    const isB = a.booster === name; if (!isB && !a.treasures.includes(name)) return no('沒有這件');
    if (s.items.length >= D.rules.inventoryMax) return no(`物品欄已滿（${D.rules.inventoryMax}）`);
    const price = isB ? D.boosters[name].source.price : D.treasures[name].sell * D.rules.antique.priceRate;
    if (s.gold < price) return no(`需要 ${N(price)} 金`);
    s.gold -= price; s.items.push({ name, cat: isB ? 'booster' : D.treasures[name].cat });
    if (isB) a.booster = null; else a.treasures = a.treasures.filter(x => x !== name);
    return ok(`買下「${name}」（${N(price)}）。`);
  }
  function sellAntique(D, s, name) {
    const p = D.ports[s.loc.port]; if (!facNames(p).includes('古董商')) return no('這裡沒有古董商');
    const idx = s.items.findIndex(x => x.name === name); const t = D.treasures[name];
    if (idx < 0 || !t) return no('只能賣寶物');
    s.items.splice(idx, 1); s.gold += t.sell; (s.soldTreasures = s.soldTreasures || []).push(name);
    return ok(`賣掉「${name}」，得 ${N(t.sell)}。`);
  }
  function useBooster(D, s, item, who) {
    const b = D.boosters[item]; if (!b) return no('這不是職位強化物');
    const idx = s.items.findIndex(x => x.name === item); if (idx < 0) return no('你沒有這件');
    const c = s.companions.find(x => x.name === who); if (!c) return no('沒有這位夥伴');
    if (c.booster) return no(`${who}已經用過強化物`);
    const cur = c.roles[b.role]; const next = cur ? GR[Math.min(3, GR.indexOf(cur) + 1)] : 'C';
    if (cur === 'S') return no(`${who}的${b.role}已經是 S`);
    c.roles[b.role] = next; c.booster = item; s.items.splice(idx, 1); (s.usedBoosters = s.usedBoosters || []).push(item);
    G.log(s, `${who}讀了「${item}」，${b.role}提升為 ${next} 級。`, 'narrate');
    return ok(`${who}的${b.role}：${cur || '不擅長'} → ${next}`);
  }

  // ================= 終極船（R05） =================
  function ultimateList(D, s) {
    const out = [];
    for (const t of Object.values(D.ships).filter(x => x.size === 'X')) {
      const m = t.obtain.match(/在(.+?)建造/); if (!m) continue;
      const ports = m[1].split('、'); if (!ports.includes(s.loc.port)) continue;
      const dev = +((t.obtain.match(/發展度(\d+)/) || [])[1] || 0), arm = +((t.obtain.match(/武裝度(\d+)/) || [])[1] || 0);
      const ps = s.ports[s.loc.port] || G.portState(D, s.loc.port);
      const story = /劇情線/.test(t.obtain);
      const okk = ps.dev >= dev && ps.arm >= arm && (!story || (s.flags && s.flags.treasureShip));
      out.push({ type: t.name, dev, arm, curDev: ps.dev, curArm: ps.arm, story, ok: okk, price: G.shipPrice(D, s, t) });
    }
    return out;
  }
  function buildUltimate(D, s, type, name) {
    const u = ultimateList(D, s).find(x => x.type === type); if (!u) return no('這裡不能建造這種船');
    if (!u.ok) return no(`條件不足：發展度 ${N(u.curDev)}/${N(u.dev)}、武裝度 ${N(u.curArm)}/${N(u.arm)}${u.story ? '＋寶船劇情線' : ''}`);
    if (s.fleet.length >= D.rules.fleetMax) return no('艦隊已滿');
    if (s.gold < u.price) return no(`需要 ${N(u.price)} 金`);
    s.gold -= u.price; const sh = F.newShip(D, type, name && name.trim() ? name.trim() : D.ships[type].name); sh.sailors = 0; s.fleet.push(sh);
    G.log(s, `在${s.loc.port}建造終極船${type}「${sh.name}」。`, 'narrate');
    return ok(`「${sh.name}」下水了！`);
  }

  // ================= 遺跡與寶物地點（R16） =================
  function ruinsHere(D, s) {
    return Object.values(D.ruins).filter(r => r.zone === s.loc.zone && s.cluesHeld.includes(r.name) && !s.ruinsDone.includes(r.name));
  }
  function spotsHere(D, s) {
    return Object.values(D.treasureSpots).filter(t => t.zone === s.loc.zone && s.cluesHeld.includes(t.name) && !(s.spotsDone || []).includes(t.name));
  }
  function salvage(D, s, name) {
    if (s.loc.docked || s.voyage) return no('要停在這片海域');
    const t = spotsHere(D, s).find(x => x.name === name); if (!t) return no('這裡沒有這個寶物地點');
    G.passDays(D, s, DRAFT.salvageDays, null);
    const need = F.fleetTotals(D, s.fleet).sailors * DRAFT.salvageDays; s.supply = Math.max(0, s.supply - need); s.seaDays += DRAFT.salvageDays;
    (s.spotsDone = s.spotsDone || []).push(name);
    const got = addItem(D, s, t.treasure);
    G.log(s, `在「${name}」打撈 3 天，${got || '一無所獲'}。`, 'narrate');
    return ok(`打撈 3 天：${got || '一無所獲'}。`);
  }
  function ruinTry(D, s) { s.ruinTries = s.ruinTries || {}; return s.ruinTries; }
  function ruinAnswer(D, s, name, text) {
    const rr = D.ruinRules[name]; if (!rr || rr.kind !== 'puzzle') return no('這裡不是謎題');
    if (!ruinsHere(D, s).some(x => x.name === name)) return no('這裡沒有這處遺跡');
    const tries = ruinTry(D, s); const k = name + '@' + s.loc.zone;
    if ((tries[k] || 0) >= 3) return no('已經答錯三次，下次再來才能重試');
    const t = String(text || '').trim(); if (!t) return no('請輸入答案');
    if (rr.answers.some(a => t.includes(a))) { s.ruinsDone.push(name); const out = giveReward(D, s, rr.reward); G.log(s, `解開「${name}」的謎題：${out.join('、')}。`, 'narrate'); return ok(`答對了！${out.join('、')}`); }
    tries[k] = (tries[k] || 0) + 1;
    return ok(tries[k] >= 3 ? '答錯三次，機關封閉了。離開這片海域再回來才能重試。' : `不對（還剩 ${3 - tries[k]} 次）。`);
  }
  function ruinMeleeEnemy(D, s, r, zone, m) {
    const e = BT.makeEnemy(D, s, r, { zone, template: '小股海盜' });
    e.ships = [e.ships[0]]; e.ships[0].name = m.label; e.ships[0].sailors = m.guards; e.ships[0].hp = 999; e.ships[0].slots = e.ships[0].slots.map(() => 'cargo'); e.ships[0].cargo = {};
    e.label = m.label; e.boarder = m.grade; e.beh = 'fleet'; e.morale = 100; e.template = '守護者';
    return e;
  }
  function ruinStart(D, s, name, option) {
    const rr = D.ruinRules[name]; if (!rr) return no('沒有這處遺跡');
    if (!ruinsHere(D, s).some(x => x.name === name)) return no('這裡沒有這處遺跡');
    const r = B.rng(s.rng);
    try {
      if (rr.kind === 'melee' || (rr.kind === 'choice' && rr.options[option] && rr.options[option].melee)) {
        const m = rr.kind === 'melee' ? rr : rr.options[option].melee;
        const e = ruinMeleeEnemy(D, s, r, s.loc.zone, m); e.ruin = name; e.ruinOption = option || null;
        s.rng = r.state; BT.start(D, s, { zone: s.loc.zone, enemy: e, range: 'board' });
        return ok(`與${m.label}展開白刃戰！`, { battle: true });
      }
      if (rr.kind === 'naval') {
        const e = BT.makeEnemy(D, s, r, { zone: s.loc.zone, template: rr.template }); e.label = rr.label; e.ruin = name;
        s.rng = r.state; BT.start(D, s, { zone: s.loc.zone, enemy: e, range: 'far' });
        return ok(`與${rr.label}開戰！`, { battle: true });
      }
      if (rr.kind === 'choice') {
        const o = rr.options[option]; if (!o) return no('請選 A 或 B');
        if (o.cost) {
          const have = G.totalCargo(s, o.cost.good); if (have < o.cost.qty) return no(`需要${o.cost.good} ${o.cost.qty} 單位`);
          let left = o.cost.qty; for (const sh of s.fleet) { const c = sh.cargo[o.cost.good]; if (!c || !left) continue; const n = Math.min(left, c.qty); c.qty -= n; left -= n; if (!c.qty) delete sh.cargo[o.cost.good]; }
        }
        if (o.days) { G.passDays(D, s, o.days, null); s.seaDays += o.days; }
        if (o.supply) s.supply = Math.max(0, s.supply + o.supply);
        if (o.escort) {
          s.escort = { from: name, to: o.escort.to, fought: false, kind: 'ruin', ruin: name, reward: o.escort.reward, template: '海盜團' };
          s.ruinsDone.push(name); G.log(s, `答應護送聖火到${o.escort.to}。`, 'narrate');
          return ok(`答應了：護送到${o.escort.to}，途中必定遇敵一次。`);
        }
        s.ruinsDone.push(name);
        const out = giveReward(D, s, o.reward || {});
        G.log(s, `在「${name}」選擇「${o.label}」：${out.join('、')}。`, 'narrate');
        return ok(`${o.label}：${out.join('、')}`);
      }
      return no('這處遺跡要回答謎題');
    } finally { s.rng = r.state; }
  }

  // ================= 掛勾 =================
  function onBattleWin(D, s, e, zone) {
    const out = [];
    const reg = D.zones[zone].region;
    // 討伐任務
    for (const [pn, t] of Object.entries(s.tasks || {})) {
      if (t.type !== 'subdue' || t.region !== reg) continue;
      const order = ['小股海盜', '海盜團', '海盜提督'];
      if (order.indexOf(e.template) >= order.indexOf(t.template) && order.includes(e.template)) out.push(completeTask(D, s, pn, `討伐${e.template}`));
    }
    // 懸賞
    if (e.bounty) {
      const b = e.bounty; s.gold += b.reward; s.fame += 50; out.push(`懸賞金 ${N(b.reward)}、名聲 +50`);
      const t = addItem(D, s, b.loot); if (t) out.push(t);
      s.bounties = (s.bounties || []).filter(x => x.name !== b.name);
      (s.bountyGen = s.bountyGen || {})[b.informant] = (b.gen || 0) + 1;
    }
    // 遺跡戰鬥
    if (e.ruin) {
      const rr = D.ruinRules[e.ruin]; const rw = rr.kind === 'choice' ? rr.options[e.ruinOption].reward : rr.reward;
      if (!s.ruinsDone.includes(e.ruin)) s.ruinsDone.push(e.ruin);
      const g = giveReward(D, s, rw || {}); out.push(...g);
      G.log(s, `通過「${e.ruin}」的試煉${g.length ? '：' + g.join('、') : ''}。`, 'narrate');
    }
    // 迎戰勢力宣戰
    if (e.defense) out.push(`守住了${e.defense}`);
    // 護送途中的遇敵
    if (e.escortFight && s.escort) s.escort.fought = true;
    // 消滅勢力：擊敗總帥＋攻下根據地（根據地佔有率 ≥ 50% 視為攻下）
    if (e.faction && e.template === '總帥艦隊') {
      const f = D.factions[e.faction]; const ps = s.ports[f.base];
      if (ps && ps.share >= 50) out.push(destroyFaction(D, s, e.faction));
    }
    return out.join('、') || null;
  }
  function destroyFaction(D, s, f) {
    const x = s.factions[f] || (s.factions[f] = {}); x.destroyed = true; x.relation = '消滅';
    if (D.factions[f].name === '聖多美莊園同盟' || D.factions[f].name === '巴爾加斯遠征隊') s.fame += 300;
    (s.tokenNews = s.tokenNews || []).push(D.factions[f].region);
    G.log(s, `${f}被消滅了！取得${D.factions[f].region}的信物消息。`, 'narrate');
    return `消滅${f}`;
  }
  function onArrive(D, s, port) {
    const out = [];
    if (s.pendingDefense && D.ports[s.pendingDefense.port].region !== D.ports[port].region) { const p = s.pendingDefense; s.pendingDefense = null; const ps = s.ports[p.port]; if (ps) ps.share = Math.max(0, ps.share - 10); out.push(`${p.port}失守 −10%`); }
    if (s.escort && s.escort.to === port) {
      const e = s.escort; s.escort = null;
      if (e.kind === 'lord') out.push(completeTask(D, s, e.from, '護送'));
      else if (e.kind === 'ruin') { const g = giveReward(D, s, e.reward); out.push(...g); G.log(s, `把聖火送到${port}：${g.join('、')}。`, 'narrate'); }
    }
    return out.join('、') || null;
  }
  // 進入海域：護送必定遇敵一次；懸賞目標出沒
  function onZoneEnter(D, s, r, zone) {
    if (s.escort && !s.escort.fought && s.voyage && s.voyage.dest.port === s.escort.to) {
      s.escort.fought = true;
      const e = BT.makeEnemy(D, s, r, { zone, template: s.escort.template }); e.escortFight = true;
      return { kind: 'enemy', stop: true, enemy: e, ambush: false, text: `護送途中，${e.label}（${BT.enemySummary(D, e)}）盯上了船隊！`, choices: [['fight', '迎戰'], ['flee', '嘗試撤退']] };
    }
    const b = (s.bounties || []).find(x => x.zone === zone);
    if (b && r.chance(DRAFT.bountyEncounter)) {
      const e = BT.makeEnemy(D, s, r, { zone, template: b.template }); e.label = `懸賞目標 ${b.name}`; e.bounty = b;
      return { kind: 'enemy', stop: true, enemy: e, ambush: false, text: `發現懸賞目標${b.name}（${BT.enemySummary(D, e)}）！`, choices: [['fight', '迎戰'], ['flee', '放過他']] };
    }
    return null;
  }
  // 離開海域時重置謎題次數
  function resetRuinTries(s) { if (s.ruinTries) for (const k of Object.keys(s.ruinTries)) if (!k.endsWith('@' + s.loc.zone)) delete s.ruinTries[k]; }

  G.hooks.month.push(monthEnd);
  G.hooks.battleWin.push(onBattleWin);
  G.hooks.arrive.push((D, s, p) => { resetRuinTries(s); return onArrive(D, s, p); });
  G.hooks.zoneEnter.push(onZoneEnter);

  const api = {
    DRAFT, hasLord, hasChief, mainRival, mainPort, rel, monthEnd, defend,
    task, acceptTask, submitTask, militaryInvest, buyLicense, buyPardon, declareWar, ceasefireCost, ceasefire, canAttack, attackPort,
    informantHere, currentBounty, buyClue, buyHint, buyShares, buyBounty, girlHere, gift, scheme, payOwed,
    reportable, report, becomePatron, title, buyRuinMap, antiqueStock, buyAntique, sellAntique, useBooster,
    ultimateList, buildUltimate, ruinsHere, spotsHere, salvage, ruinAnswer, ruinStart, destroyFaction,
  };
  if (isNode) module.exports = api; else root.UW.world = api;
})(typeof window !== 'undefined' ? window : globalThis);
