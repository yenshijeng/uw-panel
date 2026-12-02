// M4 端到端：遇敵 → 海戰 → 戰利品 → 回到航行
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..', '..');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8' };
const srv = http.createServer((q, r) => { const u = decodeURIComponent(q.url.split('?')[0]); const p = path.join(root, u === '/' ? 'index.html' : u); fs.readFile(p, (e, b) => { if (e) { r.writeHead(404); r.end(); return; } r.writeHead(200, { 'content-type': MIME[path.extname(p)] || 'application/octet-stream' }); r.end(b); }); });
const fails = []; const ok = (c, m) => { console.log((c ? '✓ ' : '✗ ') + m); if (!c) fails.push(m); };
(async () => {
  await new Promise(r => srv.listen(8768, r));
  const b = await chromium.launch();
  const page = await b.newPage({ viewport: { width: 390, height: 844 } });
  await page.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
  const errs = []; page.on('pageerror', e => errs.push(e.message));
  await page.goto('http://localhost:8768/'); await page.waitForSelector('#ng-name');
  await page.fill('#ng-name', '測試'); await page.click('[data-a=newgame]'); await page.waitForSelector('.loc');
  const S = () => page.evaluate(() => JSON.parse(JSON.stringify(window.__uw.S)));
  // 準備：強一點的艦隊，出港
  await page.evaluate(() => { const u = window.__uw; u.S.gold = 1e6; u.G.buyShip(u.D, u.S, '大型卡拉克帆船'); u.G.buyShip(u.D, u.S, '卡拉克帆船');
    for (const sh of u.S.fleet) sh.sailors = UW.core.fleet.stats(u.D, sh).crewMax; u.S.supply = u.G.fleetSupplyCap(u.D, u.S); u.SL = UW.sail; });
  await page.click('[data-a=tab][data-v=map]'); await page.click('[data-a=region][data-v=地中海]'); await page.click('circle[data-v=西地中海]');
  await page.click('[data-a=go][data-v=馬賽]');
  // 強制遇到小股海盜
  await page.evaluate(() => { const u = window.__uw; const e = UW.battle.makeEnemy(u.D, u.S, UW.core.base.rng(5), { zone: u.S.loc.zone, template: '小股海盜' });
    u.S.voyage.pending = { kind: 'enemy', stop: true, enemy: e, ambush: false, text: '遭遇小股海盜！', choices: [['fight', '迎戰'], ['flee', '嘗試撤退']] }; });
  await page.click('[data-a=tab][data-v=map]'); await page.click('[data-a=tab][data-v=port]');
  await page.screenshot({ path: 'reports/m4_encounter.png', fullPage: true });
  await page.click('[data-a=choose][data-v=fight]');
  let s = await S(); ok(!!s.battle, '進入海戰');
  await page.click('[data-a=bt-target][data-v="0"]');
  await page.click('[data-a=bt-move][data-v=closer]');
  await page.click('[data-a=bt-act][data-v=cannon]');
  s = await S(); ok(s.battle && s.battle.round >= 1, '手動打一回合');
  await page.screenshot({ path: 'reports/m4_battle.png', fullPage: true });
  for (let i = 0; i < 40; i++) { s = await S(); if (!s.battle || s.battle.over) break; if (s.battle.duelOffer) { await page.click('[data-a=bt-act][data-v=refuseDuel]'); continue; } await page.click('[data-a=bt-auto1]'); }
  s = await S(); ok(s.battle && s.battle.over, `海戰結束（${s.battle && s.battle.over && s.battle.over.result}）`);
  await page.screenshot({ path: 'reports/m4_result.png', fullPage: true });
  if (s.battle.over.result === 'win') {
    const n = s.fleet.length;
    const cap = await page.$('[data-a=bt-cap]'); if (cap) { await cap.click(); s = await S(); ok(s.fleet.length === n + 1 || (s.towing || []).length === 1, '俘虜一艘'); }
  }
  await page.click('[data-a=bt-close]'); s = await S(); ok(!s.battle && s.voyage && !s.voyage.pending, '回到航行');
  for (let i = 0; i < 20; i++) { s = await S(); if (s.loc.docked) break; if (s.voyage && s.voyage.pending) { if (s.battle) { await page.click('[data-a=bt-auto]'); await page.click('[data-a=bt-close]'); continue; } await page.click('[data-a=choose]'); continue; } await page.click('[data-a=advance]'); }
  s = await S(); ok(s.loc.docked, `抵達${s.loc.port}`);
  const w = await page.evaluate(() => document.documentElement.scrollWidth); ok(w <= 390, `沒有橫向捲動（${w}）`);
  ok(errs.length === 0, '沒有 JS 錯誤' + (errs.length ? '：' + errs.join(' / ') : ''));
  await b.close(); srv.close();
  console.log(fails.length ? `\n失敗 ${fails.length}` : '\n全部通過'); process.exit(fails.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
