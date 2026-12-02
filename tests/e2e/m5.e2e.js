// M5 端到端：各設施畫面、月結、遺跡
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..', '..');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8' };
const srv = http.createServer((q, r) => { const u = decodeURIComponent(q.url.split('?')[0]); const p = path.join(root, u === '/' ? 'index.html' : u); fs.readFile(p, (e, b) => { if (e) { r.writeHead(404); r.end(); return; } r.writeHead(200, { 'content-type': MIME[path.extname(p)] || 'application/octet-stream' }); r.end(b); }); });
const fails = []; const ok = (c, m) => { console.log((c ? '✓ ' : '✗ ') + m); if (!c) fails.push(m); };
(async () => {
  await new Promise(r => srv.listen(8769, r));
  const b = await chromium.launch();
  const page = await b.newPage({ viewport: { width: 390, height: 844 } });
  await page.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
  const errs = []; page.on('pageerror', e => errs.push(e.message));
  await page.goto('http://localhost:8769/'); await page.waitForSelector('#ng-name');
  await page.fill('#ng-name', '測試'); await page.click('[data-a=newgame]'); await page.waitForSelector('.loc');
  const S = () => page.evaluate(() => JSON.parse(JSON.stringify(window.__uw.S)));
  const go = async (port) => { await page.evaluate(p => { const u = window.__uw; u.G.enterPort(u.D, u.S, p, { force: true }); }, port); await page.click('[data-a=tab][data-v=map]'); await page.click('[data-a=tab][data-v=port]'); };
  await page.evaluate(() => { const u = window.__uw; u.S.gold = 1e6; u.S.fame = 3000; });
  // 每個港口逐一點開所有設施
  for (const port of ['里斯本', '倫敦', '威尼斯', '休達', '蒙巴薩']) {
    await go(port);
    const facs = await page.$$eval('[data-a=fac]', xs => xs.map(x => x.dataset.v));
    for (const f of facs) { await page.click(`[data-a=fac][data-v="${f}"]`); }
    ok(true, `${port}：${facs.length} 個設施都能打開`);
  }
  // 里斯本：領主府任務、王宮贊助、古董商
  await go('里斯本');
  const facs = await page.$$eval('[data-a=fac]', xs => xs.map(x => x.dataset.v));
  if (facs.includes('LORD')) { await page.click('[data-a=fac][data-v=LORD]'); const b = await page.$('[data-a=task-accept]'); if (b) { await b.click(); ok(Object.keys((await S()).tasks || {}).length === 1, '接下任務'); } await page.screenshot({ path: 'reports/m5_lord.png', fullPage: true }); }
  if (facs.includes('王宮')) { await page.click('[data-a=fac][data-v=王宮]'); await page.click('[data-a=patron]'); ok((await S()).patron === '葡萄牙', '贊助人'); }
  if (facs.includes('古董商')) { await page.click('[data-a=fac][data-v=古董商]'); await page.screenshot({ path: 'reports/m5_antique.png', fullPage: true }); const b = await page.$('[data-a=antique-buy]'); if (b) { const n = (await S()).items.length; await b.click(); ok((await S()).items.length === n + 1, '古董商買寶物'); } }
  // 月結
  await page.click('[data-a=fac][data-v=碼頭]'); await page.fill('#wait-n', '31'); await page.click('[data-a=wait]');
  ok(!!(await S()).lastMonth, '月結');
  await page.click('[data-a=tab][data-v=ledger]'); await page.screenshot({ path: 'reports/m5_ledger.png', fullPage: true });
  // 遺跡謎題
  await page.evaluate(() => { const u = window.__uw; u.S.cluesHeld.push('薩格里什密室'); u.S.loc = { port: null, zone: u.D.ruins['薩格里什密室'].zone, docked: false }; u.S.visit = null; });
  await page.click('[data-a=tab][data-v=map]'); await page.click('[data-a=tab][data-v=port]');
  await page.screenshot({ path: 'reports/m5_ruin.png', fullPage: true });
  await page.fill('#ruin-ans', '往北走'); await page.click('[data-a=ruin-ans]');
  const s = await S(); ok(s.ruinsDone.includes('薩格里什密室') && s.items.some(x => x.name === '恩里克王子的星盤'), '解開遺跡謎題');
  for (const t of ['port', 'map', 'fleet', 'ledger', 'set']) { await page.click(`[data-a=tab][data-v=${t}]`); const w = await page.evaluate(() => document.documentElement.scrollWidth); ok(w <= 390, `${t} 頁沒有橫向捲動（${w}）`); }
  ok(errs.length === 0, '沒有 JS 錯誤' + (errs.length ? '：' + errs.join(' / ') : ''));
  await b.close(); srv.close();
  console.log(fails.length ? `\n失敗 ${fails.length}` : '\n全部通過'); process.exit(fails.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
