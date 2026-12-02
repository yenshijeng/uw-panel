# uw-panel｜大航海時代 1505 全面板

- 規格：專案文件《大航海時代/M0_總規格》
- `data/`：遊戲數字的唯一來源（M1 由世界書匯出轉換，之後只改這裡）
- `npm run validate`：資料交叉檢查　`npm test`：核心單元測試　`npm run sim:trade`：貿易模擬
- `backup/`：世界書原始匯出（2026-12-01，sha256 bcc06f8f…）

## 試玩（M2）
- 線上：GitHub Pages 開啟後 `https://<帳號>.github.io/uw-panel/`
- 本機：`npm run serve` 再開 http://localhost:8080 （不能直接雙擊 index.html，因為要讀 data/*.json）
- 端到端測試：`npm i` 後 `npm run e2e`

## 卡片載入（M6）
- `loader/loader_host_v1.0.js`：卡片裡的載入器（掛 `window.UWL`，iframe 開 GitHub Pages 的面板）
- `npm run rules`：產生 `loader/author_asset.json`（版面規則：載入器、隱藏 `[[UWS]]…[[/UWS]]`、收起 ```uw 區塊）
- `src/ai.js`：協定 `uw/v1`（【航海資料】、行動句、白名單 note／gold／fame／bond）
- 測試：`tests/ai.test.js`、`tests/e2e/m6.e2e.js`（模擬宿主頁）、`tests/e2e/loader.e2e.js`（假 LunaTalk 頁面跑真載入器）
