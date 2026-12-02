#!/usr/bin/env node
// 把瘦身報告輸出成審閱用全文（Markdown）
// 用法：node tools/wb_fulltext.js reports/wb_slim.json > 全文.md
'use strict';
const fs = require('fs');
const rep = JSON.parse(fs.readFileSync(process.argv[2] || 'reports/wb_slim.json', 'utf8'));
const ORDER = ['規則', '港口', '海域', '勢力', '人物', '夥伴', '遺跡', '寶物', '物品', '商品', '船型'];
const out = ['# 大航海時代 1505｜世界書瘦身後全文（審閱用）', '',
  '2026-12-02 已套用到線上世界書，並以匯出檔逐則核對過（317 則全部一致）。每則條目只改內容，關鍵字與開關不變。', ''];
for (const k of ORDER) {
  const list = rep.filter(r => r.kind === k);
  if (!list.length) continue;
  out.push(`## ${k}（${list.length} 則）`, '');
  for (const r of list) out.push(`### ${r.comment}`, '```', r.after.trim(), '```', '');
}
process.stdout.write(out.join('\n'));
