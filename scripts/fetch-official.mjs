#!/usr/bin/env node
/* 抓取環境部公開資料 → 產生 data/official.js（網頁直接載入）與 data/official-meta.json。
 *
 * 資料集：
 *   EMS_S_03 水污染源許可及申報資料（官方標示約每 3 個月更新）
 *   EIA_P_12 環評主管機關受理審查之環境影響評估報告書（不定期更新）
 *   EMS_S_01 環境保護許可管理系統對象基本資料（只用來補「行業別」，每日更新）
 *
 * 用法：
 *   MOENV_API_KEY=你的金鑰 node scripts/fetch-official.mjs
 *   OFFLINE_FIXTURES=tests/fixtures node scripts/fetch-official.mjs   # 不連網，用測試檔驗證流程
 *
 * official.js 存的是精簡格式（core.js compactOfficial；網頁用 expandOfficial 還原），寫檔前檢查實際位元組大小，
 * 超過 MAX_OFFICIAL_BYTES（預設 45 MB）就報錯停止，避免推送時撞到 GitHub 單檔 100 MB 上限。
 * 只有資料內容變了才重寫檔案；超過 30 天沒變時只更新「上次檢查時間」，讓排程保持活躍。
 * 金鑰只從環境變數讀取，不寫進任何檔案或紀錄。
 */
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchSortedPages } from './paging.mjs';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const C = require(path.join(ROOT, 'core.js'));

const API = 'https://data.moenv.gov.tw/api/v2/';
const PAGE = 1000;           // API 每次最多回 1000 列（更大的 limit 會被忽略）
const MAX_ROWS = 1500000;
const YEARS = 3;             // 申報資料只抓最近 3 年（全部約 200 萬列，抓不完也用不到）
// 只取網站會用到的欄位，傳輸量約少一半以上
const EMS_FIELDS = 'ems_no,fac_name,address,ban,per_no,per_type,per_sdate,per_edate,per_item,per_water,per_recycle,let,let_watertype,emi_sdate,emi_edate,emi_water,emi_waterunit,emi_item,emi_value,emi_units,longitude,latitude';
const OUT_DIR = path.join(process.env.OUT_DIR || path.join(ROOT, 'data'));
const KEY = (process.env.MOENV_API_KEY || '').trim();
const FIX = process.env.OFFLINE_FIXTURES ? path.resolve(process.env.OFFLINE_FIXTURES) : '';
const NOW = process.env.FAKE_NOW ? new Date(process.env.FAKE_NOW) : new Date();
const log = (...a) => console.log('[fetch-official]', ...a);
// GitHub 單檔上限 100 MB（超過 50 MB 會警告）；official.js 超過這個大小就停止，不寫出任何檔案
const MAX_BYTES = Number(process.env.MAX_OFFICIAL_BYTES) || 45 * 1024 * 1024;
const fmtBytes = n => n >= 1024 * 1024 ? (n / 1024 / 1024).toFixed(2) + ' MB' : (n / 1024).toFixed(1) + ' KB';

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function getPage(dataset, offset, extra = {}) {
  const u = new URL(API + dataset);
  u.searchParams.set('format', 'json');
  u.searchParams.set('offset', String(offset));
  u.searchParams.set('limit', String(PAGE));
  for (const [k, v] of Object.entries(extra)) u.searchParams.set(k, String(v));
  u.searchParams.set('api_key', KEY);
  for (let attempt = 1; attempt <= 5; attempt++) {
    try {
      const res = await fetch(u, { signal: AbortSignal.timeout(120000), headers: { accept: 'application/json' } });
      const text = await res.text();
      if (/api_key\s*不存在|api_key.*(錯誤|無效)/.test(text)) throw Object.assign(new Error('API 金鑰無效或不存在，請確認 MOENV_API_KEY'), { fatal: true });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const j = JSON.parse(text);
      const recs = Array.isArray(j) ? j : (j.records || (j.result && j.result.records) || []);
      return { records: recs, total: Number(j.total) || null };
    } catch (e) {
      if (e.fatal || attempt === 5) throw e;
      log(dataset, 'offset', offset, '失敗（' + e.message + '），' + attempt * 5 + ' 秒後重試');
      await sleep(attempt * 5000);
    }
  }
}
async function fetchAll(dataset) {
  if (FIX) {
    const j = JSON.parse(await readFile(path.join(FIX, dataset + '.json'), 'utf8'));
    return Array.isArray(j) ? j : j.records;
  }
  const all = [];
  for (let offset = 0; offset < MAX_ROWS; offset += PAGE) {
    const { records, total } = await getPage(dataset, offset);
    all.push(...records);
    if (offset === 0) log(dataset, '總筆數', total == null ? '（未提供）' : total);
    if (records.length < PAGE || (total && all.length >= total)) break;
    await sleep(300);
  }
  return all;
}

/** 許可＋申報：依 ems_no 排序、只取最近 YEARS 年、只取必要欄位、同時 3 個請求；分頁邊界的廠區整批重抓。 */
async function fetchEms() {
  if (FIX) return fetchAll('ems_s_03');
  const cutoff = C.iso(new Date(NOW.getFullYear() - YEARS, NOW.getMonth(), NOW.getDate()));
  const base = { fields: EMS_FIELDS };
  log('只抓申報起始日晚於', cutoff, '的資料');
  const recent = r => { const d = C.parseDate(r.emi_sdate).iso; return d && d > cutoff; };
  const { rows, pages, boundaryKeys } = await fetchSortedPages({
    // 一次只送一個請求：實測同時送 3 個時，官方伺服器偶爾回錯頁（少了約 30 個廠區），一次一個則兩次結果完全相同
    concurrency: 1,
    keyOf: r => r.ems_no,
    getPage: async offset => (await getPage('ems_s_03', offset, { ...base, sort: 'ems_no asc', filters: 'emi_sdate,GR,' + cutoff })).records,
    refetchKey: async ems => {
      const out = [];
      for (let offset = 0; offset < 100000; offset += PAGE) {
        const { records } = await getPage('ems_s_03', offset, { ...base, filters: 'ems_no,EQ,' + ems });
        out.push(...records.filter(recent));
        if (records.length < PAGE) break;
      }
      return out;
    },
    log: (...a) => log('EMS_S_03', ...a)
  });
  log('EMS_S_03 共', pages, '頁；分頁邊界重抓', boundaryKeys, '個廠區');
  return rows;
}
/** 產業別：EMS_S_01（環境保護許可管理系統對象基本資料）用同一個管制編號對應。
 *  只取水污列管（iswater=1，約 14.5 萬列）與三個欄位；管制編號不重複，依它排序分頁即穩定。
 *  回傳 Map：管制編號 → 行業別名稱（官方沒填的就不放，不猜）。 */
async function fetchIndustry() {
  let rows;
  if (FIX) {
    try { rows = JSON.parse(await readFile(path.join(FIX, 'ems_s_01.json'), 'utf8')); } catch { rows = []; }
  } else {
    const base = { fields: 'emsno,industryid,industryname' };
    ({ rows } = await fetchSortedPages({
      concurrency: 1,
      keyOf: r => r.emsno,
      getPage: async offset => (await getPage('ems_s_01', offset, { ...base, sort: 'emsno asc', filters: 'iswater,EQ,1' })).records,
      refetchKey: async k => (await getPage('ems_s_01', 0, { ...base, filters: 'emsno,EQ,' + k })).records,
      log: (...a) => log('EMS_S_01', ...a)
    }));
  }
  const map = new Map();
  for (const r of rows) {
    const k = String(r.emsno || '').trim().toUpperCase(), name = String(r.industryname || '').trim();
    // 官方偶爾把空值寫成文字 NULL，當作沒填
    if (k && name && !/^(null|none|n\/a|-+)$/i.test(name)) map.set(k, name);
  }
  return map;
}

/** 讓檔案小一點：每條申報序列只留最近 8 期、原始列只留 1 列（其餘欄位已整理在廠區、許可、單元、申報裡）。 */
function trimDataset(ds) {
  ds.facilities.forEach(f => {
    const groups = {};
    f.discharges.forEach(d => { (groups[d.kind + '|' + d.outlet + '|' + d.item] = groups[d.kind + '|' + d.outlet + '|' + d.item] || []).push(d); });
    f.discharges = Object.values(groups).flatMap(list => list.sort((a, b) => String(a.start || a.startRaw).localeCompare(String(b.start || b.startRaw))).slice(-8));
    f.rawRows = f.rawRows.slice(0, 1);
  });
  return ds;
}
function latestImportDate(records) {
  let best = null;
  for (const r of records.slice(0, 200000)) {
    const k = Object.keys(r).find(x => /import_?date|update_?date|updatetime/i.test(x));
    if (!k) return null;
    const d = C.parseDate(String(r[k]).slice(0, 10)).iso;
    if (d && (!best || d > best)) best = d;
  }
  return best;
}
/** 與順序無關的雜湊：API 回傳順序每次不同，先把每列轉成字串排序再逐列雜湊（避免一次組出超大字串）。 */
function hashRows(...lists) {
  const h = createHash('sha256');
  for (const list of lists) {
    const sigs = list.map(r => JSON.stringify(Object.keys(r).sort().map(k => [k, r[k]]))).sort();
    for (const s of sigs) h.update(s).update('\n');
    h.update('\u0000');
  }
  return h.digest('hex');
}

async function main() {
  if (!KEY && !FIX) {
    console.error('缺少 MOENV_API_KEY。請到 https://data.moenv.gov.tw 註冊會員取得 API 金鑰，並設定為環境變數（GitHub 上設定為 Actions secret）。');
    process.exit(2);
  }
  await mkdir(OUT_DIR, { recursive: true });
  const metaPath = path.join(OUT_DIR, 'official-meta.json');
  let prev = null;
  try { prev = JSON.parse(await readFile(metaPath, 'utf8')); } catch { /* 第一次執行 */ }

  log('抓取 EMS_S_03 …');
  const t0 = Date.now();
  const ems = await fetchEms();
  log('EMS_S_03 花費', Math.round((Date.now() - t0) / 1000), '秒');
  log('EMS_S_03', ems.length, '列');
  let eiaRaw = [];
  try { log('抓取 EIA_P_12 …'); eiaRaw = await fetchAll('eia_p_12'); log('EIA_P_12', eiaRaw.length, '列'); }
  catch (e) { if (e.fatal) throw e; log('環評資料抓取失敗，這次只更新許可資料：', e.message); }
  if (!ems.length) throw new Error('EMS_S_03 沒有任何資料，停止（不覆蓋既有檔案）');

  // 補產業別：抓不到時不影響其他資料，只是產業顯示「未提供」
  let industryMatched = 0;
  try {
    log('抓取 EMS_S_01（產業別）…');
    const ind = await fetchIndustry();
    const facs = new Set(), hit = new Set();
    for (const r of ems) {
      const k = String(r.ems_no || '').trim().toUpperCase();
      facs.add(k);
      const name = ind.get(k);
      if (name) { r.ind_name = name; hit.add(k); } else if (r.ind_name == null) r.ind_name = '';
    }
    industryMatched = hit.size;
    log('EMS_S_01 有產業別', ind.size, '筆；對應到', hit.size, '/', facs.size, '個廠區');
  } catch (e) { if (e.fatal) throw e; log('產業別抓取失敗，這次不補產業別：', e.message); }

  const hash = hashRows(ems, eiaRaw);
  const today = C.iso(new Date(NOW.getFullYear(), NOW.getMonth(), NOW.getDate()));
  // 檔案格式版本不同時即使資料沒變也要重寫（例如舊的完整格式 → 精簡格式）
  if (prev && prev.hash === hash && prev.format === C.COMPACT_VERSION) {
    const last = prev.lastCheckedAt ? new Date(prev.lastCheckedAt) : new Date(0);
    if (NOW - last > 30 * 864e5) {
      prev.lastCheckedAt = NOW.toISOString();
      await writeFile(metaPath, JSON.stringify(prev, null, 2) + '\n');
      log('資料沒有變更；已更新上次檢查時間（每 30 天一次）');
    } else log('資料沒有變更，不寫入檔案');
    return;
  }

  const headers = Object.keys(ems[0]);
  const map = C.suggestMapping(headers);
  const v = C.validateMapping(map);
  if (!v.ok) throw new Error('官方欄位與預期不符：' + v.errors.join(' ') + '｜實際欄位：' + headers.join(', '));
  const dataDate = latestImportDate(ems) || today;
  const ds = C.buildImportDataset(ems, map, {
    sourceName: '環境部 水污染源許可及申報資料（EMS_S_03）',
    sourceUrl: 'https://data.moenv.gov.tw/dataset/detail/EMS_S_03',
    dataDate, fileName: 'API ems_s_03', waterUnit: ''
  }, NOW.getTime());
  ds.id = 'official-' + hash.slice(0, 12);
  ds.facilities.forEach((f, i) => { f.id = ds.id + ':' + i; f.sources[0].dataDate = dataDate; });
  ds.kind = 'official';
  ds.label = '環境部公開資料';
  ds.fetchedAt = NOW.toISOString();
  ds.importedAt = NOW.toISOString();

  const items = C.normalizeEia(eiaRaw);
  C.attachEia(ds, items);
  const cutoff = C.iso(new Date(NOW.getFullYear() - 6, NOW.getMonth(), NOW.getDate()));
  ds.eia.items = items.filter(it => it.matchState !== 'none' || (it.industrial && (!it.date || it.date >= cutoff)))
    .sort((a, b) => String(b.date || '').localeCompare(String(a.date || ''))).slice(0, 4000);
  ds.eia.totalRaw = eiaRaw.length;
  ds.eia.source = { label: '環境部 環評主管機關受理審查之環境影響評估報告書（EIA_P_12）', url: 'https://data.moenv.gov.tw/dataset/detail/eia_p_12' };
  trimDataset(ds);

  const meta = {
    fetchedAt: NOW.toISOString(), lastCheckedAt: NOW.toISOString(), hash, format: C.COMPACT_VERSION, dataDate,
    emsRows: ems.length, facilities: ds.facilities.length, eiaRows: eiaRaw.length, eiaKept: ds.eia.items.length,
    eiaMatched: ds.eia.matched, industryMatched, fields: headers
  };
  const js = '/* 自動產生，請勿手動編輯。來源：環境部公開資料（政府資料開放授權條款第 1 版）。抓取時間 ' + meta.fetchedAt + ' */\nwindow.WROfficial = ' + JSON.stringify(C.compactOfficial(ds)) + ';\n';
  const bytes = Buffer.byteLength(js, 'utf8');
  log('official.js 大小', fmtBytes(bytes), '（' + bytes + ' bytes，上限 ' + fmtBytes(MAX_BYTES) + '）');
  if (bytes > MAX_BYTES) {
    throw new Error('official.js 有 ' + fmtBytes(bytes) + '（' + bytes + ' bytes），超過 ' + fmtBytes(MAX_BYTES) + ' 安全上限；' +
      'GitHub 單檔上限 100 MB，推送會被拒絕（GH001）。已停止，沒有寫出 official.js 與 official-meta.json。');
  }
  await writeFile(path.join(OUT_DIR, 'official.js'), js);
  await writeFile(metaPath, JSON.stringify(meta, null, 2) + '\n');
  log('完成：', ds.facilities.length, '個廠區，環評', ds.eia.items.length, '件（對應到廠區', ds.eia.matched, '件），檔案', fmtBytes(bytes));
}
main().catch(e => { console.error('[fetch-official] 失敗：', e.message); process.exit(1); });
