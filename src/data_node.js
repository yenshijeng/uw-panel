// Node 端讀 data/*.json（瀏覽器端由 src/data.js 以 fetch 載入同一批檔案）
'use strict';
const path = require('path');
const dir = path.join(__dirname, '..', 'data');
const names = ['goods', 'categories', 'ships', 'zones', 'ports', 'discoveries', 'treasureSpots', 'factions',
  'companions', 'girls', 'informants', 'ruins', 'treasures', 'boosters', 'specials', 'rules', 'ruinRules'];
const D = {};
for (const n of names) D[n] = require(path.join(dir, n + '.json'));
module.exports = D;
