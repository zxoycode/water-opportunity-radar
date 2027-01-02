// 暫時診斷：EMS_S_01（產業別）筆數、欄位格式、篩選是否有效。不輸出金鑰。
const KEY = process.env.MOENV_API_KEY;
const API = 'https://data.moenv.gov.tw/api/v2/ems_s_01';
async function get(params) {
  const u = new URL(API);
  for (const [k, v] of Object.entries({ format: 'json', limit: 1000, ...params })) u.searchParams.set(k, String(v));
  u.searchParams.set('api_key', KEY);
  const t = Date.now(); const res = await fetch(u, { signal: AbortSignal.timeout(120000) }); const text = await res.text();
  try { return { ms: Date.now() - t, recs: JSON.parse(text), bytes: text.length }; } catch { return { ms: Date.now() - t, recs: [], err: text.slice(0, 150) }; }
}
async function count(extra) {
  let lo = -1, hi = 1;
  while (hi < 50_000_000) { const r = await get({ ...extra, limit: 1, offset: hi }); if (r.recs.length) { lo = hi; hi *= 2; } else break; }
  if (lo < 0) return (await get({ ...extra, limit: 1 })).recs.length;
  while (hi - lo > 1) { const m = Math.floor((lo + hi) / 2); if ((await get({ ...extra, limit: 1, offset: m })).recs.length) lo = m; else hi = m; }
  return lo + 1;
}
const s = await get({ limit: 3 });
console.log('欄位', s.recs[0] ? Object.keys(s.recs[0]).join(',') : s.err);
console.log('樣本', JSON.stringify(s.recs.map(r => ({ emsno: r.emsno, iswater: r.iswater, industryid: r.industryid, industryname: r.industryname, waterreleasedate: r.waterreleasedate }))));
console.log('全部筆數 ≈', await count({}));
for (const f of ['iswater,EQ,1', 'iswater,EQ,Y']) {
  const r = await get({ filters: f, fields: 'emsno,industryid,industryname,iswater', sort: 'emsno asc' });
  const n = await count({ filters: f });
  const withInd = r.recs.filter(x => x.industryname).length;
  console.log('filter', f, '筆數 ≈', n, '| 首頁', r.recs.length, '列、有產業名稱', withInd, '| 每頁', r.ms, 'ms', r.bytes, 'bytes', r.err || '', '| 樣本', JSON.stringify(r.recs.slice(0, 2)));
}
// 抽查幾個已知水污染源管制編號（來自目前官方資料）
for (const e of ['O1713633', 'A3405533', 'O1706978']) {
  const r = await get({ filters: 'emsno,EQ,' + e, fields: 'emsno,industryid,industryname,iswater,waterreleasedate' });
  console.log('抽查', e, JSON.stringify(r.recs));
}
