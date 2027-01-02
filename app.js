/* 環境工程商機雷達 — 介面層。所有來自資料的值一律經 h() 跳脫後才放進 HTML。 */
{
  'use strict';
  const C = window.WRCore, D = window.WRDemo, SAMPLE = window.WRSample && window.WRSample.SAMPLE_CSV;
  // 由 GitHub 排程自動產生的環境部公開資料（data/official.js）；沒有這個檔案時為 null。
  // 新檔是精簡格式（compact v2），舊檔是完整物件，兩者都用 C.expandOfficial 轉成同一種結構。
  const OFFICIAL_DS = (() => {
    let o = null;
    try { o = C.expandOfficial(window.WROfficial); } catch (e) { console.error('官方資料無法解析：', e); return null; }
    window.WROfficial = null; // 釋放精簡格式占用的記憶體
    return o && o.kind === 'official' && Array.isArray(o.facilities) && o.facilities.length ? o : null;
  })();
  const $ = (s, el) => (el || document).querySelector(s);
  const $$ = (s, el) => [...(el || document).querySelectorAll(s)];
  const h = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const BASE = C.todayLocal();
  const TODAY = C.iso(BASE);
  const VIEWS = { overview: '商機總覽', onestop: '一站式總覽', radar: '商機雷達', eia: '環評追蹤', watchlist: '追蹤清單', profile: '產品設定', sources: '資料來源' };
  const STATUSES = ['待研究', '已聯繫', '有興趣', '不適合', '已封存'];
  const KEY = { mode: 'wr.v1.mode', profile: 'wr.v1.profile', watch: 'wr.v1.watch' };
  const SIG_ORDER = ['project', 'permit', 'trend', 'unit', 'permit_unknown'];
  const OFFICIAL = [
    { name: '環境部｜水污染源許可及申報資料（EMS_S_03）', url: 'https://data.moenv.gov.tw/dataset/detail/EMS_S_03', note: '主資料集。研究時標示每三個月更新，不是即時排放監控；多列可能對應同一廠區、許可、處理單元或排放口。' },
    { name: '政府資料開放平台｜水污染源許可及申報資料', url: 'https://data.gov.tw/en/datasets/106598', note: '同一資料集在開放平台的頁面，若網址重導以官方搜尋結果為準。' },
    { name: '環境保護許可管理系統對象基本資料', url: 'https://data.gov.tw/dataset/118447', note: '可連結管制編號、統編、工廠登記編號與行業別（P1 跨來源配對，尚未實作）。列管不等於違規。' },
    { name: '工廠登記名錄', url: 'https://data.gov.tw/dataset/6569', note: '工廠名稱、登記狀態、產業類別與主要產品（P1，尚未實作）。' },
    { name: '環評書件及開發案', url: 'https://data.gov.tw/dataset/151835', note: '擴建／新設／改善訊號的來源；申請或計畫不代表已核准或已採購（P1/P2 文件抽取，尚未實作）。' },
    { name: '環評書件查詢系統', url: 'https://eiadoc.moenv.gov.tw/', note: '原始書件查詢。' },
    { name: '政府資料開放授權條款', url: 'https://data.gov.tw/license', note: '使用前請核對各資料集與附件的個別授權、再利用限制與更新機制。' }
  ];

  /* ---------- 本機儲存 ---------- */
  let storageOk = true, idbOk = true;
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { storageOk = false; return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { storageOk = false; return false; } },
    del(k) { try { localStorage.removeItem(k); } catch (e) { /* 無法使用 */ } }
  };
  const idb = {
    open() { return new Promise((res, rej) => { try { const r = indexedDB.open('wr-v1', 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); } catch (e) { rej(e); } }); },
    async run(mode, fn) { const db = await this.open(); return new Promise((res, rej) => { const tx = db.transaction('kv', mode); const req = fn(tx.objectStore('kv')); tx.oncomplete = () => res(req && req.result); tx.onerror = () => rej(tx.error); }); },
    get(k) { return this.run('readonly', s => s.get(k)); },
    set(k, v) { return this.run('readwrite', s => s.put(v, k)); },
    del(k) { return this.run('readwrite', s => s.delete(k)); }
  };

  /* ---------- 狀態 ---------- */
  const defaultFilters = () => ({ q: '', county: '', industry: '', signal: '', tier: '', confidence: '', dateStatus: '', watch: '', showExcluded: false });
  const defaultBFilters = () => ({ q: '', county: '', min: '1', has: '', watch: '', showExcluded: false });
  function loadProfile() {
    const p = Object.assign(C.defaultProfile(), store.get(KEY.profile, {}) || {});
    if (!p.minScale || typeof p.minScale !== 'object') p.minScale = { value: null, unit: 'CMD' };
    ['regions', 'industries', 'excludes'].forEach(k => { if (!Array.isArray(p[k])) p[k] = []; });
    if (!p.keywordsByProduct || typeof p.keywordsByProduct !== 'object') p.keywordsByProduct = {};
    if (!C.PRODUCTS.some(x => x.id === p.productId)) p.productId = 'sludge';
    return p;
  }
  const state = {
    view: 'overview',
    mode: (m => m === 'import' ? 'import' : m === 'official' && OFFICIAL_DS ? 'official' : m === 'demo' ? 'demo' : (OFFICIAL_DS ? 'official' : 'demo'))(store.get(KEY.mode, '')),
    ef: { q: '', county: '', type: '', match: '', active: 'active' }, epage: 1,
    demo: D.build(BASE), imported: null, importLoading: true,
    profile: loadProfile(), watch: store.get(KEY.watch, {}) || {},
    f: defaultFilters(), sort: { key: 'score', dir: 'desc' }, page: 1, per: 12,
    bf: defaultBFilters(), bsort: 'stack', bpage: 1, detailProd: null,
    detail: null, draft: null, wtab: '全部', pdraft: null, lastFocus: null
  };
  const ds = () => state.mode === 'import' ? state.imported : state.mode === 'official' ? OFFICIAL_DS : state.demo;
  let memo = { key: '', rows: [] };
  function allRows() {
    const d = ds(); if (!d) return [];
    const key = d.id + '|' + JSON.stringify(state.profile);
    if (memo.key !== key) memo = { key, rows: d.facilities.map(fac => ({ fac, lead: C.evaluate(fac, state.profile, { base: BASE }) })) };
    return memo.rows;
  }
  const rowById = id => allRows().find(r => r.fac.id === id);
  // 一站式：同一廠區 × 全部產品類別（與目前選的產品無關，所以快取鍵不含 productId）
  let bmemo = { key: '', rows: [], byId: new Map() };
  function allBundle() {
    const d = ds(); if (!d) return [];
    const p = Object.assign({}, state.profile); delete p.productId;
    const key = d.id + '|' + JSON.stringify(p);
    if (bmemo.key !== key) {
      const rows = d.facilities.map(fac => ({ fac, all: C.evaluateAll(fac, state.profile, { base: BASE }) }));
      bmemo = { key, rows, byId: new Map(rows.map(r => [r.fac.id, r])) };
    }
    return bmemo.rows;
  }
  const bundleById = id => { allBundle(); return bmemo.byId.get(id); };
  const filteredBundle = () => C.sortBundle(C.filterBundle(allBundle(), state.bf, watchOf), state.bsort);
  // 詳情抽屜目前顯示的產品類別（從一站式點進來時可以和頂部選的不同）
  function detailLead(id) {
    const b = bundleById(id); if (!b) return null;
    const pid = state.detailProd || state.profile.productId;
    return (b.all.per.find(x => x.productId === pid) || b.all.per[0]).lead;
  }
  // 追蹤清單鍵：資料模式 + 廠區識別鍵（示範與匯入分開；同來源重新匯入時保留）
  const wkey = fac => (ds() ? ds().kind : 'none') + '::' + fac.key;
  const watchOf = fac => state.watch[wkey(fac)];
  function setWatch(fac, patch) {
    const k = wkey(fac);
    const cur = state.watch[k] || { starred: false, status: '', note: '', remind: '' };
    Object.assign(cur, patch, { name: fac.name, updatedAt: new Date().toISOString() });
    if (cur.starred && !cur.status) cur.status = '待研究';
    state.watch[k] = cur;
    if (!store.set(KEY.watch, state.watch)) toast('瀏覽器無法保存，請用「匯出設定與追蹤清單」備份');
  }
  const filtered = () => C.sortRows(C.filterRows(allRows(), state.f, watchOf), state.sort.key, state.sort.dir);
  const watchEntries = () => { const d = ds(); if (!d) return []; const pre = d.kind + '::'; return Object.entries(state.watch).filter(([k, w]) => k.startsWith(pre) && w.starred); };

  /* ---------- 小工具 ---------- */
  let toastTimer;
  function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 2600); }
  const badgeTier = t => '<span class="badge t-' + t + '">' + C.TIER_LABEL[t] + '</span>';
  const badgeConf = c => '<span class="badge c-' + c + '">信心 ' + c + '</span>';
  const link = (url, text) => url && /^https:\/\//i.test(url) ? '<a href="' + h(url) + '" target="_blank" rel="noopener noreferrer">' + h(text || url) + '</a>' : h(text || '');
  const fmtDate = s => s ? h(s) : '<span class="muted">未知</span>';
  const opt = (v, label, cur) => '<option value="' + h(v) + '"' + (String(cur) === String(v) ? ' selected' : '') + '>' + h(label) + '</option>';
  /** 產業清單：依廠區數多→少排序（「未提供」放最後），回傳 [[名稱, 數量], …]。官方行業別有數百種，照筆畫排很難找。 */
  const industryCounts = rows => {
    const m = new Map();
    rows.forEach(r => { const k = r.fac.industry || '未提供'; m.set(k, (m.get(k) || 0) + 1); });
    return [...m].sort((a, b) => (a[0] === '未提供') - (b[0] === '未提供') || b[1] - a[1] || a[0].localeCompare(b[0], 'zh-Hant'));
  };
  const modeLabel = d => d.kind === 'demo' ? '示範資料' : d.kind === 'official' ? '環境部公開資料' : '使用者匯入';
  const modeBadge = d => d.kind === 'demo' ? 'b-demo' : d.kind === 'official' ? 'b-official' : 'b-import';
  const fileTag = d => d.kind === 'demo' ? '示範資料' : d.kind === 'official' ? '官方資料' : '匯入資料';

  let modalResolve = null;
  function modal(title, html, actions) {
    $('#modal').innerHTML = '<h2 id="modalTitle">' + h(title) + '</h2>' + html + '<div class="row mt" style="justify-content:flex-end">' +
      actions.map((a, i) => '<button class="btn ' + (a.cls || '') + '" data-modal="' + i + '">' + h(a.label) + '</button>').join('') + '</div>';
    $('#modalBg').hidden = false;
    const f = $('#modal [data-modal]:last-child'); if (f) f.focus();
    return new Promise(res => { modalResolve = i => { $('#modalBg').hidden = true; modalResolve = null; res(actions[i] ? actions[i].value : null); }; });
  }
  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); toast('已複製到剪貼簿'); return true; }
    catch (e) { return false; }
  }
  function showText(title, text, hint) {
    modal(title, '<p class="note">' + h(hint || '此檢視環境不允許直接下載。請按「複製」後貼到文字編輯器存檔。') + '</p><textarea id="outText" readonly aria-label="輸出內容">' + h(text) + '</textarea>',
      [{ label: '複製', cls: 'primary', value: 'copy' }, { label: '關閉', value: null }]).then(v => { if (v === 'copy') copyText(text).then(ok => { if (!ok) toast('請手動選取文字後按 Ctrl+C'); }); });
  }
  let dlNS = null;
  try { const u = window.claude && window.claude.use && window.claude.use('downloads'); if (u && u.then) u.then(x => { dlNS = x; }, () => {}); } catch (e) { /* 無下載能力 */ }
  const framed = (() => { try { return window.top !== window; } catch (e) { return true; } })();
  async function saveFile(name, text, mime) {
    if (dlNS) {
      try { await dlNS.save({ filename: name, data: text }); toast('已下載：' + name); return; }
      catch (e) { if (e && e.code === 'declined') { toast('已取消下載'); return; } }
    }
    if (!framed) {
      try {
        const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: mime })); a.download = name;
        document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
        toast('已下載：' + name); return;
      } catch (e) { /* 改用複製 */ }
    }
    showText(name, text);
  }

  /* ---------- 頁首 ---------- */
  function renderChrome() {
    const d = ds();
    document.title = VIEWS[state.view] + '｜環境工程商機雷達';
    $('#pageTitle').textContent = VIEWS[state.view];
    $$('#nav a').forEach(a => { if (a.dataset.v === state.view) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
    const n = watchEntries().length; $('#navWatch').textContent = n ? n : '';
    const meta = [];
    if (d) {
      meta.push('<span class="badge ' + modeBadge(d) + '">' + modeLabel(d) + '</span>');
      meta.push('<span>資料日期 <b class="num">' + h(d.dataDate || '未填') + '</b></span>');
      if (d.fetchedAt) meta.push('<span>抓取 <b class="num">' + h(d.fetchedAt.slice(0, 10)) + '</b></span>');
      else if (d.importedAt) meta.push('<span>匯入 <b class="num">' + h(d.importedAt.slice(0, 10)) + '</b></span>');
      meta.push('<span>非即時資料</span>');
    } else meta.push('<span class="badge b-import">匯入模式</span><span>' + (state.importLoading ? '讀取中…' : '尚未匯入資料') + '</span>');
    $('#topMeta').innerHTML = meta.join('');
    $('#prodSwitch').innerHTML = C.PRODUCTS.map(p => opt(p.id, p.name, state.profile.productId)).join('');
    $('#prodWrap').hidden = state.view === 'onestop';
    const strip = $('#modeStrip');
    if (d && d.kind === 'demo') {
      strip.className = 'mode-strip demo';
      strip.innerHTML = '<b>示範資料</b><span>畫面中 ' + d.facilities.length + ' 個廠區皆為虛構的「示範工廠」，日期依今天相對產生，不代表任何真實企業、許可或採購。要使用官方資料，請到「資料來源」匯入。</span>';
    } else if (d && d.kind === 'official') {
      strip.className = 'mode-strip official';
      strip.innerHTML = '<b>環境部公開資料</b><span>水污染源許可及申報資料（EMS_S_03）＋環評書件（EIA_P_12）＋產業別（EMS_S_01）｜資料日期 ' + h(d.dataDate || '未知') + '｜抓取 ' + h((d.fetchedAt || '').slice(0, 10)) + '｜每天早上自動檢查，官方約每 3 個月更新。公開資料不代表違規或採購需求；環評案以開發單位名稱比對，需人工確認。</span>';
    } else if (d) {
      strip.className = 'mode-strip import';
      strip.innerHTML = '<b>使用者匯入資料</b><span>來源：' + h(d.sourceName || d.fileName || '未填') + '｜資料日期 ' + h(d.dataDate || '未填') + '｜匯入內容未經本工具驗證為官方資料，請自行核對授權與更新日期。</span>';
    } else {
      strip.className = 'mode-strip import';
      strip.innerHTML = '<b>匯入模式</b><span>' + (state.importLoading ? '正在讀取先前匯入的資料…' : '目前沒有匯入資料，示範資料不會混入。請到「資料來源」上傳 CSV/JSON，或切回示範模式。') + '</span>';
    }
    $('#sideFoot').innerHTML = d ? '<b>' + modeLabel(d) + '</b><br>' + d.facilities.length + ' 個廠區｜資料日期 ' + h(d.dataDate || '未填') + '<br>' + (storageOk ? '設定與追蹤保存在此瀏覽器' : '本機儲存不可用，請匯出備份') : '<b>匯入模式</b><br>尚無資料';
  }

  function noData() {
    return '<div class="card empty"><b>' + (state.importLoading ? '正在讀取匯入資料…' : '匯入模式尚無資料') + '</b><p>示範資料與匯入資料彼此隔離，不會混算。</p><div class="row" style="justify-content:center"><a class="btn primary" href="#sources">前往匯入</a><button class="btn" data-act="to-demo">切回示範資料</button></div></div>';
  }

  /* ---------- 商機總覽 ---------- */
  function activeFilterChips() {
    const f = state.f, L = [];
    const names = { q: '搜尋', county: '縣市', industry: '產業', signal: '訊號', tier: '優先級', confidence: '信心', dateStatus: '許可期限', watch: '收藏' };
    const val = (k, v) => k === 'signal' ? C.SIGNAL_LABEL[v] : k === 'tier' ? C.TIER_LABEL[v] : k === 'dateStatus' ? (v === 'window' ? '期限視窗內' : C.DATE_STATUS_LABEL[v]) : k === 'watch' ? (v === 'starred' ? '已收藏' : '未收藏') : k === 'county' && v === '__none' ? '位置未確認' : v;
    Object.keys(names).forEach(k => { if (f[k]) L.push('<button data-act="rm-f" data-k="' + k + '" aria-label="移除篩選 ' + h(names[k]) + '">' + h(names[k]) + '：' + h(val(k, f[k])) + ' ✕</button>'); });
    return L.length ? '<div class="active-f">' + L.join('') + '<button data-act="clear-f">清空篩選</button></div>' : '';
  }
  function vOverview() {
    const d = ds(); if (!d) return noData();
    const all = allRows(), rows = filtered();
    const win = state.profile.permitWindow || 180;
    const pri = rows.filter(r => r.lead.tier === 'priority');
    const inWin = rows.filter(r => ['d90', 'd180'].includes(C.dateStatus(r.lead)));
    const starred = all.filter(r => (watchOf(r.fac) || {}).starred);
    const excluded = all.filter(r => r.lead.excluded.length).length;
    const prod = C.PRODUCTS.find(p => p.id === state.profile.productId);
    const stats = [
      ['all', rows.length, '符合條件廠區', excluded ? '另有 ' + excluded + ' 個被產品設定排除' : '依目前產品設定與篩選'],
      ['priority', pri.length, '優先研究商機', '分數 75 以上'],
      ['window', inWin.length, win + ' 天內許可期限', '候選，非違規或採購訊號'],
      ['starred', starred.length, '已收藏', '本機追蹤清單']
    ];
    let html = activeFilterChips();
    html += '<section class="stats">' + stats.map((s, i) => '<button class="stat' + (i === 1 ? ' accent' : '') + '" data-act="stat" data-k="' + s[0] + '"><span class="v">' + s[1] + '</span><span class="l">' + h(s[2]) + '</span><small>' + h(s[3]) + '</small></button>').join('') + '</section>';

    // 主視覺：優先級分布
    html += '<section class="card mt"><div class="row sp"><h2>「' + h(prod.name) + '」的開發優先級分布</h2><span class="note">每個點是一個廠區，點擊看詳情</span></div>';
    if (!rows.length) html += '<div class="empty"><b>目前沒有符合條件的廠區</b>調整篩選或產品設定後再試。</div>';
    else if (rows.length <= 160) {
      const stack = {};
      const dots = rows.map(({ fac, lead }) => {
        const b = Math.round(lead.score / 3); const i = stack[b] = (stack[b] || 0) + 1;
        const bottom = 8 + (i - 1) * 17;
        return bottom > 130 ? '' : '<button class="dot ' + lead.tier + '" style="left:' + Math.max(1.5, Math.min(98.5, lead.score)) + '%;bottom:' + bottom + 'px" data-act="open" data-id="' + h(fac.id) + '" title="' + h(fac.name + '｜' + lead.score + ' 分｜' + C.TIER_LABEL[lead.tier]) + '" aria-label="' + h(fac.name + ' ' + lead.score + ' 分') + '"></button>';
      }).join('');
      html += '<div class="ladder"><div class="z0">低優先 0–49</div><div class="z1">待確認 50–74</div><div class="z2"><b>優先研究 75–100</b></div>' + dots + '</div><div class="axis"><span>0</span><span>25</span><span>50</span><span>75</span><span>100</span></div>';
    } else {
      const bins = Array(20).fill(0); rows.forEach(r => { bins[Math.min(19, Math.floor(r.lead.score / 5))]++; });
      const mx = Math.max(...bins);
      html += '<div class="ladder" style="display:flex;align-items:flex-end;gap:2px;padding:8px">' + bins.map((n, i) => '<div title="' + (i * 5) + '–' + (i * 5 + 4) + ' 分：' + n + '" style="flex:1;padding:0;height:' + (n ? Math.max(3, n / mx * 100) : 0) + '%;background:' + (i >= 15 ? 'var(--sea2)' : i >= 10 ? '#3f88b5' : '#9fb3bf') + ';border-radius:3px 3px 0 0"></div>').join('') + '</div><div class="axis"><span>0</span><span>50</span><span>75</span><span>100</span></div>';
    }
    html += '<p class="note">分數代表銷售開發優先順序，不是購買機率或違規風險；75／50 的門檻尚未經實際成交回測。</p></section>';

    // 訊號與縣市
    const sigCounts = SIG_ORDER.map(t => [t, rows.filter(r => t === 'permit_unknown' ? r.lead.permit.state === 'expired' : r.lead.activeSignals.some(s => s.type === t)).length]);
    const smax = Math.max(1, ...sigCounts.map(x => x[1]));
    const counties = C.countBy(rows, r => r.fac.county || '位置未確認').slice(0, 10);
    const cmax = Math.max(1, ...counties.map(x => x[1]));
    html += '<section class="grid g2 mt"><div class="card"><h2>商機訊號類型</h2><div class="bars">' + sigCounts.map(([t, n]) => '<button class="bar" data-act="fsig" data-k="' + t + '"><span>' + h(C.SIGNAL_LABEL[t]) + '</span><span class="track"><i style="width:' + (n / smax * 100) + '%"></i></span><span class="n">' + n + '</span></button>').join('') + '</div><p class="note">一個廠區可同時有多種訊號；點長條可篩選。</p></div>';
    html += '<div class="card"><h2>縣市分布</h2>' + (counties.length ? '<div class="bars">' + counties.map(([c, n]) => '<button class="bar" data-act="fcounty" data-k="' + h(c === '位置未確認' ? '__none' : c) + '"><span>' + h(c) + '</span><span class="track"><i class="g" style="width:' + (n / cmax * 100) + '%"></i></span><span class="n">' + n + '</span></button>').join('') + '</div>' : '<p class="empty">無資料</p>') + '<p class="note">依地址解析縣市；無法解析者標為「位置未確認」，不放地圖標點。</p></div></section>';

    // 前 5 名 + 事件
    const top = C.sortRows(rows, 'score', 'desc').slice(0, 5);
    const evs = [];
    rows.forEach(({ fac, lead }) => {
      (fac.events || []).forEach(e => evs.push({ date: e.date, fac, kind: '計畫事件', text: '［' + (e.status || '狀態未知') + '］' + e.title, src: (e.source && e.source.label) || '—' }));
      if (lead.permit.state === 'expiring') evs.push({ date: lead.permit.permit.edate, fac, kind: '許可期限', text: '許可證 ' + lead.permit.permit.perNo + ' 截止（' + lead.permit.days + ' 天後）', src: (fac.sources[0] || {}).label || '—' });
      if (lead.permit.state === 'expired') evs.push({ date: lead.permit.permit.edate, fac, kind: '許可待確認', text: '許可證 ' + lead.permit.permit.perNo + ' 已過截止日，狀態待確認', src: (fac.sources[0] || {}).label || '—' });
    });
    evs.sort((a, b) => Math.abs(C.daysFrom(BASE, a.date) || 9e9) - Math.abs(C.daysFrom(BASE, b.date) || 9e9));
    html += '<section class="grid g2 mt"><div class="card"><div class="row sp"><h2>前 5 個值得優先研究的廠區</h2><a href="#radar" class="note">看全部</a></div>' + (top.length ? '<ul class="clean list">' + top.map(({ fac, lead }) => '<li><button class="li-btn" data-act="open" data-id="' + h(fac.id) + '"><span class="score">' + lead.score + '<small>' + C.TIER_LABEL[lead.tier] + '</small></span><span><span class="li-title">' + h(fac.name) + '</span><span class="li-sub"> · ' + h(fac.county || '位置未確認') + ' · ' + h(fac.industry || '產業未提供') + '</span><span class="chips">' + badgeConf(lead.confidence) + lead.activeSignals.slice(0, 3).map(s => '<span class="badge sig">' + h(C.SIGNAL_LABEL[s.type]) + '</span>').join('') + '</span><span class="li-sub" style="display:block;margin-top:4px">下一步：' + h(lead.nextSteps[0]) + '</span></span></button></li>').join('') + '</ul>' : '<p class="empty">沒有符合條件的廠區</p>') + '</div>';
    html += '<div class="card"><h2>近期可留意的事件</h2>' + (evs.length ? '<ul class="clean list">' + evs.slice(0, 8).map(e => '<li><button class="li-btn ev" data-act="open" data-id="' + h(e.fac.id) + '"><time>' + fmtDate(e.date) + '</time><span><span class="badge sig">' + h(e.kind) + '</span> <b>' + h(e.fac.name) + '</b><span class="li-sub" style="display:block">' + h(e.text) + '</span><span class="li-sub" style="display:block">來源：' + h(e.src) + '</span></span></button></li>').join('') + '</ul>' : '<p class="empty">目前篩選下沒有可留意的事件</p>');
    const hist = rows.filter(r => r.lead.trends.length).length;
    html += '<p class="note">申報歷史：' + (hist ? hist + ' 個廠區有同排放口、同單位、至少 3 期的可比較資料，請在詳情查看。' : '尚無足夠歷史資料可畫走勢（需同排放口、同單位至少 3 期），因此不顯示走勢圖。') + '</p></div></section>';
    return html;
  }

  /* ---------- 商機雷達 ---------- */
  function vRadar() {
    const d = ds(); if (!d) return noData();
    const all = allRows(), f = state.f;
    const counties = [...new Set(all.map(r => r.fac.county || ''))].sort((a, b) => C.COUNTIES.indexOf(a) - C.COUNTIES.indexOf(b));
    const inds = industryCounts(all);
    const sel = (k, label, opts) => '<label class="f"><span>' + label + '</span><select id="f-' + k + '" data-f="' + k + '">' + opt('', '全部', f[k]) + opts.map(o => opt(o[0], o[1], f[k])).join('') + '</select></label>';
    return '<section class="card"><div class="filters">' +
      '<label class="f fq"><span>搜尋名稱、統編、管制事業編號或關鍵字</span><input type="search" id="f-q" data-f="q" value="' + h(f.q) + '" placeholder="例如：污泥、DEMO-E0001、彰化" autocomplete="off"></label>' +
      sel('county', '縣市', counties.map(c => c ? [c, c] : ['__none', '位置未確認'])) +
      sel('industry', '產業（依廠區數排序）', inds.map(([i, n]) => [i, i + '（' + n + '）'])) +
      sel('signal', '訊號類型', SIG_ORDER.map(t => [t, C.SIGNAL_LABEL[t]])) +
      sel('tier', '優先級', [['priority', '優先研究 75–100'], ['review', '待確認 50–74'], ['low', '低優先 0–49']]) +
      sel('confidence', '證據信心', [['高', '高'], ['中', '中'], ['低', '低']]) +
      sel('dateStatus', '許可期限', [['window', '期限視窗內（' + state.profile.permitWindow + ' 天）'], ['d90', '90 天內'], ['later', '視窗外'], ['expired', '已過期待確認'], ['nodata', '無日期資料']]) +
      sel('watch', '收藏', [['starred', '已收藏'], ['unstarred', '未收藏']]) +
      '</div></section><div id="radarResults"></div>';
  }
  function renderRadarResults() {
    const box = $('#radarResults'); if (!box) return;
    const d = ds(), rows = filtered(), all = allRows();
    const excl = all.filter(r => r.lead.excluded.length).length;
    const pages = Math.max(1, Math.ceil(rows.length / state.per));
    if (state.page > pages) state.page = pages;
    const slice = rows.slice((state.page - 1) * state.per, state.page * state.per);
    const th = (k, label) => k ? '<th><button data-act="sort" data-k="' + k + '"' + (state.sort.key === k ? ' aria-sort="' + (state.sort.dir === 'asc' ? 'ascending' : 'descending') + '"' : '') + '>' + label + (state.sort.key === k ? (state.sort.dir === 'asc' ? ' ↑' : ' ↓') : '') + '</button></th>' : '<th>' + label + '</th>';
    const head = ['', '工廠／廠區', '優先級', '證據信心', '主要訊號', '產品方向', '最新資料日', '許可期限', '下一步', '操作'];
    let html = '<div class="res-bar"><div><b class="num">' + rows.length + '</b> 筆結果' + (excl ? '｜<label style="display:inline-flex;gap:6px;align-items:center"><input type="checkbox" id="f-showExcluded" data-f="showExcluded"' + (state.f.showExcluded ? ' checked' : '') + '>顯示被產品設定排除的 ' + excl + ' 筆</label>' : '') + '</div>' +
      '<div class="row"><label class="prod-switch"><span>排序</span><select id="sortSel" aria-label="排序方式">' + opt('score|desc', '分數高→低', state.sort.key + '|' + state.sort.dir) + opt('score|asc', '分數低→高', state.sort.key + '|' + state.sort.dir) + opt('date|desc', '訊號日期新→舊', state.sort.key + '|' + state.sort.dir) + opt('permit|asc', '許可截止日近→遠', state.sort.key + '|' + state.sort.dir) + opt('name|asc', '名稱', state.sort.key + '|' + state.sort.dir) + '</select></label><button class="btn" data-act="export-csv"' + (rows.length ? '' : ' disabled') + '>匯出目前結果 CSV</button></div></div>' + activeFilterChips();
    if (!rows.length) {
      html += '<div class="card empty"><b>沒有符合條件的廠區</b>可能是篩選太嚴格，或產品設定排除了所有廠區。<div class="row mt" style="justify-content:center"><button class="btn" data-act="clear-f">清空篩選</button><a class="btn" href="#profile">檢查產品設定</a></div></div>';
      box.innerHTML = html; return;
    }
    html += '<div class="tbl scroll"><table class="stack wide"><thead><tr>' + th('', '<span class="sr">收藏</span>') + th('name', '工廠／廠區') + th('score', '優先級') + th('', '證據信心') + th('', '主要訊號') + th('', '產品方向') + th('date', '最新資料日') + th('permit', '許可期限') + th('', '下一步') + th('', '操作') + '</tr></thead><tbody>' +
      slice.map(({ fac, lead }) => {
        const w = watchOf(fac) || {};
        const ps = lead.permit;
        const permitTxt = ps.permit && ps.permit.edate ? h(ps.permit.edate) + '<div class="sub">' + h(ps.label) + '</div>' : '<span class="muted">' + h(ps.label) + '</span>';
        const cells = [
          '<button class="icon-btn star' + (w.starred ? ' on' : '') + '" data-act="star" data-id="' + h(fac.id) + '" aria-pressed="' + !!w.starred + '" aria-label="' + (w.starred ? '取消收藏 ' : '收藏 ') + h(fac.name) + '">' + (w.starred ? '★' : '☆') + '</button>',
          '<div class="nm">' + h(fac.name) + '</div><div class="sub">' + h((fac.county || '位置未確認') + ' ' + (fac.district || '')) + ' · ' + h(fac.industry || '產業未提供') + '</div>' + (lead.excluded.length ? '<div class="sub" style="color:var(--amber)">排除：' + h(lead.excluded.join('、')) + '</div>' : ''),
          '<span class="sc">' + lead.score + '</span> ' + badgeTier(lead.tier),
          badgeConf(lead.confidence),
          lead.signals.length ? '<div class="chips">' + lead.signals.slice(0, 4).map(s => '<span class="badge sig' + (s.active ? '' : ' off') + '" title="' + h(s.label) + '">' + h(C.SIGNAL_LABEL[s.type]) + '</span>').join('') + '</div>' : '<span class="muted">無</span>',
          h(lead.product) + '<div class="sub">匹配：' + ({ explicit: '文件明示', unit: '設施關聯', industry: '僅產業', none: '無' })[lead.matchLevel] + '</div>',
          '<span class="num">' + fmtDate(fac.dataDate) + '</span>' + (lead.stale ? '<div class="sub" style="color:var(--red)">資料過舊</div>' : '<div class="sub">非即時</div>'),
          permitTxt,
          '<span style="font-size:13px">' + h(lead.nextSteps[0]) + '</span>',
          '<button class="btn sm" data-act="open" data-id="' + h(fac.id) + '">查看</button>'
        ];
        return '<tr class="click" tabindex="0" data-act="open" data-id="' + h(fac.id) + '">' + cells.map((c, i) => '<td data-l="' + head[i] + '">' + c + '</td>').join('') + '</tr>';
      }).join('') + '</tbody></table></div>';
    html += '<div class="pager"><span class="note">第 ' + state.page + ' / ' + pages + ' 頁，每頁 ' + state.per + ' 筆；缺值以「未知／未提供」標示</span><button class="btn sm" data-act="page" data-p="' + (state.page - 1) + '"' + (state.page <= 1 ? ' disabled' : '') + '>上一頁</button><button class="btn sm" data-act="page" data-p="' + (state.page + 1) + '"' + (state.page >= pages ? ' disabled' : '') + '>下一頁</button></div>';
    box.innerHTML = html;
  }

  /* ---------- 一站式總覽 ---------- */
  // 一個類別分數晶片：點擊直接開啟該類別的詳情
  const pchip = (fac, x, cur) => '<button class="pc t-' + x.lead.tier + '" data-act="open" data-id="' + h(fac.id) + '" data-prod="' + x.productId + '"' + (cur != null ? ' aria-pressed="' + (cur === x.productId) + '"' : '') + ' title="' + h(x.name + '｜' + x.lead.score + ' 分｜' + C.TIER_LABEL[x.lead.tier]) + '" aria-label="' + h(fac.name + ' ' + x.name + ' ' + x.lead.score + ' 分 ' + C.TIER_LABEL[x.lead.tier]) + '"><span>' + h(x.short) + '</span><b>' + x.lead.score + '</b></button>';
  function vOnestop() {
    const d = ds(); if (!d) return noData();
    const rows = allBundle(), bf = state.bf;
    const live = rows.filter(r => !r.all.excluded.length);
    const excl = rows.length - live.length;
    const n = k => live.filter(r => r.all.count >= k).length;
    const counties = [...new Set(rows.map(r => r.fac.county || ''))].sort((a, b) => C.COUNTIES.indexOf(a) - C.COUNTIES.indexOf(b));
    const sel = (k, label, opts, all) => '<label class="f"><span>' + label + '</span><select id="bf-' + k + '" data-bf="' + k + '">' + (all === false ? '' : opt('', all || '全部', bf[k])) + opts.map(o => opt(o[0], o[1], bf[k])).join('') + '</select></label>';
    const stats = [
      ['3', n(3), '3 類以上商機', '最適合整包談'],
      ['2', n(2), '2 類以上商機', '可以搭配銷售'],
      ['1', n(1), '至少 1 類商機', '分數 50 以上的類別'],
      ['', live.length - n(1), '暫無商機', '每一類都低於 50 分']
    ];
    let html = '<section class="card intro"><h2>同時看 6 種服務，問題疊越多的工廠排越前面</h2><p class="note">每家工廠會用 6 種服務類別各自評分（規則與單一類別完全相同）。某一類達 50 分以上，就算一個「商機方向」。商機數越多，越適合由一個窗口一次處理；點任何一個類別分數，可看到該類的計分理由與證據。' + (excl ? '依「產品設定」的地區、產業或規模條件，另有 ' + excl + ' 個廠區被排除，所有類別一致套用。' : '') + '</p></section>';
    html += '<section class="stats mt">' + stats.map((s, i) => '<button class="stat' + (i === 0 ? ' accent' : '') + '" data-act="bstat" data-k="' + s[0] + '" aria-pressed="' + (bf.min === s[0] && i < 3) + '"><span class="v">' + s[1] + '</span><span class="l">' + h(s[2]) + '</span><small>' + h(s[3]) + '</small></button>').join('') + '</section>';
    html += '<section class="card mt"><div class="filters">' +
      '<label class="f fq"><span>搜尋名稱、統編、管制事業編號或關鍵字</span><input type="search" id="bf-q" data-bf="q" value="' + h(bf.q) + '" placeholder="例如：電鍍、DEMO-E0001、桃園" autocomplete="off"></label>' +
      sel('min', '商機數', [['1', '至少 1 類'], ['2', '2 類以上'], ['3', '3 類以上']], '全部（含暫無商機）') +
      sel('has', '必須包含的類別', C.PRODUCTS.map(p => [p.id, p.name])) +
      sel('county', '縣市', counties.map(c => c ? [c, c] : ['__none', '位置未確認'])) +
      sel('watch', '收藏', [['starred', '已收藏'], ['unstarred', '未收藏']]) +
      '</div></section><div id="onestopResults"></div>';
    return html;
  }
  function renderOnestopResults() {
    const box = $('#onestopResults'); if (!box) return;
    const rows = filteredBundle(), all = allBundle();
    const excl = all.filter(r => r.all.excluded.length).length;
    const pages = Math.max(1, Math.ceil(rows.length / state.per));
    if (state.bpage > pages) state.bpage = pages;
    const slice = rows.slice((state.bpage - 1) * state.per, state.bpage * state.per);
    let html = '<div class="res-bar"><div><b class="num">' + rows.length + '</b> 個廠區' + (excl ? '｜<label style="display:inline-flex;gap:6px;align-items:center"><input type="checkbox" id="bf-showExcluded" data-bf="showExcluded"' + (state.bf.showExcluded ? ' checked' : '') + '>顯示被產品設定排除的 ' + excl + ' 個</label>' : '') + '</div>' +
      '<div class="row"><label class="prod-switch"><span>排序</span><select id="bsortSel" aria-label="排序方式">' + opt('stack', '商機數多→少', state.bsort) + opt('best', '最高分高→低', state.bsort) + opt('name', '名稱', state.bsort) + '</select></label><button class="btn" data-act="b-export"' + (rows.length ? '' : ' disabled') + '>匯出目前結果 CSV</button></div></div>';
    if (!rows.length) {
      box.innerHTML = html + '<div class="card empty"><b>沒有符合條件的廠區</b>試著把「商機數」改成「全部」，或清除其他篩選。<div class="row mt" style="justify-content:center"><button class="btn" data-act="b-clear">清空篩選</button></div></div>';
      return;
    }
    const head = ['', '工廠／廠區', '商機數', '各類別分數（點擊看理由）', '最高分類別', '主要訊號', '許可期限', '操作'];
    html += '<div class="tbl scroll"><table class="stack os"><thead><tr>' + head.map((x, i) => '<th>' + (i === 0 ? '<span class="sr">收藏</span>' : h(x)) + '</th>').join('') + '</tr></thead><tbody>' +
      slice.map(({ fac, all: a }) => {
        const w = watchOf(fac) || {};
        const b = a.best;
        const ps = b.lead.permit;
        const sigs = []; a.opps.forEach(x => x.lead.activeSignals.forEach(s => { if (!sigs.some(y => y.label === s.label)) sigs.push(s); }));
        const cells = [
          '<button class="icon-btn star' + (w.starred ? ' on' : '') + '" data-act="star" data-id="' + h(fac.id) + '" aria-pressed="' + !!w.starred + '" aria-label="' + (w.starred ? '取消收藏 ' : '收藏 ') + h(fac.name) + '">' + (w.starred ? '★' : '☆') + '</button>',
          '<div class="nm">' + h(fac.name) + '</div><div class="sub">' + h((fac.county || '位置未確認') + ' ' + (fac.district || '')) + ' · ' + h(fac.industry || '產業未提供') + '</div>' + (a.excluded.length ? '<div class="sub" style="color:var(--amber)">排除：' + h(a.excluded.join('、')) + '</div>' : ''),
          a.count ? '<span class="sc">' + a.count + '</span> <span class="sub">類</span><div class="sub">' + (a.priorityCount ? '其中 ' + a.priorityCount + ' 類優先研究' : '皆為待確認') + '</div>' : '<span class="muted">0</span><div class="sub">暫無商機</div>',
          '<div class="pcs">' + a.per.map(x => pchip(fac, x)).join('') + '</div>',
          b.lead.tier === 'low' ? '<span class="muted">—</span>' : h(b.name) + '<div class="sub"><span class="num">' + b.lead.score + '</span> 分 · 信心 ' + h(b.lead.confidence) + '</div>',
          sigs.length ? '<div class="chips">' + sigs.slice(0, 3).map(s => '<span class="badge sig" title="' + h(s.label) + '">' + h(C.SIGNAL_LABEL[s.type]) + '</span>').join('') + '</div>' : '<span class="muted">無計分訊號</span>',
          ps.permit && ps.permit.edate ? h(ps.permit.edate) + '<div class="sub">' + h(ps.label) + '</div>' : '<span class="muted">' + h(ps.label) + '</span>',
          '<button class="btn sm" data-act="open" data-id="' + h(fac.id) + '" data-prod="' + b.productId + '">查看</button>'
        ];
        return '<tr class="click" tabindex="0" data-act="open" data-id="' + h(fac.id) + '" data-prod="' + b.productId + '">' + cells.map((c, i) => '<td data-l="' + head[i].replace(/（.*）/, '') + '">' + c + '</td>').join('') + '</tr>';
      }).join('') + '</tbody></table></div>';
    html += '<div class="pager"><span class="note">第 ' + state.bpage + ' / ' + pages + ' 頁｜色塊：深藍＝優先研究 75+、淺藍＝待確認 50–74、灰＝低於 50｜商機數是可研究的方向，不是成交數或預算</span><button class="btn sm" data-act="b-page" data-p="' + (state.bpage - 1) + '"' + (state.bpage <= 1 ? ' disabled' : '') + '>上一頁</button><button class="btn sm" data-act="b-page" data-p="' + (state.bpage + 1) + '"' + (state.bpage >= pages ? ' disabled' : '') + '>下一頁</button></div>';
    box.innerHTML = html;
  }

  /* ---------- 環評追蹤 ---------- */
  const EIA_TYPE = { expansion: '擴建／增設', new: '新設', improvement: '改善／變更', other: '其他' };
  const EIA_STOP = ['已完成', '已完工', '已停止', '已撤回', '已駁回', '不予開發', '已結案'];
  // 官方資料用 ds.eia；示範與手動匯入沒有環評清單時，改用各廠區已知的計畫事件，介面一致
  function eiaItems() {
    const d = ds(); if (!d) return [];
    if (d.eia && Array.isArray(d.eia.items)) return d.eia.items;
    const out = [];
    d.facilities.forEach(f => (f.events || []).forEach(e => out.push({
      docno: '', title: e.title, developer: f.company || f.name, baseloc: f.address || '', county: f.county, doctype: d.kind === 'demo' ? '示範計畫事件（虛構）' : '計畫事件',
      developtype: '', progress: e.status || '', date: e.date, type: e.type in EIA_TYPE ? e.type : 'other', industrial: true,
      inactive: EIA_STOP.includes(e.status), matchState: 'matched', matchFacIds: [f.id], candidateFacIds: []
    })));
    return out.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
  }
  function filteredEia() {
    const f = state.ef, s = String(f.q || '').trim().toUpperCase();
    return eiaItems().filter(it => {
      if (f.active === 'active' && it.inactive) return false;
      if (f.active === 'inactive' && !it.inactive) return false;
      if (f.county && it.county !== f.county && !(f.county === '__none' && !it.county)) return false;
      if (f.type && it.type !== f.type) return false;
      if (f.match && it.matchState !== f.match) return false;
      if (s && !s.split(/\s+/).every(t => [it.title, it.developer, it.baseloc, it.docno, it.developtype, it.doctype].join(' ').toUpperCase().includes(t))) return false;
      return true;
    });
  }
  const facName = id => { const r = rowById(id); return r ? r.fac.name : ''; };
  function vEia() {
    const d = ds(); if (!d) return noData();
    const items = eiaItems(), f = state.ef;
    const live = items.filter(x => !x.inactive);
    const cnt = st => live.filter(x => x.matchState === st).length;
    const counties = [...new Set(items.map(x => x.county || ''))].sort((a, b) => C.COUNTIES.indexOf(a) - C.COUNTIES.indexOf(b));
    const sel = (k, label, opts, allLabel) => '<label class="f"><span>' + label + '</span><select id="ef-' + k + '" data-ef="' + k + '">' + (allLabel === false ? '' : opt('', allLabel || '全部', f[k])) + opts.map(o => opt(o[0], o[1], f[k])).join('') + '</select></label>';
    const stats = [
      ['matched', cnt('matched'), '已對應到廠區', '已列入該廠商機分數'],
      ['none', cnt('none'), '尚無排放許可資料', '可能是新設廠，值得先研究'],
      ['ambiguous', cnt('ambiguous'), '同公司多個廠區', '需人工確認是哪一廠'],
      ['__inactive', items.length - live.length, '已撤回／結案', '不列入計分']
    ];
    let html = '<section class="card intro"><h2>擴建、新設、改善計畫，一送環評就看得到</h2><p class="note">' +
      (d.kind === 'official' ? '資料來自環境部「環評主管機關受理審查之環境影響評估報告書」（EIA_P_12，不定期更新），只保留像工廠、園區、廢水相關的案件。' : d.kind === 'demo' ? '示範模式顯示的是虛構的計畫事件，用來展示這一頁怎麼用；切換到環境部公開資料後會換成真實環評案。' : '手動匯入的資料不含環評清單，這裡只列出已知的計畫事件。') +
      '環評資料沒有統一編號，對應廠區是用「開發單位名稱＋縣市」比對，只有剛好對到一個廠區時才算進商機分數。審查中不代表已核准、已編預算或已發包。</p></section>';
    html += '<section class="stats mt">' + stats.map((x, i) => '<button class="stat' + (i === 1 ? ' accent' : '') + '" data-act="estat" data-k="' + x[0] + '" aria-pressed="' + (x[0] === '__inactive' ? f.active === 'inactive' : f.match === x[0] && f.active !== 'inactive') + '"><span class="v">' + x[1] + '</span><span class="l">' + h(x[2]) + '</span><small>' + h(x[3]) + '</small></button>').join('') + '</section>';
    html += '<section class="card mt"><div class="filters">' +
      '<label class="f fq"><span>搜尋書件名稱、開發單位、地點或案號</span><input type="search" id="ef-q" data-ef="q" value="' + h(f.q) + '" placeholder="例如：擴建、半導體、觀音區" autocomplete="off"></label>' +
      sel('type', '計畫類型', Object.entries(EIA_TYPE)) +
      sel('match', '對應狀態', [['matched', '已對應到廠區'], ['none', '尚無排放許可資料'], ['ambiguous', '同公司多個廠區']]) +
      sel('active', '審查狀態', [['active', '進行中／已通過'], ['inactive', '已撤回／結案'], ['', '全部']], false) +
      sel('county', '縣市', counties.map(c => c ? [c, c] : ['__none', '位置未確認'])) +
      '</div></section><div id="eiaResults"></div>';
    return html;
  }
  function renderEiaResults() {
    const box = $('#eiaResults'); if (!box) return;
    const rows = filteredEia(), per = 15;
    const pages = Math.max(1, Math.ceil(rows.length / per));
    if (state.epage > pages) state.epage = pages;
    const slice = rows.slice((state.epage - 1) * per, state.epage * per);
    let html = '<div class="res-bar"><div><b class="num">' + rows.length + '</b> 件計畫｜依日期新→舊</div><div class="row"><button class="btn" data-act="e-export"' + (rows.length ? '' : ' disabled') + '>匯出目前結果 CSV</button></div></div>';
    if (!rows.length) { box.innerHTML = html + '<div class="card empty"><b>沒有符合條件的計畫</b>試著放寬篩選條件。<div class="row mt" style="justify-content:center"><button class="btn" data-act="e-clear">清空篩選</button></div></div>'; return; }
    const head = ['日期', '計畫名稱', '開發單位', '地點', '類型', '審查進度', '對應廠區'];
    html += '<div class="tbl scroll"><table class="stack eia"><thead><tr>' + head.map(x => '<th>' + x + '</th>').join('') + '</tr></thead><tbody>' + slice.map(it => {
      let m;
      if (it.matchState === 'matched') m = '<button class="btn sm" data-act="open" data-id="' + h(it.matchFacIds[0]) + '">' + h(facName(it.matchFacIds[0]) || '查看廠區') + '</button>';
      else if (it.matchState === 'ambiguous') m = '<div class="sub">同公司 ' + it.candidateFacIds.length + ' 個廠區，請確認：</div><div class="chips">' + it.candidateFacIds.slice(0, 3).map(id => '<button class="btn sm" data-act="open" data-id="' + h(id) + '">' + h(facName(id) || '廠區') + '</button>').join('') + '</div>';
      else m = '<span class="badge sig">尚無排放許可資料</span><div class="sub">可能是新設廠，或登記名稱不同</div>';
      return '<tr' + (it.inactive ? ' class="off"' : '') + '>' + [
        '<span class="num">' + fmtDate(it.date) + '</span>' + (it.date && d0(it.date) ? '<div class="sub">' + d0(it.date) + '</div>' : ''),
        '<div class="nm">' + h(it.title) + '</div><div class="sub">' + h([it.docno ? '案號 ' + it.docno : '', it.doctype, it.developtype].filter(Boolean).join('｜')) + '</div>',
        h(it.developer || '未提供'),
        h(it.county || '位置未確認') + (it.baseloc && it.baseloc !== it.county ? '<div class="sub">' + h(it.baseloc) + '</div>' : ''),
        '<span class="badge ' + (it.type === 'other' ? 't-low' : 't-review') + '">' + EIA_TYPE[it.type] + '</span>',
        (it.inactive ? '<span class="muted">' + h(it.progress || '已停止') + '</span>' : h(it.progress || '未提供')),
        m
      ].map((c, i) => '<td data-l="' + head[i] + '">' + c + '</td>').join('') + '</tr>';
    }).join('') + '</tbody></table></div>';
    html += '<div class="pager"><span class="note">第 ' + state.epage + ' / ' + pages + ' 頁｜日期為官方「繳費日期」，約等於送審時間</span><button class="btn sm" data-act="e-page" data-p="' + (state.epage - 1) + '"' + (state.epage <= 1 ? ' disabled' : '') + '>上一頁</button><button class="btn sm" data-act="e-page" data-p="' + (state.epage + 1) + '"' + (state.epage >= pages ? ' disabled' : '') + '>下一頁</button></div>';
    box.innerHTML = html;
  }
  // 「N 天前」的白話標示
  function d0(isoStr) { const n = C.daysFrom(BASE, isoStr); if (n == null) return ''; if (n > 0) return n + ' 天後'; if (n === 0) return '今天'; const a = -n; return a < 60 ? a + ' 天前' : a < 730 ? Math.round(a / 30) + ' 個月前' : Math.round(a / 365) + ' 年前'; }
  function eiaCSV(rows, d) {
    const st = { matched: '已對應', ambiguous: '同公司多個廠區', none: '尚無排放許可資料' };
    return C.toCSV(['資料模式', '日期（繳費日期）', '案號', '計畫名稱', '書件類別', '計畫類別', '開發單位', '縣市', '基地位置', '類型', '審查進度', '對應狀態', '對應廠區'],
      rows.map(it => [C.modeText(d), it.date || it.dateRaw || '', it.docno, it.title, it.doctype, it.developtype, it.developer, it.county || '', it.baseloc, EIA_TYPE[it.type], it.progress, st[it.matchState], (it.matchFacIds || []).concat(it.candidateFacIds || []).map(facName).join('、')]));
  }

  /* ---------- 詳情 ---------- */
  function lineChart(series) {
    return '<svg class="chart" data-series="' + h(JSON.stringify(series.points.map(p => [p.start, p.value]))) + '" data-unit="' + h(series.unit) + '" height="170" width="100%" role="img" aria-label="' + h(series.label + ' 申報歷史') + '"></svg>';
  }
  function drawCharts(root) {
    $$('svg.chart', root).forEach(svg => {
      const draw = () => {
        const pts = JSON.parse(svg.dataset.series || '[]'); const unit = svg.dataset.unit || '';
        const W = svg.clientWidth || 500, H = 170, L = 52, R = 40, T = 28, B = 30;
        if (pts.length < 2) return;
        const vals = pts.map(p => p[1]); let lo = Math.min(...vals), hi = Math.max(...vals);
        const padv = (hi - lo) * 0.15 || Math.abs(hi) * 0.1 || 1; lo -= padv; hi += padv;
        const x = i => L + i * (W - L - R) / (pts.length - 1);
        const y = v => T + (hi - v) / (hi - lo) * (H - T - B);
        let s = '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + (H - B) + '" y2="' + (H - B) + '" stroke="currentColor" stroke-opacity=".2"/>';
        s += '<text x="4" y="' + (T + 4) + '">' + h(unit) + '</text>';
        s += '<polyline fill="none" stroke="var(--sea2)" stroke-width="2.5" points="' + pts.map((p, i) => x(i) + ',' + y(p[1])).join(' ') + '"/>';
        pts.forEach((p, i) => {
          s += '<circle cx="' + x(i) + '" cy="' + y(p[1]) + '" r="4" fill="var(--sea2)"/>';
          s += '<text x="' + x(i) + '" y="' + (y(p[1]) - 9) + '" text-anchor="middle">' + h(p[1]) + '</text>';
          if (pts.length <= 6 || i % Math.ceil(pts.length / 6) === 0) s += '<text x="' + x(i) + '" y="' + (H - 10) + '" text-anchor="middle">' + h(String(p[0]).slice(0, 7)) + '</text>';
        });
        svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
        svg.innerHTML = s;
      };
      draw();
      if (window.ResizeObserver) { const chartRO = new ResizeObserver(draw); chartRO.observe(svg); }
    });
  }
  function kv(obj) { return '<dl class="kv">' + Object.entries(obj).map(([k, v]) => '<dt>' + h(k) + '</dt><dd>' + (v == null || v === '' ? '<span class="muted">—</span>' : h(v)) + '</dd>').join('') + '</dl>'; }
  function renderDrawer() {
    const r = rowById(state.detail); const dr = $('#drawer');
    if (!r) { closeDetail(); return; }
    const fac = r.fac; const lead = detailLead(fac.id) || r.lead; const d = ds(); const w = watchOf(fac) || {};
    const bun = bundleById(fac.id);
    const curPid = state.detailProd || state.profile.productId;
    const src = fac.sources[0] || {};
    const tl = [];
    fac.permits.forEach(p => { if (p.sdate) tl.push([p.sdate, '許可 ' + p.perNo + ' 起始']); if (p.edate) tl.push([p.edate, '許可 ' + p.perNo + ' 截止']); else tl.push(['', '許可 ' + p.perNo + ' 截止日缺失或未解析（原值：' + (p.edateRaw || '空白') + '）']); });
    fac.events.forEach(e => tl.push([e.date, (C.SIGNAL_LABEL.project) + '：' + e.title + '（' + (e.status || '狀態未知') + '）']));
    if (fac.dataDate) tl.push([fac.dataDate, '資料日期（本資料集版本）']);
    tl.sort((a, b) => (a[0] || '9999').localeCompare(b[0] || '9999'));
    const waterRows = fac.discharges;
    let html = '<div class="dr-head"><div style="flex:1"><div class="chips" style="margin:0 0 6px">' + (fac.isDemo ? '<span class="badge b-demo">示範工廠（虛構）</span>' : '<span class="badge ' + modeBadge(d) + '">' + modeLabel(d) + '</span>') + badgeTier(lead.tier) + badgeConf(lead.confidence) + '</div><h2>' + h(fac.name) + '</h2><div class="note">' + h((fac.county || '位置未確認') + ' ' + (fac.district || '')) + ' · ' + h(fac.industry || '產業未提供') + '</div></div>' +
      '<button class="icon-btn star' + (w.starred ? ' on' : '') + '" data-act="star" data-id="' + h(fac.id) + '" aria-pressed="' + !!w.starred + '" aria-label="' + (w.starred ? '取消收藏' : '加入追蹤') + '">' + (w.starred ? '★' : '☆') + '</button><button class="icon-btn" data-act="close-detail" id="drawerClose" aria-label="關閉詳情">✕</button></div><div class="dr-body">';
    // 各服務類別（一站式）
    if (bun) {
      const a = bun.all;
      html += '<section class="card"><div class="row sp"><h3>各服務類別分數</h3><span class="note">點類別切換下方的計分與證據</span></div><div class="pcs dr-pcs">' + a.per.map(x => pchip(fac, x, curPid).replace('data-act="open"', 'data-act="d-prod"')).join('') + '</div><p class="note">' + (a.count ? a.count + ' 類達 50 分以上（' + a.opps.map(x => x.short).join('、') + '），可一起評估；' : '目前每一類都低於 50 分；') + '各類別獨立計分，商機數不是成交數或預算。</p></section>';
    }
    // 分數
    html += '<section class="card"><div class="big"><span class="s">' + lead.score + '</span><div><div><b>' + C.TIER_LABEL[lead.tier] + '</b>｜' + h(lead.product) + '</div><div class="note">證據信心「' + lead.confidence + '」：' + h(lead.confidenceReasons.join('；')) + '</div></div></div>';
    html += '<h3 class="mt">分項計分</h3><div class="bk">' + lead.breakdown.map(b => '<div class="bk-row"><span>' + h(b.label) + '</span><span class="track"><i style="width:' + (b.got / b.max * 100) + '%"></i></span><b>' + b.got + ' / ' + b.max + '</b><span class="why">' + h(b.reason) + '</span></div>').join('') + '</div>';
    if (lead.caps.length) html += '<div class="warn mt">' + lead.caps.map(h).join('<br>') + '（原始加總 ' + lead.rawScore + ' 分）</div>';
    html += '<p class="note">分數代表開發優先順序，不是購買機率、違規風險或合規判定。</p></section>';
    // 下一步
    html += '<section class="card"><h3>建議交給業務的下一步</h3><ul>' + lead.nextSteps.map(s => '<li>' + h(s) + '</li>').join('') + '</ul><p class="note">本工具不會自動聯繫企業，也不蒐集私人聯絡方式。</p></section>';
    // 追蹤
    html += '<section class="card"><h3>追蹤與備註</h3><div class="grid g2"><label class="f"><span>業務狀態</span><select id="w-status" data-w="status" data-id="' + h(fac.id) + '">' + opt('', '未設定', w.status || '') + STATUSES.map(s => opt(s, s, w.status || '')).join('') + '</select></label><label class="f"><span>提醒日期（僅在本工具內提示）</span><input type="date" id="w-remind" data-w="remind" data-id="' + h(fac.id) + '" value="' + h(w.remind || '') + '"></label></div><label class="f mt"><span>備註</span><textarea id="w-note" data-w="note" data-id="' + h(fac.id) + '" placeholder="例如：已向公開窗口詢問展延進度">' + h(w.note || '') + '</textarea></label><p class="note">' + (w.starred ? '已在追蹤清單。' : '修改狀態或備註會自動加入追蹤清單。') + '變更自動保存在此瀏覽器' + (w.updatedAt ? '（最後更新 ' + h(w.updatedAt.slice(0, 16).replace('T', ' ')) + '）' : '') + '。</p></section>';
    // 訊號與證據
    html += '<section><h3 style="margin-bottom:10px">訊號、原始證據與限制</h3><div class="grid">' + (lead.signals.length ? lead.signals.map(s => '<div class="sigcard' + (s.active ? '' : ' off') + '"><h3>' + (s.active ? '' : '［不計分］') + h(s.label) + '</h3><div class="note" style="margin-bottom:6px">' + h(C.SIGNAL_LABEL[s.type]) + '｜日期 ' + fmtDate(s.date) + (s.source ? '｜來源：' + link(s.source.url, s.source.label) : '｜來源：' + link(src.url, src.label)) + '</div>' + kv(s.evidence) + '<div class="limit">限制：' + h(s.limit) + '</div></div>').join('') : '<div class="card empty"><b>沒有偵測到商機訊號</b>目前資料不足以生成此產品類別的商機。</div>') + '</div></section>';
    if (lead.notes.length) html += '<section class="card"><h3>資料備註（未計分的原因）</h3><ul>' + lead.notes.map(n => '<li>' + h(n) + '</li>').join('') + '</ul></section>';
    // 概況
    html += '<section class="card"><h3>廠區概況與來源</h3>' + kv({ '地址': fac.address, '縣市／行政區': (fac.county || '位置未確認') + ' ' + (fac.district || ''), '產業': fac.industry || '未提供', '企業': fac.company, '管制事業編號': fac.emsNo || '無（候選關聯）', '統一編號': fac.ban || '無', '廠區識別方式': fac.keyType, '資料日期': fac.dataDate || '未知', '座標': fac.lat != null ? fac.lat + ', ' + fac.lng : '位置未確認（不顯示地圖）' }) +
      '<p class="note mt">來源：' + link(src.url, src.label) + (src.isDatasetLink ? (src.url ? '（這是資料集總連結，非逐筆頁面；記錄識別：' + h(src.recordId) + '）' : '（未提供可點擊的 https 來源網址；記錄識別：' + h(src.recordId) + '）') : '（示範資料，無官方原始文件）') + '</p>' + (fac.conflicts.length ? '<div class="warn">來源欄位衝突：' + h(fac.conflicts.join('；')) + '</div>' : '') + '</section>';
    // 時間線
    html += '<section class="card"><h3>許可期限與事件時間線</h3>' + (tl.length ? '<ul class="tl">' + tl.map(([dt, t]) => '<li class="' + (dt && dt > TODAY ? 'future' : '') + '"><time>' + (dt ? h(dt) + (dt > TODAY ? '（未來）' : '') : '日期未知') + '</time>' + h(t) + '</li>').join('') + '</ul>' : '<p class="note">無日期資料</p>') + '</section>';
    // 處理單元
    html += '<section class="card"><h3>已知處理單元</h3>' + (fac.units.length ? '<div class="scroll"><table><thead><tr><th>單元名稱 PER_ITEM</th><th>處理水量 PER_WATER</th><th>許可證號</th></tr></thead><tbody>' + fac.units.map(u => '<tr><td>' + h(u.name) + '</td><td class="num">' + (u.water != null ? h(u.water) + ' ' + (u.waterUnit ? h(u.waterUnit) : '<span class="muted">（單位未確認）</span>') : '<span class="muted">未提供</span>') + '</td><td>' + h(u.permitNo || '—') + '</td></tr>').join('') + '</tbody></table></div>' : '<p class="note">資料未提供處理單元，無法做設施匹配。</p>') + '</section>';
    // 申報歷史
    html += '<section class="card"><h3>申報歷史</h3>';
    if (lead.trends.length) lead.trends.forEach(s => { html += '<div class="note">' + h(s.label) + '（' + h(s.unit) + '，' + s.points.length + ' 期可比較' + (s.change != null ? '，最近一期較前期平均 ' + (s.change >= 0 ? '+' : '') + Math.round(s.change * 100) + '%' : '') + '）</div>' + lineChart(s); });
    if (waterRows.length) html += '<div class="scroll mt"><table><thead><tr><th>申報區間</th><th>放流口</th><th>項目</th><th>數值</th><th>單位</th></tr></thead><tbody>' + waterRows.map(x => '<tr><td class="num">' + h((x.start || x.startRaw || '?') + ' ~ ' + (x.end || x.endRaw || '?')) + '</td><td>' + h(x.outlet) + '</td><td>' + h(x.item) + '</td><td class="num">' + h(x.raw) + '</td><td>' + (x.unit ? h(x.unit) : '<span style="color:var(--amber)">缺單位</span>') + '</td></tr>').join('') + '</tbody></table></div>';
    else html += '<p class="note">此廠區沒有申報歷史資料，不顯示走勢。</p>';
    html += '</section>';
    // 原始欄位
    if (fac.rawRows.length) {
      const cols = Object.keys(fac.rawRows[0].values);
      html += '<section class="card"><details><summary><b>原始欄位值（前 ' + fac.rawRows.length + ' 列，純文字顯示）</b></summary><div class="scroll mt"><table><thead><tr><th>列號</th>' + cols.map(c => '<th>' + h(c) + '</th>').join('') + '</tr></thead><tbody>' + fac.rawRows.map(rr => '<tr><td class="num">' + rr.row + '</td>' + cols.map(c => '<td>' + h(rr.values[c]) + '</td>').join('') + '</tr>').join('') + '</tbody></table></div></details></section>';
    }
    // 匯出
    html += '<section class="card"><h3>匯出商機摘要</h3><div class="row"><button class="btn" data-act="md-copy">複製 Markdown</button><button class="btn" data-act="md-dl">下載 Markdown</button><button class="btn" data-act="html-dl">下載列印版 HTML</button></div><p class="note">摘要會標示資料模式（' + modeLabel(d) + '）與資料日期。</p></section>';
    html += '</div>';
    dr.innerHTML = html;
    drawCharts(dr);
  }
  function openDetail(id, prod) {
    state.lastFocus = document.activeElement; state.detail = id;
    state.detailProd = prod && C.PRODUCTS.some(p => p.id === prod) ? prod : null;
    $('#drawer').hidden = false; $('#drawerBg').hidden = false; renderDrawer();
    $('#drawer').scrollTop = 0; const c = $('#drawerClose'); if (c) c.focus();
  }
  function closeDetail() {
    state.detail = null; state.detailProd = null; $('#drawer').hidden = true; $('#drawerBg').hidden = true; $('#drawer').innerHTML = '';
    if (state.lastFocus && document.contains(state.lastFocus)) state.lastFocus.focus();
  }
  function mdToHtml(md, title) {
    const lines = md.split('\n'); let out = ''; let inList = 0;
    const close = lvl => { while (inList > lvl) { out += '</ul>'; inList--; } };
    lines.forEach(l => {
      let m;
      if ((m = /^(\s*)- (.*)$/.exec(l))) { const lvl = m[1].length >= 2 ? 2 : 1; while (inList < lvl) { out += '<ul>'; inList++; } close(lvl); out += '<li>' + h(m[2]) + '</li>'; return; }
      close(0);
      if ((m = /^# (.*)$/.exec(l))) out += '<h1>' + h(m[1]) + '</h1>';
      else if ((m = /^## (.*)$/.exec(l))) out += '<h2>' + h(m[1]) + '</h2>';
      else if ((m = /^> (.*)$/.exec(l))) out += '<blockquote>' + h(m[1]) + '</blockquote>';
      else if (l.trim()) out += '<p>' + h(l) + '</p>';
    });
    close(0);
    return '<!DOCTYPE html><html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>' + h(title) + '</title><style>body{font:15px/1.6 "Noto Sans TC","Microsoft JhengHei",sans-serif;max-width:760px;margin:32px auto;padding:0 20px;color:#0d2330}h1{font-size:24px;border-bottom:3px solid #0b3954;padding-bottom:8px}h2{font-size:17px;color:#0b3954;margin-top:22px}blockquote{margin:6px 0;padding:6px 12px;background:#fff3d9;color:#7a4a00;border-radius:6px}li{margin:2px 0}@media print{body{margin:0}}</style></head><body>' + out + '<p style="color:#566b78;font-size:12px;margin-top:30px">由「環境工程商機雷達」產生。請以瀏覽器列印功能輸出 PDF。</p></body></html>';
  }

  /* ---------- 追蹤清單 ---------- */
  function vWatchlist() {
    const d = ds(); if (!d) return noData();
    const ents = watchEntries();
    const byKey = new Map(allRows().map(r => [wkey(r.fac), r]));
    const due = ents.filter(([, w]) => w.remind && w.remind <= TODAY && w.status !== '已封存');
    const tabs = ['全部', ...STATUSES];
    const cnt = t => t === '全部' ? ents.length : ents.filter(([, w]) => w.status === t).length;
    let list = state.wtab === '全部' ? ents : ents.filter(([, w]) => w.status === state.wtab);
    list = list.sort((a, b) => (a[1].remind || '9999').localeCompare(b[1].remind || '9999'));
    let html = '<div class="row sp" style="margin-bottom:12px"><p class="note" style="margin:0">' + modeLabel(d) + '的追蹤清單｜提醒只會在開啟本工具時顯示，不會在背景或關閉頁面後主動通知。</p><div class="row"><button class="btn sm" data-act="cfg-export">匯出設定與追蹤清單</button><button class="btn sm" data-act="cfg-import">匯入設定</button></div></div>';
    if (due.length) html += '<div class="warn" style="margin-bottom:14px"><b>今天或之前到期的提醒：' + due.length + ' 項</b>｜' + due.map(([, w]) => h(w.name) + '（' + h(w.remind) + '）').join('、') + '</div>';
    html += '<div class="tabs" role="group" aria-label="依業務狀態分類">' + tabs.map(t => '<button data-act="wtab" data-t="' + t + '" aria-pressed="' + (state.wtab === t) + '">' + t + ' <span class="num">' + cnt(t) + '</span></button>').join('') + '</div>';
    if (!ents.length) return html + '<div class="card empty"><b>還沒有收藏任何廠區</b>在商機雷達或詳情中按 ☆ 加入追蹤，即可設定狀態、備註與提醒日期。<div class="row mt" style="justify-content:center"><a class="btn primary" href="#radar">前往商機雷達</a></div></div>';
    if (!list.length) return html + '<div class="card empty"><b>此分類沒有項目</b></div>';
    html += '<div class="grid">' + list.map(([k, w]) => {
      const r = byKey.get(k);
      const isDue = w.remind && w.remind <= TODAY && w.status !== '已封存';
      const idAttr = r ? h(r.fac.id) : '';
      return '<div class="card wcard' + (isDue ? ' due' : '') + '"><div>' + (r ? '<button class="li-btn" style="padding:0;grid-template-columns:54px minmax(0,1fr)" data-act="open" data-id="' + idAttr + '"><span class="score">' + r.lead.score + '<small>' + C.TIER_LABEL[r.lead.tier] + '</small></span><span><span class="li-title">' + h(r.fac.name) + '</span><span class="li-sub" style="display:block">' + h((r.fac.county || '位置未確認') + ' · ' + (r.fac.industry || '產業未提供')) + '｜來源日期 ' + h(r.fac.dataDate || '未知') + '</span><span class="li-sub" style="display:block">' + h(r.lead.activeSignals.map(s => s.label).join('；') || '目前無計分訊號') + '</span></span></button>' : '<b>' + h(w.name) + '</b><div class="note">此廠區不在目前資料集中（可能已重新匯入不同資料）。</div>') +
        (w.note ? '<p class="note" style="margin:8px 0 0">備註：' + h(w.note) + '</p>' : '') + '</div>' +
        '<div class="ctl">' + (r ? '<select aria-label="業務狀態" data-w="status" data-id="' + idAttr + '">' + STATUSES.map(s => opt(s, s, w.status)).join('') + '</select><input type="date" aria-label="提醒日期" data-w="remind" data-id="' + idAttr + '" value="' + h(w.remind || '') + '">' : '') + '<button class="btn sm" data-act="unstar" data-k="' + h(k) + '">移出清單</button></div></div>';
    }).join('') + '</div>';
    return html;
  }

  /* ---------- 產品設定 ---------- */
  const splitList = s => String(s || '').split(/[,，、;\n]+/).map(x => x.trim()).filter(Boolean);
  function vProfile() {
    const d = ds();
    const p = state.pdraft || (state.pdraft = JSON.parse(JSON.stringify(state.profile)));
    const prod = C.PRODUCTS.find(x => x.id === p.productId);
    const kws = (p.keywordsByProduct[p.productId] && p.keywordsByProduct[p.productId].length) ? p.keywordsByProduct[p.productId] : prod.keywords;
    const rows = allRows();
    const ccount = c => rows.filter(r => r.fac.county === c).length;
    const inds = industryCounts(rows).filter(([c]) => c !== '未提供');
    const dirty = JSON.stringify(p) !== JSON.stringify(state.profile);
    let html = '<section class="card"><h2>我販售的產品／服務</h2><div class="prods">' + C.PRODUCTS.map(x => '<label class="prod"><input type="radio" name="prod" value="' + x.id + '" data-p="productId"' + (x.id === p.productId ? ' checked' : '') + '><span><b>' + h(x.name) + '</b><br><small>' + h(x.keywords.slice(0, 4).join('、')) + '</small></span></label>').join('') + '</div>' +
      '<label class="f mt"><span>匹配關鍵字（以逗號或頓號分隔；用於處理單元名稱與計畫文件）</span><textarea id="p-kw" data-p="keywords">' + h(kws.join('、')) + '</textarea></label><div class="row mt"><button class="btn sm" data-act="kw-reset">恢復「' + h(prod.name) + '」預設關鍵字</button><span class="note">關鍵字只代表「相關」，不保證技術適用。</span></div></section>';
    html += '<section class="grid g2 mt"><div class="card"><h2>服務地區</h2><p class="note">不勾選代表不限地區。勾選後，地區外或位置未確認的廠區會被排除。</p><div class="checks">' + C.COUNTIES.map(c => '<label><input type="checkbox" data-p="region" value="' + c + '"' + (p.regions.includes(c) ? ' checked' : '') + '>' + c + (ccount(c) ? ' <span class="num muted">' + ccount(c) + '</span>' : '') + '</label>').join('') + '</div></div>';
    html += '<div class="card"><h2>適合的產業</h2><p class="note">不勾選代表不限產業。勾選後，僅產業相關（無設施或文件證據）的廠區可得 8 分但上限 49 分。</p>' + (inds.length > 12 ? '<label class="f"><span>搜尋產業（共 ' + inds.length + ' 種，依廠區數排序；已勾選的會一直顯示）</span><input type="search" id="p-indq" data-indq="1" placeholder="例如：電子、食品、畜牧" autocomplete="off"></label>' : '') + '<div class="checks' + (inds.length > 12 ? ' tall' : '') + '" id="p-inds">' + (inds.length ? inds.map(([c, n]) => '<label data-ind="' + h(c) + '"><input type="checkbox" data-p="industry" value="' + h(c) + '"' + (p.industries.includes(c) ? ' checked' : '') + '>' + h(c) + ' <span class="num muted">' + n + '</span></label>').join('') : '<span class="note">目前資料集沒有產業欄位。</span>') + '</div></div></section>';
    html += '<section class="grid g3 mt"><div class="card"><h2>最小規模（選配）</h2><div class="row"><input type="number" min="0" id="p-min" data-p="minValue" value="' + h(p.minScale.value == null ? '' : p.minScale.value) + '" style="flex:1" aria-label="最小處理水量"><select id="p-unit" data-p="minUnit" style="width:110px" aria-label="規模單位">' + ['CMD', 'CMH'].map(u => opt(u, u, p.minScale.unit)).join('') + '</select></div><p class="note">以處理設施處理水量判斷；只有單位已確認且相同時才套用，缺單位時不套用也不加分。</p></div>' +
      '<div class="card"><h2>排除條件</h2><label class="f"><span>名稱或產業含以下關鍵字時排除</span><input type="text" id="p-ex" data-p="excludes" value="' + h(p.excludes.join('、')) + '" placeholder="例如：畜牧、洗衣"></label></div>' +
      '<div class="card"><h2>許可期限視窗</h2><select id="p-win" data-p="permitWindow" aria-label="許可期限視窗">' + [90, 180].map(n => opt(n, n + ' 天內', p.permitWindow)).join('') + '</select><p class="note">截止日在視窗內、且沒有較新許可的廠區才產生期限訊號。</p></div></section>';
    html += '<div class="sticky-save"><button class="btn primary" data-act="p-save"' + (dirty ? '' : ' disabled') + '>儲存並重新計算</button><button class="btn" data-act="p-discard"' + (dirty ? '' : ' disabled') + '>放棄變更</button><span class="note">' + (dirty ? '有未儲存的變更' : '設定已套用') + '</span></div>';
    // 排除摘要
    if (d) {
      const ex = rows.filter(r => r.lead.excluded.length);
      const reasons = C.countBy(ex, r => r.lead.excluded.map(x => x.replace(/：.*/, '')));
      html += '<section class="card mt"><h2>目前設定造成的排除</h2>' + (ex.length ? '<p>共排除 <b class="num">' + ex.length + '</b> / ' + rows.length + ' 個廠區：' + reasons.map(([k, n]) => h(k) + ' ' + n).join('、') + '</p><ul class="clean list">' + ex.slice(0, 40).map(r => '<li style="padding:8px 0">' + h(r.fac.name) + '<span class="note">｜' + h(r.lead.excluded.join('、')) + '</span></li>').join('') + '</ul>' : '<p class="note">目前沒有任何廠區被排除。</p>') + '</section>';
    }
    // 評分規則
    html += '<section class="card mt"><h2>評分規則（MVP，待回測）</h2><div class="scroll"><table><thead><tr><th>模組</th><th>上限</th><th>計分方式</th></tr></thead><tbody>' +
      [['產品匹配度', 35, '文件明示相關設備需求 35；處理單元名稱命中關鍵字 20；僅產業相關 8；不相關 0。顧問／檢測類別中，可確認的許可即將到期視為直接相關（35）。'],
        ['時間訊號', 25, '一年內的相關計畫 25；許可 90 天內到期 25、視窗內 15（顧問／檢測、監測儀器）。其他產品類別的許可期限只算間接時機，減半（12／7），避免同一訊號套到所有設備。過期許可不加分。'],
        ['需求強度', 20, '文件明載新設／擴建／改善且未完成 20；同單位至少 3 期水量上升 20% 以上 10；僅確認現有設施 5。'],
        ['地區及規模', 10, '符合服務地區 5；規模單位已確認且符合 5；缺失不加分。'],
        ['證據完整程度', 10, '來源可查 3、資料日期明確 3、管制編號 2、地區與訊號日期完整 2。']].map(r => '<tr><td>' + r[0] + '</td><td class="num">' + r[1] + '</td><td>' + r[2] + '</td></tr>').join('') + '</tbody></table></div>' +
      '<ul class="note"><li>缺少產品匹配證據（無或僅產業相關）最多 49 分；證據信心低或資料超過 18 個月最多 59 分。</li><li>75–100 優先研究、50–74 待確認、0–49 低優先；門檻不是經回測的成交率。</li><li>信心程度代表證據品質：高＝來源可追溯、身分清楚、與產品有直接證據；中＝缺細節或為推論；低＝資料舊、日期未知或無主要訊號。</li><li>計畫標示已完成／已停止時停止該訊號；申報濃度大幅變化只提示「資料變化需確認」，不判定超標。</li></ul></section>';
    return html;
  }
  function readProfileForm() {
    const p = state.pdraft; if (!p) return;
    const pr = $('input[name=prod]:checked'); if (pr) p.productId = pr.value;
    const kwEl = $('#p-kw');
    if (kwEl) { const prod = C.PRODUCTS.find(x => x.id === p.productId); const list = splitList(kwEl.value); if (list.join() === prod.keywords.join()) delete p.keywordsByProduct[p.productId]; else p.keywordsByProduct[p.productId] = list; }
    p.regions = $$('input[data-p=region]:checked').map(i => i.value);
    p.industries = $$('input[data-p=industry]:checked').map(i => i.value);
    const mv = $('#p-min') && $('#p-min').value; p.minScale = { value: mv === '' || mv == null ? null : Number(mv), unit: ($('#p-unit') || {}).value || 'CMD' };
    p.excludes = splitList(($('#p-ex') || {}).value);
    p.permitWindow = Number(($('#p-win') || {}).value) || 180;
  }
  function updateSaveBar() {
    const dirty = JSON.stringify(state.pdraft) !== JSON.stringify(state.profile);
    const bar = $('.sticky-save'); if (!bar) return;
    bar.querySelectorAll('button').forEach(b => { b.disabled = !dirty; });
    bar.querySelector('.note').textContent = dirty ? '有未儲存的變更' : '設定已套用';
  }
  function saveProfile(p) {
    state.profile = JSON.parse(JSON.stringify(p)); state.pdraft = null;
    if (!store.set(KEY.profile, state.profile)) toast('瀏覽器無法保存設定，請匯出備份');
    state.page = 1;
  }

  /* ---------- 資料來源 ---------- */
  function qualityHtml(q) {
    const items = [
      ['讀取列數', q.totalRows, ''], ['有效列', q.validRows, ''], ['辨識廠區', q.facilities, ''],
      ['無效列（缺必要欄位）', q.invalidRows, 'bad'], ['重複列（已略過）', q.duplicateRows, 'mid'], ['未解析日期', q.unparsedDates, 'mid'],
      ['缺少單位', q.missingUnits, 'mid'], ['許可截止日衝突', q.permitConflicts, 'bad'], ['身分欄位衝突', q.identityConflicts, 'bad'],
      ['不合格座標', q.badCoords, 'mid'], ['候選關聯（無 EMS_NO）', q.candidateKeys, 'mid'], ['縣市無法解析', q.noCounty, 'mid']
    ];
    return '<div class="qgrid">' + items.map(([l, v, c]) => '<div class="q ' + (v ? c : '') + '"><b>' + (v == null ? 0 : v) + '</b><small>' + l + '</small></div>').join('') + '</div>' +
      (q.issues && q.issues.length ? '<details class="mt"><summary>逐列問題（前 ' + q.issues.length + ' 筆）</summary><div class="scroll"><table><thead><tr><th>列號</th><th>問題</th></tr></thead><tbody>' + q.issues.map(i => '<tr><td class="num">' + i.row + '</td><td>' + h(i.msg) + '</td></tr>').join('') + '</tbody></table></div></details>' : '');
  }
  function vSources() {
    const d = ds(), imp = state.imported, dr = state.draft;
    let html = '<section class="card"><h2>資料模式</h2><div class="modes"><label class="mode"><input type="radio" name="mode" value="demo" data-mode' + (state.mode === 'demo' ? ' checked' : '') + '><span><b>示範資料</b><br><small>' + state.demo.facilities.length + ' 個完全虛構的示範工廠，用來展示產品流程。</small></span></label>' +
      '' + (OFFICIAL_DS ? '<label class="mode"><input type="radio" name="mode" value="official" data-mode' + (state.mode === 'official' ? ' checked' : '') + '><span><b>環境部公開資料（自動更新）</b><br><small>' + OFFICIAL_DS.facilities.length + ' 個廠區、' + ((OFFICIAL_DS.eia && OFFICIAL_DS.eia.items.length) || 0) + ' 件環評案｜抓取 ' + h((OFFICIAL_DS.fetchedAt || '').slice(0, 10)) + '。由 GitHub 每天早上檢查，有更新才換新。</small></span></label>' : '') + '<label class="mode"><input type="radio" name="mode" value="import" data-mode' + (state.mode === 'import' ? ' checked' : '') + '><span><b>匯入資料</b><br><small>' + (imp ? h(imp.sourceName || imp.fileName) + '｜' + imp.facilities.length + ' 個廠區' : '尚未匯入') + '。與示範資料使用不同資料集 ID，不會混算。</small></span></label></div></section>';
    // 目前資料集
    if (d) {
      html += '<section class="card mt"><div class="row sp"><h2>目前使用中的資料集</h2><span class="badge ' + modeBadge(d) + '">' + modeLabel(d) + '</span></div>' +
        kv({ '資料集 ID': d.id, '來源名稱': d.sourceName || '未填', '來源網址': d.sourceUrlRaw || (d.kind === 'demo' ? '無（示範資料不偽造官方網址）' : '未填'), '資料日期': d.dataDate || '未填（信心將降為低）', [d.fetchedAt ? '抓取時間' : '匯入日期']: (d.fetchedAt || d.importedAt) ? (d.fetchedAt || d.importedAt).slice(0, 16).replace('T', ' ') : '內建', '環評案': d.eia ? d.eia.items.length + ' 件（對應到廠區 ' + d.eia.matched + '、多個候選 ' + d.eia.ambiguous + '、未對應 ' + d.eia.none + '；來源原始 ' + (d.eia.totalRaw || '—') + ' 筆）' : '無', '檔案': d.fileName || '—', '處理水量單位': d.waterUnit || '未確認（不套用規模條件）' }) +
        (d.sourceUrl ? '<p class="note">開啟來源：' + link(d.sourceUrl, d.sourceUrl) + '</p>' : (d.sourceUrlRaw ? '<p class="warn">來源網址不是 https 開頭，不提供點擊連結。</p>' : '')) +
        '<h3 class="mt">資料品質</h3>' + qualityHtml(d.quality) +
        (d.kind === 'official' ? '<p class="note mt">這份資料由 GitHub 排程自動抓取、用同一套匯入檢核與計分規則處理。若要立即更新，可到 GitHub 的 Actions 頁面手動執行「每日更新官方資料」。</p>' : '') +
        (d.kind === 'import' ? '<h3 class="mt">可生成的商機類型</h3><ul>' + C.validateMapping(d.mapping).warnings.map(w => '<li class="note">' + h(w) + '</li>').join('') + (d.quality.withPermitDate ? '' : '<li class="note">沒有任何廠區有可解析的許可截止日：不足以生成「許可即將到期」商機。</li>') + (d.quality.withUnits ? '' : '<li class="note">沒有處理單元資料：不足以生成設施匹配商機。</li>') + '</ul><div class="row mt"><button class="btn danger" data-act="imp-clear">清除匯入資料</button></div>' : '<p class="note mt">示範資料同樣經過匯入流程（含重複列去重、未解析日期、缺單位檢核），所以上方的品質指標是真實計算結果。</p>') + '</section>';
    }
    // 匯入
    html += '<section class="card mt"><h2>' + (imp ? '重新匯入（會取代目前的匯入資料）' : '匯入官方 CSV／JSON') + '</h2><p class="note">建議先從官方頁面下載「水污染源許可及申報資料」CSV 或 JSON，再在這裡匯入。檔案只在你的瀏覽器中解析，不會上傳。支援 UTF-8（含 BOM）與 Big5、欄位大小寫差異、帶引號的逗號。</p>' +
      '<div class="grid g2 mt"><label class="f"><span>來源名稱</span><input type="text" id="imp-name" data-imp="sourceName" value="' + h((dr && dr.meta.sourceName) || '') + '" placeholder="例如：環境部 EMS_S_03"></label><label class="f"><span>來源網址（https）</span><input type="url" id="imp-url" data-imp="sourceUrl" value="' + h((dr && dr.meta.sourceUrl) || '') + '" placeholder="https://data.moenv.gov.tw/dataset/detail/EMS_S_03"></label><label class="f"><span>資料日期（官方頁面標示的更新日）</span><input type="date" id="imp-date" data-imp="dataDate" value="' + h((dr && dr.meta.dataDate) || '') + '"></label><label class="f"><span>處理水量 PER_WATER 單位（確認官方說明後再選）</span><select id="imp-unit" data-imp="waterUnit">' + opt('', '未確認', (dr && dr.meta.waterUnit) || '') + opt('CMD', 'CMD（立方公尺／日）', (dr && dr.meta.waterUnit) || '') + opt('CMH', 'CMH（立方公尺／時）', (dr && dr.meta.waterUnit) || '') + '</select></label></div>' +
      '<div class="drop mt" id="drop"><p style="margin:0 0 10px"><b>拖放檔案到這裡</b>，或</p><div class="row" style="justify-content:center"><label class="btn primary" for="imp-file">選擇 CSV／JSON 檔案</label><input type="file" id="imp-file" accept=".csv,.json,.txt,text/csv,application/json" hidden><button class="btn" data-act="imp-sample">載入格式樣本（虛構）</button></div><p class="note" style="margin:10px 0 0">格式樣本是刻意含錯誤的虛構資料，用來示範欄位映射與資料檢核。</p></div>';
    if (dr) {
      const v = C.validateMapping(dr.map);
      html += '<h3 class="mt2">預覽：' + h(dr.fileName) + '</h3><p class="note">' + h(dr.format) + '｜編碼 ' + h(dr.encoding) + '｜' + dr.records.length + ' 列資料｜' + dr.headers.length + ' 個欄位</p>' +
        '<div class="scroll tbl"><table class="pre"><thead><tr>' + dr.headers.map(x => '<th>' + h(x) + '</th>').join('') + '</tr></thead><tbody>' + dr.records.slice(0, 5).map(r => '<tr>' + dr.headers.map(x => '<td>' + h(r[x]) + '</td>').join('') + '</tr>').join('') + '</tbody></table></div>' +
        '<h3 class="mt2">欄位映射</h3><p class="note">已依官方欄位名稱自動建議，可手動調整。未對應的欄位不會被使用。</p><div class="map">' + C.FIELDS.map(fd => '<label class="f"><span>' + h(fd.label) + ' <code>' + fd.key + '</code>' + (fd.required ? '（必要）' : '') + '</span><select id="map-' + fd.key + '" data-map="' + fd.key + '">' + opt('', '— 不使用 —', dr.map[fd.key]) + dr.headers.map(x => opt(x, x, dr.map[fd.key])).join('') + '</select></label>').join('') + '</div>' +
        (v.errors.length ? '<div class="err mt">' + v.errors.map(h).join('<br>') + '</div>' : '') + '<div class="warn mt">' + v.warnings.map(h).join('<br>') + '</div>' +
        (!dr.meta.dataDate ? '<div class="warn mt">尚未填寫資料日期：所有商機的證據信心會是「低」，分數上限 59。</div>' : '') +
        '<div class="row mt"><button class="btn primary" data-act="imp-validate"' + (v.ok ? '' : ' disabled') + '>驗證並產生預覽</button><button class="btn" data-act="imp-cancel">取消</button></div>';
      if (dr.result) {
        const q = dr.result.quality;
        html += '<h3 class="mt2">驗證結果</h3>' + qualityHtml(q) + (q.facilities ? '<div class="ok mt">可匯入 ' + q.facilities + ' 個廠區。匯入後資料模式會切換為「匯入資料」，示範資料不會混入。</div><div class="row mt"><button class="btn primary" data-act="imp-commit">確認匯入</button></div>' : '<div class="err mt">沒有可匯入的廠區，請檢查欄位映射。</div>');
      }
    }
    html += '</section>';
    // 官方來源
    html += '<section class="card mt"><h2>官方資料來源</h2><p class="note">公開可查看不代表可任意批次抓取或商業再散布；使用前請確認授權、實際欄位與更新日期。本工具不連線任何資料 API，只處理你自行下載並匯入的檔案。</p><ul class="clean srcs">' + OFFICIAL.map(o => '<li>' + link(o.url, o.name) + '<div class="note">' + h(o.note) + '</div></li>').join('') + '</ul></section>';
    html += '<section class="card mt"><h2>本機資料</h2><p class="note">設定與追蹤清單存在此瀏覽器的 localStorage' + (storageOk ? '' : '（目前無法使用）') + '；匯入的資料集存在 IndexedDB' + (idbOk ? '' : '（目前無法使用，重新整理後需重新匯入）') + '。不會上傳到任何伺服器。</p><div class="row"><button class="btn" data-act="cfg-export">匯出設定與追蹤清單</button><button class="btn" data-act="cfg-import">匯入設定</button><button class="btn danger" data-act="local-clear">清除本機設定與追蹤</button></div></section>';
    return html;
  }
  async function loadFile(file) {
    if (!file) return;
    if (file.size > 80 * 1024 * 1024) { toast('檔案超過 80MB，請先篩選後再匯入'); return; }
    try {
      const buf = await file.arrayBuffer();
      const dec = C.decodeBuffer(buf);
      startDraft(dec.text, file.name, dec.encoding);
    } catch (e) { modal('無法讀取檔案', '<p class="err">' + h(e.message || e) + '</p>', [{ label: '關閉', value: null }]); }
  }
  function startDraft(text, fileName, encoding) {
    try {
      const t = C.parseTable(text, fileName);
      const meta = state.draft ? state.draft.meta : { sourceName: '', sourceUrl: '', dataDate: '', waterUnit: '' };
      if (!meta.sourceName) meta.sourceName = fileName;
      state.draft = { fileName, encoding, format: t.format, headers: t.headers, records: t.records, map: C.suggestMapping(t.headers), meta, result: null };
      render(); const el = $('.mt2'); if (el) el.scrollIntoView({ block: 'start' });
    } catch (e) { modal('檔案格式無法解析', '<p class="err">' + h(e.message || e) + '</p><p class="note">請確認是官方下載的 CSV 或 JSON，第一列為欄位名稱。</p>', [{ label: '關閉', value: null }]); }
  }
  function readImportMeta() { if (!state.draft) return; $$('[data-imp]').forEach(el => { state.draft.meta[el.dataset.imp] = el.value.trim(); }); }

  /* ---------- 設定匯出／匯入 ---------- */
  function exportConfig() {
    const data = { app: '環境工程商機雷達', version: 1, exportedAt: new Date().toISOString(), profile: state.profile, watch: state.watch };
    saveFile('環境工程商機雷達_設定與追蹤_' + TODAY + '.json', JSON.stringify(data, null, 2), 'application/json');
  }
  function importConfig() {
    modal('匯入設定與追蹤清單', '<p class="note">貼上先前匯出的 JSON 內容。會取代目前的產品設定，並合併追蹤清單。</p><textarea id="cfgText" aria-label="設定 JSON"></textarea>', [{ label: '匯入', cls: 'primary', value: 'ok' }, { label: '取消', value: null }]);
    const btn = $('#modal [data-modal="0"]');
    btn.addEventListener('click', () => {
      try {
        const data = JSON.parse(($('#cfgText') || {}).value || '');
        if (!data || typeof data !== 'object' || !data.profile) throw new Error('缺少 profile 欄位');
        store.set(KEY.profile, data.profile); state.profile = loadProfile(); state.pdraft = null;
        if (data.watch && typeof data.watch === 'object') { Object.assign(state.watch, data.watch); store.set(KEY.watch, state.watch); }
        toast('已匯入設定'); render();
      } catch (e) { toast('匯入失敗：' + e.message); }
    }, { once: true, capture: true });
  }

  /* ---------- 繪製 ---------- */
  function render() {
    renderChrome();
    const v = state.view;
    const html = v === 'overview' ? vOverview() : v === 'onestop' ? vOnestop() : v === 'eia' ? vEia() : v === 'radar' ? vRadar() : v === 'watchlist' ? vWatchlist() : v === 'profile' ? vProfile() : vSources();
    $('#view').innerHTML = html;
    if (v === 'radar') renderRadarResults();
    if (v === 'onestop') renderOnestopResults();
    if (v === 'eia') renderEiaResults();
    if (state.detail) { if (rowById(state.detail)) renderDrawer(); else closeDetail(); }
  }
  function go(v) {
    if (location.hash.slice(1) !== v) location.hash = v; else { state.view = v; render(); }
  }
  function route() {
    const v = location.hash.slice(1);
    state.view = VIEWS[v] ? v : 'overview';
    $('#side').classList.remove('open'); $('#menuBtn').setAttribute('aria-expanded', 'false');
    render(); window.scrollTo(0, 0);
  }
  function setMode(m) {
    state.mode = m; store.set(KEY.mode, m); state.f = defaultFilters(); state.page = 1; state.bf = defaultBFilters(); state.bpage = 1; bmemo.key = ''; state.epage = 1; state.pdraft = null; memo.key = '';
    if (state.detail) closeDetail();
    render(); toast(m === 'demo' ? '已切換到示範資料' : m === 'official' ? '已切換到環境部公開資料' : (state.imported ? '已切換到匯入資料' : '已切換到匯入模式（尚無資料）'));
  }

  /* ---------- 事件 ---------- */
  document.addEventListener('click', async e => {
    const mb = e.target.closest('[data-modal]');
    if (mb && modalResolve) { modalResolve(+mb.dataset.modal); return; }
    if (e.target.id === 'modalBg' && modalResolve) { modalResolve(-1); return; }
    if (e.target.id === 'drawerBg') { closeDetail(); return; }
    if (e.target.closest('#menuBtn')) { const s = $('#side'); s.classList.toggle('open'); $('#menuBtn').setAttribute('aria-expanded', s.classList.contains('open')); return; }
    const t = e.target.closest('[data-act]'); if (!t) return;
    const act = t.dataset.act, id = t.dataset.id;
    if (t.tagName === 'TR' && e.target.closest('button,a,input,select,label')) return;
    switch (act) {
      case 'open': openDetail(id, t.dataset.prod); break;
      case 'd-prod': state.detailProd = t.dataset.prod; { const sc = $('#drawer').scrollTop; renderDrawer(); $('#drawer').scrollTop = sc; const b = $('#drawer [data-act="d-prod"][data-prod="' + t.dataset.prod + '"]'); if (b) b.focus(); } break;
      case 'estat': { const k = t.dataset.k; if (k === '__inactive') { state.ef.active = 'inactive'; state.ef.match = ''; } else { state.ef.active = 'active'; state.ef.match = state.ef.match === k ? '' : k; } state.epage = 1; render(); break; }
      case 'e-clear': state.ef = { q: '', county: '', type: '', match: '', active: '' }; state.epage = 1; render(); break;
      case 'e-page': state.epage = Math.max(1, +t.dataset.p); renderEiaResults(); $('#eiaResults').scrollIntoView({ block: 'start' }); break;
      case 'e-export': { const d = ds(); saveFile('環評追蹤_' + fileTag(d) + '_' + TODAY + '.csv', eiaCSV(filteredEia(), d), 'text/csv;charset=utf-8'); break; }
      case 'bstat': state.bf.min = t.dataset.k; state.bpage = 1; render(); break;
      case 'b-clear': state.bf = defaultBFilters(); state.bf.min = ''; state.bpage = 1; render(); break;
      case 'b-page': state.bpage = Math.max(1, +t.dataset.p); renderOnestopResults(); $('#onestopResults').scrollIntoView({ block: 'start' }); break;
      case 'b-export': { const d = ds(); saveFile('一站式商機_' + fileTag(d) + '_' + TODAY + '.csv', C.bundleCSV(filteredBundle(), d, watchOf), 'text/csv;charset=utf-8'); break; }
      case 'close-detail': closeDetail(); break;
      case 'star': { const r = rowById(id); if (!r) break; const w = watchOf(r.fac) || {}; setWatch(r.fac, { starred: !w.starred }); toast(w.starred ? '已移出追蹤清單' : '已加入追蹤清單（狀態：待研究）'); render(); break; }
      case 'unstar': { const w = state.watch[t.dataset.k]; if (w) { w.starred = false; store.set(KEY.watch, state.watch); } render(); break; }
      case 'stat': { const k = t.dataset.k; state.f = defaultFilters(); if (k === 'priority') state.f.tier = 'priority'; if (k === 'window') state.f.dateStatus = 'window'; if (k === 'starred') state.f.watch = 'starred'; state.page = 1; go('radar'); break; }
      case 'fsig': state.f.signal = t.dataset.k; state.page = 1; go('radar'); break;
      case 'fcounty': state.f.county = t.dataset.k; state.page = 1; go('radar'); break;
      case 'clear-f': state.f = defaultFilters(); state.page = 1; render(); break;
      case 'rm-f': state.f[t.dataset.k] = ''; state.page = 1; render(); break;
      case 'sort': { const k = t.dataset.k; state.sort = state.sort.key === k ? { key: k, dir: state.sort.dir === 'asc' ? 'desc' : 'asc' } : { key: k, dir: k === 'name' || k === 'permit' ? 'asc' : 'desc' }; renderRadarResults(); break; }
      case 'page': state.page = Math.max(1, +t.dataset.p); renderRadarResults(); $('#radarResults').scrollIntoView({ block: 'start' }); break;
      case 'export-csv': { const d = ds(); const csv = C.leadsCSV(filtered(), d, watchOf); saveFile('水處理商機_' + fileTag(d) + '_' + TODAY + '.csv', csv, 'text/csv;charset=utf-8'); break; }
      case 'md-copy': case 'md-dl': case 'html-dl': {
        const r = rowById(state.detail); if (!r) break; const d = ds();
        const bun = bundleById(r.fac.id);
        const md = C.leadMarkdown(r.fac, detailLead(r.fac.id) || r.lead, d, watchOf(r.fac), bun && bun.all);
        const base = '商機摘要_' + r.fac.name.replace(/[\\/:*?"<>|\s]+/g, '_') + '_' + TODAY;
        if (act === 'md-copy') { if (!(await copyText(md))) showText('商機摘要（Markdown）', md, '剪貼簿不可用，請手動複製。'); }
        else if (act === 'md-dl') saveFile(base + '.md', md, 'text/markdown;charset=utf-8');
        else saveFile(base + '.html', mdToHtml(md, '商機摘要：' + r.fac.name), 'text/html;charset=utf-8');
        break;
      }
      case 'wtab': state.wtab = t.dataset.t; render(); break;
      case 'kw-reset': { readProfileForm(); delete state.pdraft.keywordsByProduct[state.pdraft.productId]; render(); break; }
      case 'p-save': { readProfileForm(); saveProfile(state.pdraft); render(); const ex = allRows().filter(r => r.lead.excluded.length).length; toast('已重新計算 ' + allRows().length + ' 個廠區' + (ex ? '，排除 ' + ex + ' 個' : '')); break; }
      case 'p-discard': state.pdraft = null; render(); break;
      case 'to-demo': setMode('demo'); break;
      case 'imp-sample': if (SAMPLE) { readImportMeta(); if (state.draft) state.draft.meta.sourceName = ''; startDraft(SAMPLE, 'sample_ems_s_03_format.csv（虛構格式樣本）', 'UTF-8'); if (state.draft && !state.draft.meta.sourceUrl) { state.draft.meta.sourceName = '格式樣本（虛構，非官方資料）'; render(); } } break;
      case 'imp-cancel': state.draft = null; render(); break;
      case 'imp-validate': { readImportMeta(); const dr = state.draft; dr.result = C.buildImportDataset(dr.records, dr.map, Object.assign({ fileName: dr.fileName }, dr.meta)); render(); const q = $$('.mt2'); if (q.length) q[q.length - 1].scrollIntoView({ block: 'start' }); break; }
      case 'imp-commit': {
        const dr = state.draft; if (!dr || !dr.result) break;
        if (state.imported) { const ok = await modal('取代目前的匯入資料？', '<p>目前的匯入資料（' + h(state.imported.sourceName || state.imported.fileName) + '，' + state.imported.facilities.length + ' 個廠區）會被新的檔案取代。追蹤清單以廠區識別碼保存，同一廠區的備註會保留。</p>', [{ label: '取代', cls: 'primary', value: true }, { label: '取消', value: false }]); if (!ok) break; }
        state.imported = dr.result; state.draft = null;
        try { await idb.set('import', state.imported); idbOk = true; } catch (err) { idbOk = false; }
        setMode('import');
        toast(idbOk ? '匯入完成，已保存在此瀏覽器' : '匯入完成；瀏覽器無法保存，重新整理後需重新匯入');
        break;
      }
      case 'imp-clear': {
        const ok = await modal('清除匯入資料？', '<p>會從此瀏覽器刪除匯入的資料集（' + h(state.imported ? state.imported.facilities.length : 0) + ' 個廠區）。追蹤清單與設定不受影響。此動作無法復原，需要時請重新匯入檔案。</p>', [{ label: '清除', cls: 'danger', value: true }, { label: '取消', value: false }]);
        if (!ok) break;
        state.imported = null; try { await idb.del('import'); } catch (err) { /* 無法使用 */ }
        memo.key = ''; bmemo.key = ''; render(); toast('已清除匯入資料');
        break;
      }
      case 'cfg-export': exportConfig(); break;
      case 'cfg-import': importConfig(); break;
      case 'local-clear': {
        const ok = await modal('清除本機設定與追蹤清單？', '<p>會刪除此瀏覽器中的產品設定與所有追蹤項目（含備註、提醒日期）。建議先「匯出設定與追蹤清單」備份。此動作無法復原。</p>', [{ label: '清除', cls: 'danger', value: true }, { label: '取消', value: false }]);
        if (!ok) break;
        store.del(KEY.profile); store.del(KEY.watch); state.watch = {}; state.profile = loadProfile(); state.pdraft = null; render(); toast('已清除本機設定與追蹤清單');
        break;
      }
    }
  });
  let qTimer;
  document.addEventListener('input', e => {
    const el = e.target;
    if (el.dataset.ef === 'q') { clearTimeout(qTimer); qTimer = setTimeout(() => { state.ef.q = el.value; state.epage = 1; renderEiaResults(); }, 180); return; }
    if (el.dataset.bf === 'q') { clearTimeout(qTimer); qTimer = setTimeout(() => { state.bf.q = el.value; state.bpage = 1; renderOnestopResults(); }, 180); return; }
    if (el.dataset.f === 'q') { clearTimeout(qTimer); qTimer = setTimeout(() => { state.f.q = el.value; state.page = 1; renderRadarResults(); }, 180); return; }
    if (el.dataset.w === 'note') { clearTimeout(qTimer); qTimer = setTimeout(() => { const r = rowById(el.dataset.id); if (r) { setWatch(r.fac, { note: el.value, starred: true }); renderChrome(); } }, 400); return; }
    if (el.dataset.indq) {
      const q = el.value.trim().toLowerCase();
      $$('#p-inds label[data-ind]').forEach(l => { const cb = l.querySelector('input'); l.hidden = !!q && !cb.checked && !l.dataset.ind.toLowerCase().includes(q); });
      return;
    }
    if (el.dataset.p === 'keywords' || el.dataset.p === 'minValue' || el.dataset.p === 'excludes') { readProfileForm(); updateSaveBar(); return; }
    if (el.dataset.imp && state.draft) state.draft.meta[el.dataset.imp] = el.value.trim();
  });
  document.addEventListener('change', e => {
    const el = e.target;
    if (el.id === 'prodSwitch') {
      state.profile.productId = el.value; store.set(KEY.profile, state.profile);
      if (state.pdraft) state.pdraft.productId = el.value;
      state.page = 1; render(); toast('已切換產品類別並重新計算'); return;
    }
    if (el.dataset.ef && el.dataset.ef !== 'q') { state.ef[el.dataset.ef] = el.value; state.epage = 1; if (el.dataset.ef === 'match' || el.dataset.ef === 'active') render(); else renderEiaResults(); return; }
    if (el.dataset.bf && el.dataset.bf !== 'q') { state.bf[el.dataset.bf] = el.type === 'checkbox' ? el.checked : el.value; state.bpage = 1; if (el.dataset.bf === 'min') render(); else renderOnestopResults(); return; }
    if (el.id === 'bsortSel') { state.bsort = el.value; state.bpage = 1; renderOnestopResults(); return; }
    if (el.dataset.f) { state.f[el.dataset.f] = el.type === 'checkbox' ? el.checked : el.value; state.page = 1; renderRadarResults(); return; }
    if (el.id === 'sortSel') { const [k, d] = el.value.split('|'); state.sort = { key: k, dir: d }; renderRadarResults(); return; }
    if (el.dataset.w === 'status' || el.dataset.w === 'remind') {
      const r = rowById(el.dataset.id); if (!r) return;
      setWatch(r.fac, { [el.dataset.w]: el.value, starred: true }); toast('已保存'); if (state.view === 'watchlist') render(); else renderChrome();
      return;
    }
    if (el.dataset.p) { readProfileForm(); if (el.dataset.p === 'productId') render(); else updateSaveBar(); return; }
    if (el.hasAttribute('data-mode')) { setMode(el.value); return; }
    if (el.dataset.map && state.draft) { state.draft.map[el.dataset.map] = el.value; state.draft.result = null; render(); return; }
    if (el.dataset.imp && state.draft) { state.draft.meta[el.dataset.imp] = el.value.trim(); if (el.dataset.imp === 'dataDate') { state.draft.result = null; render(); } return; }
    if (el.id === 'imp-file') { loadFile(el.files[0]); el.value = ''; }
  });
  document.addEventListener('dragover', e => { const d = e.target.closest && e.target.closest('#drop'); if (d) { e.preventDefault(); d.classList.add('over'); } });
  document.addEventListener('dragleave', e => { const d = e.target.closest && e.target.closest('#drop'); if (d) d.classList.remove('over'); });
  document.addEventListener('drop', e => { const d = e.target.closest && e.target.closest('#drop'); if (d) { e.preventDefault(); d.classList.remove('over'); readImportMeta(); loadFile(e.dataTransfer.files[0]); } });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') { if (modalResolve) modalResolve(-1); else if (state.detail) closeDetail(); else $('#side').classList.remove('open'); }
    if ((e.key === 'Enter' || e.key === ' ') && e.target.matches && e.target.matches('tr.click')) { e.preventDefault(); openDetail(e.target.dataset.id, e.target.dataset.prod); }
  });
  window.addEventListener('hashchange', route);

  /* ---------- 啟動 ---------- */
  function start(saved) {
    saved = saved || {};
    if (saved.f) state.f = Object.assign(defaultFilters(), saved.f);
    if (saved.sort) state.sort = saved.sort;
    if (saved.page) state.page = saved.page;
    if (saved.bf) state.bf = Object.assign(defaultBFilters(), saved.bf);
    if (saved.bsort) state.bsort = saved.bsort;
    if (saved.bpage) state.bpage = saved.bpage;
    if (saved.ef) state.ef = Object.assign(state.ef, saved.ef);
    if (saved.epage) state.epage = saved.epage;
    route();
    if (saved.detail && rowById(saved.detail)) openDetail(saved.detail, saved.detailProd);
    idb.get('import').then(d => { state.importLoading = false; if (d && d.facilities) { state.imported = d; memo.key = ''; bmemo.key = ''; } render(); }, () => { state.importLoading = false; idbOk = false; render(); });
  }
  const hot = window.claude && window.claude.hot;
  if (hot && hot.snapshot) hot.snapshot(() => ({ f: state.f, sort: state.sort, page: state.page, bf: state.bf, bsort: state.bsort, bpage: state.bpage, ef: state.ef, epage: state.epage, detail: state.detail, detailProd: state.detailProd }));
  if (hot && hot.ready) hot.ready(start); else start(hot && hot.data);
}
