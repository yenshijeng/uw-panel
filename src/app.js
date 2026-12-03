// 面板外殼：載入資料、存檔、復原、分頁與各設施畫面
(function () {
  'use strict';
  const APP_VER = '0.6.1（M6）';
  const DATA_FILES = ['goods', 'categories', 'ships', 'zones', 'ports', 'discoveries', 'treasureSpots', 'factions', 'companions', 'girls', 'informants', 'ruins', 'treasures', 'boosters', 'specials', 'rules', 'ruinRules'];
  const KEY = 'uw1_save', UNDO = 'uw1_undo', UNDO_MAX = 20;
  const AI = UW.ai, G = UW.game, SL = UW.sail, BT = UW.battle, W = UW.world, B = UW.core.base, F = UW.core.fleet, E = UW.core.econ, V = UW.core.voyage;
  const $app = document.getElementById('app');
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const N = n => G.fmtN(Math.round(n));

  const EMB = window.parent !== window, CIDX = 'uw.cidx', CPRE = 'uw.c.', CKEEP = 6;
  let busy = false, storyBlocks = [], storyBtns = [], pendingConv = null, booted = false, queued = [];
  let D = null, KS = null, S = null, ui = { tab: EMB ? 'story' : 'port', fac: null, err: null, region: null, selZone: null, btMove: 'hold', btTarget: -1 };

  // ---------------- 開機 ----------------
  async function boot() {
    try {
      const v = '?v=' + APP_VER.replace(/\D/g, '');
      const arr = await Promise.all(DATA_FILES.map(f => fetch('data/' + f + '.json' + v).then(r => { if (!r.ok) throw new Error(f + '.json ' + r.status); return r.json(); })));
      D = {}; DATA_FILES.forEach((f, i) => { D[f] = arr[i]; });
    } catch (e) {
      $app.innerHTML = `<div class="banner">資料載入失敗：${esc(e.message)}。請用網址開啟（GitHub Pages 或本機伺服器），不能直接雙擊 index.html。</div>`;
      return;
    }
    KS = LTStore.create('uw', {});
    KS.onError = e => { ui.err = `存檔失敗（${e.where}：${e.msg}）。請到「設定」匯出存檔。`; render(); };
    await KS.ready;
    const raw = KS.get(KEY);
    if (raw) { try { S = AI.ensure(JSON.parse(raw)); } catch (e) { ui.err = '存檔損毀，無法讀取。'; } }
    if (KS.mode === 'memory') ui.err = '這個瀏覽器無法存檔，關掉頁面就會遺失進度，請記得匯出。';
    window.__uw = { get S() { return S; }, D, KS, G, AI };
    render();
    booted = true; post({ t: 'hello' }); if (!S) post({ t: 'want', open: true }); arm(); pendingHint();
    queued.splice(0).forEach(onBridge);
  }

  // ---------------- 與載入器溝通（LunaTalk 卡片裡才有） ----------------
  function post(m) { if (EMB) try { window.parent.postMessage(Object.assign({ uw: 1 }, m), '*'); } catch (e) {} }
  function arm() { if (S && !S.battle) post({ t: 'arm', text: AI.snapshot(D, S), tail: '' }); else post({ t: 'arm', off: true }); }
  function pendingHint() { const n = S && S.aiPending ? S.aiPending.length : 0; post({ t: 'hint', s: n ? n + ' 件待確認' : '' }); }
  function sendToAI(text) {
    if (!EMB) { toast('目前是獨立網頁模式，要從 LunaTalk 卡片打開面板才能送給 AI', true); return false; }
    arm(); post({ t: 'fill', text, send: true, keep: false }); return true;
  }
  function backupConv() {
    if (!S || !S.cid) return;
    KS.set(CPRE + S.cid, JSON.stringify(S));
    let idx = []; try { idx = JSON.parse(KS.get(CIDX) || '[]'); } catch (e) {}
    idx = idx.filter(x => x !== S.cid); idx.push(S.cid);
    while (idx.length > CKEEP) KS.del(CPRE + idx.shift());
    KS.set(CIDX, JSON.stringify(idx));
  }
  window.addEventListener('message', e => {
    const d = e.data; if (!d || d.uw !== 1 || e.source !== window.parent) return;
    if (!booted) { queued.push(d); return; }
    onBridge(d);
  });
  function onBridge(d) {
    if (d.t === 'story') { storyBlocks = d.blocks || []; if (ui.tab === 'story') render(); }
    else if (d.t === 'busy') { busy = !!d.on; if (ui.tab === 'story') render(); }
    else if (d.t === 'consumed') { if (S) { S.recent = []; persist(); if (ui.tab === 'story') render(); } }
    else if (d.t === 'fillres') toast(d.s);
    else if (d.t === 'events') {
      if (!S) return post({ t: 'ingested', id: d.id, status: 'nosave' });
      const r = AI.process(D, S, d.text, d.reply || '', d.id); persist();
      const got = r.auto.filter(x => x.type !== 'note').map(x => x.label), notes = r.auto.filter(x => x.type === 'note').length;
      const msg = [got.length ? '已入帳：' + got.join('、') : '', notes ? `記下 ${notes} 則情報` : '', r.confirm.length ? `${r.confirm.length} 件待確認` : '', r.rejected.length ? `${r.rejected.length} 件未採用` : ''].filter(Boolean).join('；');
      post({ t: 'ingested', id: d.id, status: 'ok', msg, notify: r.confirm.length > 0 || got.length > 0 }); pendingHint();
      if (got.length || r.confirm.length) toast([got.length ? '已入帳：' + got.join('、') : '', r.confirm.length ? `另有 ${r.confirm.length} 件引句對不上，請到「劇情」頁確認` : ''].filter(Boolean).join('；'));
      render();
    } else if (d.t === 'conv') onConv(d.id, d.u);
  }
  function loadConv(id, raw, msg) {
    try { S = AI.ensure(JSON.parse(raw)); } catch (e) { return false; }
    KS.set(KEY, raw); KS.del(UNDO); arm(); pendingHint(); toast(msg); render(); return true;
  }
  function onConv(id, u) {
    if (!id) return;
    const bak = KS.get(CPRE + id);
    if (!S) { if (bak) loadConv(id, bak, '已載入這個對話的進度'); else pendingConv = id; return; }
    if (!S.cid) { S.cid = id; persist(); return; }
    if (S.cid === id) return;
    if (bak) { backupConv(); loadConv(id, bak, '切換到這個對話的進度'); return; }
    ui.conv = id; ui.tab = 'story'; render();
  }

  // ---------------- 存檔與復原 ----------------
  function persist() { S.rev = (S.rev || 0) + 1; S.saved = Date.now(); KS.set(KEY, JSON.stringify(S)); backupConv(); arm(); }
  function undoStack() { try { return JSON.parse(KS.get(UNDO) || '[]'); } catch (e) { return []; } }
  function pushUndo(label) {
    const st = undoStack(); st.push({ label, at: B.fmt(S.date), save: JSON.stringify(S) });
    while (st.length > UNDO_MAX) st.shift();
    KS.set(UNDO, JSON.stringify(st));
  }
  function undo() {
    const st = undoStack(); const last = st.pop(); if (!last) return toast('沒有可以復原的步驟', true);
    S = JSON.parse(last.save); KS.set(UNDO, JSON.stringify(st)); persist(); render(); toast(`已復原：${last.label}`);
  }
  // 執行一個動作：先存復原點；失敗就不留復原點
  function act(label, fn) {
    const before = JSON.stringify(S);
    const r = fn();
    if (!r || !r.ok) { S = JSON.parse(before); toast(r ? r.msg : '失敗', true); return r; }
    const st = undoStack(); st.push({ label, at: B.fmt(JSON.parse(before).date), save: before });
    while (st.length > UNDO_MAX) st.shift(); KS.set(UNDO, JSON.stringify(st));
    persist(); render(); toast(r.msg); return r;
  }

  let tt = 0;
  function toast(msg, bad) {
    const t = document.getElementById('toast'); t.textContent = msg; t.className = 'toast show' + (bad ? ' bad' : '');
    clearTimeout(tt); tt = setTimeout(() => { t.className = 'toast'; }, 2600);
  }

  // ---------------- 畫面 ----------------
  function render() {
    if (!D) return;
    if (!S) { $app.innerHTML = viewStart(); return; }
    const att = S.loc.docked ? G.attitudeFor(D, S, S.loc.port) : null;
    const fl = F.fleetTotals(D, S.fleet);
    let body = '';
    if (ui.tab === 'port') body = viewPort();
    else if (ui.tab === 'fleet') body = viewFleet();
    else if (ui.tab === 'ledger') body = viewLedger();
    else if (ui.tab === 'story') body = viewStory();
    else if (ui.tab === 'map') body = viewMap();
    else if (ui.tab === 'set') body = viewSettings();
    $app.innerHTML = `
      ${ui.err ? `<div class="banner">${esc(ui.err)}</div>` : ''}
      <div class="top">
        <div class="spread"><div class="loc">${esc(S.loc.docked ? S.loc.port : '⛵ ' + S.loc.zone)}${att ? `<span class="att ${att}">${att}</span>` : ''}</div>
          <button class="ghost small" data-a="undo" title="復原上一步">↶ 復原</button></div>
        <div class="bar">
          <span>📅 <b>${B.fmt(S.date)}</b></span><span>💰 <b class="gold">${N(S.gold)}</b></span>
          <span>名聲 <b>${N(S.fame)}</b></span><span>惡名 <b>${S.infamy}</b></span>
          <span>補給 <b>${N(S.supply)}</b> 人天</span><span>水手 <b>${fl.sailors}</b>/${fl.crewMax}</span>
          <span>貨艙 <b>${fl.cargoUsed}</b>/${fl.cargoCap}</span>${S.loc.docked ? '' : `<span>士氣 <b>${S.morale}</b></span><span>航海 <b>${S.seaDays}</b> 天</span>`}
        </div>
      </div>
      ${S.pendingDefense && !S.battle ? `<div class="card evt"><h3>⚠ ${esc(S.pendingDefense.faction)}進攻${esc(S.pendingDefense.port)}！</h3><p class="muted">武裝度不夠擋下（攻擊值 ${N(S.pendingDefense.atk)}）。迎戰：和該勢力的分艦隊海戰，贏了就守住；放棄：佔有率 −10%。</p>
        <div class="row"><button data-a="defend" data-v="1">迎戰</button><button class="ghost" data-a="defend" data-v="0">放棄</button></div></div>` : ''}
      ${S.over ? `<div class="banner">遊戲結束（${esc(S.over.date)}）：${esc(S.over.reason)}。可以到「設定」重新開始，或按「復原」回到前一步。</div>` : ''}
      ${body}
      <div class="ver">大航海時代 1505 面板 ${APP_VER} · 存檔 v${S.ver} · lt-store ${LTStore.version}（${KS.mode}）</div>
      <nav class="tabs"><div class="in">
        ${[['port', S.loc.docked ? '⚓ 港口' : '🌊 航行'], ['map', '🗺 航海圖'], ['fleet', '⛵ 艦隊'], ['ledger', '📜 帳簿'], ['story', '💬 劇情' + ((S.aiPending || []).length || S.recent.some(e => e.level === 'narrate') ? '•' : '')], ['set', '⚙ 設定']].map(([k, t]) => `<button class="${ui.tab === k ? 'on' : ''}" data-a="tab" data-v="${k}">${t}</button>`).join('')}
      </div></nav>`;
  }

  // ---------- 開局 ----------
  function viewStart() {
    const ports = Object.values(D.ports).filter(p => p.level >= 4 && !p.needDiscover && (p.facilities || []).includes('交易所') && p.shipyard && p.shipyard.mode !== 'repair');
    const byR = {}; for (const p of ports) (byR[p.region] = byR[p.region] || []).push(p);
    return `<div class="hero-start">
      <h1 class="center">大航海時代 1505</h1>
      <p class="muted center">船長登記：寫下名字、船名，選好身分與出身港。</p>
      <p class="muted center">交易、航行、海戰與所有數字都在這本航海日誌裡計算；港口的人與海上的故事，交給聊天裡的 AI。</p>
      ${ui.err ? `<div class="banner">${esc(ui.err)}</div>` : ''}
      <div class="card">
        <div class="field"><label>船長名字</label><input id="ng-name" maxlength="16" placeholder="例：阿爾瓦羅"></div>
        <div class="field"><label>旗艦名字</label><input id="ng-ship" maxlength="16" placeholder="不填則用船型名"></div>
        <div class="field"><label>性別（給 AI 用）</label><select id="ng-gender"><option>男</option><option>女</option><option value="">不指定</option></select></div>
        <div class="field"><label>身分</label><select id="ng-id">${G.IDENTITIES.map(x => `<option>${x}</option>`).join('')}</select>
          <span class="muted" id="ng-id-note"></span></div>
        <div class="field"><label>開局港（國籍＝該港政權）</label><select id="ng-port">
          ${Object.entries(byR).map(([r, ps]) => `<optgroup label="${esc(r)}">${ps.map(p => `<option value="${esc(p.name)}" ${p.name === '里斯本' ? 'selected' : ''}>${esc(p.name)}（${esc(G.nationOf(p.regime) || '—')}）</option>`).join('')}</optgroup>`).join('')}
        </select></div>
        <div class="field"><label>主角擅長的職位（B 級）</label><select id="ng-role">${['航海長', '主計', '砲術長', '衝鋒隊長', '船醫', '參謀', '瞭望手', '副官'].map(x => `<option>${x}</option>`).join('')}</select></div>
        <p class="muted">開局：${N(G.START.gold)} 金、一艘本國的小型船、水手到操船下限的 1.5 倍、30 天補給。【草案值】</p>
        <button data-a="newgame" style="width:100%">出航</button>
      </div>
      <div class="card sub"><div class="spread"><span class="muted">已有存檔？</span><button class="ghost small" data-a="import">匯入存檔</button></div></div>
      <div class="ver">面板 ${APP_VER} · lt-store ${LTStore.version}（${KS.mode}）</div>
    </div>`;
  }
  const ID_NOTE = { 商人: '打聽半價；開局港佔有率 5%，背 1 萬債務', 探險家: '報告報酬 ×1.2；補給消耗 +10%', 軍人: '持有私掠許可；白刃戰力 ×1.1', 海盜: '可劫掠；開局惡名 10；多數港口態度降一級', 貴族: '開局名聲 500；本國港口歡迎；惡名加倍' };

  // ---------- 港口 ----------
  const FAC_ORDER = ['碼頭', '交易所', '造船廠', '酒館', '商館', 'RELIGION', 'LORD', '王宮', '學會', '書庫', '古董商'];
  const RELIGION = ['教會', '清真寺', '寺院', '神社', '祭壇'];
  const LORD = ['領主府', '總督府', '府衙', '奉行所', '鎮長府', '謝赫宅', '酋長屋', '頭人屋', '庄屋', '村長宅'];
  function facilities() {
    const p = D.ports[S.loc.port];
    const list = (p.facilities || []).map(f => f.replace(/（.+）/, ''));
    const out = [];
    for (const f of list) {
      const key = RELIGION.includes(f) ? 'RELIGION' : LORD.includes(f) ? 'LORD' : f;
      if (!out.some(o => o.key === key)) out.push({ key, label: f });
    }
    return out.sort((a, b) => FAC_ORDER.indexOf(a.key) - FAC_ORDER.indexOf(b.key));
  }
  function viewPort() {
    if (S.battle) return viewBattle();
    if (!S.loc.docked) return viewSea();
    const p = D.ports[S.loc.port];
    const facs = facilities();
    if (!ui.fac || !facs.some(f => f.key === ui.fac)) ui.fac = facs[0].key;
    const inner = { 碼頭: facDock, 交易所: facMarket, 造船廠: facShipyard, 酒館: facTavern, 商館: facGuild, RELIGION: facReligion, LORD: facLord, 王宮: facPalace, 學會: facAcademy, 書庫: facAcademy, 古董商: facAntique }[ui.fac];
    return `
      <div class="card sub"><div class="muted">${esc(p.region)}・${esc(p.zone)}｜${p.level} 級（${esc({ capital: '首都級', large: '大港', medium: '中港', small: '小港', village: '補給村', smuggler: '走私港', hidden: '隱藏港' }[p.size])}）｜${esc(p.regime)}｜${esc(p.culture)}文化圈</div>
        ${p.notes.length ? `<div class="muted">${esc(p.notes.join('；'))}</div>` : ''}</div>
      <div class="chips" style="margin-bottom:10px">${facs.map(f => `<button class="chip ${ui.fac === f.key ? 'on' : ''}" data-a="fac" data-v="${f.key}">${esc(f.label)}</button>`).join('')}</div>
      ${inner ? inner(p) : ''}
      ${AI.talkText(D, S, ui.fac, (facs.find(f => f.key === ui.fac) || {}).label) ? `<div class="card sub"><div class="spread"><span class="muted">想在這裡和人說說話？交給 AI 演出，不會改變數字。</span><button class="ghost small" data-a="talk">💬 交談</button></div></div>` : ''}`;
  }

  function facDock(p) {
    const cap = G.fleetSupplyCap(D, S), room = cap - S.supply;
    const fl = F.fleetTotals(D, S.fleet);
    const daysLeft = fl.sailors ? Math.floor(S.supply / fl.sailors) : '—';
    const u = G.supplyPrice(D, S, false);
    const citrusOK = S.knowledge.includes('柑橘');
    return `<div class="card"><h2>碼頭</h2>
      <div class="spread"><span>補給 <b>${N(S.supply)}</b> / ${N(cap)} 人天（約 ${daysLeft} 天）${S.citrusSupply ? '<span class="tag ok">含柑橘</span>' : ''}</span></div>
      <p class="muted">每人天 ${u.toFixed(2)} 金${citrusOK ? `；含柑橘 ${G.supplyPrice(D, S, true).toFixed(2)} 金（免疫壞血病）` : ''}。</p>
      <div class="row"><input type="number" id="sup-n" min="1" value="${Math.max(0, room)}">
        ${citrusOK ? '<label><input type="checkbox" id="sup-c"> 含柑橘</label>' : ''}
        <button data-a="supply">購買</button><button class="ghost" data-a="supply-full">補滿</button></div>
    </div>
    <div class="card"><h3>停泊等待</h3><p class="muted">等季風轉向用。停泊中不扣補給；跨月時照常月結（M5 接上）。行情在離港前不變。</p>
      <div class="row"><input type="number" id="wait-n" min="1" max="90" value="7"><span>天</span><button class="ghost" data-a="wait">等待</button></div></div>
    <div class="card"><h3>出港</h3><p class="muted">到「航海圖」選目的港或海域，看預估天數與補給後出港。</p>
      <div class="row"><button data-a="tab" data-v="map">打開航海圖</button>${S.visit && S.visit.prayed ? '<span class="tag ok">已祈禱</span>' : ''}</div></div>`;
  }

  function facMarket(p) {
    const v = S.visit;
    const buyRows = Object.keys(v.buy).map(g => {
      const q = G.buyQuote(D, S, g, 1); const own = G.totalCargo(S, g);
      return `<tr><td>${esc(g)}${D.goods[g].spoil ? `<span class="tag">${D.goods[g].spoil}天腐壞</span>` : ''}</td><td class="n">${q.unit}</td><td class="n">${v.supplyLeft[g]}</td><td class="n">${own || ''}</td>
        <td class="n"><input type="number" min="1" id="b-${esc(g)}" placeholder="0"> <button class="small" data-a="buy" data-v="${esc(g)}">買</button> <button class="small ghost" data-a="buymax" data-v="${esc(g)}">最多</button></td></tr>`;
    }).join('');
    const cargo = G.cargoSummary(D, S);
    const sellRows = cargo.map(c => {
      const q = G.sellQuote(D, S, c.good, 1);
      return `<tr><td>${esc(c.good)}${c.contra ? '<span class="tag red">違禁</span>' : ''}</td><td class="n">${c.qty}</td><td class="n">${c.avg}</td>
        <td class="n">${q.ok ? `<b>${q.unit}</b>` : '<span class="tag red">拒收</span>'}</td>
        <td class="n">${q.ok ? `<input type="number" min="1" id="s-${esc(c.good)}" value="${c.qty}"> <button class="small" data-a="sell" data-v="${esc(c.good)}">賣</button>` : ''}</td></tr>`;
    }).join('');
    const fl = F.fleetTotals(D, S.fleet);
    return `<div class="card"><h2>交易所</h2>
      ${v.contraband ? '<div class="banner" style="background:#7a3b2e">這裡買到的貨，出港後就是違禁品。</div>' : ''}
      <p class="muted">貨艙 ${fl.cargoUsed}/${fl.cargoCap}（輕 1、中 2、重 4）。這次停泊期間價格不變。</p>
      ${buyRows ? `<table><tr><th>特產</th><th class="n">單價</th><th class="n">供給</th><th class="n">持有</th><th class="n">買進</th></tr>${buyRows}</table>` : '<p class="muted">這裡沒有可買的商品。</p>'}
    </div>
    <div class="card"><h3>賣出</h3>
      ${sellRows ? `<table><tr><th>貨物</th><th class="n">數量</th><th class="n">均價</th><th class="n">賣價</th><th class="n">賣出</th></tr>${sellRows}</table>
      <p class="muted">賣價只報價格，不說需求等級（打聽在商館）。超過這港供給上限的部分會打折。</p>` : '<p class="muted">船上沒有貨物。</p>'}
    </div>`;
  }

  const SLOT_NAME = { cargo: '貨艙', supply: '糧水', crew: '水兵', gun: '砲座' };
  const SIZE_NAME = { S: '小型', M: '中型', L: '大型', X: '終極' };
  function facShipyard(p) {
    const list = G.shipyardList(D, S);
    const rows = list.map(t => `<tr><td><b>${esc(t.name)}</b><div class="muted">${SIZE_NAME[t.size]}・${{ square: '橫帆', lateen: '縱帆', oar: '槳帆' }[t.rig]}・艙 ${t.slots}×${t.slotCargo}・耐久 ${t.hp}・水手 ${t.crewMin}–${t.crewMax}・船速 ${t.speed}・火力 ${t.firepower}</div><div class="muted">${esc(t.note)}</div></td>
      <td class="n">${N(G.shipPrice(D, S, t))}<br><button class="small" data-a="buyship" data-v="${esc(t.name)}">買</button></td></tr>`).join('');
    const fleet = S.fleet.map((sh, i) => {
      const t = D.ships[sh.type]; const rq = G.repairQuote(D, S, i);
      return `<div class="card sub"><div class="spread"><b>${esc(sh.name)}</b><span class="muted">${esc(t.name)}</span></div>
        <div class="muted">耐久 ${sh.hp}/${t.hp}・賣價約 ${N(Math.round(t.sell * sh.hp / t.hp))}</div>
        <div class="row" style="margin:6px 0">${sh.slots.map((x, k) => `<select data-slot="${i}:${k}">${Object.entries(SLOT_NAME).map(([a, b]) => `<option value="${a}" ${a === x ? 'selected' : ''}>${b}</option>`).join('')}</select>`).join('')}</div>
        <div class="row">
          <button class="small ghost" data-a="refit" data-v="${i}">改裝（每格 ${N(t.refitPerSlot)}，3 天）</button>
          <button class="small ghost" data-a="repair" data-v="${i}" ${rq.days ? '' : 'disabled'}>修理${rq.days ? `（${N(rq.cost)}、${rq.days} 天）` : ''}</button>
          <button class="small danger" data-a="sellship" data-v="${i}" ${S.fleet.length > 1 ? '' : 'disabled'}>賣掉</button></div></div>`;
    }).join('');
    return `<div class="card"><h2>造船廠</h2>
      ${p.shipyard.mode === 'repair' ? '<p class="muted">這裡只能修理。</p>' : rows ? `<p class="muted">艦隊 ${S.fleet.length}/${D.rules.fleetMax} 艘。新船沒有水手，買完到酒館招募。終極船在指定港口建造（M5）。</p>
        <div class="row" style="margin-bottom:6px"><label>新船名</label><input id="ship-name" maxlength="16" placeholder="不填則自動命名"></div>
        <table>${rows}</table>` : '<p class="muted">這裡沒有可買的船。</p>'}
    </div>${ultimateCard()}${fleet}`;
  }
  function ultimateCard() {
    const u = W.ultimateList(D, S); if (!u.length) return '';
    return `<div class="card"><h3>終極船建造</h3>${u.map(x => `<div class="spread" style="padding:4px 0"><span><b>${esc(x.type)}</b><div class="muted">發展度 ${N(x.curDev)}/${N(x.dev)}・武裝度 ${N(x.curArm)}/${N(x.arm)}${x.story ? '・需寶船劇情線' : ''}</div></span>
      <button class="small" data-a="ultimate" data-v="${esc(x.type)}" ${x.ok ? '' : 'disabled'}>${N(x.price)}</button></div>`).join('')}
      <p class="muted">發展度靠商業投資、武裝度靠軍事投資提高。</p></div>`;
  }

  function facTavern(p) {
    const fl = F.fleetTotals(D, S.fleet);
    const room = fl.crewMax - fl.sailors;
    const minNeed = Math.max(0, fl.crewMin - fl.sailors);
    const rec = G.recruitable(D, S);
    const people = G.tavernPeople(D, S);
    return `<div class="card"><h2>酒館</h2>
      <h3>招募水手</h3><p class="muted">每人 ${D.rules.sailorCost} 金，不領月薪，只吃補給。目前 ${fl.sailors}/${fl.crewMax}，操船下限 ${fl.crewMin}${minNeed ? `（還差 ${minNeed}）` : ''}。</p>
      <div class="row"><input type="number" id="hire-n" min="1" value="${minNeed || Math.min(room, 10)}"><button data-a="hire">招募</button>
        ${minNeed ? `<button class="ghost" data-a="hire-min">補到下限</button>` : ''}<button class="ghost" data-a="hire-full" ${room ? '' : 'disabled'}>補滿（${room}）</button></div></div>
    ${rec.length ? `<div class="card"><h3>可招募的夥伴</h3>${rec.map(c => `<div class="card sub">
        <div class="spread"><b>${esc(c.name)}</b>${c.romance ? '<span class="tag">可發展感情</span>' : ''}</div>
        <div class="muted">${esc(c.profile)}｜擅長 ${Object.entries(c.roles).map(([r, g]) => `${r} ${g}`).join('、')}｜月薪 ${N(c.pay)}</div>
        <div class="row" style="margin-top:6px">${c.can ? `<button class="small" data-a="recruit" data-v="${esc(c.name)}">邀請入隊</button>` : `<span class="muted">需要名聲「${esc(G.fameLevel(D, c.gate))}」</span>`}</div></div>`).join('')}</div>` : ''}
    ${people.length ? `<div class="card"><h3>酒館裡的人</h3>${people.map(x => `<div class="spread" style="padding:4px 0">
        <span>${esc(x.role)}「${esc(x.name)}」</span><button class="small ghost" data-a="drink" data-v="${esc(x.name)}">請喝一杯（50）</button></div>`).join('')}
        <p class="muted">請喝一杯會把這段交給 AI 演出。</p></div>` : ''}
    ${tavernExtra(p)}`;
  }
  function tavernExtra(p) {
    const inf = W.informantHere(D, S); const girls = W.girlHere(D, S);
    const disc = S.fame >= 6000 ? 0.8 : 1;
    let h = '';
    if (inf) {
      const b = W.currentBounty(D, S, inf);
      h += `<div class="card"><h3>情報提供者「${esc(inf.name)}」</h3><p class="muted">負責${esc(inf.region)}${disc < 1 ? '・名聲「著名」8 折' : ''}</p>
        ${inf.clues.map(c => `<div class="spread" style="padding:3px 0"><span>線索「${esc(c.discovery)}」</span>${S.cluesHeld.includes(c.discovery) ? '<span class="tag ok">已有</span>' : `<button class="small" data-a="clue" data-v="${esc(c.discovery)}">${N(Math.round(c.price * disc))}</button>`}</div>`).join('')}
        <div class="spread" style="padding:3px 0"><span>本區隨機發現物在哪一格</span><button class="small ghost" data-a="hint">${N(Math.round(300 * disc))}</button></div>
        <div class="spread" style="padding:3px 0"><span>敵對勢力在本區的份額</span><button class="small ghost" data-a="intel">${N(Math.round(2000 * disc))}</button></div>
        <div class="spread" style="padding:3px 0"><span>懸賞目標${b ? `（懸賞 ${N(b.reward)}）` : ''}</span>${(S.bounties || []).some(x => b && x.name === b.name) ? '<span class="tag ok">已知</span>' : `<button class="small ghost" data-a="bounty">${N(Math.round(500 * disc))}</button>`}</div></div>`;
    }
    const treasures = S.items.filter(x => D.treasures[x.name]);
    for (const g of girls) {
      const fit = treasures.filter(x => D.treasures[x.name].cat === g.likes);
      h += `<div class="card"><h3>酒館女郎「${esc(g.name)}」</h3><p class="muted">喜歡${esc(g.likes)}類的寶物${S.girlsGifted.includes(g.name) ? '・已送過禮' : ''}</p>
        ${fit.length ? `<div class="row"><select id="gift-${esc(g.name)}">${fit.map(x => `<option>${esc(x.name)}</option>`).join('')}</select><button class="small" data-a="gift" data-v="${esc(g.name)}">送給她</button></div>` : '<p class="muted">你沒有她喜歡的寶物。</p>'}</div>`;
    }
    const owed = S.companions.filter(c => c.unpaid);
    if (owed.length) h += `<div class="card evt"><h3>欠薪</h3><p>${owed.map(c => esc(c.name)).join('、')}暫停職位效果。</p><button data-a="payowed">補發</button></div>`;
    const ps = S.ports[p.name];
    if (ps && ps.share) h += `<div class="card"><h3>計謀</h3><p class="muted">需要參謀；每次 2,000 金。成功率＝參謀欄（${G.roleGrade(D, S, '參謀') ? Math.round(D.rules.strategist[G.roleGrade(D, S, '參謀')] * 100) + '%' : '沒有參謀'}）。失敗會惡化與這港主要對手的關係。</p>
      <div class="row"><button class="small ghost" data-a="scheme" data-v="slander" ${G.roleGrade(D, S, '參謀') ? '' : 'disabled'}>中傷（下次月結不受反擊）</button><button class="small ghost" data-a="scheme" data-v="bribe" ${G.roleGrade(D, S, '參謀') ? '' : 'disabled'}>收買（佔有率 +5%）</button></div></div>`;
    const warF = Object.values(D.factions).filter(f => f.base === p.name && W.rel(S, f.name) === '交戰');
    for (const f of warF) h += `<div class="card"><h3>與${esc(f.name)}停戰</h3><p class="muted">停戰金 ${N(W.ceasefireCost(D, S, f.name))}（本海域各港 發展度 × 佔有率 × 3）。</p><button class="ghost" data-a="ceasefire" data-v="${esc(f.name)}">付錢停戰</button></div>`;
    return h;
  }

  function facGuild(p) {
    const same = Object.values(D.ports).filter(x => x.region === p.region && x.name !== p.name && (x.facilities || []).includes('交易所') && (!x.needDiscover || S.discoveries.includes(x.name)));
    const st = S.ports[p.name];
    const per = D.rules.investPer1pct[p.level];
    const hasGuild = (p.facilities || []).includes('商館');
    const known = Object.entries(S.inquiries).filter(([n]) => D.ports[n].region === p.region);
    return `${hasGuild ? `<div class="card"><h2>商館</h2>
      <h3>打聽需求</h3><p class="muted">同一海域內一個港口的全部需求度，${S.hero.identity === '商人' ? '商人半價 250' : '500'} 金（依入港態度增減）。結果記在帳簿。</p>
      <div class="row"><select id="inq-port">${same.map(x => `<option ${S.inquiries[x.name] ? '' : ''}>${esc(x.name)}</option>`).join('')}</select><button data-a="inquire">打聽</button></div>
      ${known.length ? `<p class="muted">已打聽：${known.map(([n, r]) => `${esc(n)}（${esc(r.date)}）`).join('、')}</p>` : ''}</div>` : ''}
    <div class="card"><h3>商業投資</h3>
      ${per ? `<p class="muted">每 1% 需要 ${N(per)} 金；同一筆投資每 20 金發展度 +1。佔有率最多 ${st && st.lordOK ? 100 : D.rules.shareCap}%${st && st.lordOK ? '' : '（突破 90% 要完成領主府任務，M5）'}。</p>
      <p>目前佔有率 <b>${st ? st.share : 0}%</b>・發展度 ${N(st ? st.dev : p.dev || 0)}</p>
      <div class="row"><input type="number" id="inv-n" min="${per}" step="${per}" value="${per * 5}"><button data-a="invest">投資</button></div>` : '<p class="muted">這個港口不能投資。</p>'}
    </div>
    ${hasGuild ? `<div class="card"><h3>借款</h3><p class="muted">上限＝船價總和 × 50%；月息 3%，月結付現；逾期扣押一艘船。可再借 ${N(G.loanLimit(D, S))}。</p>
      <div class="row"><input type="number" id="loan-n" min="1" value="${Math.min(G.loanLimit(D, S), 5000)}"><select id="loan-m">${[3, 6, 9, 12].map(m => `<option value="${m}">${m} 個月</option>`).join('')}</select><button class="ghost" data-a="borrow">借款</button></div>
      ${S.loans.map((l, i) => `<div class="spread" style="margin-top:6px"><span>${N(l.amount)}（${esc(l.from)}，${B.fmt(l.due)} 到期）</span><button class="small" data-a="repay" data-v="${i}">還清</button></div>`).join('')}</div>` : ''}`;
  }

  function facLord(p) {
    const lord = W.hasLord(p); const t = W.task(D, S); const ps = S.ports[p.name]; const tk = S.tasks && S.tasks[p.name];
    const per = D.rules.investPer1pct[p.level]; const att = G.attitudeFor(D, S, p.name);
    const lab = facilities().find(f => f.key === 'LORD').label;
    const facs = Object.values(D.factions).filter(f => !(S.factions[f.name] && S.factions[f.name].destroyed));
    return `<div class="card"><h2>${esc(lab)}</h2>${p.lord ? `<p class="muted">${p.lord.kind === 'lord' ? '領主' : '首領'}：${esc(p.lord.name)}</p>` : ''}
      <h3>突破 90% 的任務</h3>
      ${!t ? '<p class="muted">這裡沒有任務。</p>' : ps && ps.lordOK ? '<p><span class="tag ok">已得到領主認可</span>佔有率可以到 100%。</p>' :
        `<p>${esc(t.text)}${t.hard ? '<span class="tag red">刁難 ×2</span>' : ''}</p>
         ${!tk ? `<button data-a="task-accept">接下任務</button>` : ['tribute', 'deliver', 'treasure'].includes(t.type) ? `<button data-a="task-submit">交付</button>` : `<p class="muted">任務進行中：${t.type === 'subdue' ? '在本海域打贏同級以上的海盜就完成' : `把船護送到${esc(t.to)}`}。</p>`}`}
    </div>
    <div class="card"><h3>軍事投資</h3>${per ? `<p class="muted">每 1% ${N(per)} 金；同一筆每 20 金武裝度 +1。目前佔有率 ${ps ? ps.share : 0}%・武裝度 ${N(ps ? ps.arm : p.arm || 0)}。</p>
      <div class="row"><input type="number" id="minv-n" min="${per}" step="${per}" value="${per * 5}"><button data-a="minvest">投資</button></div>` : '<p class="muted">這裡不能投資。</p>'}</div>
    ${lord ? `<div class="card"><h3>文書</h3>
      <div class="row"><button class="ghost" data-a="license" ${att === '刁難' ? 'disabled' : ''}>私掠許可（${N(W.DRAFT.licensePrice)}）</button><button class="ghost" data-a="pardon" ${att === '刁難' || (!S.infamy && !(S.flags && S.flags.mingTomb)) ? 'disabled' : ''}>赦免狀（${N(W.DRAFT.pardonPrice)}，惡名 −30）</button></div>
      ${att === '刁難' ? '<p class="muted">入港態度「刁難」：不發私掠許可與赦免狀。</p>' : ''}</div>` : ''}
    ${lord && ['large', 'capital'].includes(p.size) ? `<div class="card"><h3>宣戰</h3><div class="row"><select id="war-f">${facs.filter(f => W.rel(S, f.name) !== '交戰').map(f => `<option value="${esc(f.name)}">${esc(f.name)}（${esc(f.region)}・${esc(W.rel(S, f.name))}）</option>`).join('')}</select><button class="danger" data-a="war">宣戰</button></div>
      <p class="muted">交戰後才能攻打對方持有的港口；不宣而戰惡名 +20。</p></div>` : ''}`;
  }
  function facPalace(p) {
    const list = W.reportable(D, S, 'palace');
    return `<div class="card"><h2>王宮</h2><p class="muted">${esc(G.nationOf(p.regime))}王室${S.patron ? `・你的贊助人：${esc(S.patron)}` : ''}</p>
      <h3>報告大發現</h3>${list.length ? `<p>${list.map(x => esc(x.name)).join('、')}</p><button data-a="report" data-v="palace">報告（${list.length} 項）</button>` : '<p class="muted">沒有可以報告的大發現。</p>'}
      <h3 style="margin-top:10px">贊助人</h3><p class="muted">名聲「知名」以上可以請一國王宮當贊助人：先給 1 萬資助，之後向該國報告報酬 ×1.5。只能有一個。</p>
      <button class="ghost" data-a="patron" ${S.patron || S.fame < 2000 ? 'disabled' : ''}>請求贊助</button>
      <h3 style="margin-top:10px">爵位</h3><p class="muted">名聲「傳奇」可以受封。</p><button class="ghost" data-a="title" ${S.fame < 15000 ? 'disabled' : ''}>請求冊封</button></div>`;
  }
  function facAcademy(p) {
    const list = W.reportable(D, S, 'academy');
    return `<div class="card"><h2>${esc(facilities().find(f => f.key === ui.fac).label)}</h2>
      <h3>報告發現</h3>${list.length ? `<p>${list.map(x => esc(x.name) + (x.port ? '（港口）' : '')).join('、')}</p><button data-a="report" data-v="academy">報告（${list.length} 項）</button>` : '<p class="muted">沒有可以報告的一般發現。大發現要到王宮報告。</p>'}
      <h3 style="margin-top:10px">遺跡地圖</h3><p class="muted">出售本海域的一張遺跡地圖，3,000 金。</p><button class="ghost" data-a="ruinmap">購買</button></div>`;
  }
  function facAntique(p) {
    const a = W.antiqueStock(D, S); const mine = S.items.filter(x => D.treasures[x.name]);
    return `<div class="card"><h2>古董商</h2><p class="muted">每次來港陳列不同。售價＝變賣價 ×2。物品欄 ${S.items.length}/${D.rules.inventoryMax}。</p>
      ${a.treasures.map(n => `<div class="spread" style="padding:4px 0"><span>${esc(n)} <span class="muted">${esc(D.treasures[n].cat)}・${esc(D.treasures[n].desc)}</span></span><button class="small" data-a="antique-buy" data-v="${esc(n)}">${N(D.treasures[n].sell * 2)}</button></div>`).join('') || '<p class="muted">今天沒有寶物。</p>'}
      ${a.booster ? `<div class="spread" style="padding:4px 0"><span><b>${esc(a.booster)}</b> <span class="muted">職位強化物（${esc(D.boosters[a.booster].role)} +1 級）</span></span><button class="small" data-a="antique-buy" data-v="${esc(a.booster)}">${N(D.boosters[a.booster].source.price)}</button></div>` : ''}</div>
    <div class="card"><h3>賣給古董商</h3>${mine.length ? mine.map(x => `<div class="spread" style="padding:4px 0"><span>${esc(x.name)}</span><button class="small ghost" data-a="antique-sell" data-v="${esc(x.name)}">賣 ${N(D.treasures[x.name].sell)}</button></div>`).join('') : '<p class="muted">沒有寶物。</p>'}</div>`;
  }

  function facReligion(p) {
    return `<div class="card"><h2>${esc(facilities().find(f => f.key === 'RELIGION').label)}</h2>
      <h3>捐獻</h3><p class="muted">每 1,000 金惡名 −5。目前惡名 ${S.infamy}（${esc(G.infamyLevel(D, S.infamy))}）。</p>
      <div class="row"><input type="number" id="don-n" min="1000" step="1000" value="1000"><button class="ghost" data-a="donate" ${S.infamy ? '' : 'disabled'}>捐獻</button></div>
      <h3 style="margin-top:10px">祈禱</h3><p class="muted">出港前祈禱，出港時士氣 +5（每次停泊一次）。</p>
      <button class="ghost" data-a="pray" ${S.visit && S.visit.prayed ? 'disabled' : ''}>${S.visit && S.visit.prayed ? '已祈禱' : '祈禱'}</button></div>`;
  }

  // ---------- 艦隊 ----------
  const ROLES = ['副官', '航海長', '主計', '砲術長', '衝鋒隊長', '船醫', '參謀', '瞭望手', '僚艦艦長'];
  function viewFleet() {
    const ships = S.fleet.map((sh, i) => {
      const t = D.ships[sh.type], st = F.stats(D, sh);
      const cargo = Object.entries(sh.cargo).map(([g, c]) => `${esc(g)}×${c.qty}`).join('、') || '空';
      return `<div class="card">
        <div class="spread"><h3>${sh.flag ? '🚩 ' : ''}${esc(sh.name)}</h3><span class="muted">${esc(t.name)}（${SIZE_NAME[t.size]}）</span></div>
        <div class="hpbar"><i style="width:${Math.round(sh.hp / t.hp * 100)}%"></i></div>
        <div class="muted" style="margin-top:4px">耐久 ${sh.hp}/${t.hp}・水手 ${sh.sailors}/${st.crewMax}（下限 ${st.crewMin}）・火力 ${st.firepower}・貨艙 ${F.cargoUsed(D, sh)}/${st.cargoCap}</div>
        <div class="slots" style="margin:6px 0">${sh.slots.map(x => `<span class="slot ${x}">${SLOT_NAME[x]}</span>`).join('')}</div>
        <div class="muted">貨物：${cargo}</div>
        <div class="row" style="margin-top:6px">
          <input id="rn-${i}" maxlength="16" placeholder="新名字" style="width:120px"><button class="small ghost" data-a="rename" data-v="${i}">改名</button>
          ${sh.flag ? '' : `<button class="small ghost" data-a="flag" data-v="${i}">設為旗艦</button>`}
        </div>
        ${S.fleet.length > 1 ? `<div class="row" style="margin-top:6px"><span class="muted">調水手</span><input type="number" id="mv-${i}" min="1" value="5" style="width:64px"><span class="muted">名到</span>
          <select id="mvto-${i}">${S.fleet.map((o, j) => j === i ? '' : `<option value="${j}">${esc(o.name)}</option>`).join('')}</select><button class="small ghost" data-a="move" data-v="${i}">調派</button></div>` : ''}
      </div>`;
    }).join('');
    const opts = who => `<option value="">（空缺）</option><option value="__hero" ${who === '__hero' ? 'selected' : ''}>${esc(S.hero.name)}（主角）</option>` +
      S.companions.map(c => `<option value="${esc(c.name)}" ${who === c.name ? 'selected' : ''}>${esc(c.name)}（${esc(Object.entries(c.roles).map(([r, g]) => r + g).join('・'))}）</option>`).join('');
    return `${ships}
      <div class="card"><h2>職位</h2><p class="muted">一人一職；主角可以兼任一個（算 B 級）。擔任不擅長的職位算 C 級。</p>
        <table>${ROLES.map(r => `<tr><td>${r}</td><td>${esc(G.roleGrade(D, S, r) || '—')}</td><td class="n"><select data-role="${r}">${opts(S.roles[r])}</select></td></tr>`).join('')}</table>
        ${S.companions.length ? '' : '<p class="muted">還沒有夥伴，到酒館招募。</p>'}</div>
      ${boosterCard()}`;
  }
  function boosterCard() {
    const bs = S.items.filter(x => D.boosters[x.name]); if (!bs.length) return '';
    return `<div class="card"><h3>職位強化物</h3><p class="muted">交給一位夥伴，該職位永久 +1 級；每人限一件，最高 S。</p>
      ${bs.map((x, i) => `<div class="row" style="margin:4px 0"><span>${esc(x.name)}（${esc(D.boosters[x.name].role)}）</span><select id="bst-${i}">${S.companions.filter(c => !c.booster).map(c => `<option>${esc(c.name)}</option>`).join('')}</select><button class="small" data-a="booster" data-v="${i}|${esc(x.name)}">交給他</button></div>`).join('')}</div>`;
  }

  // ---------- 帳簿 ----------
  const DM = { craze: '瘋狂', high: '大量', normal: '普通', low: '降低', refuse: '拒收' };
  function viewLedger() {
    const ports = Object.entries(S.ports);
    return `<div class="card"><h2>${esc(S.hero.name)}</h2>
        <div class="muted">${esc(S.hero.identity)}・${esc(S.hero.nation || '無國籍')}・出身港 ${esc(S.hero.home)}・擅長 ${esc(S.hero.role)} B</div>
        <p>名聲 <b>${N(S.fame)}</b>（${esc(G.fameLevel(D, S.fame))}）・惡名 <b>${S.infamy}</b>（${esc(G.infamyLevel(D, S.infamy))}）・累計交易${S.tradeProfit >= 0 ? '獲利' : '虧損'} ${N(Math.abs(S.tradeProfit))}</p></div>
      <div class="card"><h3>佔有率</h3>${ports.length ? `<table><tr><th>港口</th><th class="n">佔有率</th><th class="n">發展度</th><th class="n">武裝度</th></tr>${ports.map(([n, p]) => `<tr><td>${esc(n)}${p.lordOK ? '<span class="tag ok">領主認可</span>' : ''}</td><td class="n">${p.share}%</td><td class="n">${N(p.dev)}</td><td class="n">${N(p.arm)}</td></tr>`).join('')}</table>` : '<p class="muted">還沒有投資任何港口。</p>'}</div>
      <div class="card"><h3>債務</h3>${S.loans.length ? S.loans.map(l => `<div>${N(l.amount)}（${esc(l.from)}，${B.fmt(l.due)} 到期，月息 ${l.rate * 100}%）${l.note ? `<span class="tag">${esc(l.note)}</span>` : ''}</div>`).join('') : '<p class="muted">無</p>'}</div>
      <div class="card"><h3>夥伴</h3>${S.companions.length ? S.companions.map(c => `<div>${esc(c.name)}・月薪 ${N(c.pay)}・${esc(Object.entries(S.roles).filter(([, w]) => w === c.name).map(([r]) => r).join('') || '未任命')}</div>`).join('') : '<p class="muted">無</p>'}</div>
      <div class="card"><h3>打聽紀錄</h3>${Object.keys(S.inquiries).length ? Object.entries(S.inquiries).map(([n, r]) => `<div style="margin-bottom:8px"><b>${esc(n)}</b> <span class="muted">${esc(r.date)}</span>
        <div class="demand">${Object.entries(r.demand).filter(([, v]) => v !== 'normal').map(([c, v]) => `<span class="dm-${v}">${esc(c)}：${DM[v]}</span>`).join('')}</div></div>`).join('') : '<p class="muted">還沒打聽過。</p>'}</div>
      <div class="card"><h3>文書・知識・物品</h3>
        <div>文書：${S.documents.map(d => esc(d.type)).join('、') || '無'}</div>
        <div>知識：${S.knowledge.map(esc).join('、') || '無'}</div>
        <div>物品：${S.items.map(x => esc(x.name || x)).join('、') || '無'}（上限 ${D.rules.inventoryMax}）</div></div>
      ${S.lastMonth ? `<div class="card"><h3>上次月結（${S.lastMonth.y}/${S.lastMonth.m}）</h3><p class="muted">${esc(S.lastMonth.lines.join('；') || '無事')}</p></div>` : ''}
      <div class="card"><h3>勢力關係</h3>${Object.keys(S.factions).length ? Object.entries(S.factions).map(([f, x]) => `<div>${esc(f)}：<b>${esc(x.relation)}</b>${x.fleetsBeaten ? `・擊敗艦隊 ${x.fleetsBeaten} 次` : ''}${x.leaderBeaten ? '・總帥已敗' : ''}</div>`).join('') : '<p class="muted">都是中立。</p>'}
        ${S.intel ? Object.entries(S.intel).map(([f, x]) => `<div class="muted">${esc(f)}的份額（${esc(x.date)}）：${Object.entries(x.shares).map(([p, v]) => `${esc(p)} ${v}%`).join('、')}</div>`).join('') : ''}</div>
      <div class="card"><h3>任務・懸賞・線索</h3>
        <div>任務：${Object.keys(S.tasks || {}).map(esc).join('、') || '無'}${S.escort ? `・護送中→${esc(S.escort.to)}` : ''}</div>
        <div>懸賞：${(S.bounties || []).map(b => `${esc(b.name)}（${esc(b.zone)}，${N(b.reward)}）`).join('、') || '無'}</div>
        <div>線索與地圖：${S.cluesHeld.map(esc).join('、') || '無'}</div>
        ${(S.notes || []).length ? `<div class="muted">${S.notes.slice(-5).map(esc).join('<br>')}</div>` : ''}</div>
      <div class="card"><h3>發現錄</h3><p class="muted">共 ${S.discoveries.length} 項${S.discoveries.length ? '：' + S.discoveries.slice(-12).map(esc).join('、') : ''}</p></div>
      ${viewLog()}`;
  }

  // ---------- 航行 ----------
  const WIND = { tail: '順風', beam: '側風', close: '逆側風', head: '逆風' };
  function viewSea() {
    if (S.battle) return viewBattle();
    const v = S.voyage;
    const sd = SL.supplyDays(D, S);
    const scurvy = V.scurvyFactor(D, S.seaDays, SL.immune(S));
    const status = `<div class="muted">補給約 ${sd === Infinity ? '—' : sd} 天・士氣 ${S.morale}・連續航海 ${S.seaDays} 天${scurvy < 1 ? `・<span style="color:var(--bad)">壞血病 航速 ×${scurvy}</span>` : ''}${SL.immune(S) ? '<span class="tag ok">柑橘</span>' : ''}</div>`;
    if (!v) {
      const here = D.zones[S.loc.zone];
      const hidden = Object.values(D.ports).filter(p => p.zone === here.name && p.needDiscover && !S.discoveries.includes(p.name)).length;
      return `<div class="card"><h2>停在${esc(here.name)}</h2>${status}
        <p class="muted">${esc(here.region)}・危險度 ${({ safe: '安全', normal: '普通', danger: '危險' })[here.danger]}${here.notes.length ? '・' + esc(here.notes.join('；')) : ''}</p>
        <div class="row"><button data-a="explore">探索（1 天）</button><button class="ghost" data-a="mapzone" data-v="${esc(here.name)}">設定航向</button></div>
        <p class="muted">探索可以找到這片海域尚未發現的港口${hidden ? '' : ''}，以及持有線索的發現物。</p></div>
        ${zoneExtra(here)}
        ${voyageLog()}`;
    }
    const next = v.legs[v.idx];
    const remain = SL.remainingDays(D, S);
    const p = v.pending;
    return `<div class="card"><h2>前往${esc(v.dest.port || v.dest.zone)}</h2>${status}
      <p>第 ${v.days} 天・目前在<b>${esc(S.loc.zone)}</b>${next ? `，下一格 ${esc(next.to)}（${WIND[next.wind[B.season(S.date)]]}）` : ''}・約還要 ${remain} 天</p>
      <div class="muted">航路：${esc([v.from].concat(v.legs.map(l => l.to)).join(' → '))}${v.dest.port ? ' → ' + esc(v.dest.port) : ''}</div></div>
    ${p ? `<div class="card evt"><h3>⚠ ${esc(p.text)}</h3><div class="row">${p.choices.map(([k, t]) => `<button data-a="choose" data-v="${k}">${esc(t)}</button>`).join('')}</div>
      ${p.kind === 'enemy' ? `<p class="muted">我方火力 ${BT.totalFire(D, S.fleet)}／對方 ${BT.totalFire(D, p.enemy.ships)}；我方水手 ${F.fleetTotals(D, S.fleet).sailors}／對方 ${p.enemy.ships.reduce((a, x) => a + x.sailors, 0)}。</p>` : ''}</div>`
      : `<div class="card"><div class="row"><button data-a="advance" style="flex:1">繼續航行</button><button class="ghost" data-a="tab" data-v="map">改航向</button></div>
         <p class="muted">會一直航行到抵達，或遇到需要你決定的事才停下。</p></div>`}
    ${voyageLog()}`;
  }
  // ---------- 海戰 ----------
  const RN = { far: '遠距', mid: '中距', board: '接舷' };
  function shipRow(x, i, enemy) {
    const t = D.ships[x.type]; const st = F.stats(D, x);
    const dead = x.hp <= 0, out = !dead && x.sailors <= 0;
    return `<div style="padding:4px 0;border-bottom:1px solid rgba(44,68,89,.4);${dead || out ? 'opacity:.45' : ''}">
      <div class="spread"><span>${x.flag ? '🚩' : ''}${esc(x.name)} <span class="muted">${esc(t.name)}</span></span>
        ${enemy && !dead && !out ? `<button class="small ${ui.btTarget === i ? '' : 'ghost'}" data-a="bt-target" data-v="${i}">${ui.btTarget === i ? '目標' : '瞄準'}</button>` : ''}</div>
      <div class="hpbar"><i style="width:${Math.max(0, Math.round(x.hp / t.hp * 100))}%;${enemy ? 'background:var(--bad)' : ''}"></i></div>
      <div class="muted">${dead ? '沉沒' : out ? '失去戰力' : `耐久 ${x.hp}/${t.hp}・水手 ${x.sailors}・火力 ${st.firepower}`}</div></div>`;
  }
  function viewBattle() {
    const b = S.battle, e = b.enemy;
    const fm = BT.totalFire(D, S.fleet), fe = BT.totalFire(D, e.ships);
    const pm = Math.round(BT.meleePower(D, S, 'me')), pe = Math.round(BT.meleePower(D, S, 'enemy'));
    const rr = Math.round(BT.retreatRate(D, S, 'me') * 100);
    const head = `<div class="card"><div class="spread"><h2>⚔ ${esc(e.label)}</h2><span class="muted">第 ${b.round} 回合</span></div>
      <div class="chips">${['far', 'mid', 'board'].map(r => `<span class="chip ${b.range === r ? 'on' : 'off'}">${RN[r]}</span>`).join('')}</div>
      <p class="muted" style="margin-top:6px">火力 ${fm}／${fe}・白刃戰力 ${pm}／${pe}・士氣 ${S.morale}／${e.morale}・撤退成功率 ${rr}%</p></div>`;
    const lists = `<div class="card"><h3>敵方</h3>${e.ships.map((x, i) => shipRow(x, i, true)).join('')}</div>
      <div class="card"><h3>我方</h3>${S.fleet.map((x, i) => shipRow(x, i, false)).join('')}</div>`;
    const log = `<div class="card"><h3>戰況</h3><div class="log">${b.log.slice(-10).reverse().map(x => `<div>${esc(x)}</div>`).join('')}</div></div>`;
    if (b.over) {
      const sp = b.spoils;
      const res = { win: '勝利', retreat: '撤退', fled: '敵方逃走', draw: '雙方脫離', lose: '戰敗' }[b.over.result];
      return head + `<div class="card evt"><h3>${res}：${esc(b.over.why)}</h3>
        ${sp && sp.cargo.some(c => c.qty > 0) ? `<p>可取得的貨物：${sp.cargo.filter(c => c.qty > 0).map(c => `${esc(c.good)}×${c.qty}`).join('、')}</p><button class="ghost small" data-a="bt-take">裝上船</button>` : ''}
        ${sp && sp.ships.length ? `<p style="margin-top:8px">可俘虜的船${S.fleet.length >= D.rules.fleetMax ? '（艦隊已滿，會拖曳回港賣掉，航速每艘 −20%）' : '（沒有水手，要從其他船調人）'}：</p>
          <div class="row">${sp.ships.map(x => `<button class="small ghost" data-a="bt-cap" data-v="${x.i}">俘虜 ${esc(x.name)}（${esc(x.type)}，耐久 ${x.hp}）</button>`).join('')}</div>` : ''}
        ${b.over.result === 'lose' ? '' : '<div class="row" style="margin-top:10px"><button data-a="bt-close" style="flex:1">結束海戰，回到航行</button></div>'}</div>` + lists + log;
    }
    if (b.duelOffer) return head + `<div class="card evt"><h3>敵方衝鋒隊長提出單挑！</h3><p class="muted">拒絕：士氣 −10。接受：勝方直接贏得白刃戰——<b>輸了就是遊戲結束</b>。</p>
      <div class="row"><button class="danger" data-a="bt-act" data-v="acceptDuel">接受單挑</button><button class="ghost" data-a="bt-act" data-v="refuseDuel">拒絕</button></div></div>` + lists + log;
    const board = b.range === 'board';
    return head + `<div class="card"><h3>這一回合</h3>
      <div class="row" style="margin-bottom:8px"><span class="muted">移動</span>${[['closer', '接近'], ['hold', '保持'], ['away', '拉開']].map(([k, t]) => `<button class="chip ${ui.btMove === k ? 'on' : ''}" data-a="bt-move" data-v="${k}">${t}</button>`).join('')}</div>
      <div class="row">
        <button data-a="bt-act" data-v="cannon" ${board ? 'disabled' : ''}>砲擊${ui.btTarget >= 0 && e.ships[ui.btTarget] ? `「${esc(e.ships[ui.btTarget].name)}」` : ''}</button>
        <button data-a="bt-act" data-v="melee">${board ? '白刃戰' : '衝向接舷'}</button>
        <button class="danger" data-a="bt-act" data-v="duel" ${board ? '' : 'disabled'}>單挑</button>
        <button class="ghost" data-a="bt-act" data-v="retreat">撤退（${rr}%）</button></div>
      <p class="muted">先移動一段距離，再行動。砲擊只能在遠距或中距；白刃戰與單挑要接舷。單挑輸了就是遊戲結束。</p>
      <div class="row" style="margin-top:6px"><button class="ghost small" data-a="bt-auto1">自動一回合</button><button class="ghost small" data-a="bt-auto">自動打到底</button></div></div>` + lists + log;
  }

  function zoneExtra(here) {
    let h = '';
    for (const r of W.ruinsHere(D, S)) {
      const rr = D.ruinRules[r.name]; const tries = (S.ruinTries || {})[r.name + '@' + S.loc.zone] || 0;
      h += `<div class="card evt"><h3>🏛 遺跡「${esc(r.name)}」</h3>`;
      if (rr.kind === 'puzzle') h += `<p>${esc(rr.q)}</p><details class="muted" style="margin-bottom:6px"><summary>需要提示（只給一次）</summary>${esc(rr.hint)}</details><p class="muted">已答錯 ${tries}/3</p><div class="row"><input id="ruin-ans" placeholder="你的答案" style="flex:1"><button data-a="ruin-ans" data-v="${esc(r.name)}" ${tries >= 3 ? 'disabled' : ''}>回答</button></div>`;
      else if (rr.kind === 'melee') h += `<p>白刃戰：${esc(rr.label)} ${rr.guards} 人，隊長 ${rr.grade} 級。可以在接舷時單挑。</p><button class="danger" data-a="ruin-go" data-v="${esc(r.name)}">開始試煉</button>`;
      else if (rr.kind === 'naval') h += `<p>海戰：${esc(rr.label)}。</p><button class="danger" data-a="ruin-go" data-v="${esc(r.name)}">開戰</button>`;
      else h += `<p>${esc(rr.q)}</p><div class="row">${Object.entries(rr.options).map(([k, o]) => `<button class="${o.melee ? 'danger' : ''}" data-a="ruin-go" data-v="${esc(r.name)}|${k}">${k}：${esc(o.label)}</button>`).join('')}</div>`;
      h += '</div>';
    }
    for (const t of W.spotsHere(D, S)) h += `<div class="card evt"><h3>💰 寶物地點「${esc(t.name)}」</h3><p class="muted">打撈 ${W.DRAFT.salvageDays} 天（照常扣補給）。</p><button data-a="salvage" data-v="${esc(t.name)}">打撈</button></div>`;
    const atk = [...here.ports].map(n => D.ports[n]).filter(p => W.hasLord(p) && (!p.needDiscover || S.discoveries.includes(p.name)));
    if (atk.length) h += `<div class="card"><h3>攻打港口</h3><p class="muted">港口是固定砲台：火力＝武裝度 ÷ 20、城防＝武裝度 ÷ 10；只打砲戰。贏了奪得 10%。沒有交戰就攻打＝不宣而戰（惡名 +20）。</p>
      ${atk.map(p => { const c = W.canAttack(D, S, p.name); const ps = S.ports[p.name] || G.portState(D, p.name); return `<div class="spread" style="padding:4px 0"><span>${esc(p.name)} <span class="muted">武裝度 ${N(ps.arm)}・主要對手 ${esc(c.faction || '無')}${c.war ? '（交戰中）' : ''}</span></span><button class="small danger" data-a="attack" data-v="${esc(p.name)}">攻打</button></div>`; }).join('')}</div>`;
    return h;
  }

  function voyageLog() {
    const L = (S.voyage && S.voyage.log.length ? S.voyage.log : S.log.slice(-10).map(e => e.date + ' ' + e.text)).slice(-12).reverse();
    return `<div class="card"><h3>航海日誌</h3><div class="log">${L.map(x => `<div>${esc(x)}</div>`).join('')}</div></div>`;
  }

  // ---------- 航海圖 ----------
  let ZPOS = null;
  function zonePos() {
    if (ZPOS) return ZPOS;
    ZPOS = {};
    for (const z of Object.values(D.zones)) {
      const ps = [...z.ports, ...z.villages].map(n => D.ports[n].pos).filter(Boolean);
      let lat = ps.reduce((a, p) => a + p[0], 0) / ps.length, lon = ps.reduce((a, p) => a + (p[1] < -120 ? p[1] + 360 : p[1]), 0) / ps.length;
      ZPOS[z.name] = { x: lon, y: -lat };
    }
    // 重疊的點稍微推開
    const ks = Object.keys(ZPOS);
    for (let it = 0; it < 30; it++) for (let i = 0; i < ks.length; i++) for (let j = i + 1; j < ks.length; j++) {
      const a = ZPOS[ks[i]], b = ZPOS[ks[j]]; const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy);
      if (d < 3.2 && d > 0) { const k = (3.2 - d) / 2 / d; a.x -= dx * k; a.y -= dy * k; b.x += dx * k; b.y += dy * k; }
    }
    return ZPOS;
  }
  const REGIONS = ['北海', '地中海', '非洲', '新大陸', '印度洋', '東南亞', '東亞', '北太平洋'];
  function viewMap() {
    const P = zonePos();
    const reg = ui.region;
    const zs = Object.values(D.zones).filter(z => !reg || z.region === reg || z.exits.some(e => D.zones[e.to].region === reg));
    const core = reg ? zs.filter(z => z.region === reg) : zs;
    const xs = core.map(z => P[z.name].x), ys = core.map(z => P[z.name].y);
    const pad = reg ? 3 : 6;
    let x0 = Math.min(...xs) - pad, x1 = Math.max(...xs) + pad, y0 = Math.min(...ys) - pad, y1 = Math.max(...ys) + pad;
    x1 += (x1 - x0) * (reg ? 0.28 : 0.04); // 右側留地名的空間
    // 高寬比至少 0.75，不夠就上下補
    const minH = (x1 - x0) * (reg ? 0.75 : 0.5);
    if (y1 - y0 < minH) { const c = (y0 + y1) / 2; y0 = c - minH / 2; y1 = c + minH / 2; }
    const w = x1 - x0, h = y1 - y0;
    const scale = 360 / w; // 文字大小以 viewBox 換算
    const fs = Math.max(0.6, 10 / scale), r = Math.max(0.5, (reg ? 6 : 4) / scale);
    const route = new Set();
    let plan = null;
    if (S.voyage) { const L = [S.loc.zone].concat(S.voyage.legs.slice(S.voyage.idx).map(l => l.to)); for (let i = 1; i < L.length; i++) route.add([L[i - 1], L[i]].sort().join('|')); }
    const sel = ui.selZone ? D.zones[ui.selZone] : null;
    const edges = [], seen = new Set();
    for (const z of zs) for (const e of z.exits) {
      if (!zs.includes(D.zones[e.to])) continue;
      const k = [z.name, e.to].sort().join('|'); if (seen.has(k)) continue; seen.add(k);
      const a = P[z.name], b = P[e.to];
      edges.push(`<line class="edge ${route.has(k) ? 'route' : ''}" x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" stroke-width="${(route.has(k) ? 2.6 : 1.2) / scale}"/>`);
    }
    const nodes = zs.map(z => {
      const a = P[z.name];
      const cls = ['node', S.zonesVisited.includes(z.name) ? 'vis' : '', z.danger === 'danger' ? 'danger' : '', z.name === S.loc.zone ? 'here' : '', sel && sel.name === z.name ? 'sel' : ''].join(' ');
      return `<circle class="${cls}" cx="${a.x}" cy="${a.y}" r="${r}" data-a="selzone" data-v="${esc(z.name)}" stroke-width="${1.5 / scale}"/>
        ${reg || z.name === S.loc.zone || (sel && sel.name === z.name) ? `<text x="${a.x + r * 1.3}" y="${a.y + fs * 0.35}" font-size="${fs}" class="${z.name === S.loc.zone ? 'big' : ''}" style="stroke-width:${2.5 / scale}px">${esc(z.name)}</text>` : ''}`;
    }).join('');
    let info = '';
    if (sel) {
      const ports = [...sel.ports, ...sel.villages].map(n => D.ports[n]);
      const se = B.season(S.date);
      const canAct = !(S.voyage && S.voyage.pending) && !S.over;
      const rows = ports.map(p => {
        const known = !p.needDiscover || S.discoveries.includes(p.name);
        if (!known) return `<div class="spread" style="padding:4px 0"><span class="muted">（尚未發現的港口）</span></div>`;
        const here = S.loc.docked && S.loc.port === p.name;
        const pl = here ? null : SL.plan(D, S, { port: p.name });
        const att = G.attitudeFor(D, S, p.name);
        return `<div class="spread" style="padding:5px 0;border-bottom:1px solid rgba(44,68,89,.5)"><span><b>${esc(p.name)}</b> <span class="muted">${p.level} 級${p.size === 'village' ? '補給村' : ''}</span><span class="att ${att}">${att}</span>
          ${pl && pl.ok ? `<div class="muted">約 ${pl.days} 天・需補給 ${N(pl.need)}${pl.warn ? ` <span style="color:var(--bad)">不夠</span>` : ''}</div>` : ''}</span>
          ${here ? '<span class="tag">目前所在</span>' : canAct && att !== '禁止' ? `<button class="small" data-a="go" data-v="${esc(p.name)}">${S.loc.docked ? '出港' : '前往'}</button>` : ''}</div>`;
      }).join('');
      const zp = S.loc.zone === sel.name && !S.loc.docked ? null : SL.plan(D, S, { zone: sel.name });
      info = `<div class="card"><div class="spread"><h3>${esc(sel.name)}</h3><span class="muted">${esc(sel.region)}・${({ safe: '安全', normal: '普通', danger: '危險' })[sel.danger]}</span></div>
        <div class="muted">盛行風（${['1–3', '4–6', '7–9', '10–12'][se]}月）：${esc(sel.winds[se])}${sel.notes.length ? '・' + esc(sel.notes.join('；')) : ''}</div>
        ${rows}
        ${zp && zp.ok && canAct ? `<div class="row" style="margin-top:8px"><button class="ghost small" data-a="gozone" data-v="${esc(sel.name)}">航向這片海域（約 ${zp.days} 天，可探索）</button></div>` : ''}</div>`;
    }
    return `<div class="chips" style="margin-bottom:8px"><button class="chip ${!reg ? 'on' : ''}" data-a="region" data-v="">全圖</button>${REGIONS.map(x => `<button class="chip ${reg === x ? 'on' : ''}" data-a="region" data-v="${x}">${x}</button>`).join('')}</div>
      <svg class="map" style="overflow:hidden" viewBox="${x0} ${y0} ${w} ${h}" preserveAspectRatio="xMidYMid meet">${edges.join('')}${nodes}</svg>
      <p class="muted">${reg ? '' : '全圖只標目前位置；選一個海域群看細節。'}點海域看港口與航程。金色＝目前位置，淺藍＝去過，紅＝危險海域，粗線＝目前航路。</p>
      ${info || '<div class="card muted">點一個海域。</div>'}`;
  }

  function viewStory() {
    let h = '';
    if (ui.conv) {
      h += `<div class="card evt"><h3>這是新的對話</h3><p>要把目前的進度（${esc(S.hero.name)}，${B.fmt(S.date)}）帶到這個對話繼續玩，還是重新開始？</p>
        <div class="row"><button data-a="conv-go">接續進度</button><button class="ghost" data-a="conv-new">重新開始</button></div></div>`;
    }
    if (!EMB) h += '<div class="card muted">目前是獨立網頁模式（本機試玩）。劇情要從 LunaTalk 卡片的 ⚓ 打開面板才會出現。</div>';
    const pend = S.aiPending || [];
    if (pend.length) h += `<div class="card evt"><h3>AI 提出的獎勵（引句對不上正文，要你確認才入帳）</h3>${pend.map(x => `<div class="spread" style="padding:4px 0"><span class="grow">${esc(x.label)}${x.quoteOk === false ? '<div class="muted" style="color:var(--warn)">正文裡找不到對應的描述</div>' : ''}</span>
      <button class="small" data-a="ai-acc" data-v="${esc(x.key)}">收下</button><button class="ghost small" data-a="ai-rej" data-v="${esc(x.key)}">略過</button></div>`).join('')}
      <p class="muted">本月 AI 報酬已入帳 ${N(S.aiMonth.gold)}／${N(AI.caps(S).gold)} 金、名聲 ${S.aiMonth.fame}／${AI.caps(S).fame}。</p></div>`;
    if (S.recent.length) h += `<div class="card"><h3>還沒交給 AI 的經過（${S.recent.length}）</h3><div class="log">${S.recent.map(e => `<div><span class="d">${esc(e.date)}</span><span class="lvl-${e.level}">${esc(e.text)}</span></div>`).join('')}</div>
      <button style="margin-top:8px" data-a="ai-recent">交給 AI 演出</button></div>`;
    if (busy) h += '<div class="card muted">⏳ AI 回覆中…</div>';
    if (storyBlocks.length) {
      let body = ''; const btns = [];
      for (const b of storyBlocks) {
        if (b.k === 'st') body += `<div class="muted" style="color:var(--brass2);margin-bottom:6px">${esc(b.t)}</div>`;
        else if (b.k === 'd') body += `<p class="sd">${esc(b.t)}</p>`;
        else if (b.k === 'p') body += `<p class="sp">${esc(b.t)}</p>`;
        else if (b.k === 'btn') btns.push(b);
        else if (b.k === 'col') body += `<details><summary class="muted">${esc(b.h)}</summary><div class="muted">${esc(b.t)}</div></details>`;
        else if (b.k === 'hr') body += '<hr class="shr">';
      }
      h += `<div class="card story">${body}</div>`;
      if (btns.length) h += `<div class="card"><h3>你可以</h3>${btns.map((b, i) => { const tb = AI.buttonTab(b.s + b.t); return `<button class="${tb ? 'ghost ' : ''}sbtn" data-a="ai-btn" data-v="${i}">${esc(b.t)}${tb ? '（打開面板）' : ''}</button>`; }).join('')}</div>`;
      storyBtns = btns;
    } else if (EMB) h += '<div class="card muted">還沒有讀到 AI 的回覆。</div>';
    h += `<div class="card"><h3>說話或行動</h3><textarea id="s-in" rows="3" placeholder="例如：問伊內絲最近港裡有什麼傳聞"></textarea>
      <div class="muted">買賣、出港、投資、招募、改裝、海戰請用面板操作；打字只能交談與描寫，不會改變數字。</div>
      <button style="margin-top:6px" data-a="ai-send">送出</button></div>`;
    if ((S.notes || []).length || Object.keys(S.bonds || {}).length) h += `<div class="card sub"><h3>情報筆記・羈絆</h3>
      ${Object.entries(S.bonds || {}).map(([n, t]) => `<div><b>${esc(n)}</b>：${esc(t)}</div>`).join('')}
      <div class="muted">${(S.notes || []).slice(-6).map(esc).join('<br>')}</div></div>`;
    return h;
  }
  function viewLog() {
    return `<div class="card"><h2>航海日誌</h2><div class="log">${S.log.slice().reverse().map(e => `<div><span class="d">${esc(e.date)}</span><span class="lvl-${e.level}">${esc(e.text)}</span></div>`).join('')}</div></div>`;
  }
  function viewSettings() {
    const st = undoStack();
    return `<div class="card"><h2>存檔</h2>
      <p class="muted">存在這個瀏覽器（${esc(KS.mode)}）。換瀏覽器或手機前請先匯出。修訂 ${S.rev}。</p>
      <div class="row"><button data-a="export">匯出存檔</button><button class="ghost" data-a="import">匯入存檔</button></div></div>
      <div class="card"><h3>復原</h3><p class="muted">保留最近 ${UNDO_MAX} 步。</p>
        ${st.length ? `<div class="log">${st.slice().reverse().map(x => `<div><span class="d">${esc(x.at)}</span>${esc(x.label)}</div>`).join('')}</div><button class="ghost" data-a="undo" style="margin-top:8px">復原上一步</button>` : '<p class="muted">沒有可以復原的步驟。</p>'}</div>
      <div class="card"><h3>重新開始</h3><p class="muted">清掉目前存檔（先匯出可保留）。</p><button class="danger" data-a="reset">重新開始</button></div>`;
  }

  // ---------------- 事件 ----------------
  const val = id => { const el = document.getElementById(id); return el ? el.value : ''; };
  document.addEventListener('change', ev => {
    const t = ev.target;
    if (t.id === 'ng-id') { const n = document.getElementById('ng-id-note'); if (n) n.textContent = ID_NOTE[t.value] || ''; }
    if (t.dataset.role) act(`任命${t.dataset.role}`, () => G.setRole(D, S, t.dataset.role, t.value || null));
  });
  document.addEventListener('click', ev => {
    const el = ev.target.closest('[data-a]'); if (!el) return;
    const a = el.dataset.a, v = el.dataset.v;
    switch (a) {
      case 'tab': ui.tab = v; render(); window.scrollTo(0, 0); break;
      case 'region': ui.region = v || null; render(); break;
      case 'selzone': ui.selZone = v; render(); break;
      case 'mapzone': ui.tab = 'map'; ui.selZone = v; ui.region = D.zones[v].region; render(); window.scrollTo(0, 0); break;
      case 'go': { const r = act(`前往${v}`, () => SL.setCourse(D, S, { port: v })); if (r && r.ok) { ui.tab = 'port'; render(); window.scrollTo(0, 0); } break; }
      case 'gozone': { const r = act(`航向${v}`, () => SL.setCourse(D, S, { zone: v })); if (r && r.ok) { ui.tab = 'port'; render(); } break; }
      case 'advance': { const r = act('航行', () => SL.advance(D, S)); if (r && r.ok && r.stop === 'arrive') { ui.fac = null; } render(); break; }
      case 'choose': ui.btTarget = -1; ui.btMove = 'hold'; act('抉擇', () => SL.choose(D, S, v)); break;
      case 'bt-move': ui.btMove = v; render(); break;
      case 'bt-target': ui.btTarget = +v; render(); break;
      case 'bt-act': {
        if (v === 'duel' || v === 'acceptDuel') { if (!confirmTwice(el, '再按一次：輸了就遊戲結束')) break; }
        const a2 = v === 'melee' ? { move: 'closer', do: 'melee' } : v === 'cannon' ? { move: ui.btMove, do: 'cannon', target: ui.btTarget } : { move: ui.btMove, do: v };
        act('海戰回合', () => BT.turn(D, S, a2)); break;
      }
      case 'bt-auto1': act('自動一回合', () => BT.turn(D, S, BT.autoAct(D, S))); break;
      case 'bt-auto': act('自動戰鬥', () => BT.autoRun(D, S)); break;
      case 'bt-take': act('拿取貨物', () => BT.takeCargo(D, S)); break;
      case 'bt-cap': act('俘虜', () => BT.capture(D, S, +v)); break;
      case 'bt-close': ui.btTarget = -1; act('結束海戰', () => BT.close(D, S)); break;
      case 'explore': act('探索', () => SL.explore(D, S)); break;
      case 'pray': act('祈禱', () => SL.pray(D, S)); break;
      case 'defend': act('勢力進攻', () => W.defend(D, S, v === '1')); break;
      case 'task-accept': act('接任務', () => W.acceptTask(D, S)); break;
      case 'task-submit': act('交付任務', () => W.submitTask(D, S)); break;
      case 'minvest': act('軍事投資', () => W.militaryInvest(D, S, +val('minv-n'))); break;
      case 'license': act('私掠許可', () => W.buyLicense(D, S)); break;
      case 'pardon': act('赦免狀', () => W.buyPardon(D, S)); break;
      case 'war': if (confirmTwice(el, '再按一次確認宣戰')) act('宣戰', () => W.declareWar(D, S, val('war-f'))); break;
      case 'ceasefire': act('停戰', () => W.ceasefire(D, S, v)); break;
      case 'report': act('報告', () => W.report(D, S, v)); break;
      case 'patron': act('贊助人', () => W.becomePatron(D, S)); break;
      case 'title': act('爵位', () => W.title(D, S)); break;
      case 'ruinmap': act('遺跡地圖', () => W.buyRuinMap(D, S)); break;
      case 'antique-buy': act('古董商', () => W.buyAntique(D, S, v)); break;
      case 'antique-sell': act('賣寶物', () => W.sellAntique(D, S, v)); break;
      case 'clue': act('買線索', () => W.buyClue(D, S, v)); break;
      case 'hint': act('買情報', () => W.buyHint(D, S)); break;
      case 'intel': act('買份額', () => W.buyShares(D, S)); break;
      case 'bounty': act('懸賞', () => W.buyBounty(D, S)); break;
      case 'gift': act('送禮', () => W.gift(D, S, v, val('gift-' + v))); break;
      case 'payowed': act('補發薪水', () => W.payOwed(D, S)); break;
      case 'scheme': act('計謀', () => W.scheme(D, S, v)); break;
      case 'ultimate': act('建造終極船', () => W.buildUltimate(D, S, v, val('ship-name'))); break;
      case 'booster': { const [i, name] = v.split('|'); act('強化物', () => W.useBooster(D, S, name, val('bst-' + i))); break; }
      case 'ruin-ans': act('回答謎題', () => W.ruinAnswer(D, S, v, val('ruin-ans'))); break;
      case 'ruin-go': { const [n, o] = v.split('|'); if (D.ruinRules[n].kind !== 'choice' || (D.ruinRules[n].options[o] && D.ruinRules[n].options[o].melee)) { if (!confirmTwice(el, '再按一次：白刃戰／海戰輸了會遊戲結束')) break; } act('遺跡', () => W.ruinStart(D, S, n, o)); break; }
      case 'salvage': act('打撈', () => W.salvage(D, S, v)); break;
      case 'attack': if (confirmTwice(el, '再按一次確認攻打')) act('攻打港口', () => W.attackPort(D, S, v, 'mid')); break;
      case 'fac': ui.fac = v; render(); break;
      case 'undo': undo(); break;
      case 'talk': { const f = facilities().find(x => x.key === ui.fac); const t = AI.talkText(D, S, ui.fac, f && f.label); if (t) sendToAI(t); break; }
      case 'ai-acc': act('收下 AI 獎勵', () => AI.accept(D, S, v, true)); pendingHint(); break;
      case 'ai-rej': act('略過 AI 獎勵', () => AI.accept(D, S, v, false)); pendingHint(); break;
      case 'ai-recent': sendToAI(AI.recentText(S)); break;
      case 'ai-btn': { const x = storyBtns[+v]; if (!x) break; const tb = AI.buttonTab(x.s + x.t); if (tb) { ui.tab = tb.tab; if (tb.fac) ui.fac = tb.fac; render(); window.scrollTo(0, 0); } else sendToAI(x.s); break; }
      case 'ai-send': { const t = val('s-in').trim(); if (!t) { toast('請先輸入內容', true); break; } if (sendToAI(t)) document.getElementById('s-in').value = ''; break; }
      case 'conv-go': { const id = ui.conv; ui.conv = null; S.cid = id; KS.del(UNDO); persist(); sendToAI(AI.resumeText(S)); render(); break; }
      case 'conv-new': { const id = ui.conv; ui.conv = null; backupConv(); S = null; KS.del(KEY); KS.del(UNDO); pendingConv = id; arm(); render(); break; }
      case 'newgame': {
        S = G.newGame(D, { name: val('ng-name').trim() || '無名船長', gender: val('ng-gender'), identity: val('ng-id'), port: val('ng-port'), role: val('ng-role'), shipName: val('ng-ship').trim() || undefined });
        S.roles[val('ng-role')] = '__hero'; AI.ensure(S);
        if (pendingConv) { S.cid = pendingConv; pendingConv = null; }
        KS.del(UNDO); persist(); ui.tab = EMB ? 'story' : 'port'; ui.fac = null; render(); toast(`在${S.loc.port}出航！`);
        sendToAI(AI.startText(D, S)); break;
      }
      case 'supply': act('購買補給', () => G.buySupply(D, S, +val('sup-n'), !!(document.getElementById('sup-c') || {}).checked)); break;
      case 'supply-full': act('補滿補給', () => G.buySupply(D, S, G.fleetSupplyCap(D, S) - S.supply, !!(document.getElementById('sup-c') || {}).checked)); break;
      case 'wait': act('停泊等待', () => G.wait(D, S, +val('wait-n'))); break;
      case 'buy': act(`買進${v}`, () => G.buy(D, S, v, +val('b-' + v))); break;
      case 'buymax': { const n = G.maxBuy(D, S, v); if (!n) { toast('買不了：貨艙、金錢或供給不足', true); break; } act(`買進${v}`, () => G.buy(D, S, v, n)); break; }
      case 'sell': act(`賣出${v}`, () => G.sell(D, S, v, +val('s-' + v))); break;
      case 'buyship': act(`買船${v}`, () => G.buyShip(D, S, v, val('ship-name'))); break;
      case 'sellship': if (confirmTwice(el, '再按一次確認賣船')) act('賣船', () => G.sellShip(D, S, +v)); break;
      case 'repair': act('修理', () => G.repair(D, S, +v)); break;
      case 'refit': { const i = +v; const slots = [...document.querySelectorAll(`[data-slot^="${i}:"]`)].map(x => x.value); act('改裝', () => G.refit(D, S, i, slots)); break; }
      case 'hire': act('招募水手', () => G.hireSailors(D, S, +val('hire-n'))); break;
      case 'hire-min': { const fl = F.fleetTotals(D, S.fleet); act('招募水手', () => G.hireSailors(D, S, fl.crewMin - fl.sailors)); break; }
      case 'hire-full': { const fl = F.fleetTotals(D, S.fleet); act('招募水手', () => G.hireSailors(D, S, fl.crewMax - fl.sailors)); break; }
      case 'recruit': act(`招募${v}`, () => G.recruit(D, S, v)); break;
      case 'drink': { const r = act(`請${v}喝酒`, () => G.buyDrink(D, S, v)); if (r && r.ok) sendToAI(`【酒館】我在${S.loc.port}的酒館請${v}喝一杯，想聽聽最近的傳聞。`); break; }
      case 'inquire': act('打聽', () => G.inquire(D, S, val('inq-port'))); break;
      case 'invest': act('投資', () => G.invest(D, S, +val('inv-n'))); break;
      case 'borrow': act('借款', () => G.borrow(D, S, +val('loan-n'), +val('loan-m'))); break;
      case 'repay': act('還款', () => G.repay(D, S, +v, S.loans[+v].amount)); break;
      case 'donate': act('捐獻', () => G.donate(D, S, +val('don-n'))); break;
      case 'rename': act('改船名', () => G.renameShip(D, S, +v, val('rn-' + v))); break;
      case 'flag': act('換旗艦', () => G.setFlag(D, S, +v)); break;
      case 'move': act('調水手', () => G.moveSailors(D, S, +v, +val('mvto-' + v), +val('mv-' + v))); break;
      case 'export': exportSave(); break;
      case 'import': importSave(); break;
      case 'reset': if (confirmTwice(el, '再按一次確認重新開始')) { S = null; KS.del(KEY); KS.del(UNDO); render(); } break;
    }
  });
  function confirmTwice(el, msg) {
    if (el.dataset.armed) return true;
    el.dataset.armed = '1'; const old = el.textContent; el.textContent = msg;
    setTimeout(() => { if (el.isConnected) { delete el.dataset.armed; el.textContent = old; } }, 3000);
    return false;
  }
  function exportSave() {
    const blob = new Blob([JSON.stringify({ game: 'uw-panel', ver: S.ver, exported: new Date().toISOString(), save: S }, null, 1)], { type: 'application/json' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
    a.download = `uw1505_${(S.hero.name || 'save').replace(/[^\w一-鿿]/g, '')}_${B.fmt(S.date).replace(/\//g, '')}.json`;
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
    toast('已匯出存檔');
  }
  function importSave() {
    const inp = document.createElement('input'); inp.type = 'file'; inp.accept = '.json,application/json';
    inp.onchange = () => {
      const f = inp.files[0]; if (!f) return;
      f.text().then(txt => {
        const o = JSON.parse(txt); const s = o.save || o;
        if (!s || !s.hero || !s.fleet || !s.date) throw new Error('不是大航海時代的存檔');
        if (S) pushUndo('匯入前的進度');
        S = AI.ensure(s); persist(); ui.tab = 'port'; ui.fac = null; render(); toast(`已匯入：${S.hero.name}（${B.fmt(S.date)}）`);
      }).catch(e => toast('匯入失敗：' + e.message, true));
    };
    inp.click();
  }

  boot();
})();
