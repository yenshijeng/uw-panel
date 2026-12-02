#!/usr/bin/env node
// 海戰平衡模擬：node tools/sim/battle_sim.js > reports/battle_sim.md
'use strict';
const D = require('../../src/data_node.js');
const G = require('../../src/game.js');
const BT = require('../../src/battle.js');
const B = require('../../src/core/base.js');
const F = require('../../src/core/fleet.js');
const N = +process.env.N || 300;
const STAGES = {
  早期: { ships: ['卡拉維爾帆船'], crew: 1.0, roles: {} },
  前期: { ships: ['卡拉維爾帆船', '卡拉克帆船'], crew: 1.0, roles: { 砲術長: 'C' } },
  中期: { ships: ['卡拉克帆船', '卡拉克帆船', '大型卡拉克帆船'], crew: 1.0, roles: { 砲術長: 'B', 衝鋒隊長: 'B' } },
  中期武裝: { ships: ['卡拉克帆船', '卡拉克帆船', '大型卡拉克帆船'], crew: 1.0, roles: { 砲術長: 'B', 衝鋒隊長: 'B' }, slots: { M: ['gun', 'gun', 'supply'], L: ['gun', 'gun', 'supply', 'crew'] } },
  後期: { ships: ['大型卡拉克帆船', '大型卡拉克帆船', '大型卡拉克帆船', '卡拉克帆船', '卡拉克帆船'], crew: 1.0, roles: { 砲術長: 'A', 衝鋒隊長: 'A', 船醫: 'B', 僚艦艦長: 'B' } },
};
const ENEMIES = [['小股海盜', '伊比利外海'], ['商船', '伊比利外海'], ['商會護衛船隊', '伊比利外海'], ['海盜團', '伊比利外海'], ['勢力分艦隊', '北海南部'], ['海盜提督', '伊比利外海'], ['總帥艦隊', '北海南部'], ['海軍追捕艦隊', '伊比利外海']];
function mk(stage, seed) {
  const st = STAGES[stage];
  const s = G.newGame(D, { name: 'sim', port: '里斯本', identity: '商人', seed });
  s.fleet = st.ships.map((t, i) => { const sh = F.newShip(D, t, `${t}${i}`); if (st.slots && st.slots[D.ships[t].size]) sh.slots = st.slots[D.ships[t].size].slice(); sh.sailors = st.crew === 1.0 ? F.stats(D, sh).crewMax : Math.ceil(D.ships[t].crewMin * st.crew); if (!i) sh.flag = true; return sh; });
  for (const [r, g] of Object.entries(st.roles)) { const n = 'c_' + r; s.companions.push({ name: n, roles: { [r]: g } }); s.roles[r] = n; }
  s.infamy = 35;
  return s;
}
const pct = x => (x * 100).toFixed(0) + '%';
let md = `# 海戰平衡模擬（M4）\n\n每格 ${N} 場自動戰鬥，遠距開打；玩家用 battle.autoAct 的簡單判斷（優勢接舷、火力優勢保持距離、劣勢撤退）。\n\n`;
md += '玩家艦隊：\n' + Object.entries(STAGES).map(([k, v]) => `- ${k}：${v.ships.join('＋')}${v.slots ? '（中型 砲2糧1、大型 砲2糧1兵1）' : ''}；水手${v.crew === 1 ? '補滿' : '＝操船下限 ×1.5'}；${Object.entries(v.roles).map(([r, g]) => r + g).join('、') || '沒有夥伴'}`).join('\n') + '\n\n';
for (const stage of Object.keys(STAGES)) {
  const s0 = mk(stage, 1); const t0 = F.fleetTotals(D, s0.fleet);
  md += `## ${stage}（火力 ${t0.firepower}、水手 ${t0.sailors}、白刃戰力 ${Math.round(BT.meleePower(D, s0, 'me'))}）\n\n| 對手 | 勝 | 打跑 | 撤退 | 敗 | 回合 | 耐久損失 | 水手損失 |\n|---|---|---|---|---|---|---|---|\n`;
  for (const [tpl, zone] of ENEMIES) {
    const c = { win: 0, fled: 0, retreat: 0, lose: 0, draw: 0 }; let rounds = 0, hpL = 0, crL = 0;
    for (let i = 0; i < N; i++) {
      const s = mk(stage, 1000 + i); const r = B.rng(7000 + i);
      const e = BT.makeEnemy(D, s, r, { zone, template: tpl, faction: tpl === '總帥艦隊' ? '范德梅爾商行' : undefined });
      const hp0 = s.fleet.reduce((a, x) => a + D.ships[x.type].hp, 0), cr0 = F.fleetTotals(D, s.fleet).sailors;
      BT.start(D, s, { zone, enemy: e, range: 'far' }); BT.autoRun(D, s, 60);
      const res = s.battle.over ? s.battle.over.result : 'draw'; c[res]++;
      rounds += s.battle.round;
      hpL += 1 - s.fleet.reduce((a, x) => a + x.hp, 0) / hp0; crL += 1 - F.fleetTotals(D, s.fleet).sailors / cr0;
    }
    md += `| ${tpl} | ${pct(c.win / N)} | ${pct(c.fled / N)} | ${pct(c.retreat / N)} | ${pct(c.lose / N)} | ${(rounds / N).toFixed(1)} | ${pct(hpL / N)} | ${pct(crL / N)} |\n`;
  }
  md += '\n';
}
md += '敵艦隊範例：\n' + ENEMIES.map(([t, z]) => { const s = mk('中期', 1); const e = BT.makeEnemy(D, s, B.rng(3), { zone: z, template: t, faction: t === '總帥艦隊' ? '范德梅爾商行' : undefined }); return `- ${t}：${BT.enemySummary(D, e)}；火力 ${BT.totalFire(D, e.ships)}、水手 ${e.ships.reduce((a, x) => a + x.sailors, 0)}`; }).join('\n') + '\n';
process.stdout.write(md);
