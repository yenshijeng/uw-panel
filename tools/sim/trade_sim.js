#!/usr/bin/env node
// 貿易利潤模擬：用「期望值」（區間中點）估每條港到港單程的利潤，看經濟節奏。
// 用法：node tools/sim/trade_sim.js > reports/trade_sim.md
'use strict';
const D = require('../../src/data_node.js');
const E = require('../../src/core/econ.js');
const F = require('../../src/core/fleet.js');
const V = require('../../src/core/voyage.js');

// 方案比較：SCENARIO=路徑（JSON，覆蓋 rules 的部分欄位）
if (process.env.SCENARIO) Object.assign(D.rules, JSON.parse(require('fs').readFileSync(process.env.SCENARIO, 'utf8')));
const R = D.rules;
const mid = ([a, b]) => (a + b) / 2;
const hasExchange = p => (p.facilities || []).includes('交易所');
const P = Object.values(D.ports).filter(hasExchange);

const FLEETS = {
  '卡拉維爾×1': ['卡拉維爾帆船'],
  '卡拉克×1': ['卡拉克帆船'],
  '大型卡拉克＋卡拉克×2': ['大型卡拉克帆船', '卡拉克帆船', '卡拉克帆船'],
};
function mkFleet(types) { return types.map(t => { const s = F.newShip(D, t); s.sailors = Math.ceil(D.ships[t].crewMin * 1.2); return s; }); }

// 期望賣價
function expSell(port, good) {
  const g = D.goods[good]; const lvl = port.demand[g.cat] || 'normal';
  if (lvl === 'refuse') return port.size === 'capital' ? g.base * R.buyRatio[D.categories[g.cat].group].region[0] * 0.5 : null;
  return g.base * mid(R.demand[lvl]);
}
function expBuy(spec) {
  const g = D.goods[spec.good]; const grp = R.buyRatio[D.categories[g.cat].group];
  return g.base * mid(spec.city ? grp.city : grp.region);
}

// 四季平均天數（快取）
const dayCache = new Map();
function avgDays(fleet, key, a, b) {
  const k = key + '|' + a + '|' + b; if (dayCache.has(k)) return dayCache.get(k);
  let s = 0, n = 0;
  for (let se = 0; se < 4; se++) { const r = V.portRoute(D, fleet, a, b, se, { navigator: 'C' }); if (r) { s += r.days; n++; } }
  const v = n ? s / n : null; dayCache.set(k, v); return v;
}

function bestRoutes(fleetName, maxDays) {
  const fleet = mkFleet(FLEETS[fleetName]);
  const tot = F.fleetTotals(D, fleet);
  const out = [];
  for (const a of P) {
    for (const spec of a.specialties) {
      const g = D.goods[spec.good]; if (g.unlock) continue;
      const cap = E.supplyCap(D, a, spec);
      const qty = Math.min(Math.floor(cap * (R.supplyScale || 1)), Math.floor(tot.cargoCap / g.vol));
      const buy = expBuy(spec);
      for (const b of P) {
        if (b === a) continue;
        const sell = expSell(b, spec.good); if (sell == null) continue;
        const days = avgDays(fleet, fleetName, a.name, b.name); if (days == null || days > maxDays) continue;
        if (g.spoil && days > g.spoil) continue;
        const capB = E.supplyCap(D, b, b.specialties.find(s => s.good === spec.good));
        const full = Math.min(qty, Math.floor(capB * (R.supplyScale || 1))), over = qty - full;
        const revenue = full * sell + over * sell * (R.bulkSellRate[b.size] ?? 0.6);
        const supply = tot.sailors * days;
        const profit = revenue - qty * buy - supply;
        out.push({ from: a.name, to: b.name, region: a.region, good: spec.good, qty, days: Math.round(days * 10) / 10,
          profit: Math.round(profit), perDay: Math.round(profit / (days + 1)), hidden: a.needDiscover || b.needDiscover });
      }
    }
  }
  return out.sort((x, y) => y.perDay - x.perDay);
}

const median = a => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : 0; };
const fmt = n => n.toLocaleString('en-US');

let md = `# 貿易利潤模擬（M1）\n\n產生：${new Date().toISOString().slice(0, 10)}；資料：data/*.json；期望值＝價格區間中點；天數＝四季平均、有 C 級航海長，同海域按港口距離；水手＝操船下限 ×1.2；扣補給費，不扣薪水。利潤/日＝單程利潤 ÷（天數＋1 天停泊）。\n\n`;
for (const [fn, types] of Object.entries(FLEETS)) {
  const fleet = mkFleet(types); const tot = F.fleetTotals(D, fleet);
  const price = types.reduce((a, t) => a + D.ships[t].price, 0);
  const all = bestRoutes(fn, 40).filter(r => !r.hidden);
  md += `## ${fn}（載量 ${tot.cargoCap}、水手 ${tot.sailors}、船價 ${fmt(price)}）\n\n`;
  // 每個港口出發的最佳路線
  const bestByPort = {};
  for (const r of all) if (!bestByPort[r.from]) bestByPort[r.from] = r;
  const per = Object.values(bestByPort).map(r => r.perDay);
  md += `- 可交易港口 ${Object.keys(bestByPort).length} 個；各港最佳單程的利潤/日：中位數 **${fmt(median(per))}**、最高 ${fmt(Math.max(...per))}、最低 ${fmt(Math.min(...per))}\n`;
  md += `- 用中位數換算：每月約 **${fmt(median(per) * 30)}** 金；船價回本約 ${Math.round(price / median(per))} 天\n\n`;
  md += `| 出發 | 抵達 | 商品 | 數量 | 天數 | 單程利潤 | 利潤/日 |\n|---|---|---|---|---|---|---|\n`;
  for (const r of all.slice(0, 12)) md += `| ${r.from} | ${r.to} | ${r.good} | ${r.qty} | ${r.days} | ${fmt(r.profit)} | ${fmt(r.perDay)} |\n`;
  md += `\n各海域最佳：\n\n| 海域 | 出發 | 抵達 | 商品 | 天數 | 利潤/日 |\n|---|---|---|---|---|---|\n`;
  const seen = new Set();
  for (const r of all) if (!seen.has(r.region)) { seen.add(r.region); md += `| ${r.region} | ${r.from} | ${r.to} | ${r.good} | ${r.days} | ${fmt(r.perDay)} |\n`; }
  md += '\n';
}

// 開銷參考
md += `## 開銷參考\n\n- 夥伴月薪：C ${R.pay.C}／B ${R.pay.B}／A ${R.pay.A}／S ${R.pay.S}\n- 投資每 1%：小港 100–200、中港 400–700、大港 1,000–1,500、首都 2,500（90% 需 9 萬～22.5 萬）\n`;
const trib = Object.values(D.ports).filter(p => p.lord && p.lord.task && p.lord.task.type === 'tribute').map(p => p.lord.task.gold);
md += `- 納貢任務金額：${fmt(Math.min(...trib))}～${fmt(Math.max(...trib))}（${trib.length} 港）\n`;
if (process.env.SUMMARY) {
  const rows = [];
  for (const [fn, types] of Object.entries(FLEETS)) {
    const price = types.reduce((a, t) => a + D.ships[t].price, 0);
    const all = bestRoutes(fn, 40).filter(r => !r.hidden); const b = {};
    for (const r of all) if (!b[r.from]) b[r.from] = r;
    const per = Object.values(b).map(r => r.perDay); const m = median(per);
    const top = all[0];
    rows.push({ fleet: fn, median: m, month: m * 30, payback: Math.round(price / m), top: top.perDay, topRoute: `${top.from}→${top.to} ${top.good}` });
  }
  console.log(JSON.stringify(rows));
} else process.stdout.write(md);
