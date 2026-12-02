// M2 端到端：node tests/e2e/m2.e2e.js（會自己開本機伺服器）
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..', '..');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8' };
const srv = http.createServer((q, r) => {
  const p = path.join(root, decodeURIComponent(q.url.split('?')[0]) === '/' ? 'index.html' : decodeURIComponent(q.url.split('?')[0]));
  fs.readFile(p, (e, b) => { if (e) { r.writeHead(404); r.end(); return; } r.writeHead(200, { 'content-type': MIME[path.extname(p)] || 'application/octet-stream' }); r.end(b); });
});
const fails = []; const ok = (c, m) => { console.log((c ? '✓ ' : '✗ ') + m); if (!c) fails.push(m); };
(async () => {
  await new Promise(r => srv.listen(8765, r));
  const b = await chromium.launch();
  const page = await b.newPage({ viewport: { width: 390, height: 844 } });
  const errs = []; page.on('pageerror', e => errs.push(e.message)); page.on('console', m => { if (m.type() === 'error' && !/ERR_TUNNEL|ERR_FAILED|fonts\.g/.test(m.text())) errs.push(m.text()); });
  await page.route(/fonts.(googleapis|gstatic).com/, r => r.abort());
  await page.goto('http://localhost:8765/');
  await page.waitForSelector('#ng-name');
  await page.screenshot({ path: 'reports/m2_start.png' });
  await page.fill('#ng-name', '阿爾瓦羅'); await page.selectOption('#ng-id', '商人');
  await page.click('[data-a=newgame]');
  await page.waitForSelector('.loc');
  ok((await page.textContent('.loc')).includes('里斯本'), '開局在里斯本');
  const S = () => page.evaluate(() => JSON.parse(JSON.stringify(window.__uw.S)));
  let s = await S();
  ok(s.loans.length === 1 && s.ports['里斯本'].share === 5, '商人開局：債務與 5% 佔有率');
  // 交易所
  await page.click('[data-a=fac][data-v=交易所]');
  const g = await page.getAttribute('[data-a=buy]', 'data-v');
  await page.fill(`#b-${g}`, '10'); await page.click(`[data-a=buy][data-v="${g}"]`);
  s = await S(); ok(s.fleet[0].cargo[g] && s.fleet[0].cargo[g].qty === 10, `買進${g} 10`);
  await page.screenshot({ path: 'reports/m2_market.png', fullPage: true });
  // 復原
  await page.click('[data-a=undo]'); s = await S(); ok(!s.fleet[0].cargo[g], '復原後貨物消失');
  await page.click(`[data-a=buymax][data-v="${g}"]`); s = await S(); ok(s.fleet[0].cargo[g].qty > 10, '最多買進');
  // 到塞維亞賣（M3 前用程式移動）
  await page.evaluate(() => { const u = window.__uw; u.G.enterPort(u.D, u.S, '塞維亞'); });
  await page.click('[data-a=tab][data-v=fleet]'); await page.click('[data-a=tab][data-v=port]');
  await page.click('[data-a=fac][data-v=交易所]');
  const sellBtn = await page.$(`[data-a=sell][data-v="${g}"]`);
  if (sellBtn) { const gold0 = (await S()).gold; await sellBtn.click(); ok((await S()).gold > gold0, '在塞維亞賣出'); } else ok(true, '塞維亞拒收（同類特產），略過');
  // 造船廠＋酒館
  await page.evaluate(() => { const u = window.__uw; u.S.gold = 200000; u.G.enterPort(u.D, u.S, '里斯本'); });
  await page.click('[data-a=tab][data-v=fleet]'); await page.click('[data-a=tab][data-v=port]');
  await page.click('[data-a=fac][data-v=造船廠]');
  await page.fill('#ship-name', '聖瑪莉亞號'); await page.click('[data-a=buyship][data-v=卡拉克帆船]');
  s = await S(); ok(s.fleet.length === 2 && s.fleet[1].name === '聖瑪莉亞號', '買卡拉克');
  await page.selectOption('[data-slot="1:1"]', 'cargo'); await page.selectOption('[data-slot="1:2"]', 'cargo'); await page.click('[data-a=refit][data-v="1"]');
  s = await S(); ok(s.fleet[1].slots.join() === 'cargo,cargo,cargo', '改裝成三格貨艙');
  await page.click('[data-a=fac][data-v=酒館]'); await page.click('[data-a=hire-full]');
  s = await S(); ok(s.fleet[1].sailors > 0, '補滿水手');
  // 碼頭
  await page.click('[data-a=fac][data-v=碼頭]'); await page.click('[data-a=supply-full]');
  s = await S(); ok(s.supply > 0, '補滿補給');
  await page.fill('#wait-n', '35'); await page.click('[data-a=wait]');
  s = await S(); ok(s.date.m === 2, '等待 35 天後到 2 月');
  // 商館
  await page.click('[data-a=fac][data-v=商館]'); await page.click('[data-a=inquire]');
  s = await S(); ok(Object.keys(s.inquiries).length === 1, '打聽一港');
  await page.fill('#inv-n', '25000'); await page.click('[data-a=invest]');
  s = await S(); ok(s.ports['里斯本'].share === 15, '投資 25,000 → 佔有率 15%');
  await page.screenshot({ path: 'reports/m2_guild.png', fullPage: true });
  // 重新整理後讀回
  await page.waitForTimeout(150);
  await page.reload(); await page.waitForSelector('.loc');
  s = await S(); ok(s.ports['里斯本'].share === 15 && s.fleet.length === 2, '重新整理後存檔仍在（IndexedDB）');
  const mode = await page.evaluate(() => window.__uw.KS.mode); ok(mode === 'idb', '存檔模式 idb');
  // 艦隊、帳簿畫面
  await page.click('[data-a=tab][data-v=fleet]'); await page.screenshot({ path: 'reports/m2_fleet.png', fullPage: true });
  await page.click('[data-a=tab][data-v=ledger]'); await page.screenshot({ path: 'reports/m2_ledger.png', fullPage: true });
  // 匯出
  await page.click('[data-a=tab][data-v=set]');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('[data-a=export]')]);
  const fp = await dl.path(); const ex = JSON.parse(fs.readFileSync(fp, 'utf8')); ok(ex.save && ex.save.hero.name === '阿爾瓦羅', '匯出存檔');
  // 橫向溢出檢查
  for (const t of ['port', 'map', 'fleet', 'ledger', 'set']) {
    await page.click(`[data-a=tab][data-v=${t}]`);
    const w = await page.evaluate(() => document.documentElement.scrollWidth); ok(w <= 390, `${t} 頁沒有橫向捲動（${w}）`);
  }
  ok(errs.length === 0, '沒有 JS 錯誤' + (errs.length ? '：' + errs.join(' / ') : ''));
  await b.close(); srv.close();
  console.log(fails.length ? `\n失敗 ${fails.length}` : '\n全部通過');
  process.exit(fails.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
