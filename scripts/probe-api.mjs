// 暫時的診斷腳本（第三輪）：排序能否讓分頁穩定。不輸出金鑰。
const KEY = process.env.MOENV_API_KEY;
const API = 'https://data.moenv.gov.tw/api/v2/ems_s_03';
const F = 'emi_sdate,GR,2023-12-31';
async function get(params) {
  const u = new URL(API);
  for (const [k, v] of Object.entries({ format: 'json', filters: F, fields: 'ems_no,let,emi_sdate,emi_item,per_no,emi_value', ...params })) u.searchParams.set(k, String(v));
  u.searchParams.set('api_key', KEY);
  const t = Date.now();
  const res = await fetch(u, { signal: AbortSignal.timeout(120000) });
  const text = await res.text();
  try { return { ms: Date.now() - t, recs: JSON.parse(text) }; } catch { return { ms: Date.now() - t, err: text.slice(0, 150), recs: [] }; }
}
const sig = r => [r.ems_no, r.let, r.emi_sdate, r.emi_item, r.per_no, r.emi_value].join('|');
async function stability(label, params, off) {
  const a = await get({ ...params, limit: 1000, offset: off }), b = await get({ ...params, limit: 1000, offset: off });
  const sa = a.recs.map(sig), sb = b.recs.map(sig);
  const same = sa.filter((s, i) => s === sb[i]).length;
  const setB = new Set(sb); const overlap = sa.filter(s => setB.has(s)).length;
  const sorted = a.recs.every((r, i) => i === 0 || String(a.recs[i - 1].ems_no) <= String(r.ems_no));
  const uniq = new Set(sa).size;
  console.log(label, 'offset', off, '| 筆數', sa.length, '| 同位置相同', same, '| 集合重疊', overlap, '| 頁內不重複', uniq, '| 依ems_no排序', sorted, '| 毫秒', a.ms, b.ms, a.err || '', '| 首列', sa[0]);
}
const variants = [
  ['無排序', {}],
  ['sort=ems_no asc', { sort: 'ems_no asc' }],
  ['複合排序', { sort: 'ems_no asc,let asc,emi_sdate asc,emi_item asc' }],
  ['複合排序(空白分隔)', { sort: 'ems_no asc, let asc, emi_sdate asc, emi_item asc' }],
];
for (const [label, p] of variants) for (const off of [0, 200000]) await stability(label, p, off);
// 相鄰兩頁是否有重疊（分頁邊界重複）
for (const [label, p] of variants.slice(1)) {
  const a = await get({ ...p, limit: 1000, offset: 100000 }), b = await get({ ...p, limit: 1000, offset: 101000 });
  const sa = new Set(a.recs.map(sig)); console.log(label, '相鄰頁重疊筆數', b.recs.map(sig).filter(s => sa.has(s)).length);
}
