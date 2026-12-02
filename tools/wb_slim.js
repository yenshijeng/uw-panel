#!/usr/bin/env node
// M6b 世界書瘦身：讀備份 → 產生每則條目的新內容（只動 content，不動關鍵字與開關）
// 用法：node tools/wb_slim.js backup/worldbook_xxx.json > reports/wb_slim.json
'use strict';
const fs = require('fs'), path = require('path');
const src = JSON.parse(fs.readFileSync(process.argv[2] || path.join(__dirname, '../backup/worldbook_2026-12-01.json'), 'utf8'));
const RULES = JSON.parse(fs.readFileSync(path.join(__dirname, 'wb_slim_rules.json'), 'utf8'));
const entries = Object.values(src.entries);
// 原始資料的錯字（套用時一併更正）
const TYPO = [['「紅衣」鄢千戶', '「紅衣」鄔千戶'], ['淮積', '淤積'], ['美男子腐力', '美男子腓力']];
const fixTypo = s => TYPO.reduce((t, [a, b]) => t.split(a).join(b), s);

const stripPrices = s => s.replace(/\s*\d[\d,]*(?=、|$)/g, '');
const lines = t => t.split('\n');
const join = a => a.filter(x => x !== null).join('\n').replace(/\n{3,}/g, '\n\n').trim();
const EXPLORE = /，?到(.+?)印出【探索】。?/g;

function port(t) {
  return join(lines(t).map(ln => {
    if (/^特產（基準價）：/.test(ln)) return '特產：' + stripPrices(ln.replace(/^特產（基準價）：/, ''));
    let m = ln.match(/^發展度 [\d,]+ 以上加賣：(.+)$/); if (m) return '港口繁榮後加賣：' + stripPrices(m[1]);
    if (/^【隱藏】需求：/.test(ln)) return null;
    if (/^初始發展度|^勢力份額：/.test(ln)) return null;
    if (/^(領主|首領)：/.test(ln)) return ln.replace(/｜90% 任務：.*$/, '');
    return ln;
  }));
}
function zone(t) {
  const out = []; let skip = false;
  for (const ln of lines(t)) {
    if (/^盛行風/.test(ln)) continue;
    if (/^出口（基準天數/.test(ln)) { skip = true; out.push('相鄰海域：' + []); continue; }
    if (skip && /^- →/.test(ln)) { out[out.length - 1] = out[out.length - 1].replace(/：$/, '：') + (out[out.length - 1].endsWith('：') ? '' : '、') + ln.match(/^- →(\S+)/)[1]; continue; }
    skip = false;
    // 發現物：去掉「（類型｜隨機／線索｜一般 1,000）」裡的報酬
    let m = ln.match(/^- (.+?)（(.+?)）：(.*)$/);
    if (m && /(一般|大)\s*[\d,]+/.test(m[2])) { const kind = m[2].split('｜')[0]; const clue = (m[2].match(/線索：[^｜]+/) || [''])[0]; out.push(`- ${m[1]}（${kind}${clue ? '｜' + clue : ''}）：${m[3]}`); continue; }
    m = ln.match(/^- 寶物地點「(.+?)」（(.+?)）$/);
    if (m) { const who = (m[2].match(/需酒館女郎[^；]+告知/) || [''])[0]; out.push(`- 寶物地點「${m[1]}」${who ? '（' + who + '）' : ''}`); continue; }
    out.push(ln);
  }
  return join(out).replace(/^相鄰海域：$/m, '');
}
function goods(t) {
  return join(lines(t).map(ln => {
    if (/^商品類別：/.test(ln)) return ln.replace(/（類別組.*?）/, '');
    if (/^產地買價/.test(ln)) return null;
    const m = ln.match(/^- (.+?)：基準價 [\d,]+(.*)$/);
    if (m) { const rest = m[2].replace(/｜需在新大陸完成發現才解鎖/, '｜1505 年尚未進入貿易，新大陸發現後才出現'); return `- ${m[1]}${rest ? '：' + rest.replace(/^｜/, '') : ''}`; }
    return ln;
  }));
}
function ship(t) {
  return join(lines(t).map(ln => {
    if (/^艙格 \d|^價格 /.test(ln)) return null;
    if (/^取得：/.test(ln)) return ln.replace(/，需發展度\s*\d+、武裝度\s*\d+/, '（港口要夠繁榮、武備夠強）').replace(/，需武裝度\s*\d+/, '（港口武備要夠強）');
    return ln;
  }));
}
function person(t) {
  return join(lines(t).map(ln => {
    ln = ln.replace(EXPLORE, '');
    if (/^販售（/.test(ln)) return '販售（價格與結果以面板為準）：';
    let m = ln.match(/^- 發現物線索「(.+?)」：.*$/); if (m) return `- 發現物線索「${m[1]}」`;
    m = ln.match(/^- 遺跡線索「(.+?)」：[\d,]+ 金(.*)$/); if (m) return `- 遺跡線索「${m[1]}」${m[2]}`;
    if (/^- 本區隨機發現物/.test(ln)) return '- 本區隨機發現物在哪一格（只說在哪一格，不說是什麼）';
    if (/^- 敵對勢力在本區/.test(ln)) return '- 敵對勢力在本區各港的份額';
    m = ln.match(/^- 懸賞目標：.*?目前的目標是(.+?)，出沒於(.+?)，.*$/); if (m) return `- 懸賞目標：目前是${m[1]}，出沒於${m[2]}`;
    if (/^請喝一杯（50 金）：/.test(ln)) return ln.replace('（50 金）', '');
    return ln;
  }));
}
function companion(t) {
  return join(lines(t).map(ln => ln.replace(/｜月薪 [\d,]+（依最高等級 \w）/, '')));
}
function ruin(t) {
  return join(lines(t).map(ln => {
    if (/^進入條件：/.test(ln)) return ln.replace(EXPLORE, '，艦隊停在遺跡所在的海域就會看到。').replace(/出售線索，[\d,]+ 金/, '出售線索');
    if (/^試煉/.test(ln)) return ln.replace(/【隱藏答案：[^】]*】/, '').replace(/。提示：.*$/, '。').replace(/提示：.*$/, '');
    if (/^結果：/.test(ln)) return '結果：成敗與獎勵由面板判定並發放。【嚴禁】AI 不得自行宣布通過或失敗、不得給任何獎勵，只依「最近發生」描寫。';
    if (/^謎題規則：/.test(ln)) return '謎題規則：答案由面板核對。AI 不得透露或暗示答案；玩家要提示時，請他在面板點開提示。';
    return ln;
  }));
}
function faction(t) {
  return join(lines(t).map(ln => /^初始港口份額：/.test(ln) ? null : ln));
}
function treasure(t) {
  return join(lines(t).map(ln => {
    if (/^寶物類別：/.test(ln)) return ln.replace(/（變賣.*?）/, '');
    return ln.replace(/：變賣 [\d,]+｜/, '：');
  }));
}
function item(t) {
  return join(lines(t).map(ln => ln.replace(/古董商（[\d,]+ 金）/, '古董商')));
}

const out = [];
for (const e of entries) {
  const c = e.comment; let after = e.content, kind;
  if (/^R\d+/.test(c)) { kind = '規則'; if (!RULES[c]) throw new Error('缺少規則改寫：' + c); after = RULES[c]; }
  else if (c.startsWith('港口｜')) { kind = '港口'; after = port(e.content); }
  else if (c.startsWith('海域｜')) { kind = '海域'; after = zone(e.content); }
  else if (c.startsWith('商品｜')) { kind = '商品'; after = goods(e.content); }
  else if (c.startsWith('船型｜')) { kind = '船型'; after = ship(e.content); }
  else if (c.startsWith('人物｜')) { kind = '人物'; after = person(e.content); }
  else if (c.startsWith('夥伴｜')) { kind = '夥伴'; after = companion(e.content); }
  else if (c.startsWith('遺跡｜')) { kind = '遺跡'; after = ruin(e.content); }
  else if (c.startsWith('勢力｜')) { kind = '勢力'; after = faction(e.content); }
  else if (c.startsWith('寶物｜')) { kind = '寶物'; after = treasure(e.content); }
  else if (c.startsWith('物品｜')) { kind = '物品'; after = item(e.content); }
  else throw new Error('未分類條目：' + c);
  after = fixTypo(after);
  out.push({ uid: e.uid, comment: c, kind, before: e.content, after, changed: after !== e.content });
}
process.stdout.write(JSON.stringify(out, null, 1));
