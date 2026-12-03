'use strict';
// M6 協定測試：航海資料、行動句、AI 區塊解析、白名單、上限、引句比對、去重、收下
const test = require('node:test');
const assert = require('node:assert');
const D = require('../src/data_node.js');
const G = require('../src/game.js');
const SL = require('../src/sail.js');
const A = require('../src/ai.js');
const fresh = (o = {}) => A.ensure(G.newGame(D, { name: '齊格飛', gender: '男', port: '里斯本', identity: '探險家', seed: 7, ...o }));
const REPLY = '伊內絲把酒杯推過來，壓低聲音說：「聽說加那利群島外海最近有海盜團出沒。」她又提到領主府正在找人運送紅寶石，報酬優渥。';
const blk = evs => '```uw\n' + JSON.stringify({ protocol: 'uw/v1', events: evs }) + '\n```';

test('航海資料：時間、位置、船長、艦隊、在場人物、本輪約定', () => {
  const s = fresh(); const x = A.snapshot(D, s);
  assert.match(x, /^【航海資料】/);
  assert.match(x, /時間：1505 年 1 月 1 日・冬/);
  assert.match(x, /位置：里斯本（地中海・伊比利外海｜葡萄牙｜入港態度：/);
  assert.match(x, /船長：齊格飛（男・探險家・葡萄牙）/);
  assert.match(x, /資金：3,000 金/);
  assert.match(x, /在場人物：曼努埃爾一世（領主）、伊內絲・卡斯卡伊斯（酒館女郎）/);
  assert.match(x, /最近發生：\n・1505\/01\/01｜/);
  assert.match(x, /本輪約定：/);
  assert.doesNotMatch(x, /craze|refuse|需求/, '隱藏需求度不能放進航海資料');
});
test('航海資料：航行中寫航程、約定不准上岸', () => {
  const s = fresh(); G.buySupply(D, s, 200, false);
  assert.ok(SL.setCourse(D, s, { port: '塞維亞' }).ok);
  const x = A.snapshot(D, s);
  assert.match(x, /位置：航行中・/); assert.match(x, /前往塞維亞/); assert.match(x, /不要描寫上岸/);
  assert.doesNotMatch(x, /在場人物/);
});
test('航海資料：最近有海戰就提醒不要重演', () => {
  const s = fresh(); G.log(s, '擊敗小股海盜（3 回合）。', 'narrate');
  assert.match(A.snapshot(D, s), /海戰已在面板打完/);
});
test('行動句：標籤依最後一件 narrate', () => {
  const s = fresh(); s.recent = [];
  G.log(s, '無風，停滯 2 天', 'digest'); G.log(s, '入港：塞維亞（入港態度：普通）', 'narrate');
  assert.match(A.recentText(s), /^【入港】請演出這段經過：無風，停滯 2 天；入港：塞維亞/);
  assert.strictEqual(A.tagOf('【1505 年 2 月月結】借款逾期'), '月結');
  assert.strictEqual(A.tagOf('解開「x」的謎題'), '試煉');
  assert.match(A.talkText(D, s, '酒館'), /^【酒館】我走進里斯本的酒館/);
  assert.match(A.talkText(D, s, 'LORD', '領主府'), /^【領主府】我到里斯本的領主府求見曼努埃爾一世/);
  assert.strictEqual(A.talkText(D, s, '交易所'), null);
  assert.match(A.startText(D, s), /^【開局】我是齊格飛/);
});
test('區塊容錯：全形冒號、尾逗號', () => {
  const j = A.cleanJSON('```uw\n{"protocol"："uw/v1","events":[{"type":"note","text":"x",},]}\n```');
  assert.ok(j && j.events.length === 1);
});
test('白名單：引句對得上直接入帳，對不上要確認；其他駁回', () => {
  const s = fresh(); const g0 = s.gold;
  const r = A.process(D, s, blk([
    { type: 'note', text: '加那利外海有海盜團', quote: '加那利群島外海最近有海盜團出沒' },
    { type: 'gold', amount: 300, reason: '傳話謝禮', quote: '把酒杯推過來' },
    { type: 'gold', amount: 200, reason: '假報酬', quote: '完全不存在的句子在這裡' },
    { type: 'ship', name: '蓋倫帆船', quote: 'x' }]), REPLY, 'id1');
  assert.strictEqual(r.auto.length, 2); assert.strictEqual(r.confirm.length, 1); assert.strictEqual(r.rejected.length, 1);
  assert.strictEqual(s.gold, g0 + 300, '對得上的 300 直接入帳'); assert.strictEqual(s.aiMonth.gold, 300);
  assert.match(s.notes[s.notes.length - 1], /加那利外海有海盜團/);
  assert.ok(s.recent.some(e => /劇情所得：金 \+300/.test(e.text)), '寫進最近發生');
  assert.strictEqual(r.confirm[0].quoteOk, false);
  assert.ok(A.accept(D, s, s.aiPending[0].key, true).ok); assert.strictEqual(s.gold, g0 + 500);
});
test('同一區塊只處理一次', () => {
  const s = fresh(); const g0 = s.gold; const e = [{ type: 'gold', amount: 100, quote: '把酒杯推過來' }];
  A.process(D, s, blk(e), REPLY, 'dup'); const r = A.process(D, s, blk(e), REPLY, 'dup');
  assert.strictEqual(r.auto.length, 0); assert.strictEqual(s.gold, g0 + 100);
});
test('報酬上限：每月 1,000＋名聲÷10，已入帳與待確認的都算', () => {
  const s = fresh(); s.fame = 2000; // 上限 1,200
  const r = A.process(D, s, blk([{ type: 'gold', amount: 800, quote: '把酒杯推過來' }, { type: 'gold', amount: 500, quote: '把酒杯推過來' }]), REPLY, 'g1');
  assert.strictEqual(r.auto.length, 1); assert.strictEqual(r.rejected.length, 1);
  const r1 = A.process(D, s, blk([{ type: 'gold', amount: 300, quote: '完全不存在的句子在這裡' }]), REPLY, 'g1b');
  assert.strictEqual(r1.confirm.length, 1);
  const r2 = A.process(D, s, blk([{ type: 'gold', amount: 101, quote: '把酒杯推過來' }]), REPLY, 'g2');
  assert.strictEqual(r2.rejected.length, 1, '已入帳 800＋待確認 300 都算進上限');
  s.date = { y: 1505, m: 2, d: 1 };
  const r3 = A.process(D, s, blk([{ type: 'gold', amount: 800, quote: '把酒杯推過來' }]), REPLY, 'g3');
  assert.strictEqual(r3.auto.length, 1, '跨月重算（待確認的 300 仍佔額度）');
});
test('名聲：一次最多 50、每月 200', () => {
  const s = fresh(); const f0 = s.fame;
  const r = A.process(D, s, blk([{ type: 'fame', amount: 60, quote: '把酒杯推過來' }, { type: 'fame', amount: 50, quote: '把酒杯推過來' }]), REPLY, 'f1');
  assert.strictEqual(r.rejected.length, 1); assert.strictEqual(r.auto.length, 1); assert.strictEqual(s.fame, f0 + 50);
  s.aiMonth.fame = 180;
  const r2 = A.process(D, s, blk([{ type: 'fame', amount: 30, quote: '把酒杯推過來' }]), REPLY, 'f2');
  assert.strictEqual(r2.rejected.length, 1);
});
test('羈絆：只認得到的人物；引句對得上直接寫進羈絆', () => {
  const s = fresh();
  const r = A.process(D, s, blk([{ type: 'bond', name: '伊內絲・卡斯卡伊斯', text: '對你有點好奇', quote: '伊內絲把酒杯推過來' }, { type: 'bond', name: '路人甲', text: '喜歡你' }]), REPLY, 'b1');
  assert.strictEqual(r.auto.length, 1); assert.strictEqual(r.rejected.length, 1);
  assert.strictEqual(s.bonds['伊內絲・卡斯卡伊斯'], '對你有點好奇');
});
test('trial 一律駁回（遺跡由面板判定）；一則最多 3 個事件', () => {
  const s = fresh(); const ev = { type: 'note', text: 'x', quote: '伊內絲把酒杯推過來' };
  const r = A.process(D, s, blk([{ type: 'trial', ruin: '格迪古城', pass: true }, ev, ev, ev]), REPLY, 't');
  assert.strictEqual(r.rejected.length, 2);
  assert.ok(r.rejected.some(x => /面板判定/.test(x.why)));
});
test('引句對不上：note 改成要玩家確認、標記正文找不到', () => {
  const s = fresh(); const r = A.process(D, s, blk([{ type: 'note', text: '假消息', quote: '完全不存在的句子在這裡' }]), REPLY, 'q');
  assert.strictEqual(r.auto.length, 0); assert.strictEqual(r.confirm.length, 1); assert.strictEqual(r.confirm[0].quoteOk, false);
});
test('協定不符、無法解析都駁回', () => {
  const s = fresh();
  assert.strictEqual(A.process(D, s, '```uw\n{"protocol":"arkanseth/v1","events":[]}\n```', REPLY, 'p').rejected.length, 1);
  assert.strictEqual(A.process(D, s, '```uw\n不是 json\n```', REPLY, 'p2').rejected.length, 1);
});
test('按鈕轉分頁：會動數字的打開面板，聊天照送', () => {
  assert.deepStrictEqual(A.buttonTab('揚帆前往塞維亞'), { tab: 'map' });
  assert.deepStrictEqual(A.buttonTab('去交易所買進胡椒'), { tab: 'port', fac: '交易所' });
  assert.deepStrictEqual(A.buttonTab('招募水手'), { tab: 'port', fac: '酒館' });
  assert.strictEqual(A.buttonTab('問伊內絲海盜的事'), null);
});
test('遺跡：最近有試煉或停在有遺跡的海域，約定嚴禁 AI 判定與發獎', () => {
  const s = fresh(); G.log(s, '解開「格迪古城」的謎題：長袍。', 'narrate');
  const x = A.snapshot(D, s);
  assert.match(x, /【嚴禁】遺跡試煉的成敗與獎勵只由面板判定與發放/);
  assert.match(x, /不得在 uw 區塊回報 trial/);
  const s2 = fresh(); assert.doesNotMatch(A.snapshot(D, s2), /【嚴禁】/, '平常不加這句');
});
test('在場人物：遺跡才解鎖的夥伴，解鎖前不列出', () => {
  const s = fresh({ port: '麻林地' });
  assert.doesNotMatch(A.snapshot(D, s), /祖貝達/);
  s.unlockedCompanions = { '祖貝達・賓蒂・阿里': '麻林地' };
  assert.match(A.snapshot(D, s), /祖貝達・賓蒂・阿里（酒館裡的冒險者）/);
});

test('按鈕分頁：設施關鍵字優先於「前往」', () => {
  assert.deepStrictEqual(A.buttonTab('前往里斯本交易所，看看陳列的貨物與行情'), { tab: 'port', fac: '交易所' });
  assert.deepStrictEqual(A.buttonTab('前往造船廠修理船身'), { tab: 'port', fac: '造船廠' });
  assert.deepStrictEqual(A.buttonTab('出港前往塞維亞'), { tab: 'map' });
  assert.strictEqual(A.buttonTab('邀伊內絲進酒館喝一杯'), null);
});
