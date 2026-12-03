// M6 端到端：模擬載入器宿主頁，驗證 hello、arm、開局送出、劇情顯示、AI 區塊入帳、收下、consumed、換對話
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..', '..');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8' };
const srv = http.createServer((q, r) => { const u = decodeURIComponent(q.url.split('?')[0]); const p = path.join(root, u === '/' ? 'index.html' : u); fs.readFile(p, (e, b) => { if (e) { r.writeHead(404); r.end(); return; } r.writeHead(200, { 'content-type': MIME[path.extname(p)] || 'application/octet-stream' }); r.end(b); }); });
const fails = []; const ok = (c, m) => { console.log((c ? '✓ ' : '✗ ') + m); if (!c) fails.push(m); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  await new Promise(r => srv.listen(8770, r));
  const b = await chromium.launch();
  const page = await b.newPage({ viewport: { width: 400, height: 840 } });
  await page.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
  const errs = []; page.on('pageerror', e => errs.push(e.message));
  await page.goto('http://localhost:8770/tests/mock/host.html');
  const fr = page.frameLocator('#f');
  await fr.locator('#ng-name').waitFor();
  const got = () => page.evaluate(() => window.got);
  const S = () => page.frames()[1].evaluate(() => JSON.parse(JSON.stringify(window.__uw.S)));
  const to = m => page.evaluate(m => window.toPanel(m), m);
  let ts = (await got()).map(m => m.t);
  ok(ts.includes('hello') && ts.includes('want'), '開機送出 hello、want');
  await to({ t: 'conv', id: 'conv-A', u: 0 }); await sleep(200);
  await fr.locator('#ng-name').fill('齊格飛'); await fr.locator('[data-a=newgame]').click(); await sleep(400);
  const fills = (await got()).filter(m => m.t === 'fill');
  ok(fills.length && /^【開局】我是齊格飛/.test(fills[fills.length - 1].text), '開局送出【開局】行動句');
  const arms = (await got()).filter(m => m.t === 'arm' && !m.off);
  ok(arms.length && /^【航海資料】/.test(arms[arms.length - 1].text), 'arm 附上【航海資料】');
  ok((await S()).cid === 'conv-A', '存檔記下對話編號');
  ok(await fr.locator('.tabs button.on').innerText().then(t => /劇情/.test(t)), '卡片裡預設停在劇情頁');
  // 劇情顯示＋按鈕
  await to({ t: 'story', id: 's1', blocks: [{ k: 'st', t: '1505 年 1 月 1 日｜里斯本' }, { k: 'p', t: '伊內絲把酒杯推過來。' }, { k: 'd', t: '伊內絲：「聽說加那利外海有海盜。」' }, { k: 'btn', s: '問她海盜的事', t: '1. 問海盜' }, { k: 'btn', s: '去交易所買進食鹽', t: '2. 去交易所' }] });
  await sleep(300);
  ok(await fr.locator('text=伊內絲把酒杯推過來').count() === 1, '劇情頁顯示 AI 回覆');
  ok(await fr.locator('text=（打開面板）').count() === 1, '會動數字的按鈕改成打開面板');
  // consumed 清空最近發生
  ok((await S()).recent.length > 0, '開局後有最近發生');
  await to({ t: 'consumed' }); await sleep(200);
  ok((await S()).recent.length === 0, 'consumed 後清空最近發生');
  // AI 區塊
  const g00 = (await S()).gold;
  const blk = '```uw\n{"protocol":"uw/v1","events":[{"type":"gold","amount":200,"reason":"謝禮","quote":"伊內絲把酒杯推過來"},{"type":"fame","amount":20,"reason":"假的","quote":"完全不存在的句子在這裡"},{"type":"note","text":"加那利外海有海盜","quote":"聽說加那利外海有海盜"},{"type":"ship","quote":"x"}]}\n```';
  await to({ t: 'events', id: 'e1', text: blk, reply: '伊內絲把酒杯推過來。伊內絲：「聽說加那利外海有海盜。」' }); await sleep(300);
  const ing = (await got()).filter(m => m.t === 'ingested');
  ok(ing.length && ing[ing.length - 1].id === 'e1' && ing[ing.length - 1].status === 'ok', '回報 ingested');
  let s = await S();
  ok(s.gold === g00 + 200 && s.notes.some(n => /加那利/.test(n)), '引句對得上：gold 直接入帳、note 自動記下');
  ok(s.aiPending.length === 1 && s.aiPending[0].type === 'fame', '引句對不上的 fame 等玩家確認');
  await page.screenshot({ path: path.join(root, 'reports/m6_story.png'), fullPage: true });
  const g0 = s.gold, f0 = s.fame;
  await fr.locator('[data-a=ai-acc]').first().click(); await sleep(200);
  ok((await S()).fame === f0 + 20, '確認後入帳');
  // 交談按鈕
  await fr.locator('[data-a=tab][data-v=port]').click();
  await fr.locator('[data-a=fac][data-v=酒館]').click();
  await fr.locator('[data-a=talk]').click(); await sleep(200);
  const f2 = (await got()).filter(m => m.t === 'fill').pop();
  ok(/^【酒館】我走進里斯本的酒館/.test(f2.text), '酒館交談送出【酒館】行動句');
  // 劇情頁按鈕轉分頁
  await fr.locator('[data-a=tab][data-v=story]').click();
  await fr.locator('[data-a=ai-btn][data-v="1"]').click(); await sleep(200);
  ok(await fr.locator('[data-a=fac][data-v=交易所].on').count() === 1, '「去交易所」按鈕打開交易所');
  // 換到新對話 → 詢問；重新開始
  await to({ t: 'conv', id: 'conv-B', u: 0 }); await sleep(300);
  ok(await fr.locator('[data-a=conv-new]').count() === 1, '新對話跳出接續／重新開始');
  await fr.locator('[data-a=conv-new]').click(); await sleep(300);
  ok(await page.frames()[1].evaluate(() => window.__uw.S) === null, '重新開始回到開局畫面');
  // 回到 conv-A：載回原進度
  await to({ t: 'conv', id: 'conv-A', u: 3 }); await sleep(300);
  s = await S(); ok(s && s.hero.name === '齊格飛' && s.gold === g0 && s.fame === f0 + 20, '回到原對話載回進度');
  // 再到 conv-C → 接續
  await to({ t: 'conv', id: 'conv-C', u: 0 }); await sleep(300);
  await fr.locator('[data-a=conv-go]').click(); await sleep(300);
  s = await S(); const f3 = (await got()).filter(m => m.t === 'fill').pop();
  ok(s.cid === 'conv-C' && /^【接續進度】/.test(f3.text), '接續進度：改掛新對話並送出【接續進度】');
  const idx = await page.frames()[1].evaluate(() => window.__uw.KS.get('uw.cidx'));
  ok(JSON.parse(idx).includes('conv-A') && JSON.parse(idx).includes('conv-C'), '對話索引保留 conv-A、conv-C');
  // 海戰中不附航海資料
  await page.frames()[1].evaluate(() => { const u = window.__uw; u.S.battle = { fake: true }; });
  await to({ t: 'consumed' }); await sleep(200);
  const lastArm = (await got()).filter(m => m.t === 'arm').pop();
  ok(lastArm.off === true, '海戰中不附航海資料');
  await page.frames()[1].evaluate(() => { window.__uw.S.battle = null; });
  ok(!errs.length, '沒有頁面錯誤' + (errs.length ? '：' + errs.join(' / ') : ''));
  await b.close(); srv.close();
  console.log(fails.length ? `失敗 ${fails.length} 項` : 'm6 e2e 全部通過');
  process.exit(fails.length ? 1 : 0);
})().catch(e => { console.error(e); srv.close(); process.exit(1); });
