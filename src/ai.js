// AI ↔ 面板協定 uw/v1（M6）
// 面板算數字、AI 寫故事。面板把【航海資料】附在玩家訊息後（[[UWS]]…[[/UWS]]，版面規則藏起來）；
// AI 只能用 ```uw 區塊提出白名單內的少量變動（note／gold／fame／bond），面板驗證後由玩家按「收下」才入帳。
(function (root) {
  'use strict';
  const isNode = typeof module !== 'undefined' && module.exports;
  const B = isNode ? require('./core/base.js') : root.UW.core.base;
  const F = isNode ? require('./core/fleet.js') : root.UW.core.fleet;
  const G = isNode ? require('./game.js') : root.UW.game;
  const SL = isNode ? require('./sail.js') : root.UW.sail;

  const PROTOCOL = 'uw/v1', MAX_EVENTS = 3;
  // 【草案】上限
  const CAP = { goldBase: 1000, goldPerFame: 0.1, famePerEvent: 50, famePerMonth: 200, noteLen: 40, bondLen: 30 };
  const SEASON = m => '冬冬春春春夏夏夏秋秋秋冬'[m - 1];
  const N = n => G.fmtN(Math.round(n));

  // ---------------- 存檔欄位 ----------------
  function ensure(s) {
    if (!s) return s;
    s.notes = s.notes || []; s.bonds = s.bonds || {}; s.aiPending = s.aiPending || []; s.aiSeen = s.aiSeen || [];
    s.aiMonth = s.aiMonth || { y: s.date.y, m: s.date.m, gold: 0, fame: 0 };
    return s;
  }
  function monthBox(s) {
    if (s.aiMonth.y !== s.date.y || s.aiMonth.m !== s.date.m) s.aiMonth = { y: s.date.y, m: s.date.m, gold: 0, fame: 0 };
    return s.aiMonth;
  }
  function caps(s) { return { gold: Math.round(CAP.goldBase + Math.max(0, s.fame) * CAP.goldPerFame), fame: CAP.famePerMonth }; }

  // ---------------- 在場人物 ----------------
  function present(D, s) {
    const out = [];
    if (s.loc.docked) {
      const p = D.ports[s.loc.port];
      if (p.lord) out.push(`${p.lord.name}（${p.lord.kind === 'lord' ? '領主' : '首領'}）`);
      for (const t of p.tavern || []) out.push(`${t.name}（${t.role}）`);
      for (const c of G.recruitable(D, s)) out.push(`${c.name}（酒館裡的冒險者）`);
    }
    return out;
  }

  // ---------------- 本輪約定 ----------------
  function rules(D, s) {
    const o = ['數字照抄本資料，不要自己算；任何人（含 NPC）都不能替玩家買賣、出港、投資、招募、改裝、開戰；不要推進日期或航程。'];
    if (s.loc.docked) {
      const a = G.attitudeFor(D, s, s.loc.port);
      if (a === '刁難') o.push('這港對玩家態度刁難：官員與商人冷淡、多所為難，但不會動手。');
      if (a === '禁止入港') o.push('玩家被禁止入港，只能在港外停泊。');
    }
    const rec = s.recent.map(e => e.text).join('；');
    if (!s.loc.docked) o.push(/遺跡|謎題|試煉|選擇「|聖火|發現|探索|打撈/.test(rec)
      ? '艦隊停在海上：可以描寫划小艇上岸探索遺跡或發現物，但不要描寫港口、交易或酒館。'
      : '艦隊在海上，不要描寫上岸、交易或酒館。');
    if (/海戰|擊敗|沉沒|俘虜|攻打/.test(rec)) o.push('海戰已在面板打完，照「最近發生」描寫，不要重演、不要改結果、不要再發戰利品。');
    const atRuin = !s.loc.docked && ((D.zones[s.loc.zone] || {}).ruins || []).length > 0;
    if (atRuin || /遺跡|謎題|試煉|選擇「|聖火/.test(rec)) o.push('【嚴禁】遺跡試煉的成敗與獎勵只由面板判定與發放。你只演出過程：不得自行宣布通過或失敗、不得給任何物品、金錢、名聲、夥伴，也不得在 uw 區塊回報 trial。「最近發生」裡列出的獎勵已經入帳，正文可以描寫拿到這些東西，但不得增減或另外加給。');
    if (/打撈|報告|月結|任務/.test(rec)) o.push('這些結果的報酬面板都已發放，這則回覆不要再發 gold、fame。');
    if (s.over) o.push('遊戲已結束，只寫結局，不要給選項以外的獎勵。');
    o.push('回覆不寫狀態欄；結尾給 2～3 個 hc-btn 選項。');
    o.push('要記情報或給報酬時，照角色設定在正文之後、按鈕之前附 uw 區塊；type 只能是 note／gold／fame／bond，每則最多 3 個，quote 抄正文原句。');
    return o;
  }

  // ---------------- 【航海資料】 ----------------
  function snapshot(D, s) {
    ensure(s);
    const fl = F.fleetTotals(D, s.fleet), h = s.hero;
    const flag = s.fleet.find(x => x.flag) || s.fleet[0];
    const days = fl.sailors ? Math.floor(s.supply / fl.sailors) : 0;
    let loc;
    if (s.loc.docked) {
      const p = D.ports[s.loc.port];
      loc = `${p.name}（${p.region}・${p.zone}｜${p.regime}｜入港態度：${G.attitudeFor(D, s, p.name)}）｜設施：${(p.facilities || []).map(f => f.replace(/（.+）/, '')).join('、')}`;
    } else if (s.voyage) {
      const d = s.voyage.dest; loc = `航行中・${s.loc.zone}，前往${d.port || d.zone}（出港第 ${s.voyage.days} 天，約還要 ${SL.remainingDays(D, s)} 天）`;
    } else loc = `停在${s.loc.zone}海上`;
    const roleOf = n => Object.entries(s.roles).filter(([, w]) => w === n).map(([r]) => r).join('、');
    const crew = s.companions.map(c => c.name + (roleOf(c.name) ? `（${roleOf(c.name)}）` : '')).join('、') || '無';
    const debt = s.loans.reduce((a, l) => a + l.amount, 0);
    const lines = [
      '【航海資料】以下由面板計算，是唯一數值來源。照抄，不要自己算、不要補發。',
      `時間：${s.date.y} 年 ${s.date.m} 月 ${s.date.d} 日・${SEASON(s.date.m)}`,
      `位置：${loc}`,
      `船長：${h.name}（${h.gender || '未指定性別'}・${h.identity}・${h.nation || '無國籍'}${roleOf('__hero') ? '・兼' + roleOf('__hero') : ''}）｜名聲 ${N(s.fame)}（${G.fameLevel(D, s.fame)}）｜惡名 ${s.infamy}（${G.infamyLevel(D, s.infamy)}）`,
      `資金：${N(s.gold)} 金${debt ? `｜借款 ${N(debt)}` : ''}`,
      `艦隊：旗艦「${flag.name}」（${flag.type}），共 ${s.fleet.length} 艘｜水手 ${fl.sailors}/${fl.crewMax}｜補給約 ${days} 天｜士氣 ${s.morale}｜貨艙 ${fl.cargoUsed}/${fl.cargoCap}`,
      `夥伴：${crew}`,
    ];
    const pr = present(D, s); if (pr.length) lines.push('在場人物：' + pr.join('、'));
    const bonds = Object.entries(s.bonds); if (bonds.length) lines.push('羈絆：' + bonds.map(([n, t]) => `${n}－${t}`).join('；'));
    if (s.notes.length) lines.push('情報筆記：' + s.notes.slice(-3).join('；'));
    if (s.recent.length) { lines.push('最近發生：'); s.recent.forEach(e => lines.push(`・${e.date}｜${e.text}`)); }
    lines.push('本輪約定：'); rules(D, s).forEach(x => lines.push('・' + x));
    return lines.join('\n');
  }

  // ---------------- 行動句 ----------------
  const TAGS = [
    [/開始航海人生/, '開局'], [/^入港/, '入港'], [/海戰|擊敗|沉沒|俘虜|甩開|攻打/, '海戰結果'],
    [/月結|逾期|扣押|進攻/, '月結'], [/謎題|試煉|遺跡|聖火|選擇「/, '試煉'], [/發現|探索|打撈/, '探索'],
    [/酒館|喝一杯|送給|線索|懸賞|加入艦隊|情報/, '酒館'], [/領主|任務|私掠|宣戰|停戰|王宮|爵位|贊助|赦免/, '領主府'],
    [/遭遇|臨檢|叛亂|偷渡|漂流者|幽靈|聖艾爾摩/, '遭遇'],
  ];
  function tagOf(text) { for (const [re, t] of TAGS) if (re.test(text)) return t; return '航行紀錄'; }
  // 把「最近發生」組成一句交給 AI 演出；最後一件 narrate 決定標籤
  function recentText(s) {
    if (!s.recent.length) return '';
    const last = s.recent.filter(e => e.level === 'narrate').pop() || s.recent[s.recent.length - 1];
    return `【${tagOf(last.text)}】請演出這段經過：` + s.recent.map(e => e.text).join('；');
  }
  const TALK = {
    酒館: (p) => `【酒館】我走進${p.name}的酒館，找張桌子坐下，看看今天有誰在。`,
    LORD: (p, label) => p.lord ? `【領主府】我到${p.name}的${label}求見${p.lord.name}。` : `【領主府】我到${p.name}的${label}拜訪。`,
    商館: (p) => `【商館】我到${p.name}的商館，跟管事聊聊最近的生意與行情傳聞。`,
    王宮: (p) => `【領主府】我到${p.name}的王宮，請求謁見。`,
    RELIGION: (p, label) => `【入港】我到${p.name}的${label}走走。`,
    學會: (p) => `【入港】我到${p.name}的學會，跟學者們聊聊航海與發現。`,
    書庫: (p) => `【入港】我到${p.name}的書庫，翻閱航海記錄。`,
    古董商: (p) => `【入港】我到${p.name}的古董商店裡看看，跟老闆閒聊。`,
    碼頭: (p) => `【入港】我在${p.name}的碼頭走走，看看港口的樣子。`,
  };
  function talkText(D, s, key, label) { const f = TALK[key]; return f && s.loc.docked ? f(D.ports[s.loc.port], label || key) : null; }
  function startText(D, s) {
    const h = s.hero;
    return `【開局】我是${h.name}，${h.identity}出身${h.nation ? '的' + h.nation + '人' : ''}，在${s.loc.port}帶著旗艦「${s.fleet[0].name}」準備開始航海人生。`;
  }
  function resumeText(s) {
    const big = s.log.filter(e => e.level === 'narrate').slice(-6).map(e => e.text).join('；');
    return `【接續進度】我回來了，請接著上次的局勢繼續。（最近大事：${big || '無'}）`;
  }

  // ---------------- AI 回傳區塊 ----------------
  function cleanJSON(t) {
    t = String(t || '').replace(/^\s*`{3}\s*uw\s*/i, '').replace(/`{3}\s*$/, '');
    t = t.replace(/[“”]/g, '"').replace(/：/g, ':').replace(/，(?=\s*["{\[])/g, ',').replace(/,\s*([}\]])/g, '$1');
    const a = t.indexOf('{'), b = t.lastIndexOf('}'); if (a < 0 || b < a) return null;
    try { return JSON.parse(t.slice(a, b + 1)); } catch (e) { return null; }
  }
  const norm = x => String(x || '').replace(/[\s　，。、「」『』！？：；…—\-,.!?:;'"（）()]/g, '');
  function quoteOk(q, reply) {
    q = norm(q); const r = norm(reply); if (q.length < 4) return false; if (r.includes(q)) return true;
    let hit = 0, tot = 0; for (let i = 0; i < q.length - 1; i++) { tot++; if (r.includes(q.substr(i, 2))) hit++; }
    return tot > 0 && hit / tot >= 0.6;
  }
  function knownPerson(D, s, name) {
    return s.companions.some(c => c.name === name) || !!(D.girls[name] || D.companions[name] || D.informants[name]) ||
      Object.values(D.ports).some(p => p.lord && p.lord.name === name);
  }
  // 回傳 {auto, confirm, rejected}；引句對得上的直接入帳（auto），對不上的等玩家按收下（confirm）
  function process(D, s, blockText, replyText, id) {
    ensure(s);
    const out = { auto: [], confirm: [], rejected: [] };
    if (id && s.aiSeen.includes(id)) return out;
    const j = cleanJSON(blockText);
    const remember = () => { if (id) { s.aiSeen.push(id); if (s.aiSeen.length > 200) s.aiSeen.shift(); } };
    if (!j) { out.rejected.push({ why: '區塊無法解析' }); remember(); return finish(); }
    if (j.protocol !== PROTOCOL) { out.rejected.push({ why: '協定不符' }); remember(); return finish(); }
    const evs = Array.isArray(j.events) ? j.events : [];
    const mb = monthBox(s), cap = caps(s);
    const pendGold = s.aiPending.filter(x => x.type === 'gold').reduce((a, x) => a + x.amount, 0);
    const pendFame = s.aiPending.filter(x => x.type === 'fame').reduce((a, x) => a + x.amount, 0);
    let addGold = 0, addFame = 0;
    // 引句對得上正文：直接入帳，並寫進「最近發生」讓 AI 下一輪知道
    const autoLog = label => G.log(s, '劇情所得：' + label, 'digest');
    evs.forEach((ev, i) => {
      ev = ev || {};
      const rej = why => out.rejected.push({ ev, why });
      if (i >= MAX_EVENTS) return rej(`一則回覆最多 ${MAX_EVENTS} 個事件`);
      const q = quoteOk(ev.quote, replyText);
      switch (ev.type) {
        case 'note': {
          const t = String(ev.text || '').trim().slice(0, CAP.noteLen); if (!t) return rej('沒有內容');
          if (q) { addNote(s, t); out.auto.push({ type: 'note', text: t }); }
          else out.confirm.push({ type: 'note', text: t, label: '情報：' + t, quoteOk: false });
          return;
        }
        case 'gold': {
          const n = Math.floor(+ev.amount); if (!(n > 0)) return rej('數量不正確');
          if (mb.gold + pendGold + addGold + n > cap.gold) return rej(`超過本月報酬上限（${N(cap.gold)}）`);
          const why = String(ev.reason || '').slice(0, 30), label = `金 +${N(n)}${why ? '（' + why + '）' : ''}`;
          if (q) { s.gold += n; mb.gold += n; autoLog(label); out.auto.push({ type: 'gold', amount: n, label }); return; }
          addGold += n;
          out.confirm.push({ type: 'gold', amount: n, reason: why, label, quoteOk: q });
          return;
        }
        case 'fame': {
          const n = Math.floor(+ev.amount); if (!(n > 0)) return rej('數量不正確');
          if (n > CAP.famePerEvent) return rej(`名聲一次最多 ${CAP.famePerEvent}`);
          if (mb.fame + pendFame + addFame + n > cap.fame) return rej(`超過本月名聲上限（${cap.fame}）`);
          const why = String(ev.reason || '').slice(0, 30), label = `名聲 +${n}${why ? '（' + why + '）' : ''}`;
          if (q) { s.fame += n; mb.fame += n; autoLog(label); out.auto.push({ type: 'fame', amount: n, label }); return; }
          addFame += n;
          out.confirm.push({ type: 'fame', amount: n, reason: why, label, quoteOk: q });
          return;
        }
        case 'bond': {
          const name = String(ev.name || '').trim(), t = String(ev.text || '').trim().slice(0, CAP.bondLen);
          if (!name || !t) return rej('缺少人物或內容');
          if (!knownPerson(D, s, name)) return rej(`不認識的人物（${name}）`);
          const label = `羈絆・${name}：${t}`;
          if (q) { s.bonds[name] = t; G.log(s, '劇情所得：' + label, 'silent'); out.auto.push({ type: 'bond', name, text: t, label }); return; }
          out.confirm.push({ type: 'bond', name, text: t, label, quoteOk: q });
          return;
        }
        case 'trial': return rej('遺跡試煉由面板判定（AI 不得回報 trial）');
        default: return rej(`不在白名單（${ev.type || '無類型'}）`);
      }
    });
    remember();
    return finish();
    function finish() {
      s.aiPending = s.aiPending.concat(out.confirm.map((x, k) => Object.assign(x, { key: (id || 'x' + Date.now()) + ':' + k }))).slice(-20);
      for (const r of out.rejected) G.log(s, `AI 提出但未採用：${r.why}`, 'silent');
      return out;
    }
  }
  function addNote(s, t) { s.notes.push(`${B.fmt(s.date)}｜${t}`); if (s.notes.length > 30) s.notes.shift(); }
  function accept(D, s, key, take) {
    ensure(s);
    const i = s.aiPending.findIndex(x => x.key === key); if (i < 0) return { ok: false, msg: '找不到這筆' };
    const x = s.aiPending.splice(i, 1)[0];
    if (take) {
      const mb = monthBox(s);
      if (x.type === 'gold') { if (mb.gold + x.amount > caps(s).gold) return { ok: false, msg: '超過本月報酬上限' }; s.gold += x.amount; mb.gold += x.amount; }
      else if (x.type === 'fame') { if (mb.fame + x.amount > caps(s).fame) return { ok: false, msg: '超過本月名聲上限' }; s.fame += x.amount; mb.fame += x.amount; }
      else if (x.type === 'note') addNote(s, x.text);
      else if (x.type === 'bond') s.bonds[x.name] = x.text;
      G.log(s, '收下：' + x.label, 'silent');
    }
    return { ok: true, msg: take ? '已收下：' + x.label : '已略過', item: x };
  }

  // ---------------- 劇情頁按鈕：會動到數字的改成打開面板 ----------------
  const TAB_KEYS = [
    [/買船|造船|改裝|修理/, { tab: 'port', fac: '造船廠' }],
    [/買進|賣出|買賣|採購|進貨|出貨|交易所/, { tab: 'port', fac: '交易所' }],
    [/投資|借款|還款|借錢/, { tab: 'port', fac: '商館' }],
    [/招募|雇用|僱用|徵募/, { tab: 'port', fac: '酒館' }],
    [/補給|補充糧食/, { tab: 'port', fac: '碼頭' }],
    [/任命|調派|艦隊/, { tab: 'fleet' }],
    // 設施關鍵字優先；「前往里斯本交易所」要開交易所，不是航海圖
    [/出港|出航|啟航|航向|前往|啟程|揚帆/, { tab: 'map' }],
  ];
  function buttonTab(text) { for (const [re, t] of TAB_KEYS) if (re.test(text)) return t; return null; }

  const api = { PROTOCOL, CAP, ensure, snapshot, rules, present, tagOf, recentText, talkText, startText, resumeText, cleanJSON, quoteOk, process, accept, caps, buttonTab };
  if (isNode) module.exports = api; else root.UW.ai = api;
})(typeof window !== 'undefined' ? window : globalThis);
