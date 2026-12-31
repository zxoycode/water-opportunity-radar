// 暫時的診斷腳本（第二輪）：量測日期篩選後的筆數與只取必要欄位的速度。不輸出金鑰。
const KEY = process.env.MOENV_API_KEY;
const API = 'https://data.moenv.gov.tw/api/v2/ems_s_03';
const FIELDS = 'ems_no,fac_name,address,ban,per_no,per_type,per_sdate,per_edate,per_item,per_water,per_recycle,let,let_watertype,emi_sdate,emi_edate,emi_water,emi_waterunit,emi_item,emi_value,emi_units,longitude,latitude';
async function get(params) {
  const u = new URL(API);
  for (const [k, v] of Object.entries({ format: 'json', ...params })) u.searchParams.set(k, String(v));
  u.searchParams.set('api_key', KEY);
  const t = Date.now();
  const res = await fetch(u, { signal: AbortSignal.timeout(120000) });
  const text = await res.text();
  let recs = []; try { recs = JSON.parse(text); } catch { return { ms: Date.now() - t, err: text.slice(0, 120) }; }
  return { ms: Date.now() - t, bytes: text.length, n: recs.length, recs };
}
async function count(extra) {
  let lo = -1, hi = 1;
  while (hi < 50_000_000) { const r = await get({ ...extra, limit: 1, offset: hi }); if (r.n > 0) { lo = hi; hi *= 2; } else break; }
  if (lo < 0) { const r = await get({ ...extra, limit: 1, offset: 0 }); return r.n > 0 ? 1 : 0; }
  while (hi - lo > 1) { const mid = Math.floor((lo + hi) / 2); const r = await get({ ...extra, limit: 1, offset: mid }); if (r.n > 0) lo = mid; else hi = mid; }
  return lo + 1;
}
for (const f of ['emi_sdate,GR,2022-12-31', 'emi_sdate,GT,2022-12-31', 'emi_sdate,GR,2024-12-31', 'emi_sdate,LE,2022-12-31']) {
  const r = await get({ limit: 1000, filters: f, fields: 'emi_sdate' });
  const dates = r.recs ? r.recs.map(x => x.emi_sdate).sort() : [];
  console.log('filter', f, '→ 筆數 ≈', await count({ filters: f }), '| 樣本日期範圍', dates[0], '~', dates[dates.length - 1], r.err || '');
}
for (const p of [{ fields: FIELDS }, { fields: FIELDS, filters: 'emi_sdate,GR,2022-12-31' }]) {
  const ms = []; let bytes = 0;
  for (const off of [0, 1000, 2000, 50000, 300000]) { const r = await get({ ...p, limit: 1000, offset: off }); ms.push(r.ms); bytes = r.bytes; }
  console.log('速度', JSON.stringify(p).slice(0, 60), '每頁毫秒', ms.join(','), '| 每頁大小', bytes);
}
