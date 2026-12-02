// 共用：亂數、日期、四捨五入。瀏覽器掛在 window.UW.core.base，Node 用 require。
(function (root) {
  'use strict';

  // ---- 可存檔的亂數（mulberry32）：狀態是一個整數，存在 save.rng ----
  function rng(state) {
    let s = state >>> 0;
    const r = {
      next() { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; },
      range(a, b) { return a + (b - a) * r.next(); },
      int(a, b) { return a + Math.floor(r.next() * (b - a + 1)); },
      pick(arr) { return arr[Math.floor(r.next() * arr.length)]; },
      chance(p) { return r.next() < p; },
      weighted(obj) { // {key: weight}
        const tot = Object.values(obj).reduce((a, b) => a + Math.max(0, b), 0);
        let x = r.next() * tot;
        for (const [k, w] of Object.entries(obj)) { if (w <= 0) continue; x -= w; if (x < 0) return k; }
        return Object.keys(obj).pop();
      },
      get state() { return s; },
    };
    return r;
  }

  // ---- 日期：只用公曆，每月天數照實（1505 不是閏年） ----
  const MDAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  const leap = y => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  const monthDays = (y, m) => (m === 2 && leap(y) ? 29 : MDAYS[m - 1]);
  function addDays(date, n) {
    let { y, m, d } = date; const crossed = [];
    for (let i = 0; i < n; i++) {
      d++;
      if (d > monthDays(y, m)) { d = 1; m++; if (m > 12) { m = 1; y++; } crossed.push({ y, m }); }
    }
    return { date: { y, m, d }, monthsCrossed: crossed };
  }
  const season = date => Math.floor((date.m - 1) / 3); // 0:1–3月 1:4–6月 2:7–9月 3:10–12月
  const fmt = date => `${date.y}/${String(date.m).padStart(2, '0')}/${String(date.d).padStart(2, '0')}`;
  const dateNum = date => date.y * 10000 + date.m * 100 + date.d;

  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const round = Math.round;
  const GRADE = ['C', 'B', 'A', 'S'];

  const api = { rng, addDays, season, fmt, dateNum, monthDays, clamp, round, GRADE };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else { root.UW = root.UW || {}; root.UW.core = root.UW.core || {}; root.UW.core.base = api; }
})(typeof window !== 'undefined' ? window : globalThis);
