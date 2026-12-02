// 航行（M3）：出港、逐格推進、事件、停下來的抉擇、探索、到港（R06、R07、R08、R16）
(function (root) {
  'use strict';
  const isNode = typeof module !== 'undefined' && module.exports;
  const C = isNode ? { base: require('./core/base.js'), fleet: require('./core/fleet.js'), voyage: require('./core/voyage.js') } : root.UW.core;
  const G = isNode ? require('./game.js') : root.UW.game;
  const BT = isNode ? require('./battle.js') : root.UW.battle;
  const B = C.base, F = C.fleet, V = C.voyage;
  const ok = (msg, extra) => Object.assign({ ok: true, msg }, extra || {});
  const no = msg => ({ ok: false, msg });
  const N = G.fmtN;

  const CARIBBEAN = ['大安地列斯', '猶加敦海域', '墨西哥灣', '加勒比海南部'];
  const LOW_SUPPLY_DAYS = 3;

  // ---------- 小工具 ----------
  const season = s => B.season(s.date);
  const hasToken = (s, name) => (s.tokens || []).some(t => (t.name || t) === name);
  const hasItem = (s, name) => (s.items || []).some(t => (t.name || t) === name);
  const immune = s => s.citrusSupply || hasItem(s, '青春之泉的水瓶');
  const consumeMod = s => (s.hero.identity === '探險家' ? 1.1 : 1);
  function sailCtx(D, s) {
    return {
      navigator: G.roleGrade(D, s, '航海長'), seaDays: s.seaDays, citrus: immune(s),
      specialSpeed: s.card === 'story' && s.hero.name === '林月娘' ? 1.05 : 0,
      visited: new Set(s.zonesVisited), towing: (s.towing || []).length,
    };
  }
  const supplyDays = (D, s) => { const n = F.fleetTotals(D, s.fleet).sailors; return n ? Math.floor(s.supply / Math.ceil(n * consumeMod(s))) : Infinity; };

  // ---------- 規劃 ----------
  // dest: { port } 或 { zone }
  function plan(D, s, dest) {
    const from = s.loc.zone;
    const toZone = dest.port ? D.ports[dest.port].zone : dest.zone;
    if (dest.port && dest.port === s.loc.port && s.loc.docked) return no('已經在這個港口');
    const ctx = sailCtx(D, s);
    let r;
    if (dest.port && s.loc.docked && D.ports[s.loc.port].zone === toZone) r = V.portRoute(D, s.fleet, s.loc.port, dest.port, season(s), ctx);
    else r = V.planRoute(D, s.fleet, from, toZone, season(s), ctx);
    if (!r) return no('找不到航路');
    if (r.legs && r.legs.length) {
      const vis = new Set(s.zonesVisited); let d = 0;
      for (const l of r.legs) { d += V.legDays(D, s.fleet, l.edge, season(s), { ...ctx, visited: vis }).days; vis.add(l.to); }
      if (dest.port && D.ports[dest.port].zone === toZone) d += 0;
      r = Object.assign({}, r, { days: d });
    }
    if (!r.legs.length && !r.sameZone) { // 已在目的海域、人在海上 → 進港 1 天
      r = { legs: [], days: 1, sameZone: true };
    }
    const sailors = F.fleetTotals(D, s.fleet).sailors;
    const need = Math.ceil(r.days * sailors * consumeMod(s));
    return ok('', { route: r, need, days: r.days, toZone, warn: need > s.supply ? `補給不夠：預估要 ${N(need)} 人天，船上只有 ${N(s.supply)}。` : '' });
  }

  // ---------- 出港 ----------
  function depart(D, s, dest) {
    if (s.voyage) return no('已經在航行中');
    if (!s.loc.docked && !dest) return no('參數錯誤');
    const fl = F.fleetTotals(D, s.fleet);
    if (fl.sailors <= 0) return no('沒有水手，不能出港');
    const p = plan(D, s, dest); if (!p.ok) return p;
    const legs = p.route.legs.map(l => ({ from: l.from, to: l.to, base: l.edge.days, wind: l.edge.wind }));
    const fromPort = s.loc.docked ? s.loc.port : null;
    s.voyage = {
      dest, from: fromPort || s.loc.zone, legs, idx: 0, sameZone: !!p.route.sameZone,
      sameZoneBase: p.route.baseDays || 1, started: B.fmt(s.date), days: 0, pending: null, log: [], estDays: p.days,
    };
    if (s.visit && s.visit.prayed) s.morale = Math.min(100, s.morale + D.rules.morale.pray);
    s.loc = { port: null, zone: s.loc.zone, docked: false };
    s.visit = null;
    G.log(s, `從${fromPort || s.voyage.from}出港，前往${dest.port || dest.zone}（預估 ${p.days} 天）。`, 'digest');
    return ok(`出港！預估 ${p.days} 天。`);
  }

  function pray(D, s) {
    if (!s.loc.docked || !s.visit) return no('只能在港內祈禱');
    if (s.visit.prayed) return no('這次停泊已經祈禱過了');
    s.visit.prayed = true; return ok('祈禱完畢，出港時士氣 +5。');
  }

  // ---------- 推進 ----------
  // 一直走到「需要玩家決定」或「到達」為止。回傳 {ok, msg, stop:'arrive'|'choice'|'lowsupply'|'zone'|'over'}
  function advance(D, s, opt = {}) {
    const v = s.voyage; if (!v) return no('不在航行中');
    if (s.over) return no('遊戲已經結束');
    if (s.battle) return no('海戰還沒結束');
    if (v.pending) return no('先處理眼前的狀況');
    const r = B.rng(s.rng);
    try {
      let guard = 0;
      while (guard++ < 200) {
        if (v.sameZone || v.idx >= v.legs.length) {
          // 最後一段：同海域內到港（或海域目的地已到）
          if (v.dest.port) {
            const days = v.sameZone ? V.legDays(D, s.fleet, { to: s.loc.zone, days: v.sameZoneBase, wind: ['beam', 'beam', 'beam', 'beam'] }, season(s), { ...sailCtx(D, s), visited: null }).days : 0;
            const st = sailDays(D, s, days, r); if (st) return st;
            return arrive(D, s);
          }
          s.voyage = null; s.loc = { port: null, zone: s.loc.zone, docked: false };
          G.log(s, `抵達${s.loc.zone}海域。`, 'digest');
          return ok(`抵達${s.loc.zone}。可以在這裡探索，或繼續航行。`, { stop: 'zone' });
        }
        const leg = v.legs[v.idx];
        const ld = V.legDays(D, s.fleet, { to: leg.to, days: leg.base, wind: leg.wind }, season(s), sailCtx(D, s));
        if (!opt.force && !v.ignoreLow && supplyDays(D, s) < ld.days) {
          v.pending = { kind: 'lowsupply', stop: true, text: `補給只剩約 ${supplyDays(D, s)} 天，下一段到${leg.to}要 ${ld.days} 天，離目的地約 ${remainingDays(D, s)} 天。`, choices: [['divert', '改去最近的港口'], ['go', '冒險照原定航線']] };
          return ok(v.pending.text, { stop: 'lowsupply' });
        }
        const dd = Math.max(1, ld.days - (v.saved || 0)); v.saved = 0;
        const st = sailDays(D, s, dd, r); if (st) return st;
        // 進入新海域
        v.idx++;
        s.loc.zone = leg.to;
        const first = !s.zonesVisited.includes(leg.to);
        if (first) s.zonesVisited.push(leg.to);
        const dm = V.enterZoneMorale(D, s, { mate: !!G.roleGrade(D, s, '副官'), noMoraleDecay: hasToken(s, '羽蛇神像') });
        vlog(s, `進入${leg.to}（${windName(ld.wind)}，${ld.days} 天${first && !G.roleGrade(D, s, '航海長') ? '，初次航行迷航' : ''}）${dm ? `，士氣 ${dm}` : ''}`);
        const forced = G.runHooks('zoneEnter', D, s, r, leg.to)[0];
        const ev = forced || rollEvent(D, s, r, leg.to);
        if (ev && ev.stop) { v.pending = ev; return ok(ev.text, { stop: 'choice' }); }
        if (isOver(D, s)) return gameOver(D, s);
        if (!opt.force && !v.ignoreLow && supplyDays(D, s) <= LOW_SUPPLY_DAYS && remainingDays(D, s) > supplyDays(D, s)) {
          v.pending = { kind: 'lowsupply', text: `補給只剩約 ${supplyDays(D, s)} 天，離目的地還有約 ${remainingDays(D, s)} 天。`, choices: [['divert', '改去最近的港口'], ['go', '冒險照原定航線']], stop: true };
          return ok(v.pending.text, { stop: 'lowsupply' });
        }
      }
      return no('航行推進異常');
    } finally { s.rng = r.state; }
  }

  // 一天一天過，扣補給、腐壞、跨月
  function sailDays(D, s, n, r) {
    for (let i = 0; i < n; i++) {
      const out = V.dayTick(D, s, { consumeMod: consumeMod(s), surgeon: !!G.roleGrade(D, s, '船醫') });
      for (const e of out) {
        if (e.type === 'starve') vlog(s, `斷糧，水手 −${e.lost}`, 'digest');
        if (e.type === 'spoil') vlog(s, `「${e.ship}」的${e.good} ${e.qty} 單位腐壞了`, 'digest');
      }
      const ad = B.addDays(s.date, 1); s.date = ad.date;
      for (const m of ad.monthsCrossed) { if (G.hooks.month.length) G.runHooks('month', D, s, m); else G.log(s, `進入 ${m.y} 年 ${m.m} 月`, 'digest'); }
      s.voyage.days++;
      if (isOver(D, s)) return gameOver(D, s);
    }
    return null;
  }
  function remainingDays(D, s) {
    const v = s.voyage; let d = 0;
    for (let i = v.idx; i < v.legs.length; i++) d += V.legDays(D, s.fleet, { to: v.legs[i].to, days: v.legs[i].base, wind: v.legs[i].wind }, season(s), sailCtx(D, s)).days;
    return d + (v.dest.port && v.sameZone ? Math.max(1, v.sameZoneBase || 1) : 0);
  }
  const windName = w => ({ tail: '順風', beam: '側風', close: '逆側風', head: '逆風' }[w] || w);
  function vlog(s, text, level) { s.voyage.log.push(`${B.fmt(s.date)} ${text}`); if (s.voyage.log.length > 60) s.voyage.log.shift(); G.log(s, text, level || 'silent'); }

  function arrive(D, s) {
    const dest = s.voyage.dest.port; const days = s.voyage.days;
    const p = D.ports[dest];
    if (p.needDiscover && !s.discoveries.includes(dest)) {
      s.voyage = null; s.loc = { port: null, zone: p.zone, docked: false };
      return ok(`到了${p.zone}，但還沒發現${dest}。先在這片海域探索。`, { stop: 'zone' });
    }
    const att = G.attitudeFor(D, s, dest);
    if (att === '禁止') { s.voyage = null; s.loc = { port: null, zone: p.zone, docked: false }; return ok(`${dest}禁止你入港。`, { stop: 'zone' }); }
    s.voyage = null;
    G.enterPort(D, s, dest);
    let extra = '';
    for (const x of G.runHooks('arrive', D, s, dest)) extra += '，' + x;
    if (s.towing && s.towing.length) {
      let gold = 0; for (const t of s.towing) gold += Math.round(D.ships[t.type].sell * t.hp / D.ships[t.type].hp);
      extra = `，拖回的 ${s.towing.length} 艘船賣得 ${N(gold)} 金`;
      G.log(s, `拖回的${s.towing.map(t => '「' + t.name + '」').join('')}在${dest}賣掉，得 ${N(gold)} 金。`, 'digest');
      s.gold += gold; s.towing = [];
    }
    return ok(`經過 ${days} 天，抵達${dest}${extra}。`, { stop: 'arrive' });
  }
  function isOver(D, s) { return F.fleetTotals(D, s.fleet).sailors <= 0 || !s.fleet.length; }
  function gameOver(D, s) { s.over = { date: B.fmt(s.date), reason: !s.fleet.length ? '全艦隊沉沒' : '航行中水手全滅' }; G.log(s, `遊戲結束：${s.over.reason}。`, 'narrate'); s.voyage && (s.voyage.pending = null); return ok(`遊戲結束：${s.over.reason}`, { stop: 'over' }); }

  // ---------- 事件（R08） ----------
  function rollEvent(D, s, r, zone) {
    const type = V.rollEventType(D, r, zone, { lookout: !!G.roleGrade(D, s, '瞭望手'), discoverBonus: s.card === 'story' && s.hero.name === '優素福' ? 5 : 0 });
    const z = D.zones[zone];
    const compass = hasToken(s, '司南') ? 0.5 : 1;
    const dmgAll = (lo, hi) => { let tot = 0; for (const sh of s.fleet) { const t = D.ships[sh.type]; const d = Math.max(1, Math.round(t.hp * r.range(lo, hi) * compass)); sh.hp = Math.max(1, sh.hp - d); tot += d; } return tot; };
    const loseCargo = (rate) => { const out = []; for (const sh of s.fleet) for (const [g, c] of Object.entries(sh.cargo)) { const n = Math.floor(c.qty * rate * compass); if (n > 0) { c.cost -= Math.round(c.cost * n / c.qty); c.qty -= n; out.push(`${g}${n}`); if (!c.qty) delete sh.cargo[g]; } } return out; };
    const addDays = n => { const st = sailDays(D, s, Math.max(0, n), r); return st; };
    const m = s.date.m;

    if (type === 'none') return null;
    if (type === 'weather') {
      const hur = (CARIBBEAN.includes(zone) && m >= 8 && m <= 10) || (z.region === '東亞' && m >= 7 && m <= 9);
      const k = r.weighted({ storm: 30, hurricane: hur ? 25 : 0, calm: 15, fog: 15, tail: 15, lightning: 10 });
      if (k === 'storm' || k === 'hurricane') {
        const mul = k === 'hurricane' ? 2 : 1;
        const d = dmgAll(0.10 * mul, 0.20 * mul); const lost = r.chance(0.25) ? loseCargo(0.1 * mul) : [];
        vlog(s, `${k === 'hurricane' ? (z.region === '東亞' ? '颱風' : '颶風') : '暴風雨'}！耐久合計 −${d}${lost.length ? `，貨物損失：${lost.join('、')}` : ''}${compass < 1 ? '（司南減半）' : ''}`, 'digest');
      } else if (k === 'calm') { const n = r.int(2, 4); vlog(s, `無風，停滯 ${n} 天`, 'digest'); addDays(n); }
      else if (k === 'fog') { vlog(s, '濃霧，多花 1 天'); addDays(1); }
      else if (k === 'tail') { vlog(s, '順風，省下 1 天'); s.voyage.saved = (s.voyage.saved || 0) + 1; }
      else if (k === 'lightning') { const sh = r.pick(s.fleet); const d = Math.max(1, Math.round(D.ships[sh.type].hp * 0.1 * compass)); sh.hp = Math.max(1, sh.hp - d); vlog(s, `雷擊「${sh.name}」，耐久 −${d}`, 'digest'); }
      return null;
    }
    if (type === 'ship') {
      if (s.morale < D.rules.morale.mutinyBelow) {
        return { kind: 'mutiny', stop: true, text: `士氣只剩 ${s.morale}，船員發動叛亂！`, choices: [['suppress', '鎮壓'], ['compromise', '妥協，回最近的港口'], ['pay', '發賞金（每人 4–7 金）']] };
      }
      const k = r.weighted({ rats: 15, fire: 10, leak: 15, disease: 12, brawl: 12, fish: 15, festival: 10, stowaway: 11 });
      const fl = F.fleetTotals(D, s.fleet);
      if (k === 'rats') { const d = Math.floor(s.supply * 0.1); s.supply -= d; vlog(s, `鼠患，補給 −${N(d)}`); }
      else if (k === 'fire') { const sh = r.pick(s.fleet); const d = Math.max(1, Math.round(D.ships[sh.type].hp * 0.1)); sh.hp = Math.max(1, sh.hp - d); const lost = loseCargo(0.05); vlog(s, `「${sh.name}」失火，耐久 −${d}${lost.length ? `，燒掉 ${lost.join('、')}` : ''}`, 'digest'); }
      else if (k === 'leak') { const sh = r.pick(s.fleet); const d = Math.max(1, Math.round(D.ships[sh.type].hp * 0.05)); sh.hp = Math.max(1, sh.hp - d); vlog(s, `「${sh.name}」漏水，耐久 −${d}`); }
      else if (k === 'disease') { let rate = 0.05; if (G.roleGrade(D, s, '船醫')) rate /= 2; let lost = 0; for (const sh of s.fleet) { const n = Math.ceil(sh.sailors * rate); sh.sailors -= n; lost += n; } vlog(s, `疾病蔓延，水手 −${lost}`, 'digest'); }
      else if (k === 'brawl') { if (G.roleGrade(D, s, '副官')) vlog(s, '船員鬥毆，副官出面化解'); else { s.morale = Math.max(0, s.morale + D.rules.morale.brawl); vlog(s, '船員鬥毆，士氣 −10', 'digest'); } }
      else if (k === 'fish') { const g = Math.floor(s.supply * 0.1); s.supply = Math.min(G.fleetSupplyCap(D, s), s.supply + g); vlog(s, `捕魚豐收，補給 +${N(g)}`); }
      else if (k === 'festival') { s.morale = Math.min(100, s.morale + D.rules.morale.festival); vlog(s, '船上舉行節慶，士氣 +10', 'digest'); }
      else if (k === 'stowaway') return { kind: 'stowaway', stop: true, text: '在貨艙裡發現一名偷渡者。', choices: [['keep', '留下來當水手'], ['release', '下一個港口放他走']] };
      return null;
    }
    if (type === 'encounter') {
      const k = r.weighted({ enemy: 55, friend: 20, castaway: 10, navy: (s.infamy >= 10 || hasContraband(s)) ? 15 : 0, hunt: s.infamy >= 30 ? 12 : 0 });
      if (k === 'enemy' || k === 'hunt') {
        const look = G.roleGrade(D, s, '瞭望手');
        const tpl = k === 'hunt' ? '海軍追捕艦隊' : pickEnemy(D, r, zone);
        const enemy = BT.makeEnemy(D, s, r, { zone, template: tpl });
        if (look && r.chance(D.rules.lookout[look])) { vlog(s, `瞭望手發現${enemy.label}（${BT.enemySummary(D, enemy)}），提前避開`, 'digest'); return null; }
        const choices = look ? [['fight-far', '遠距開戰'], ['fight-mid', '中距開戰'], ['flee', '嘗試撤退']] : [['fight', '迎戰'], ['flee', '嘗試撤退']];
        const ambush = !look && (enemy.beh === 'pirate' || enemy.beh === 'admiral');
        return { kind: 'enemy', stop: true, enemy, ambush, text: `遭遇${enemy.label}（${BT.enemySummary(D, enemy)}）！${look ? '瞭望手看清了對方，可以選開戰距離。' : ambush ? '沒有瞭望手，對方已經逼近。' : ''}`, choices };
      }
      if (k === 'friend') { vlog(s, '遇到友善船隻，交換了海況情報', 'digest'); return null; }
      if (k === 'castaway') {
        const n = r.int(2, 6); let left = n;
        for (const sh of s.fleet) { const room = F.stats(D, sh).crewMax - sh.sailors; const k2 = Math.min(room, left); sh.sailors += k2; left -= k2; }
        vlog(s, `救起 ${n} 名漂流者${left < n ? `，${n - left} 人加入成為水手` : ''}`, 'narrate'); return null;
      }
      if (k === 'navy') {
        let seized = []; for (const sh of s.fleet) for (const [g, c] of Object.entries(sh.cargo)) if (c.contra) { seized.push(`${g}${c.qty}`); delete sh.cargo[g]; }
        if (seized.length) { s.infamy += 10; vlog(s, `海軍臨檢，沒收違禁品：${seized.join('、')}；惡名 +10`, 'narrate'); }
        else vlog(s, '海軍臨檢，沒有查到違禁品', 'digest');
        return null;
      }
    }
    if (type === 'discover') {
      const cands = Object.values(D.discoveries).filter(d => d.zone === zone && d.mode === 'random' && !s.discoveries.includes(d.name));
      if (cands.length) { const d = r.pick(cands); s.discoveries.push(d.name); vlog(s, `發現了「${d.name}」：${d.desc}（${d.big ? '大發現，可到王宮報告' : '可到學會或書庫報告'}）`, 'narrate'); return null; }
      const k = r.weighted({ wreck: 35, drift: 25, island: 20, whale: 20 });
      if (k === 'wreck' || k === 'drift') {
        if (r.chance(0.5)) {
          const pool = Object.values(D.treasures).filter(t => t.source.type === 'random' && !hasItem(s, t.name));
          if (pool.length && s.items.length < D.rules.inventoryMax) { const t = r.pick(pool); s.items.push({ name: t.name, cat: t.cat }); vlog(s, `${k === 'wreck' ? '沉船殘骸' : '漂流物'}裡找到寶物「${t.name}」`, 'narrate'); return null; }
        }
        const g = r.int(500, 2000); s.gold += g; vlog(s, `${k === 'wreck' ? '沉船殘骸' : '漂流物'}裡找到 ${N(g)} 金`, 'digest');
      } else if (k === 'island') { const g = Math.floor(s.supply * 0.2); s.supply = Math.min(G.fleetSupplyCap(D, s), s.supply + g); vlog(s, `在無人島補充淡水與獵物，補給 +${N(g)}`); }
      else { vlog(s, '看見鯨群與海鳥，附近有陸地，省下 1 天'); s.voyage.saved = (s.voyage.saved || 0) + 1; }
      return null;
    }
    if (type === 'legend') {
      const k = r.weighted({ ghost: 25, monster: 20, mermaid: 20, mirage: 15, elmo: 20 });
      const name = { ghost: '幽靈船', monster: '海怪的影子', mermaid: '美人魚的歌聲', mirage: '海市蜃樓', elmo: '聖艾爾摩之火' }[k];
      if (k === 'elmo') { s.morale = Math.min(100, s.morale + 10); vlog(s, `桅杆頂端亮起${name}，士氣 +10`, 'narrate'); }
      else if (r.chance(0.5)) { s.morale = Math.max(0, s.morale - 10); vlog(s, `遇見${name}，船員人心惶惶，士氣 −10`, 'narrate'); }
      else { const d = dmgAll(0.05, 0.05); vlog(s, `遇見${name}，慌亂中船體受損，耐久合計 −${d}`, 'narrate'); }
      return null;
    }
    return null;
  }
  const hasContraband = s => s.fleet.some(sh => Object.values(sh.cargo).some(c => c.contra));
  function pickEnemy(D, r, zone) {
    const dz = D.zones[zone].danger;
    const pool = { safe: { 小股海盜: 45, 商船: 45, 商會護衛船隊: 10 }, normal: { 小股海盜: 30, 商船: 20, 商會護衛船隊: 10, 海盜團: 22, 勢力分艦隊: 18 }, danger: { 小股海盜: 12, 商船: 12, 商會護衛船隊: 8, 海盜團: 28, 勢力分艦隊: 20, 海盜提督: 15, 總帥艦隊: 5 } }[dz] || { 小股海盜: 1 };
    return r.weighted(pool);
  }

  // ---------- 抉擇 ----------
  function choose(D, s, key) {
    const v = s.voyage; if (!v || !v.pending) return no('沒有要處理的狀況');
    const p = v.pending, r = B.rng(s.rng);
    try {
      let msg = '';
      if (p.kind === 'lowsupply') {
        if (key === 'divert') { v.pending = null; return divertNearest(D, s); }
        msg = '照原定航線繼續。'; v.pending = null; v.ignoreLow = true;
      } else if (p.kind === 'stowaway') {
        if (key === 'keep') { const sh = s.fleet.find(x => x.sailors < F.stats(D, x).crewMax); if (sh) sh.sailors++; msg = '偷渡者留下來當水手。'; G.log(s, '收留了一名偷渡者。', 'narrate'); }
        else { msg = '決定在下一個港口放他走。'; G.log(s, '發現偷渡者，決定在下一港放他走。', 'digest'); }
        v.pending = null;
      } else if (p.kind === 'mutiny') {
        if (key === 'suppress') {
          const g = G.roleGrade(D, s, '衝鋒隊長') || G.roleGrade(D, s, '副官');
          const rate = g ? D.rules.strategist[g] : 0.2;
          if (r.chance(rate)) msg = '叛亂被鎮壓下來。';
          else { let lost = 0; for (const sh of s.fleet) { const n = Math.ceil(sh.sailors * r.range(0.1, 0.2)); sh.sailors -= n; lost += n; } msg = `鎮壓失敗，水手 −${lost}。`; }
        } else if (key === 'pay') {
          const fl = F.fleetTotals(D, s.fleet); const cost = fl.sailors * r.int(4, 7);
          if (cost > s.gold) return no(`賞金要 ${N(cost)}，錢不夠`);
          s.gold -= cost; msg = `發了 ${N(cost)} 金賞金，船員暫時安靜下來。`;
        } else if (key === 'compromise') { s.morale = D.rules.morale.afterMutiny; v.pending = null; G.log(s, '叛亂：答應船員回最近的港口。', 'narrate'); return divertNearest(D, s, '答應船員回港。'); }
        s.morale = D.rules.morale.afterMutiny; v.pending = null; G.log(s, `叛亂：${msg}`, 'narrate');
      } else if (p.kind === 'enemy') {
        const e = p.enemy;
        if (key === 'flee') {
          // 接觸前撤退：照 R09，以遠距計算
          const mine = Math.min(...s.fleet.map(sh => D.ships[sh.type].speed)), theirs = Math.min(...e.ships.map(sh => D.ships[sh.type].speed));
          let rate = D.rules.battle.retreatBase + (mine - theirs) + D.rules.battle.retreatRange.far;
          if (hasToken(s, '滿者伯夷之舵')) rate += 0.2;
          rate = B.clamp(rate, ...D.rules.battle.retreatClamp);
          if (r.chance(rate)) { v.pending = null; G.log(s, `遭遇${e.label}，撤退成功。`, 'digest'); return ok(`成功甩開${e.label}（成功率 ${Math.round(rate * 100)}%）。`); }
          s.rng = r.state;
          v.pending = { kind: 'battle', stop: true, text: `沒甩開${e.label}，海戰中。`, choices: [] };
          BT.start(D, s, { zone: s.loc.zone, enemy: e, range: 'far' });
          return ok(`沒能甩開${e.label}（成功率 ${Math.round(rate * 100)}%），進入海戰！`, { battle: true });
        }
        const range = key === 'fight-mid' ? 'mid' : 'far';
        v.pending = { kind: 'battle', stop: true, text: `與${e.label}海戰中。`, choices: [] };
        s.rng = r.state;
        BT.start(D, s, { zone: s.loc.zone, enemy: e, range, ambush: key === 'fight' && p.ambush });
        return ok(`與${e.label}開戰！`, { battle: true });
      } else if (p.kind === 'battle') {
        return no('海戰還沒結束');
      } else return no('未知的狀況');
      return ok(msg);
    } finally { s.rng = r.state; }
  }

  // 改航向：最近的港口（不含沒發現、禁止入港的）
  function nearestPort(D, s) {
    let best = null;
    for (const p of Object.values(D.ports)) {
      if (p.needDiscover && !s.discoveries.includes(p.name)) continue;
      if (G.attitudeFor(D, s, p.name) === '禁止') continue;
      const r = p.zone === s.loc.zone ? { days: 1 } : V.planRoute(D, s.fleet, s.loc.zone, p.zone, season(s), sailCtx(D, s));
      if (r && (!best || r.days < best.days)) best = { port: p.name, days: r.days };
    }
    return best;
  }
  function divertNearest(D, s, pre) {
    const n = nearestPort(D, s); if (!n) return no('附近沒有可以靠的港口');
    return redirect(D, s, { port: n.port }, (pre || '') + `改去最近的${n.port}（約 ${n.days} 天）。`);
  }
  function redirect(D, s, dest, msg) {
    const v = s.voyage; const keep = v ? v.log : [];
    const started = v ? v.started : B.fmt(s.date); const days = v ? v.days : 0;
    s.voyage = null; s.loc = { port: null, zone: s.loc.zone, docked: false };
    const p = plan(D, s, dest); if (!p.ok) return p;
    s.voyage = { dest, from: s.loc.zone, legs: p.route.legs.map(l => ({ from: l.from, to: l.to, base: l.edge.days, wind: l.edge.wind })), idx: 0, sameZone: !!p.route.sameZone, sameZoneBase: p.route.baseDays || 1, started, days, pending: null, log: keep, estDays: p.days };
    G.log(s, `改航向：前往${dest.port || dest.zone}。`, 'digest');
    return ok(msg || `改去${dest.port || dest.zone}，預估 ${p.days} 天。`);
  }
  // 在海上（停在某海域、或航行中停下時）重新指定目的地
  function setCourse(D, s, dest) {
    if (s.loc.docked) return depart(D, s, dest);
    if (s.voyage && s.voyage.pending) return no('先處理眼前的狀況');
    return redirect(D, s, dest);
  }

  // ---------- 探索（R16）：停在海域時，花 1 天 ----------
  function explore(D, s) {
    if (s.loc.docked) return no('要在海上才能探索');
    if (s.voyage) return no('航行途中不能探索：先把目的地設成這片海域，抵達後再探索');
    const zone = s.loc.zone; const found = [];
    const r = B.rng(s.rng);
    s.voyage = { dest: { zone }, legs: [], idx: 0, days: 0, log: [], pending: null, temp: true };
    const st = sailDays(D, s, 1, r);
    if (s.voyage && s.voyage.temp) s.voyage = null;
    s.rng = r.state;
    if (st) return st;
    for (const p of Object.values(D.ports)) if (p.zone === zone && p.needDiscover && !s.discoveries.includes(p.name)) { s.discoveries.push(p.name); found.push(`港口「${p.name}」`); }
    for (const d of Object.values(D.discoveries)) if (d.zone === zone && d.mode === 'clue' && s.cluesHeld.includes(d.name) && !s.discoveries.includes(d.name)) { s.discoveries.push(d.name); found.push(`「${d.name}」`); }
    if (found.length) { G.log(s, `在${zone}探索，發現${found.join('、')}。`, 'narrate'); return ok(`發現${found.join('、')}！`); }
    G.log(s, `在${zone}探索了一天，沒有收穫。`, 'digest');
    return ok('探索了一天，沒有收穫。');
  }

  const api = { plan, depart, pray, advance, choose, setCourse, explore, nearestPort, supplyDays, remainingDays, immune };
  if (isNode) module.exports = api; else root.UW.sail = api;
})(typeof window !== 'undefined' ? window : globalThis);
