#!/usr/bin/env node
// 航程模擬：同一航線跑 N 次，看天數、停下次數、損耗。node tools/sim/voyage_sim.js > reports/voyage_sim.md
'use strict';
const D = require('../../src/data_node.js');
const G = require('../../src/game.js');
const SL = require('../../src/sail.js');
const F = require('../../src/core/fleet.js');
const BT = require('../../src/battle.js');
const N = 200;
// 長程（好望角、卡利卡特）補給撐不到，會中途改港——實際玩法要一站一站跳
const ROUTES = [['里斯本', '倫敦'], ['里斯本', '威尼斯'], ['瓦倫西亞', '馬賽'], ['里斯本', '聖喬治'], ['里斯本', '好望角'], ['好望角', '基爾瓦'], ['里斯本', '卡利卡特'], ['卡利卡特', '麻六甲'], ['麻六甲', '泉州'], ['泉州', '堺港'], ['里斯本', '聖多明哥']];
const mean = a => a.reduce((x, y) => x + y, 0) / a.length;
const pct = (a, p) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(s.length * p))]; };
function run(from, to, month, seed, withNav) {
  const s = G.newGame(D, { name: 'sim', port: from, identity: '商人', seed });
  s.gold = 1e7; s.date.m = month;
  if (D.ports[from].shipyard && G.shipyardList(D, s).length) {
    const t = G.shipyardList(D, s).filter(x => x.size === 'M')[0]; if (t) G.buyShip(D, s, t.name);
  }
  for (const sh of s.fleet) sh.sailors = Math.min(F.stats(D, sh).crewMax, Math.ceil(D.ships[sh.type].crewMin * 1.5));
  s.supply = G.fleetSupplyCap(D, s);
  if (withNav) { s.companions.push({ name: 'nav', roles: { 航海長: 'B' } }); s.roles['航海長'] = 'nav'; }
  const hp0 = s.fleet.reduce((a, x) => a + x.hp, 0), crew0 = F.fleetTotals(D, s.fleet).sailors;
  const est = SL.plan(D, s, { port: to }).days;
  if (!SL.depart(D, s, { port: to }).ok) return null;
  let stops = 0, battles = 0, diverted = 0, guard = 0, r; const d0 = { ...s.date };
  while (guard++ < 300) {
    r = SL.advance(D, s);
    if (r.stop === 'lowsupply') { stops++; diverted++; SL.choose(D, s, 'divert'); continue; }
    if (r.stop === 'choice' && s.voyage.pending.kind === 'enemy') { stops++; SL.choose(D, s, 'flee'); if (s.battle) { battles++; BT.autoRun(D, s); if (s.over) { r = { stop: 'over' }; break; } BT.close(D, s); } continue; }
    if (r.stop === 'choice') { stops++; SL.choose(D, s, s.voyage.pending.choices[0][0]); continue; }
    break;
  }
  const hp1 = s.fleet.reduce((a, x) => a + x.hp, 0);
  return { est, battles, diverted, over: r.stop === 'over', arrivedAt: s.loc.port, days: r.stop === 'arrive' && s.loc.port === to ? daysBetween(d0, s.date) : null, stop: r.stop, stops, hpLoss: (hp0 - hp1) / hp0, crewLoss: (crew0 - F.fleetTotals(D, s.fleet).sailors) / crew0, narr: s.recent.filter(e => e.level === 'narrate').length, plan: null };
}
function daysBetween(a, b) { return Math.round((Date.UTC(b.y, b.m - 1, b.d) - Date.UTC(a.y, a.m - 1, a.d)) / 864e5); }
function countDays(s) { const m = s.log.map(e => e.text.match(/經過 (\d+) 天/)).find(Boolean); return m ? +m[1] : null; }
let md = `# 航程模擬（M3）\n\n每條航線 ${N} 次；艦隊＝開局小型船＋一艘中型船、水手補滿、補給補滿；水手＝各船操船下限 ×1.5；中型船用預設艙格（含 1 格糧水庫）；補給不足時改去最近的港口；遇敵一律先撤退，沒甩開就自動戰鬥；其他抉擇選第一個選項。\n\n`;
for (const withNav of [false, true]) {
  md += `## ${withNav ? '有 B 級航海長' : '沒有航海長'}\n\n| 航線 | 出發月 | 預估 | 實際天數 平均（P10–P90） | 停下次數 | 耐久損失 | 水手損失 | 要演出的事件 | 中途改港 | 被迫海戰 | 遊戲結束 |\n|---|---|---|---|---|---|---|---|---|---|---|\n`;
  for (const [a, b] of ROUTES) for (const month of [1, 7]) {
    const res = []; let plan = null;
    for (let i = 0; i < N; i++) {
      const x = run(a, b, month, 1000 + i, withNav); if (!x) continue;
      if (!plan) plan = x.est;
      res.push(x);
    }
    const ok = res.filter(x => x.days != null);
    const d = ok.length ? ok.map(x => x.days) : [0];
    md += `| ${a}→${b} | ${month} | ${plan} | ${mean(d).toFixed(1)}（${pct(d, .1)}–${pct(d, .9)}） | ${mean(res.map(x => x.stops)).toFixed(2)} | ${(mean(res.map(x => x.hpLoss)) * 100).toFixed(1)}% | ${(mean(res.map(x => x.crewLoss)) * 100).toFixed(1)}% | ${mean(res.map(x => x.narr)).toFixed(1)} | ${(mean(res.map(x => x.diverted ? 1 : 0)) * 100).toFixed(0)}% | ${mean(res.map(x => x.battles)).toFixed(2)} | ${(mean(res.map(x => x.over ? 1 : 0)) * 100).toFixed(1)}% |\n`;
  }
  md += '\n';
}
process.stdout.write(md);
