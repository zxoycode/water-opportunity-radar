/* 環境工程商機雷達 — 核心邏輯（純函式，可在瀏覽器與 Node 測試中共用）
 * 模組：日期解析、CSV/JSON 解析、欄位映射、匯入正規化與去重、產品匹配、商機規則、計分、信心、篩選、匯出。
 * 規則為「待產業專家與業務回測的 MVP 規則」，分數代表開發優先順序，不是購買機率或違規判定。
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.WRCore = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const DAY = 86400000;

  /* ---------------- 日期 ---------------- */
  const pad = n => String(n).padStart(2, '0');
  const iso = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  function makeDate(y, m, d) {
    const dt = new Date(y, m - 1, d);
    if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) return null;
    return dt;
  }
  function todayLocal() { const n = new Date(); return new Date(n.getFullYear(), n.getMonth(), n.getDate()); }
  function addDays(d, n) { return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n); }
  function fromIso(s) { if (!s) return null; const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s); return m ? makeDate(+m[1], +m[2], +m[3]) : null; }
  function daysFrom(base, isoStr) { const d = fromIso(isoStr); return d ? Math.round((d - base) / DAY) : null; }

  /** 解析西元／民國日期；無法明確解析時回傳 iso:null 並保留原值，不猜測。 */
  function parseDate(raw) {
    if (raw == null) return { iso: null, raw: '' };
    const original = String(raw).trim();
    let s = original.replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0));
    if (!s || /^(-+|—+|N\/?A|null|無|未提供)$/i.test(s)) return { iso: null, raw: original };
    let roc = false;
    if (/^民國/.test(s)) { roc = true; s = s.replace(/^民國\s*/, ''); }
    s = s.replace(/\s*[年月]\s*/g, '/').replace(/\s*日.*$/, '').replace(/[T\s].*$/, '');
    let y, mo, d, m;
    if ((m = /^(\d{3,4})[\/\-.](\d{1,2})[\/\-.](\d{1,2})$/.exec(s))) {
      y = +m[1]; mo = +m[2]; d = +m[3];
      if (m[1].length === 3 || roc) { if (m[1].length === 4) return { iso: null, raw: original }; y += 1911; }
    } else if ((m = /^(\d{4})(\d{2})(\d{2})$/.exec(s)) && !roc) {
      y = +m[1]; mo = +m[2]; d = +m[3];
    } else if ((m = /^(\d{3})(\d{2})(\d{2})$/.exec(s))) {
      y = +m[1] + 1911; mo = +m[2]; d = +m[3];
    } else return { iso: null, raw: original };
    if (y < 1950 || y > 2200) return { iso: null, raw: original };
    const dt = makeDate(y, mo, d);
    return dt ? { iso: iso(dt), raw: original } : { iso: null, raw: original };
  }

  /* ---------------- 文字與地址 ---------------- */
  const COUNTIES = ['基隆市', '臺北市', '新北市', '桃園市', '新竹市', '新竹縣', '苗栗縣', '臺中市', '彰化縣', '南投縣', '雲林縣', '嘉義市', '嘉義縣', '臺南市', '高雄市', '屏東縣', '宜蘭縣', '花蓮縣', '臺東縣', '澎湖縣', '金門縣', '連江縣'];
  const OLD_COUNTY = { '臺北縣': '新北市', '桃園縣': '桃園市', '臺中縣': '臺中市', '臺南縣': '臺南市', '高雄縣': '高雄市' };
  const toHalf = s => String(s).replace(/[０-９Ａ-Ｚａ-ｚ]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0));
  function normAddr(a) {
    return toHalf(a || '').replace(/台/g, '臺').replace(/\s+/g, '').replace(/^\d{3,6}/, '').replace(/[()（）]/g, '');
  }
  function extractCounty(address) {
    const a = normAddr(address);
    if (!a) return { county: '', district: '' };
    let county = COUNTIES.find(c => a.startsWith(c)) || '';
    let rest = county ? a.slice(county.length) : '';
    if (!county) {
      const old = Object.keys(OLD_COUNTY).find(c => a.startsWith(c));
      if (old) { county = OLD_COUNTY[old]; rest = a.slice(old.length); }
    }
    const dm = rest ? /^(.{1,4}?[區鄉鎮市])/.exec(rest) : null;
    return { county, district: dm ? dm[1] : '' };
  }
  function normBan(b) {
    const s = toHalf(b || '').trim();
    return s; // 以字串保存，保留前導零；空值不補
  }
  function num(v) {
    if (v == null) return null;
    const s = toHalf(String(v)).replace(/,/g, '').trim();
    if (s === '') return null;
    const n = Number(s);
    return Number.isFinite(n) ? n : null;
  }

  /* ---------------- 檔案解碼與解析 ---------------- */
  function decodeBuffer(buf) {
    const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    try {
      const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      return { text: text.replace(/^\uFEFF/, ''), encoding: 'UTF-8' };
    } catch (e) {
      try {
        const text = new TextDecoder('big5', { fatal: false }).decode(bytes);
        return { text: text.replace(/^\uFEFF/, ''), encoding: 'Big5' };
      } catch (e2) {
        return { text: new TextDecoder('utf-8').decode(bytes).replace(/^\uFEFF/, ''), encoding: 'UTF-8（含無法辨識字元）' };
      }
    }
  }

  /** RFC4180 風格 CSV：支援 BOM、引號、引號內逗號與換行、跳脫雙引號、CRLF。 */
  function parseCSV(text) {
    text = String(text).replace(/^\uFEFF/, '');
    const firstLine = text.split(/\r?\n/, 1)[0] || '';
    const delim = (firstLine.indexOf('\t') >= 0 && firstLine.indexOf(',') < 0) ? '\t' : ',';
    const rows = []; let row = []; let cell = ''; let q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) {
        if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
        else cell += c;
      } else if (c === '"' && cell === '') q = true;
      else if (c === delim) { row.push(cell); cell = ''; }
      else if (c === '\n' || c === '\r') {
        if (c === '\r' && text[i + 1] === '\n') i++;
        row.push(cell); cell = ''; rows.push(row); row = [];
      } else cell += c;
    }
    if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
    return rows.filter(r => r.some(v => String(v).trim() !== ''));
  }

  /** 讀入 CSV 或 JSON 文字，回傳 {headers, records, format} 或拋出可讀錯誤。 */
  function parseTable(text, fileName) {
    const t = String(text).replace(/^\uFEFF/, '').trim();
    if (!t) throw new Error('檔案是空的。');
    const isJson = /\.json$/i.test(fileName || '') || t[0] === '[' || t[0] === '{';
    if (isJson) {
      let data;
      try { data = JSON.parse(t); } catch (e) { throw new Error('JSON 格式錯誤：' + e.message); }
      let arr = Array.isArray(data) ? data : null;
      if (!arr && data && typeof data === 'object') {
        arr = data.records || data.data || data.result?.records || data.Records || null;
        if (!Array.isArray(arr)) arr = null;
      }
      if (!arr) throw new Error('找不到資料陣列：JSON 需為物件陣列，或含 records / data 欄位。');
      const recs = arr.filter(r => r && typeof r === 'object' && !Array.isArray(r));
      if (!recs.length) throw new Error('JSON 陣列內沒有可用的物件列。');
      const headers = [];
      recs.forEach(r => Object.keys(r).forEach(k => { if (!headers.includes(k)) headers.push(k); }));
      const records = recs.map(r => { const o = {}; headers.forEach(h => { o[h] = r[h] == null ? '' : (typeof r[h] === 'object' ? JSON.stringify(r[h]) : String(r[h])); }); return o; });
      return { headers, records, format: 'JSON' };
    }
    const rows = parseCSV(t);
    if (rows.length < 2) throw new Error('CSV 至少需要一列欄位名稱與一列資料。');
    const headers = rows[0].map((h, i) => String(h).trim() || ('欄位' + (i + 1)));
    const seen = {};
    headers.forEach((h, i) => { if (seen[h]) headers[i] = h + '_' + (++seen[h]); else seen[h] = 1; });
    const records = rows.slice(1).map(r => { const o = {}; headers.forEach((h, i) => { o[h] = r[i] == null ? '' : String(r[i]); }); return o; });
    return { headers, records, format: 'CSV' };
  }

  /* ---------------- 欄位映射 ---------------- */
  const FIELDS = [
    { key: 'EMS_NO', label: '管制事業編號', group: '識別', aliases: ['管制編號', '管制事業編號', 'EMSNO'] },
    { key: 'FAC_NAME', label: '事業名稱', group: '識別', required: true, aliases: ['事業名稱', '工廠名稱', '廠名', 'FACNAME'] },
    { key: 'ADDRESS', label: '實際廠場地址', group: '識別', aliases: ['地址', '廠址', '實際廠場地址', 'FAC_ADDRESS'] },
    { key: 'BAN', label: '營利事業統一編號', group: '識別', aliases: ['統一編號', '統編', '營利事業統一編號', 'UNIFORM_NO'] },
    { key: 'IND_NAME', label: '行業別（選配）', group: '識別', aliases: ['行業別', '行業名稱', '產業類別', 'INDUSTRY', 'IND_NAME'] },
    { key: 'PER_NO', label: '許可證號', group: '許可', aliases: ['許可證號', '許可證字號'] },
    { key: 'PER_TYPE', label: '許可種類', group: '許可', aliases: ['許可種類'] },
    { key: 'PER_SDATE', label: '許可起始日', group: '許可', aliases: ['許可起始日', '許可起始日期'] },
    { key: 'PER_EDATE', label: '許可截止日', group: '許可', aliases: ['許可截止日', '許可截止日期', '許可到期日'] },
    { key: 'PER_ITEM', label: '處理設施單元名稱', group: '設施', aliases: ['處理設施單元', '處理單元', '廢污水處理設施單元名稱'] },
    { key: 'PER_WATER', label: '處理設施處理水量', group: '設施', aliases: ['處理水量', '處理設施處理水量'] },
    { key: 'PER_RECYCLE', label: '回收量', group: '設施', aliases: ['回收量'] },
    { key: 'LET', label: '放流口別', group: '申報', aliases: ['放流口', '放流口別'] },
    { key: 'LET_WATERTYPE', label: '承受水體', group: '申報', aliases: ['承受水體'] },
    { key: 'EMI_SDATE', label: '申報起始日', group: '申報', aliases: ['申報起始日', '申報區間起'] },
    { key: 'EMI_EDATE', label: '申報截止日', group: '申報', aliases: ['申報截止日', '申報區間迄'] },
    { key: 'EMI_WATER', label: '實際排放水量', group: '申報', aliases: ['排放水量', '實際排放水量'] },
    { key: 'EMI_WATERUNIT', label: '排放水量單位', group: '申報', aliases: ['排放水量單位', '水量單位'] },
    { key: 'EMI_ITEM', label: '排放水質項目', group: '申報', aliases: ['水質項目', '排放水質項目'] },
    { key: 'EMI_VALUE', label: '排放濃度', group: '申報', aliases: ['排放濃度', '濃度'] },
    { key: 'EMI_UNITS', label: '濃度單位', group: '申報', aliases: ['濃度單位'] },
    { key: 'LONGITUDE', label: '經度', group: '位置', aliases: ['經度', 'LNG', 'LON', 'TWD97LON'] },
    { key: 'LATITUDE', label: '緯度', group: '位置', aliases: ['緯度', 'LAT', 'TWD97LAT'] }
  ];
  const hnorm = s => toHalf(String(s)).trim().toUpperCase().replace(/[\s_\-]/g, '');
  function suggestMapping(headers) {
    const map = {}; const used = new Set();
    FIELDS.forEach(f => {
      const cands = [f.key, ...f.aliases].map(hnorm);
      const h = headers.find(x => !used.has(x) && cands.includes(hnorm(x)));
      if (h) { map[f.key] = h; used.add(h); } else map[f.key] = '';
    });
    return map;
  }
  function validateMapping(map) {
    const errors = []; const warnings = [];
    if (!map.FAC_NAME) errors.push('必須對應「事業名稱 FAC_NAME」。');
    if (!map.EMS_NO && !map.ADDRESS) errors.push('至少需對應「管制事業編號 EMS_NO」或「實際廠場地址 ADDRESS」其中之一，才能辨識廠區。');
    if (!map.EMS_NO) warnings.push('未對應 EMS_NO：將以「統編 + 正規化地址」作候選關聯，需人工確認，信心最多為「中」。');
    if (!map.PER_EDATE) warnings.push('未對應許可截止日：無法生成「許可即將到期」訊號。');
    if (!map.PER_ITEM) warnings.push('未對應處理設施單元：無法做設施與產品匹配。');
    if (!map.EMI_WATER) warnings.push('未對應實際排放水量：無法計算處理量趨勢。');
    if (map.EMI_WATER && !map.EMI_WATERUNIT) warnings.push('未對應排放水量單位：缺單位的數據不會用於趨勢。');
    warnings.push('主資料集不含環評／計畫事件：無法生成「擴建／新設／設備改善」類商機。');
    return { ok: errors.length === 0, errors, warnings };
  }

  /* ---------------- 匯入正規化與去重 ---------------- */
  function safeUrl(u) { const s = String(u || '').trim(); return /^https:\/\/[^\s"'<>]+$/i.test(s) ? s : ''; }

  function buildImportDataset(records, map, meta, now) {
    meta = meta || {};
    const get = (r, k) => { const h = map[k]; if (!h) return ''; const v = r[h]; return v == null ? '' : String(v).trim(); };
    const q = { totalRows: records.length, validRows: 0, invalidRows: 0, duplicateRows: 0, unparsedDates: 0, missingUnits: 0, permitConflicts: 0, identityConflicts: 0, badCoords: 0, candidateKeys: 0, issues: [] };
    const issue = (row, msg) => { if (q.issues.length < 60) q.issues.push({ row, msg }); };
    const seen = new Set(); const facs = new Map();
    const dataDate = parseDate(meta.dataDate).iso;
    const datasetId = 'import-' + (now || Date.now());
    records.forEach((r, i) => {
      const rowNo = i + 2;
      const sig = JSON.stringify(Object.values(r));
      if (seen.has(sig)) { q.duplicateRows++; issue(rowNo, '與前面某列完全相同，已略過（重複列）'); return; }
      seen.add(sig);
      const name = get(r, 'FAC_NAME'), ems = get(r, 'EMS_NO').toUpperCase(), addr = get(r, 'ADDRESS'), ban = normBan(get(r, 'BAN'));
      if (!name || (!ems && !addr)) { q.invalidRows++; issue(rowNo, '缺少事業名稱或識別資訊（EMS_NO／地址），未匯入'); return; }
      q.validRows++;
      let key, keyType;
      if (ems) { key = 'EMS:' + ems; keyType = 'EMS_NO'; }
      else if (ban && addr) { key = 'BAN:' + ban + '|' + normAddr(addr); keyType = '統編+地址（候選關聯）'; }
      else { key = 'NA:' + name + '|' + normAddr(addr); keyType = '名稱+地址（候選關聯）'; }
      let f = facs.get(key);
      if (!f) {
        const loc = extractCounty(addr);
        f = {
          id: datasetId + ':' + facs.size, key, keyType, emsNo: ems, ban, name, company: name, address: addr, county: loc.county, district: loc.district,
          industry: get(r, 'IND_NAME') || '', products: '', lat: null, lng: null, permits: [], units: [], discharges: [], events: [],
          dataDate, isDemo: false, conflicts: [], rawRows: [],
          sources: [{ label: meta.sourceName || meta.fileName || '使用者匯入檔案', url: safeUrl(meta.sourceUrl), isDatasetLink: true, recordId: ems ? 'EMS_NO ' + ems : keyType, dataDate }]
        };
        facs.set(key, f);
        if (keyType !== 'EMS_NO') q.candidateKeys++;
      } else {
        if (f.name !== name && !f.conflicts.includes('名稱不一致：' + name)) { f.conflicts.push('名稱不一致：' + name); q.identityConflicts++; }
        if (addr && f.address && normAddr(addr) !== normAddr(f.address) && !f.conflicts.some(c => c.startsWith('地址不一致'))) { f.conflicts.push('地址不一致：' + addr); q.identityConflicts++; }
        if (!f.industry && get(r, 'IND_NAME')) f.industry = get(r, 'IND_NAME');
      }
      // 許可
      const perNo = get(r, 'PER_NO');
      if (perNo) {
        const sd = parseDate(get(r, 'PER_SDATE')), ed = parseDate(get(r, 'PER_EDATE'));
        let p = f.permits.find(x => x.perNo === perNo);
        if (!p) {
          p = { perNo, type: get(r, 'PER_TYPE'), sdate: sd.iso, edate: ed.iso, sdateRaw: sd.raw, edateRaw: ed.raw, conflict: false };
          f.permits.push(p);
          if (sd.raw && !sd.iso) { q.unparsedDates++; issue(rowNo, '許可起始日無法解析：' + sd.raw); }
          if (ed.raw && !ed.iso) { q.unparsedDates++; issue(rowNo, '許可截止日無法解析：' + ed.raw); }
        } else if (ed.iso && p.edate && ed.iso !== p.edate && !p.conflict) {
          p.conflict = true; q.permitConflicts++; issue(rowNo, '同一許可證號 ' + perNo + ' 出現不同截止日（' + p.edate + ' / ' + ed.iso + '）');
        }
      }
      // 處理單元
      const item = get(r, 'PER_ITEM');
      if (item && !f.units.some(u => u.name === item && u.permitNo === perNo)) {
        f.units.push({ name: item, water: num(get(r, 'PER_WATER')), waterUnit: (meta.waterUnit || '').trim(), recycle: num(get(r, 'PER_RECYCLE')), permitNo: perNo });
      }
      // 申報
      const es = parseDate(get(r, 'EMI_SDATE')), ee = parseDate(get(r, 'EMI_EDATE')), outlet = get(r, 'LET') || '未標示';
      if ((es.raw && !es.iso) || (ee.raw && !ee.iso)) { q.unparsedDates++; issue(rowNo, '申報區間無法解析：' + es.raw + ' ~ ' + ee.raw); }
      const ew = get(r, 'EMI_WATER');
      if (ew !== '') {
        const unit = get(r, 'EMI_WATERUNIT');
        if (!f.discharges.some(d => d.kind === 'water' && d.outlet === outlet && d.startRaw === es.raw && d.endRaw === ee.raw)) {
          if (!unit) { q.missingUnits++; issue(rowNo, '排放水量缺少單位：' + ew); }
          f.discharges.push({ kind: 'water', outlet, item: '排放水量', start: es.iso, end: ee.iso, startRaw: es.raw, endRaw: ee.raw, value: num(ew), raw: ew, unit });
        }
      }
      const ei = get(r, 'EMI_ITEM');
      if (ei) {
        const unit = get(r, 'EMI_UNITS');
        if (!f.discharges.some(d => d.kind === 'conc' && d.outlet === outlet && d.item === ei && d.startRaw === es.raw && d.endRaw === ee.raw)) {
          f.discharges.push({ kind: 'conc', outlet, item: ei, start: es.iso, end: ee.iso, startRaw: es.raw, endRaw: ee.raw, value: num(get(r, 'EMI_VALUE')), raw: get(r, 'EMI_VALUE'), unit });
        }
      }
      // 座標
      const lng = num(get(r, 'LONGITUDE')), lat = num(get(r, 'LATITUDE'));
      if (lng != null || lat != null) {
        if (lat != null && lng != null && lat > 21.5 && lat < 26.5 && lng > 118 && lng < 122.5) { f.lat = lat; f.lng = lng; }
        else if (f.lat == null) { q.badCoords++; issue(rowNo, '座標不在臺灣範圍或格式不符：' + get(r, 'LATITUDE') + ', ' + get(r, 'LONGITUDE')); }
      }
      if (f.rawRows.length < 12) {
        const raw = {};
        Object.keys(map).forEach(k => { if (map[k]) raw[k] = get(r, k); });
        f.rawRows.push({ row: rowNo, values: raw });
      }
    });
    const facilities = [...facs.values()];
    q.facilities = facilities.length;
    q.noCounty = facilities.filter(f => !f.county).length;
    q.withPermitDate = facilities.filter(f => f.permits.some(p => p.edate)).length;
    q.withUnits = facilities.filter(f => f.units.length).length;
    q.hasEvents = false;
    return {
      id: datasetId, kind: 'import', label: '使用者匯入資料',
      sourceName: meta.sourceName || '', sourceUrl: safeUrl(meta.sourceUrl), sourceUrlRaw: meta.sourceUrl || '', fileName: meta.fileName || '',
      dataDate, dataDateRaw: meta.dataDate || '', importedAt: new Date(now || Date.now()).toISOString(), waterUnit: meta.waterUnit || '',
      mapping: map, quality: q, facilities
    };
  }

  /* ---------------- 環評書件（環境部 EIA_P_12） ----------------
   * 官方欄位：docno 案號、title 書件名稱、developer 開發單位、baseloc 基地位置、doctype 書件類別、
   * developtype 計畫類別、examprogress 審查進度、examorg 環評主管機關、adminorg 目的事業主管機關、
   * basearea 基地面積（公頃）、paymentdate 繳費日期。沒有統一編號，所以與廠區只能用「開發單位名稱 + 縣市」做候選比對。
   */
  const EIA_KEYS = {
    docno: ['docno', '案號'], title: ['title', '書件名稱'], developer: ['developer', '開發單位'], baseloc: ['baseloc', '基地位置'],
    doctype: ['doctype', '書件類別'], developtype: ['developtype', '計畫類別'], progress: ['examprogress', '審查進度'],
    examorg: ['examorg', '環評主管機關'], adminorg: ['adminorg', '目的事業主管機關'], area: ['basearea', '基地面積（公頃）', '基地面積'], paydate: ['paymentdate', '繳費日期']
  };
  const EIA_INDUSTRIAL = ['工廠', '廠', '工業區', '產業園區', '科學園區', '園區', '製程', '產線', '產能', '擴廠', '擴建', '增設', '增產', '廢水', '污水', '處理場', '電廠', '石化', '化工', '煉', '鋼', '紙', '半導體', '面板', '電子', '晶圓', '金屬', '電鍍', '印染', '染整', '食品', '製藥'];
  const EIA_NONINDUSTRIAL = ['道路', '公路', '快速道路', '捷運', '鐵路', '住宅', '社區', '大樓', '集合住宅', '遊樂', '高爾夫', '機場', '土石採取', '砂石', '墓', '殯葬', '風景區', '海水浴場'];
  const EIA_INACTIVE = ['撤回', '駁回', '退回', '不應開發', '不予開發', '廢止', '註銷', '結案', '撤銷'];
  function pickField(r, cands) {
    const keys = Object.keys(r); const want = cands.map(hnorm);
    const k = keys.find(x => want.includes(hnorm(x)));
    return k == null || r[k] == null ? '' : String(r[k]).trim();
  }
  function eiaType(text) {
    if (/擴建|擴廠|增設|增產|擴充|新增產線|產能提升/.test(text)) return 'expansion';
    if (/改善|汰換|更新|改建/.test(text)) return 'improvement';
    if (/新設|新建|設置|興建|開發計畫/.test(text)) return 'new';
    if (/變更/.test(text)) return 'improvement';
    return 'other';
  }
  /** 把官方 EIA_P_12 原始列轉成統一格式；industrial 標示是否像工業／廢水相關案件（關鍵字推論）。 */
  function normalizeEia(records) {
    const out = []; const seen = new Set();
    (records || []).forEach(r => {
      const g = {}; Object.keys(EIA_KEYS).forEach(k => { g[k] = pickField(r, EIA_KEYS[k]); });
      if (!g.title && !g.docno) return;
      const sig = g.docno + '|' + g.title;
      if (seen.has(sig)) return; seen.add(sig);
      const text = [g.title, g.developtype, g.doctype].join(' ');
      const loc = extractCounty(g.baseloc);
      const pd = parseDate(g.paydate);
      const nonInd = hits(text, EIA_NONINDUSTRIAL).length > 0;
      const ind = hits(text, EIA_INDUSTRIAL).length > 0;
      out.push({
        docno: g.docno, title: g.title, developer: g.developer, baseloc: g.baseloc, county: loc.county, district: loc.district,
        doctype: g.doctype, developtype: g.developtype, progress: g.progress, examorg: g.examorg, adminorg: g.adminorg, area: g.area,
        date: pd.iso, dateRaw: pd.raw, type: eiaType(text),
        industrial: ind && !nonInd,
        inactive: hits(g.progress, EIA_INACTIVE).length > 0
      });
    });
    return out;
  }
  /** 公司名稱正規化：全半形、臺/台、去空白與「股份有限公司／有限公司／公司」等字尾。 */
  function normCompany(s) {
    return toHalf(String(s || '')).replace(/\s+/g, '').replace(/臺/g, '台').replace(/[()（）]/g, '')
      .replace(/股份有限公司|有限公司|公司$/g, '').toUpperCase();
  }
  /**
   * 把環評案掛到廠區上（成為計畫事件）。保守比對：開發單位正規化後至少 4 字，且是廠區名稱的開頭或被包含；
   * 若有縣市則需同縣市；同時符合多個廠區時不掛（列為「多個候選」），避免把一個擴建案算到同公司所有工廠。
   */
  function attachEia(ds, items) {
    const facs = ds.facilities.map(f => ({ f, n: normCompany(f.company || f.name) }));
    let matched = 0, ambiguous = 0, none = 0;
    items.forEach(it => {
      it.matchFacIds = []; it.candidateFacIds = [];
      const dev = normCompany(it.developer);
      if (dev.length >= 4) {
        let cands = facs.filter(x => x.n.startsWith(dev) || (dev.length >= 6 && x.n.includes(dev)));
        if (it.county) cands = cands.filter(x => !x.f.county || x.f.county === it.county);
        if (cands.length === 1) it.matchFacIds = [cands[0].f.id];
        else if (cands.length > 1) it.candidateFacIds = cands.slice(0, 8).map(x => x.f.id);
      }
      it.matchState = it.matchFacIds.length ? 'matched' : it.candidateFacIds.length ? 'ambiguous' : 'none';
      if (it.matchState === 'matched') {
        matched++;
        const f = ds.facilities.find(x => x.id === it.matchFacIds[0]);
        f.events.push(eiaEvent(it));
      } else if (it.matchState === 'ambiguous') ambiguous++; else none++;
    });
    ds.eia = { items, matched, ambiguous, none };
    if (ds.quality) ds.quality.hasEvents = matched > 0;
    return ds;
  }
  /** 環評案 → 廠區計畫事件（attachEia 與精簡格式還原共用，確保兩邊產出一致）。 */
  function eiaEvent(it) {
    return {
      type: it.type === 'other' ? 'new' : it.type, title: it.title, date: it.date,
      status: it.inactive ? '已停止' : (it.progress || '審查進度未知'),
      excerpt: [it.doctype, it.developtype, '開發單位：' + (it.developer || '未提供'), '基地：' + (it.baseloc || '未提供'), '審查進度（原文）：' + (it.progress || '未提供')].filter(Boolean).join('｜'),
      source: { label: '環評書件查詢系統（案號 ' + (it.docno || '未提供') + '）', url: 'https://eiadoc.moenv.gov.tw/' },
      eia: true, nameMatched: true
    };
  }

  /* ---------------- 官方資料精簡格式（data/official.js，compact v2） ----------------
   * 官方資料完整物件約 60～110 MB，超過 GitHub 單檔 100 MB 上限，所以改存精簡格式：
   *  - 所有字串集中到字串表 S（依出現次數排序，常用的索引較短），欄位只存索引；
   *  - 廠區、許可、處理單元、申報、環評案改成固定順序的陣列；
   *  - 可推導的欄位不存：id、key、keyType、company、sources、dataDate、申報的 start/end/value（由原值重新解析）、
   *    環評 date／matchState、由環評案產生的 events（存環評案索引）；
   *  - 申報依「種類＋放流口＋項目」成串存放，同一串只存一次放流口與項目。
   * 編碼時會立即解碼比對；任何無法由規則還原的欄位，原樣存進該筆的覆寫物件（最後一個元素），保證還原結果與原物件完全相同。
   */
  const COMPACT_FORMAT = 'wr-official-compact';
  const COMPACT_VERSION = 2;
  const stableJson = v => JSON.stringify(v, (k, x) => (x && typeof x === 'object' && !Array.isArray(x)) ? Object.keys(x).sort().reduce((o, key) => (o[key] = x[key], o), {}) : x);
  const sameJson = (a, b) => stableJson(a) === stableJson(b);
  const isPlainObj = x => !!x && typeof x === 'object' && !Array.isArray(x);

  function encFacility(f, i, T, ctx) {
    const permits = f.permits.map(p => [T(p.perNo), T(p.type), T(p.sdateRaw), T(p.edateRaw), p.conflict ? 1 : 0]);
    const units = f.units.map(u => [T(u.name), u.water, u.recycle, T(u.permitNo)]);
    const series = []; let cur = null;
    f.discharges.forEach(d => {
      if (!cur || cur.kind !== d.kind || cur.outlet !== d.outlet || cur.item !== d.item) {
        cur = { kind: d.kind, outlet: d.outlet, item: d.item, arr: [d.kind === 'water' ? 0 : d.kind === 'conc' ? 1 : [T(d.kind)], T(d.outlet), T(d.item)] };
        series.push(cur);
      }
      cur.arr.push(T(d.startRaw), T(d.endRaw), T(d.raw), T(d.unit));
    });
    const rawRows = f.rawRows.map(rr => [rr.row, ...ctx.rawCols.map(c => T(rr.values[c]))]);
    const events = f.events.map(ev => {
      const idx = (ctx.eventIdx.get(f.id) || []).find(j => sameJson(eiaEvent(ctx.items[j]), ev));
      return idx != null ? idx : ev;
    });
    return [T(f.emsNo), T(f.name), T(f.address), T(f.ban), T(f.county), T(f.district), T(f.industry), f.lat, f.lng,
      permits, units, series.map(s => s.arr), rawRows, events];
  }
  function decFacility(a, i, S, ctx) {
    const emsNo = S(a[0]), name = S(a[1]);
    const id = ctx.id + ':' + i;
    const discharges = [];
    a[11].forEach(s => {
      const kind = s[0] === 0 ? 'water' : s[0] === 1 ? 'conc' : S(s[0][0]), outlet = S(s[1]), item = S(s[2]);
      for (let j = 3; j < s.length; j += 4) {
        const startRaw = S(s[j]), endRaw = S(s[j + 1]), raw = S(s[j + 2]);
        discharges.push({ kind, outlet, item, start: ctx.date(startRaw), end: ctx.date(endRaw), startRaw, endRaw, value: num(raw), raw, unit: S(s[j + 3]) });
      }
    });
    const f = {
      id, key: emsNo ? 'EMS:' + emsNo : '', keyType: emsNo ? 'EMS_NO' : '', emsNo, ban: S(a[3]), name, company: name,
      address: S(a[2]), county: S(a[4]), district: S(a[5]), industry: S(a[6]), products: '', lat: a[7], lng: a[8],
      permits: a[9].map(p => ({ perNo: S(p[0]), type: S(p[1]), sdate: ctx.date(S(p[2])), edate: ctx.date(S(p[3])), sdateRaw: S(p[2]), edateRaw: S(p[3]), conflict: !!p[4] })),
      units: a[10].map(u => ({ name: S(u[0]), water: u[1], waterUnit: ctx.waterUnit, recycle: u[2], permitNo: S(u[3]) })),
      discharges, events: a[13].map(e => typeof e === 'number' ? eiaEvent(ctx.items[e]) : e),
      dataDate: ctx.dataDate, isDemo: false, conflicts: [],
      rawRows: a[12].map(r => { const values = {}; ctx.rawCols.forEach((c, k) => { values[c] = S(r[k + 1]); }); return { row: r[0], values }; }),
      sources: [{ label: ctx.sourceLabel, url: ctx.sourceUrl, isDatasetLink: true, recordId: emsNo ? 'EMS_NO ' + emsNo : '', dataDate: ctx.dataDate }]
    };
    return applyOverrides(f, a[14]);
  }
  const facIndex = (ctx, id) => { const m = typeof id === 'string' && id.startsWith(ctx.id + ':') ? /^\d+$/.exec(id.slice(ctx.id.length + 1)) : null; return m ? Number(m[0]) : null; };
  function encEia(it, T, ctx) {
    let m = null;
    const mi = (it.matchFacIds || []).map(id => facIndex(ctx, id)), ci = (it.candidateFacIds || []).map(id => facIndex(ctx, id));
    if (mi.length === 1 && mi[0] != null && !ci.length) m = mi[0];
    else if (!mi.length && ci.length && ci.every(x => x != null)) m = ci;
    return [T(it.docno), T(it.title), T(it.developer), T(it.baseloc), T(it.county), T(it.district), T(it.doctype), T(it.developtype),
      T(it.progress), T(it.examorg), T(it.adminorg), T(it.area), T(it.dateRaw), T(it.type), (it.industrial ? 1 : 0) | (it.inactive ? 2 : 0), m];
  }
  function decEia(a, S, ctx) {
    const m = a[15];
    const matchFacIds = typeof m === 'number' ? [ctx.id + ':' + m] : [];
    const candidateFacIds = Array.isArray(m) ? m.map(x => ctx.id + ':' + x) : [];
    const it = {
      docno: S(a[0]), title: S(a[1]), developer: S(a[2]), baseloc: S(a[3]), county: S(a[4]), district: S(a[5]),
      doctype: S(a[6]), developtype: S(a[7]), progress: S(a[8]), examorg: S(a[9]), adminorg: S(a[10]), area: S(a[11]),
      date: ctx.date(S(a[12])), dateRaw: S(a[12]), type: S(a[13]), industrial: !!(a[14] & 1), inactive: !!(a[14] & 2),
      matchFacIds, candidateFacIds, matchState: matchFacIds.length ? 'matched' : candidateFacIds.length ? 'ambiguous' : 'none'
    };
    return applyOverrides(it, a[16]);
  }
  function applyOverrides(obj, ov) {
    if (!isPlainObj(ov)) return obj;
    Object.assign(obj, ov);
    if (Array.isArray(ov.$delete)) ov.$delete.forEach(k => { delete obj[k]; });
    delete obj.$delete;
    return obj;
  }
  /** 比對原物件與規則還原結果，回傳需要原樣保存的欄位（沒有差異時回傳 null）。 */
  function overridesFor(orig, derived) {
    const o = {};
    Object.keys(orig).forEach(k => { if (!sameJson(orig[k], derived[k])) o[k] = orig[k]; });
    const del = Object.keys(derived).filter(k => !(k in orig));
    if (del.length) o.$delete = del;
    return Object.keys(o).length ? o : null;
  }
  function decodeCtx(o, S) {
    const cache = new Map();
    return {
      id: o.id, waterUnit: (o.waterUnit || '').trim(), dataDate: o.dataDate, sourceLabel: o.sourceName || o.fileName || '使用者匯入檔案', sourceUrl: o.sourceUrl || '',
      rawCols: o.rawCols || [], items: [],
      date: raw => { if (raw == null) return null; let v = cache.get(raw); if (v === undefined) { v = parseDate(raw).iso; cache.set(raw, v); } return v; }
    };
  }

  /** 官方資料集物件 → 精簡格式（可直接 JSON.stringify）。 */
  function compactOfficial(ds) {
    const { facilities, eia, ...rest } = ds;
    const rawCols = Object.keys(ds.mapping || {}).filter(k => ds.mapping[k]);
    const items = (eia && eia.items) || [];
    const eventIdx = new Map();
    items.forEach((it, j) => { if (it.matchState === 'matched' && it.matchFacIds && it.matchFacIds.length) { const k = it.matchFacIds[0]; (eventIdx.get(k) || eventIdx.set(k, []).get(k)).push(j); } });
    const ctx = Object.assign(decodeCtx(ds, x => x), { rawCols, items, eventIdx });
    // 字串欄位若意外是非字串值，第 1 輪先換成 NaN 讓比對失敗、改由覆寫物件原樣保存
    const id = x => (typeof x === 'string' || x == null) ? x : NaN;
    // 第 1 輪：欄位直接放字串，解碼比對求出覆寫物件，並統計字串出現次數
    const counts = new Map();
    const count = s => { if (typeof s === 'string') counts.set(s, (counts.get(s) || 0) + 1); return s; };
    const itemOv = items.map(it => {
      encEia(it, count, ctx);
      return overridesFor(it, decEia(encEia(it, id, ctx), id, ctx));
    });
    const facOv = facilities.map((f, i) => {
      encFacility(f, i, count, ctx);
      return overridesFor(f, decFacility(encFacility(f, i, id, ctx), i, id, ctx));
    });
    // 第 2 輪：建立字串表（次數多的在前），欄位改存索引
    const S = [...counts.keys()].sort((a, b) => counts.get(b) - counts.get(a) || (a < b ? -1 : a > b ? 1 : 0));
    const index = new Map(S.map((s, k) => [s, k]));
    const T = s => typeof s === 'string' ? index.get(s) : null;
    const withOv = (arr, ov) => { if (ov) arr.push(ov); return arr; };
    return Object.assign({ format: COMPACT_FORMAT, v: COMPACT_VERSION }, rest, {
      rawCols, S,
      facilities: facilities.map((f, i) => withOv(encFacility(f, i, T, ctx), facOv[i])),
      eia: eia ? Object.assign({}, eia, { items: items.map((it, j) => withOv(encEia(it, T, ctx), itemOv[j])) }) : eia
    });
  }
  /** 精簡格式 → 原本的資料集物件；舊格式（完整物件）或 null 原樣回傳。 */
  function expandOfficial(o) {
    if (!o || o.format !== COMPACT_FORMAT) return o || null;
    if (o.v !== COMPACT_VERSION) throw new Error('官方資料格式版本 ' + o.v + ' 不支援（需要 ' + COMPACT_VERSION + '），請重新整理頁面或更新程式');
    const dict = o.S;
    const S = k => (typeof k === 'number' ? dict[k] : k);
    const ctx = decodeCtx(o, S);
    const { format, v, S: _s, rawCols, facilities, eia, ...rest } = o;
    if (eia) ctx.items = eia.items.map(a => decEia(a, S, ctx));
    const ds = Object.assign({}, rest, { facilities: facilities.map((a, i) => decFacility(a, i, S, ctx)) });
    if (eia) ds.eia = Object.assign({}, eia, { items: ctx.items });
    return ds;
  }
  /** 給匯出用的資料模式文字。 */
  function modeText(ds) {
    if (ds.kind === 'demo') return '示範資料（虛構，非真實工廠）';
    if (ds.kind === 'official') return '環境部公開資料（自動抓取，未經人工核對）';
    return '使用者匯入資料（未經本工具驗證）';
  }

  /* ---------------- 產品與設定 ---------------- */
  const PRODUCTS = [
    { id: 'sludge', short: '污泥', name: '污泥脫水及壓濾', keywords: ['污泥', '脫水', '壓濾', '濃縮', '帶濾', '離心'] },
    { id: 'monitor', short: '監測', name: '水質監測及流量儀器', keywords: ['放流', '流量', '水質', '監測', '自動監測'] },
    { id: 'media', short: '耗材', name: '水處理耗材／濾材／膜', keywords: ['過濾', '砂濾', '吸附', '活性碳', '膜', 'MBR', 'RO', 'UF', '離子交換'] },
    { id: 'engineering', short: '工程', name: '廢水處理工程', keywords: ['均化', '調勻', '沉澱', '曝氣', '生物處理', '處理設施', '擴建', '新設', '增設'] },
    { id: 'consulting', short: '顧問', name: '環保顧問／檢測', keywords: ['許可', '檢測', '申報', '展延'] },
    { id: 'om', short: '代操', name: '維護及代操作', keywords: ['運轉', '操作', '維護', '代操作', '保養', '處理'] }
  ];
  // 許可期限對哪些產品類別屬於直接時機（其他類別只算間接，避免把同一訊號套到所有設備）
  const PERMIT_DIRECT = ['consulting', 'monitor'];

  function defaultProfile() {
    return { productId: 'sludge', keywordsByProduct: {}, regions: [], industries: [], minScale: { value: null, unit: 'CMD' }, excludes: [], permitWindow: 180 };
  }
  function keywordsFor(profile) {
    const p = PRODUCTS.find(x => x.id === profile.productId) || PRODUCTS[0];
    const custom = profile.keywordsByProduct && profile.keywordsByProduct[p.id];
    return (custom && custom.length ? custom : p.keywords).map(s => String(s).trim()).filter(Boolean);
  }
  const hits = (text, kws) => kws.filter(k => String(text || '').toUpperCase().includes(k.toUpperCase()));

  /* ---------------- 商機規則 ---------------- */
  const INACTIVE = ['已完成', '已完工', '已停止', '已撤回', '已駁回', '不予開發', '已結案'];
  const EVENT_TYPE = { expansion: '擴建', new: '新設', improvement: '設備改善' };

  function permitStatus(fac, base, windowDays) {
    const ps = fac.permits || [];
    if (!ps.length) return { state: 'none', label: '無許可資料' };
    const dated = ps.filter(p => p.edate).sort((a, b) => b.edate.localeCompare(a.edate));
    if (!dated.length) return { state: 'unknown', label: '許可日期缺失或未解析', permit: ps[0] };
    const latest = dated[0];
    const days = daysFrom(base, latest.edate);
    const conflict = ps.some(p => p.conflict);
    if (days < 0) return { state: 'expired', label: '已過截止日，狀態待確認', days, permit: latest, conflict };
    const superseded = dated.slice(1).find(p => { const d = daysFrom(base, p.edate); return d >= 0 && d <= windowDays; });
    if (days <= windowDays) return { state: 'expiring', label: days + ' 天後到期', days, permit: latest, conflict };
    if (superseded) return { state: 'renewed', label: '已有較新許可（' + latest.edate + ' 到期）', days, permit: latest, old: superseded, conflict };
    return { state: 'active', label: days + ' 天後到期', days, permit: latest, conflict };
  }

  /** 可比較趨勢：同廠區、同排放口、同項目、同單位、日期已解析，至少 3 期。 */
  function trendAnalysis(fac) {
    const out = { series: [], notes: [] };
    const groups = {};
    (fac.discharges || []).forEach(d => {
      const k = d.kind + '|' + d.outlet + '|' + d.item;
      (groups[k] = groups[k] || []).push(d);
    });
    Object.keys(groups).forEach(k => {
      const list = groups[k];
      const first = list[0];
      const label = (first.outlet && first.outlet !== '未標示' ? '放流口 ' + first.outlet + ' · ' : '') + first.item;
      const units = [...new Set(list.map(d => d.unit || ''))];
      if (units.includes('')) { out.notes.push(label + '：部分期間缺少單位，不計算趨勢'); return; }
      if (units.length > 1) { out.notes.push(label + '：單位不一致（' + units.join('、') + '），不計算趨勢'); return; }
      const pts = list.filter(d => d.start && d.value != null).sort((a, b) => a.start.localeCompare(b.start));
      if (pts.length < list.length) out.notes.push(label + '：' + (list.length - pts.length) + ' 期日期未解析或缺值，已排除');
      if (pts.length < 3) { out.notes.push(label + '：可比較期間不足 3 期，不計算趨勢'); return; }
      const lastV = pts[pts.length - 1].value;
      const prev = pts.slice(0, -1); const avg = prev.reduce((s, d) => s + d.value, 0) / prev.length;
      const change = avg > 0 ? (lastV - avg) / avg : null;
      out.series.push({ kind: first.kind, label, item: first.item, outlet: first.outlet, unit: units[0], points: pts.map(d => ({ start: d.start, end: d.end, value: d.value })), change });
    });
    return out;
  }

  function checkExclusion(fac, profile) {
    const reasons = [];
    if (profile.regions && profile.regions.length) {
      if (!fac.county) reasons.push('位置未確認（已設定服務地區）');
      else if (!profile.regions.includes(fac.county)) reasons.push('不在服務地區');
    }
    if (profile.industries && profile.industries.length && !profile.industries.includes(fac.industry || '未提供')) reasons.push('產業不在設定範圍');
    const ex = (profile.excludes || []).map(s => String(s).trim()).filter(Boolean);
    const exHit = hits([fac.name, fac.industry, fac.products].join(' '), ex);
    if (exHit.length) reasons.push('符合排除關鍵字：' + exHit.join('、'));
    const ms = profile.minScale || {};
    if (ms.value != null && ms.value !== '' && Number(ms.value) > 0) {
      const sc = facilityScale(fac, ms.unit);
      if (sc != null && sc < Number(ms.value)) reasons.push('規模低於設定（' + sc + ' ' + ms.unit + '）');
    }
    return reasons;
  }
  function facilityScale(fac, unit) {
    const vals = (fac.units || []).filter(u => u.water != null && u.waterUnit && (!unit || u.waterUnit === unit)).map(u => u.water);
    return vals.length ? Math.max(...vals) : null;
  }

  /** 主函式：一個廠區 × 使用者產品設定 → 可解釋的商機紀錄。 */
  function evaluate(fac, profile, ctx) {
    const base = (ctx && ctx.base) || todayLocal();
    const product = PRODUCTS.find(p => p.id === profile.productId) || PRODUCTS[0];
    const kw = keywordsFor(profile);
    const win = Number(profile.permitWindow) || 180;
    const signals = []; const notes = []; const nextSteps = [];
    const excluded = checkExclusion(fac, profile);

    // 許可
    const ps = permitStatus(fac, base, win);
    if (ps.state === 'expiring') {
      signals.push({ type: 'permit', label: '許可 ' + ps.days + ' 天後到期', date: ps.permit.edate, active: true,
        evidence: { '許可證號 PER_NO': ps.permit.perNo, '許可種類 PER_TYPE': ps.permit.type || '—', '起始 PER_SDATE': ps.permit.sdateRaw || '—', '截止 PER_EDATE': ps.permit.edateRaw },
        limit: '到期不等於違規，也不代表必須購買設備；工廠可能已在辦理展延。' });
      nextSteps.push('向企業公開聯絡窗口確認是否已安排許可展延或檢測服務。');
    } else if (ps.state === 'expired') {
      signals.push({ type: 'permit_unknown', label: '許可已過截止日，狀態待確認', date: ps.permit.edate, active: false,
        evidence: { '許可證號 PER_NO': ps.permit.perNo, '截止 PER_EDATE': ps.permit.edateRaw },
        limit: '可能已展延但資料尚未更新，或已停工／解除列管；不憑過期加分，也不代表違規。' });
      nextSteps.push('先查核最新一期官方資料，確認許可是否已展延，再決定是否接觸。');
    } else if (ps.state === 'renewed') {
      notes.push('許可 ' + ps.old.perNo + '（' + ps.old.edate + ' 到期）已有較新許可 ' + ps.permit.perNo + '，不列為到期訊號。');
    } else if (ps.state === 'unknown') {
      notes.push('許可日期缺失或無法解析（原值：' + ((ps.permit && ps.permit.edateRaw) || '空白') + '），不生成期限訊號。');
    }
    if (ps.conflict) notes.push('同一許可證號出現不同截止日，已降低信心。');

    // 計畫事件
    let relevantActiveEvent = null;
    (fac.events || []).forEach(ev => {
      const text = (ev.title || '') + ' ' + (ev.excerpt || '');
      const matched = hits(text, kw);
      const inactive = INACTIVE.includes(ev.status);
      const days = daysFrom(base, ev.date);
      const sig = { type: 'project', subtype: ev.type, label: (EVENT_TYPE[ev.type] || '計畫') + '：' + ev.title, date: ev.date, active: !inactive, matched,
        evidence: { '計畫名稱': ev.title, '事件類型': EVENT_TYPE[ev.type] || ev.type, '公告日期': ev.date || '未知', '審查狀態': ev.status || '未知', '原文摘要': ev.excerpt || '—' },
        source: ev.source || null,
        limit: inactive ? '此計畫標示為「' + ev.status + '」，不列入計分，也不適合以此為由開發。' : '申請或審查中不代表已核准、已編列預算或已發包；需確認是否已有供應商。' };
      signals.push(sig);
      if (!inactive && matched.length && (days == null || days <= 0)) {
        if (!relevantActiveEvent || (ev.date || '') > (relevantActiveEvent.date || '')) relevantActiveEvent = ev;
      }
      if (inactive) notes.push('計畫「' + ev.title + '」狀態為' + ev.status + '，停止此訊號。');
    });
    if (relevantActiveEvent) nextSteps.unshift('查核「' + relevantActiveEvent.title + '」最新審查進度，確認是否已有設備供應商或工程發包安排。');
    else if (signals.some(s => s.type === 'project' && s.active)) nextSteps.push('追蹤計畫審查進度；目前文件未明示與本產品相關的設備需求。');

    // 處理單元
    const matchedUnits = (fac.units || []).filter(u => hits(u.name, kw).length);
    if (matchedUnits.length) {
      signals.push({ type: 'unit', label: '處理單元：' + matchedUnits.map(u => u.name).join('、'), date: fac.dataDate, active: true,
        evidence: Object.fromEntries(matchedUnits.slice(0, 6).map((u, i) => ['單元 ' + (i + 1) + ' PER_ITEM', u.name + (u.water != null ? '（處理水量 ' + u.water + (u.waterUnit ? ' ' + u.waterUnit : '，單位未確認') + '）' : '')])),
        limit: '設施存在不代表即將汰換或採購；需先確認設備型號與使用情境。' });
      nextSteps.push('根據公開的處理單元名稱（' + matchedUnits.slice(0, 3).map(u => u.name).join('、') + '），先確認設備型號與使用場景，再提供產品介紹。');
    }

    // 趨勢
    const tr = trendAnalysis(fac);
    tr.notes.forEach(n => notes.push(n));
    let trendUp = null;
    tr.series.forEach(s => {
      if (s.kind === 'water' && s.change != null && s.change >= 0.2) {
        trendUp = s;
        signals.push({ type: 'trend', label: s.label + ' 最近一期較前期平均 +' + Math.round(s.change * 100) + '%', date: s.points[s.points.length - 1].start, active: true,
          evidence: Object.fromEntries(s.points.map(p => [p.start + ' ~ ' + (p.end || '?'), p.value + ' ' + s.unit])),
          limit: '可能來自季節或產能波動，不能推定超標或必須擴容。' });
        nextSteps.push('觀察下一期申報資料，確認水量上升是否持續，再評估容量或運維需求。');
      } else if (s.kind === 'conc' && s.change != null && Math.abs(s.change) >= 0.5) {
        notes.push(s.label + '：最近一期與前期平均差異 ' + Math.round(s.change * 100) + '%，資料變化需確認（不代表超標）。');
      }
    });

    // ---- 產品匹配度（35） ----
    let match = { level: 'none', got: 0, reason: '未找到與「' + product.name + '」相關的證據' };
    const permitAsExplicit = product.id === 'consulting' && ps.state === 'expiring';
    if (relevantActiveEvent) match = { level: 'explicit', got: 35, reason: '文件明示相關需求：「' + relevantActiveEvent.title + '」（命中：' + hits(relevantActiveEvent.title + ' ' + relevantActiveEvent.excerpt, kw).join('、') + '）' };
    else if (permitAsExplicit) match = { level: 'explicit', got: 35, reason: '可確認的現有許可即將到期，與顧問／檢測服務直接相關' };
    else if (matchedUnits.length) match = { level: 'unit', got: 20, reason: '處理單元名稱命中關鍵字：' + [...new Set(matchedUnits.flatMap(u => hits(u.name, kw)))].join('、') };
    else if (profile.industries && profile.industries.length && profile.industries.includes(fac.industry)) match = { level: 'industry', got: 8, reason: '僅產業相關（' + fac.industry + '），無設施或文件證據' };
    else if (!(profile.industries && profile.industries.length)) match.reason += '；未設定目標產業，產業關聯不加分';

    // ---- 時間訊號（25） ----
    let time = { got: 0, reason: '無可核對的時間訊號' };
    if (relevantActiveEvent) {
      const d = daysFrom(base, relevantActiveEvent.date);
      if (d != null && d >= -365) time = { got: 25, reason: '近一年內的相關計畫（' + relevantActiveEvent.date + '）' };
      else time = { got: 5, reason: '相關計畫日期較舊或未知，僅給 5 分' };
    }
    if (ps.state === 'expiring') {
      const direct = PERMIT_DIRECT.includes(product.id);
      const g = ps.days <= 90 ? (direct ? 25 : 12) : (direct ? 15 : 7);
      const r = '許可 ' + ps.days + ' 天後到期' + (direct ? '' : '（對本產品類別僅為間接時機，減半計分）');
      if (g > time.got) time = { got: g, reason: r };
    }
    if (ps.state === 'expired' && time.got === 0) time.reason = '許可已過期且狀態未確認，不憑過期加分';

    // ---- 需求強度（20） ----
    let demand = { got: 0, reason: '無需求強度證據' };
    if (relevantActiveEvent) demand = { got: 20, reason: '文件明載' + (EVENT_TYPE[relevantActiveEvent.type] || '計畫') + '，且尚未確認已完成' };
    else if (trendUp) demand = { got: 10, reason: '可比較的處理量上升趨勢（' + trendUp.points.length + ' 期）' };
    else if (matchedUnits.length) demand = { got: 5, reason: '僅確認現有設施存在' };

    // ---- 地區及規模（10） ----
    let region = { got: 0, reason: '' };
    const rr = [];
    if (fac.county && (!(profile.regions || []).length || profile.regions.includes(fac.county))) { region.got += 5; rr.push('地區符合（' + fac.county + '）+5'); }
    else rr.push(fac.county ? '不在服務地區 +0' : '位置未確認 +0');
    const ms = profile.minScale || {};
    const sc = facilityScale(fac, ms.unit || null);
    if (sc != null && (!ms.value || sc >= Number(ms.value))) { region.got += 5; rr.push('規模已知且符合（' + sc + ' ' + (ms.unit || '') + '）+5'); }
    else rr.push(sc == null ? '規模或單位未知，不加分' : '規模未達設定 +0');
    region.reason = rr.join('；');

    // ---- 證據完整程度（10） ----
    const src = (fac.sources || [])[0];
    let evid = { got: 0, reason: '' };
    const er = [];
    if (src && (src.url || fac.isDemo)) { evid.got += 3; er.push(fac.isDemo ? '示範來源 +3' : '來源網址可查 +3'); } else er.push('缺來源網址 +0');
    if (fac.dataDate) { evid.got += 3; er.push('資料日期明確 +3'); } else er.push('資料日期未知 +0');
    if (fac.emsNo) { evid.got += 2; er.push('管制編號 +2'); } else er.push('缺管制編號 +0');
    if (fac.county && signals.some(s => s.active && s.date)) { evid.got += 2; er.push('地區與訊號日期完整 +2'); } else er.push('地區或訊號日期不完整 +0');
    evid.reason = er.join('；');

    const breakdown = [
      { key: 'match', label: '產品匹配度', max: 35, got: match.got, reason: match.reason },
      { key: 'time', label: '時間訊號', max: 25, got: time.got, reason: time.reason },
      { key: 'demand', label: '需求強度', max: 20, got: demand.got, reason: demand.reason },
      { key: 'region', label: '地區及規模', max: 10, got: region.got, reason: region.reason },
      { key: 'evidence', label: '證據完整程度', max: 10, got: evid.got, reason: evid.reason }
    ];
    const raw = breakdown.reduce((s, b) => s + b.got, 0);

    // ---- 信心程度（證據品質，和分數分開） ----
    const dataAge = fac.dataDate ? daysFrom(base, fac.dataDate) : null;
    const stale = dataAge != null && dataAge < -540;
    const primary = signals.some(s => s.active && (s.type === 'permit' || s.type === 'unit' || (s.type === 'project' && s.matched && s.matched.length)));
    const cr = [];
    let confidence;
    if (stale) cr.push('資料日期 ' + fac.dataDate + ' 已超過 18 個月');
    if (!fac.dataDate) cr.push('資料日期未知');
    if (!primary) cr.push('沒有可追溯的主要訊號');
    if (stale || !fac.dataDate || !primary) confidence = '低';
    else {
      const mid = [];
      if (!fac.emsNo) mid.push('缺管制事業編號，廠區身分為候選關聯');
      if (ps.conflict || (fac.conflicts && fac.conflicts.length)) mid.push('來源欄位有衝突');
      if (match.level !== 'explicit' && match.level !== 'unit') mid.push('產品關聯為推論');
      if (ps.state === 'unknown' && match.level !== 'explicit') mid.push('許可日期未解析');
      if (ps.state === 'expired') mid.push('許可狀態待確認');
      if (relevantActiveEvent && relevantActiveEvent.nameMatched) mid.push('環評案以開發單位名稱比對到此廠區，需確認是否為同一廠區');
      if (mid.length) { confidence = '中'; cr.push(...mid); }
      else { confidence = '高'; cr.push('來源可追溯、身分清楚、與產品有直接證據'); }
    }

    // ---- 上限規則 ----
    const caps = [];
    let score = Math.max(0, Math.min(100, raw));
    if ((match.level === 'none' || match.level === 'industry') && score > 49) { caps.push('缺少產品匹配證據，上限 49 分'); score = 49; }
    if ((confidence === '低' || stale) && score > 59) { caps.push('證據信心低或資料過舊，上限 59 分'); score = 59; }
    if (!signals.some(s => s.active) && signals.some(s => s.type === 'project' && !s.active)) caps.push('相關計畫已完成／停止，目前不適合以此開發');

    const tier = score >= 75 ? 'priority' : score >= 50 ? 'review' : 'low';
    if (!nextSteps.length) nextSteps.push(match.level === 'none' ? '目前證據不足，不建議主動接觸；等待下一期資料更新。' : '先查核公開資料並確認設備現況，再評估是否接觸。');

    const activeSignals = signals.filter(s => s.active);
    const order = { project: 0, permit: 1, trend: 2, unit: 3, permit_unknown: 4 };
    const mainSignal = [...signals].sort((a, b) => (b.active - a.active) || (order[a.type] - order[b.type]))[0] || null;
    return {
      facId: fac.id, score, rawScore: raw, tier, confidence, confidenceReasons: cr, breakdown, caps, signals, activeSignals, mainSignal,
      matchLevel: match.level, permit: ps, trends: tr.series, notes, nextSteps: [...new Set(nextSteps)], excluded, stale,
      latestDate: fac.dataDate || null, product: product.name
    };
  }

  /* ---------------- 一站式總覽：同一廠區 × 全部產品類別 ---------------- */
  /**
   * 每個類別各自用 evaluate() 獨立計分（規則不變），再彙總。
   * 「商機」＝該類別分數 ≥ 50（待確認以上）；排除條件與產品無關，所有類別一致。
   * 同一個許可到期訊號在非直接類別只算間接時機，且無產品匹配證據時上限 49，不會被放大成 6 個商機。
   */
  function evaluateAll(fac, profile, ctx) {
    const per = PRODUCTS.map(p => ({ productId: p.id, short: p.short, name: p.name, lead: evaluate(fac, Object.assign({}, profile, { productId: p.id }), ctx) }));
    const opps = per.filter(x => x.lead.tier !== 'low').sort((a, b) => b.lead.score - a.lead.score);
    const best = [...per].sort((a, b) => b.lead.score - a.lead.score)[0];
    return {
      facId: fac.id, per, opps, best,
      count: opps.length,
      priorityCount: opps.filter(x => x.lead.tier === 'priority').length,
      sum: opps.reduce((s, x) => s + x.lead.score, 0),
      excluded: best.lead.excluded
    };
  }
  function filterBundle(rows, f, watchOf) {
    const s = String(f.q || '').trim().toUpperCase();
    return rows.filter(({ fac, all }) => {
      if (!f.showExcluded && all.excluded.length) return false;
      if (f.county && fac.county !== f.county && !(f.county === '__none' && !fac.county)) return false;
      if (f.min && all.count < Number(f.min)) return false;
      if (f.has && !all.opps.some(x => x.productId === f.has)) return false;
      if (f.watch) { const w = watchOf(fac); const st = !!(w && w.starred); if (f.watch === 'starred' && !st) return false; if (f.watch === 'unstarred' && st) return false; }
      if (s) {
        const hay = [fac.name, fac.company, fac.ban, fac.emsNo, fac.industry, fac.county, fac.district, fac.products, ...(fac.units || []).map(u => u.name), ...(fac.events || []).map(e => e.title)].join(' ').toUpperCase();
        if (!s.split(/\s+/).every(t => hay.includes(t))) return false;
      }
      return true;
    });
  }
  /** 預設排序（stack）：商機數 → 優先研究類別數 → 最高分 → 商機分數加總 → 名稱。 */
  function sortBundle(rows, key) {
    const cmp = {
      stack: (a, b) => (b.all.count - a.all.count) || (b.all.priorityCount - a.all.priorityCount) || (b.all.best.lead.score - a.all.best.lead.score) || (b.all.sum - a.all.sum),
      best: (a, b) => (b.all.best.lead.score - a.all.best.lead.score) || (b.all.count - a.all.count),
      name: () => 0
    }[key] || (() => 0);
    return [...rows].sort((a, b) => cmp(a, b) || a.fac.name.localeCompare(b.fac.name, 'zh-Hant'));
  }

  /* ---------------- 篩選、排序、聚合 ---------------- */
  const TIER_LABEL = { priority: '優先研究', review: '待確認', low: '低優先' };
  const SIGNAL_LABEL = { project: '計畫事件', permit: '許可期限', trend: '水量趨勢', unit: '設施關聯', permit_unknown: '許可待確認' };
  function dateStatus(lead) {
    const ps = lead.permit;
    if (ps.state === 'expiring') return ps.days <= 90 ? 'd90' : 'd180';
    if (ps.state === 'active' || ps.state === 'renewed') return 'later';
    if (ps.state === 'expired') return 'expired';
    return 'nodata';
  }
  const DATE_STATUS_LABEL = { d90: '90 天內', d180: '期限視窗內（>90 天）', later: '視窗外', expired: '已過期待確認', nodata: '無日期資料' };

  function filterRows(rows, f, watchOf) {
    const s = String(f.q || '').trim().toUpperCase();
    return rows.filter(({ fac, lead }) => {
      if (!f.showExcluded && lead.excluded.length) return false;
      if (f.county && fac.county !== f.county && !(f.county === '__none' && !fac.county)) return false;
      if (f.industry && (fac.industry || '未提供') !== f.industry) return false;
      if (f.signal && !lead.activeSignals.some(x => x.type === f.signal) && !(f.signal === 'permit_unknown' && lead.permit.state === 'expired')) return false;
      if (f.tier && lead.tier !== f.tier) return false;
      if (f.confidence && lead.confidence !== f.confidence) return false;
      if (f.dateStatus) { const ds = dateStatus(lead); if (f.dateStatus === 'window' ? !(ds === 'd90' || ds === 'd180') : ds !== f.dateStatus) return false; }
      if (f.watch) { const w = watchOf(fac); const st = !!(w && w.starred); if (f.watch === 'starred' && !st) return false; if (f.watch === 'unstarred' && st) return false; }
      if (s) {
        const hay = [fac.name, fac.company, fac.ban, fac.emsNo, fac.industry, fac.county, fac.district, fac.products, ...(fac.units || []).map(u => u.name), ...(fac.events || []).map(e => e.title)].join(' ').toUpperCase();
        if (!s.split(/\s+/).every(t => hay.includes(t))) return false;
      }
      return true;
    });
  }
  function sortRows(rows, key, dir) {
    const m = dir === 'asc' ? 1 : -1;
    const val = r => key === 'name' ? r.fac.name : key === 'date' ? (r.lead.mainSignal && r.lead.mainSignal.date) || '' : key === 'permit' ? (r.lead.permit.permit && r.lead.permit.permit.edate) || '9999' : r.lead.score;
    return [...rows].sort((a, b) => {
      const va = val(a), vb = val(b);
      const c = typeof va === 'number' ? va - vb : String(va).localeCompare(String(vb), 'zh-Hant');
      return c * m || (b.lead.score - a.lead.score) || a.fac.name.localeCompare(b.fac.name, 'zh-Hant');
    });
  }
  function countBy(rows, fn) {
    const m = new Map();
    rows.forEach(r => [].concat(fn(r)).forEach(k => { if (k != null) m.set(k, (m.get(k) || 0) + 1); }));
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }

  /* ---------------- 匯出 ---------------- */
  function csvCell(v) {
    if (v == null) return '';
    let s = String(v);
    if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = "'" + s; // 防 CSV 公式注入
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  function toCSV(header, rows) {
    return '\uFEFF' + [header, ...rows].map(r => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
  }
  function leadsCSV(rows, ds, watchOf) {
    const mode = modeText(ds);
    const header = ['資料模式', '資料日期', '工廠／廠區', '縣市', '行政區', '產業', '管制事業編號', '統一編號', '產品方向', '優先級分數', '等級', '證據信心', '主要訊號', '許可截止日', '許可狀態', '下一步建議', '收藏', '業務狀態', '備註', '提醒日期'];
    const body = rows.map(({ fac, lead }) => {
      const w = watchOf(fac) || {};
      return [mode, fac.dataDate || '未知', fac.name, fac.county || '未確認', fac.district, fac.industry || '未提供', fac.emsNo, fac.ban, lead.product, lead.score, TIER_LABEL[lead.tier], lead.confidence,
        lead.activeSignals.map(s => s.label).join('；') || '無', (lead.permit.permit && lead.permit.permit.edate) || '', lead.permit.label, lead.nextSteps[0] || '', w.starred ? '是' : '', w.status || '', w.note || '', w.remind || ''];
    });
    return toCSV(header, body);
  }
  function bundleCSV(rows, ds, watchOf) {
    const mode = modeText(ds);
    const header = ['資料模式', '資料日期', '工廠／廠區', '縣市', '行政區', '產業', '管制事業編號', '統一編號', '商機數（≥50 分）', '優先研究類別數',
      ...PRODUCTS.map(p => p.name + ' 分數'), '最高分類別', '最高分', '最高分類別主要訊號', '最高分類別下一步', '收藏', '業務狀態', '備註', '提醒日期'];
    const body = rows.map(({ fac, all }) => {
      const w = watchOf(fac) || {};
      const b = all.best;
      return [mode, fac.dataDate || '未知', fac.name, fac.county || '未確認', fac.district, fac.industry || '未提供', fac.emsNo, fac.ban, all.count, all.priorityCount,
        ...all.per.map(x => x.lead.score), b.name, b.lead.score, b.lead.activeSignals.map(s => s.label).join('；') || '無', b.lead.nextSteps[0] || '',
        w.starred ? '是' : '', w.status || '', w.note || '', w.remind || ''];
    });
    return toCSV(header, body);
  }
  function leadMarkdown(fac, lead, ds, w, all) {
    const mode = ds.kind === 'demo' ? '示範資料（虛構工廠，僅供展示）' : (ds.kind === 'official' ? '環境部公開資料（自動抓取' : '使用者匯入資料') + '（來源：' + (ds.sourceName || ds.fileName || '未填') + '）' + (ds.kind === 'official' ? '）' : '');
    const L = [];
    L.push('# 商機摘要：' + fac.name, '', '> 資料模式：' + mode + '｜資料日期：' + (fac.dataDate || '未知') + '｜產生日期：' + iso(todayLocal()), '> 本摘要為商業開發輔助，不是環保合規判定、工程設計或法律意見；分數代表開發優先順序，不是購買機率。', '');
    L.push('## 廠區概況', '- 地區：' + (fac.county || '位置未確認') + ' ' + (fac.district || ''), '- 產業：' + (fac.industry || '未提供'), '- 管制事業編號：' + (fac.emsNo || '無') + '｜統一編號：' + (fac.ban || '無'), '');
    L.push('## 優先級 ' + lead.score + ' 分（' + TIER_LABEL[lead.tier] + '）｜證據信心：' + lead.confidence, '- 產品方向：' + lead.product);
    lead.breakdown.forEach(b => L.push('- ' + b.label + '：' + b.got + ' / ' + b.max + '（' + b.reason + '）'));
    lead.caps.forEach(c => L.push('- 上限規則：' + c));
    if (all) {
      L.push('', '## 一站式總覽：各服務類別分數（各自獨立計分）');
      all.per.forEach(x => L.push('- ' + x.name + '：' + x.lead.score + ' 分（' + TIER_LABEL[x.lead.tier] + '）' + (x.lead.tier !== 'low' ? '｜' + ((x.lead.activeSignals[0] && x.lead.activeSignals[0].label) || x.lead.breakdown[0].reason) : '')));
      L.push('- 合計 ' + all.count + ' 個類別達 50 分以上；商機數代表可研究的方向，不是成交數或預算。');
    }
    L.push('', '## 訊號與證據');
    if (!lead.signals.length) L.push('- 無');
    lead.signals.forEach(s => {
      L.push('- ' + (s.active ? '' : '［不計分］') + s.label + (s.date ? '（' + s.date + '）' : ''));
      Object.entries(s.evidence || {}).forEach(([k, v]) => L.push('  - ' + k + '：' + v));
      L.push('  - 限制：' + s.limit);
    });
    if (lead.notes.length) { L.push('', '## 資料備註'); lead.notes.forEach(n => L.push('- ' + n)); }
    L.push('', '## 建議下一步'); lead.nextSteps.forEach(n => L.push('- ' + n));
    if (w && (w.status || w.note || w.remind)) { L.push('', '## 追蹤', '- 狀態：' + (w.status || '—'), '- 提醒日期：' + (w.remind || '—'), '- 備註：' + (w.note || '—')); }
    L.push('', '## 來源');
    (fac.sources || []).forEach(s => L.push('- ' + s.label + (s.url ? '：' + s.url : '') + (s.isDatasetLink ? '（資料集總連結，記錄識別：' + s.recordId + '）' : '')));
    return L.join('\n') + '\n';
  }

  return {
    parseDate, todayLocal, addDays, iso, fromIso, daysFrom, extractCounty, normAddr, normBan, num, COUNTIES,
    decodeBuffer, parseCSV, parseTable, FIELDS, suggestMapping, validateMapping, buildImportDataset, safeUrl,
    PRODUCTS, PERMIT_DIRECT, defaultProfile, keywordsFor, permitStatus, trendAnalysis, checkExclusion, facilityScale, evaluate,
    evaluateAll, filterBundle, sortBundle, bundleCSV,
    normalizeEia, normCompany, attachEia, eiaEvent, eiaType, modeText, compactOfficial, expandOfficial, COMPACT_FORMAT, COMPACT_VERSION,
    TIER_LABEL, SIGNAL_LABEL, DATE_STATUS_LABEL, dateStatus, filterRows, sortRows, countBy, csvCell, toCSV, leadsCSV, leadMarkdown
  };
});
