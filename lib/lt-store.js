/* lt-store v1.0 — LunaTalk 面板共用存檔模組（共用模組/lt-store_v1.0.js 原樣複製）
 * 底層 IndexedDB，前面放一層記憶體快取：
 *   - 開機時 await store.ready（一次把這款遊戲的資料全部讀進記憶體）
 *   - 之後 get/set/del 都是同步的，寫入在背景合併送進 IndexedDB
 *   - 舊的 localStorage 存檔會自動搬過來，確認寫入成功後才刪掉舊的
 *   - IndexedDB 打不開時退回 localStorage（跟舊版行為一樣），再不行就只存在記憶體
 * 用法：
 *   const S = LTStore.create('kaiju8', {migrate:['kaiju.','kj.']});
 *   S.onError = e => 顯示「存檔失敗」;
 *   await S.ready;  S.get(k) / S.set(k, 字串) / S.del(k) / S.keys(前綴)
 *   S.mode: 'idb' | 'local' | 'memory'
 */
(function (G) {
  if (G.LTStore) return;
  var DBN = 'yenshijeng-lt-store', ST = 'kv', VER = 1, SEP = '\u0001';
  var dbP = null;

  function openDB() {
    return new Promise(function (res, rej) {
      var done = false, r;
      function fail(e) { if (!done) { done = true; rej(e); } }
      setTimeout(function () { fail(new Error('IndexedDB 開啟逾時')); }, 4000);
      try { r = indexedDB.open(DBN, VER); } catch (e) { fail(e); return; }
      r.onupgradeneeded = function () {
        var db = r.result;
        if (!db.objectStoreNames.contains(ST)) db.createObjectStore(ST);
      };
      r.onsuccess = function () {
        if (done) { try { r.result.close(); } catch (e) {} return; }
        done = true; var db = r.result;
        db.onversionchange = function () { try { db.close(); } catch (e) {} dbP = null; };
        res(db);
      };
      r.onerror = function () { fail(r.error || new Error('IndexedDB 開啟失敗')); };
      r.onblocked = function () { fail(new Error('IndexedDB 被其他分頁鎖住')); };
    });
  }
  function getDB() { if (!dbP) dbP = openDB().catch(function (e) { dbP = null; throw e; }); return dbP; }

  function lsOK() {
    try { localStorage.setItem('__lt_probe', '1'); localStorage.removeItem('__lt_probe'); return true; }
    catch (e) { return false; }
  }
  function lsKeys(prefixes) {
    var o = [];
    try {
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (k && prefixes.some(function (p) { return k.indexOf(p) === 0; })) o.push(k);
      }
    } catch (e) {}
    return o;
  }

  function create(ns, opt) {
    opt = opt || {};
    var P = ns + SEP, prefixes = opt.migrate || [];
    var cache = new Map(), dirty = new Map(), timer = 0, chain = Promise.resolve(), bc = null;
    var S = { ns: ns, mode: 'loading', migrated: 0, lastError: null, onError: null };

    function report(e, where) {
      S.lastError = { at: Date.now(), where: where, msg: String((e && (e.message || e.name)) || e) };
      try { if (S.onError) S.onError(S.lastError); } catch (x) {}
    }

    /* ---- 同步介面 ---- */
    S.get = function (k) { var v = cache.get(k); return v === undefined ? null : v; };
    S.has = function (k) { return cache.has(k); };
    S.keys = function (prefix) {
      var o = []; cache.forEach(function (v, k) { if (!prefix || k.indexOf(prefix) === 0) o.push(k); }); return o;
    };
    S.set = function (k, v) { v = String(v); cache.set(k, v); dirty.set(k, v); schedule(); };
    S.del = function (k) { cache.delete(k); dirty.set(k, null); schedule(); };

    /* ---- 背景寫入 ---- */
    function schedule() {
      if (S.mode === 'loading' || timer) return;
      timer = setTimeout(function () { timer = 0; S.flush(); }, opt.delay == null ? 30 : opt.delay);
    }
    function writeIDB(batch) {
      return getDB().then(function (db) {
        return new Promise(function (res, rej) {
          var tx = db.transaction(ST, 'readwrite'), st = tx.objectStore(ST);
          batch.forEach(function (v, k) { if (v === null) st.delete(P + k); else st.put(v, P + k); });
          tx.oncomplete = function () { res(); };
          tx.onerror = function () { rej(tx.error || new Error('寫入失敗')); };
          tx.onabort = function () { rej(tx.error || new Error('寫入中止')); };
        });
      });
    }
    function writeLocal(batch) {
      batch.forEach(function (v, k) { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); });
      return Promise.resolve();
    }
    function write(batch) {
      if (S.mode === 'idb') return writeIDB(batch);
      if (S.mode === 'local') return writeLocal(batch);
      return Promise.resolve();
    }
    S.flush = function () {
      if (timer) { clearTimeout(timer); timer = 0; }
      if (S.mode === 'loading' || !dirty.size) return chain;
      var batch = dirty; dirty = new Map();
      chain = chain.then(function () { return write(batch); }).then(function () {
        if (bc) { var o = {}; batch.forEach(function (v, k) { o[k] = v; }); try { bc.postMessage(o); } catch (e) {} }
      }, function (e) {
        batch.forEach(function (v, k) { if (!dirty.has(k)) dirty.set(k, v); });
        report(e, 'write');
      });
      return chain;
    };

    /* ---- 開機：讀取＋搬家 ---- */
    function readAll(db) {
      return new Promise(function (res, rej) {
        var out = [], tx = db.transaction(ST, 'readonly'), st = tx.objectStore(ST);
        var rq = st.openCursor(IDBKeyRange.bound(P, P + '￿'));
        rq.onsuccess = function () {
          var c = rq.result;
          if (c) { out.push([String(c.key).slice(P.length), c.value]); c.continue(); } else res(out);
        };
        rq.onerror = function () { rej(rq.error); };
      });
    }
    function migrate() {
      if (!prefixes.length || !lsOK()) return Promise.resolve();
      var moved = new Map();
      lsKeys(prefixes).forEach(function (k) {
        if (cache.has(k) || dirty.has(k)) return;
        var v = localStorage.getItem(k); if (v === null) return;
        cache.set(k, v); moved.set(k, v);
      });
      if (!moved.size) return Promise.resolve();
      return writeIDB(moved).then(function () {
        return getDB().then(readAll);
      }).then(function (rows) {
        var got = new Map(rows);
        moved.forEach(function (v, k) {
          if (got.get(k) === v && opt.removeLegacy !== false) { try { localStorage.removeItem(k); } catch (e) {} }
        });
        S.migrated = moved.size;
      }).catch(function (e) {
        moved.forEach(function (v, k) { if (!dirty.has(k)) dirty.set(k, v); });
        report(e, 'migrate');
      });
    }
    function loadLocal() {
      lsKeys(prefixes).forEach(function (k) { if (!dirty.has(k)) cache.set(k, localStorage.getItem(k)); });
    }

    S.ready = (function () {
      var hasIDB = false; try { hasIDB = !!G.indexedDB; } catch (e) {}
      var p = hasIDB ? getDB().then(readAll) : Promise.reject(new Error('沒有 IndexedDB'));
      return p.then(function (rows) {
        rows.forEach(function (r) { if (!dirty.has(r[0])) cache.set(r[0], r[1]); });
        S.mode = 'idb';
        return migrate();
      }, function (e) {
        report(e, 'open');
        if (lsOK()) { S.mode = 'local'; loadLocal(); } else S.mode = 'memory';
      }).then(function () {
        try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (e) {}
        try {
          if (S.mode !== 'memory' && G.BroadcastChannel) {
            bc = new BroadcastChannel('lt-store:' + ns);
            bc.onmessage = function (ev) {
              var o = ev.data || {};
              for (var k in o) { if (dirty.has(k)) continue; if (o[k] === null) cache.delete(k); else cache.set(k, o[k]); }
            };
          }
        } catch (e) {}
        S.flush();
        return S;
      });
    })();

    S.usage = function () {
      var bytes = 0; cache.forEach(function (v, k) { bytes += (k.length + v.length) * 2; });
      var r = { mode: S.mode, keys: cache.size, approxKB: Math.round(bytes / 1024) };
      if (!(navigator.storage && navigator.storage.estimate)) return Promise.resolve(r);
      return navigator.storage.estimate().then(function (e) { r.originUsage = e.usage; r.originQuota = e.quota; return r; }, function () { return r; });
    };

    function flushNow() { try { S.flush(); } catch (e) {} }
    G.addEventListener('pagehide', flushNow);
    document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'hidden') flushNow(); });
    return S;
  }

  G.LTStore = { version: '1.0', create: create };
})(window);
