// M3 端到端：航海圖 → 出港 → 航行 → 抵達；海域目的地 → 探索
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..', '..');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8' };
const srv = http.createServer((q, r) => { const u = decodeURIComponent(q.url.split('?')[0]); const p = path.join(root, u === '/' ? 'index.html' : u); fs.readFile(p, (e, b) => { if (e) { r.writeHead(404); r.end(); return; } r.writeHead(200, { 'content-type': MIME[path.extname(p)] || 'application/octet-stream' }); r.end(b); }); });
const fails = []; const ok = (c, m) => { console.log((c ? '✓ ' : '✗ ') + m); if (!c) fails.push(m); };
(async () => {
  await new Promise(r => srv.listen(8766, r));
  const b = await chromium.launch();
  const page = await b.newPage({ viewport: { width: 390, height: 844 } });
  await page.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
  const errs = []; page.on('pageerror', e => errs.push(e.message));
  await page.goto('http://localhost:8766/'); await page.waitForSelector('#ng-name');
  await page.fill('#ng-name', '測試'); await page.click('[data-a=newgame]'); await page.waitForSelector('.loc');
  const S = () => page.evaluate(() => JSON.parse(JSON.stringify(window.__uw.S)));
  // 宗教設施祈禱
  await page.click('[data-a=fac][data-v=RELIGION]'); await page.click('[data-a=pray]');
  ok((await S()).visit.prayed, '祈禱');
  // 航海圖
  await page.click('[data-a=tab][data-v=map]');
  await page.click('[data-a=region][data-v=北海]');
  await page.click('circle[data-v=北海南部]');
  await page.screenshot({ path: 'reports/m3_map.png', fullPage: true });
  await page.click('[data-a=go][data-v=倫敦]');
  let s = await S(); ok(!s.loc.docked && s.voyage && s.voyage.dest.port === '倫敦', '出港前往倫敦');
  // 航行到抵達
  for (let i = 0; i < 20; i++) {
    s = await S(); if (s.loc.docked) break;
    if (s.battle) { if (!s.battle.over) await page.click('[data-a=bt-auto]'); if (s.over) break; await page.click('[data-a=bt-close]'); continue; }
    if (s.voyage && s.voyage.pending) { await page.click('[data-a=choose]'); continue; }
    if (i === 0) await page.screenshot({ path: 'reports/m3_sea.png', fullPage: true });
    await page.click('[data-a=advance]');
  }
  s = await S(); ok(s.loc.docked && s.loc.port === '倫敦', '抵達倫敦');
  // 海域目的地＋探索（新大陸）
  await page.evaluate(() => { const u = window.__uw; u.S.gold = 1e6; u.S.supply = u.G.fleetSupplyCap(u.D, u.S); });
  await page.click('[data-a=tab][data-v=map]'); await page.click('[data-a=region][data-v=新大陸]');
  await page.click('circle[data-v=亞速爾海域]');
  await page.click('[data-a=gozone][data-v=亞速爾海域]');
  for (let i = 0; i < 30; i++) {
    s = await S(); if (!s.voyage) break;
    if (s.battle) { if (!s.battle.over) await page.click('[data-a=bt-auto]'); s = await S(); if (s.over) break; await page.click('[data-a=bt-close]'); continue; }
    if (s.voyage.pending) { await page.click('[data-a=choose]'); continue; }
    await page.click('[data-a=advance]');
  }
  s = await S(); ok(!s.loc.docked && s.loc.zone === '亞速爾海域' && !s.voyage, '停在亞速爾海域');
  await page.click('[data-a=explore]'); s = await S(); ok(s.log.some(e => e.text.includes('探索')), '探索一天');
  await page.screenshot({ path: 'reports/m3_zone.png', fullPage: true });
  // 重新整理後航行狀態仍在
  await page.waitForTimeout(150); await page.reload(); await page.waitForSelector('.loc');
  s = await S(); ok(s.loc.zone === '亞速爾海域' && !s.loc.docked, '重新整理後仍在海上');
  for (const t of ['port', 'map']) { await page.click(`[data-a=tab][data-v=${t}]`); const w = await page.evaluate(() => document.documentElement.scrollWidth); ok(w <= 390, `${t} 頁沒有橫向捲動（${w}）`); }
  ok(errs.length === 0, '沒有 JS 錯誤' + (errs.length ? '：' + errs.join(' / ') : ''));
  await b.close(); srv.close();
  console.log(fails.length ? `\n失敗 ${fails.length}` : '\n全部通過'); process.exit(fails.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
