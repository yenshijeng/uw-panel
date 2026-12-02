#!/usr/bin/env node
// 投資回本模擬：node tools/sim/month_sim.js > reports/month_sim.md
'use strict';
const D = require('../../src/data_node.js');
const R = D.rules; const N = n => Math.round(n).toLocaleString('en-US');
const ports = Object.values(D.ports).filter(p => p.level >= 2 && p.dev != null && p.lord && p.lord.task);
let md = `# 投資與分紅模擬（M5）\n\n假設：從 0% 投資到 100%（中間完成 90% 任務）；分紅＝每月的發展度（R11）；投資每 20 金發展度 +1。任務成本只算納貢的金額（運貨、獻寶要另外買貨，討伐、護送不花錢）。\n\n`;
md += `| 規模 | 港數 | 投資到 100% | 投資後發展度 | 每月分紅 | 回本（月） | 50–99% 時每月反擊損失 |\n|---|---|---|---|---|---|---|\n`;
const byLv = {};
for (const p of ports) (byLv[p.level] = byLv[p.level] || []).push(p);
for (const lv of Object.keys(byLv).sort()) {
  const ps = byLv[lv]; const per = R.investPer1pct[lv];
  const cost = per * 100; const devGain = cost / R.investStatPer;
  const avgDev = ps.reduce((a, p) => a + p.dev, 0) / ps.length;
  const tribute = ps.filter(p => p.lord.task.type === 'tribute').map(p => p.lord.task.gold);
  const tr = tribute.length ? tribute.reduce((a, b) => a + b, 0) / tribute.length : 0;
  const div = avgDev + devGain;
  md += `| ${lv} 級 | ${ps.length} | ${N(cost)}${tr ? `＋納貢約 ${N(tr)}` : ''} | ${N(div)} | ${N(div)} | ${((cost + tr) / div).toFixed(1)} | 約 ${N(per * 4)}（每月 −3–5%） |\n`;
}
md += `\n對照 M2 貿易模擬（方案②）：卡拉克×1 每月約 2.25 萬、大型＋卡拉克×2 約 6.7 萬。\n`;
process.stdout.write(md);
