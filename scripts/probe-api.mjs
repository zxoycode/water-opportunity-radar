// 暫時的診斷腳本：量測環境部 API 的總筆數、速度與可用參數。不輸出金鑰。
const KEY = process.env.MOENV_API_KEY;
const API = 'https://data.moenv.gov.tw/api/v2/';
async function get(ds, params) {
  const u = new URL(API + ds);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, String(v));
  u.searchParams.set('api_key', KEY);
  const t = Date.now();
  try {
    const res = await fetch(u, { signal: AbortSignal.timeout(120000) });
    const text = await res.text();
    let n = null, first = null, last = null, keys = null, total = null;
    try {
      const j = JSON.parse(text);
      const recs = Array.isArray(j) ? j : (j.records || []);
      n = recs.length; first = recs[0]; last = recs[recs.length - 1];
      keys = Array.isArray(j) ? '(array)' : Object.keys(j).join(',');
      total = j.total ?? null;
    } catch { n = 'not-json'; }
    return { ms: Date.now() - t, status: res.status, bytes: text.length, n, keys, total, first, last, head: n === 'not-json' ? text.slice(0, 200) : undefined };
  } catch (e) { return { ms: Date.now() - t, error: e.message }; }
}
const pick = r => r && { ems_no: r.ems_no, emi_sdate: r.emi_sdate, emi_item: r.emi_item, per_type: r.per_type };
const show = (label, r) => console.log(label, JSON.stringify({ ...r, first: pick(r.first), last: pick(r.last) }));

for (const ds of ['ems_s_03', 'eia_p_12']) {
  console.log('=====', ds);
  const base = { format: 'json' };
  show('limit=1000 offset=0', await get(ds, { ...base, limit: 1000, offset: 0 }));
  show('limit=1000 offset=1000', await get(ds, { ...base, limit: 1000, offset: 1000 }));
  for (const L of [5000, 20000]) show('limit=' + L, await get(ds, { ...base, limit: L, offset: 0 }));
  // 二分搜尋最後一筆的 offset（limit=1）
  let lo = 0, hi = 1;
  while (hi < 50_000_000) { const r = await get(ds, { ...base, limit: 1, offset: hi }); if (r.n > 0) { lo = hi; hi *= 2; } else break; }
  while (hi - lo > 1) { const mid = Math.floor((lo + hi) / 2); const r = await get(ds, { ...base, limit: 1, offset: mid }); if (r.n > 0) lo = mid; else hi = mid; }
  console.log('估計總筆數 ≈', lo + 1);
  if (ds === 'ems_s_03') {
    show('sort=emi_sdate desc', await get(ds, { ...base, limit: 3, sort: 'emi_sdate desc' }));
    show('sort=emi_sdate asc', await get(ds, { ...base, limit: 3, sort: 'emi_sdate asc' }));
    show('filters=emi_item,EQ,pH值', await get(ds, { ...base, limit: 1000, filters: 'emi_item,EQ,pH值' }));
    show('filters=emi_sdate,GR,2025-01-01', await get(ds, { ...base, limit: 1000, filters: 'emi_sdate,GR,2025-01-01' }));
    show('fields=ems_no,emi_sdate', await get(ds, { ...base, limit: 1000, fields: 'ems_no,emi_sdate' }));
    show('format=csv limit=1000', await get(ds, { format: 'csv', limit: 1000, offset: 0 }));
  }
}
