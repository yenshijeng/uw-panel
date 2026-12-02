// 產生卡片「版面規則」JSON（role_patch_author_asset 用）：載入器＋兩條隱藏規則
// 用法：node tools/make_rules.js > loader/author_asset.json
const fs = require('fs'), path = require('path');
const loader = fs.readFileSync(path.join(__dirname, '../loader/loader_host_v1.0.js'), 'utf8').trim();
if (/[$`]/.test(loader)) throw new Error('載入器不能含有 $ 或反引號');
if (/<\/script/i.test(loader)) throw new Error('載入器不能含有 </script');
const rules = {
  cardFormat: 'mmd', pageMode: 'classic', mountLayer: 'under', mountTrigger: '[[UW_PANEL]]',
  rules: [
    { id: 'uw-panel', name: '航海日誌面板（外掛載入 v1.0）', enabled: true, find: '[[UW_PANEL]]',
      replace: '<span class="uw-mark" style="display:none"></span><script type="text/plain">' + loader + '</script><img src="data:," alt="" style="display:none" onerror="var p=this.previousElementSibling;if(p&&!window.UWL)new Function(p.textContent)()">' },
    { id: 'uw-hide-data', name: '隱藏航海資料', enabled: true, find: '/\\[\\[UWS\\]\\][\\s\\S]*?\\[\\[\\/UWS\\]\\]/g',
      replace: '<span style="font-size:12px;color:#9fb0bf">⚓ 已附航海資料</span>' },
    { id: 'uw-block', name: '收起 AI 回傳區塊', enabled: true, find: '/\\x60\\x60\\x60uw\\s*([\\s\\S]*?)\\x60\\x60\\x60/g',
      replace: '<span class="uw-ev" style="font-size:0;line-height:0;color:transparent">$1</span><span style="font-size:12px;color:#9fb0bf">⚓ 面板已收到</span>' }
  ]
};
process.stdout.write(JSON.stringify(rules, null, 1));
