// 暫時診斷（第四輪）：一次一個請求 vs 同時 3 個，整批結果是否一致；每頁是否依序（偵測拿到錯頁）。不輸出金鑰。
const KEY = process.env.MOENV_API_KEY;
const API = 'https://data.moenv.gov.tw/api/v2/ems_s_03';
async function get(off) {
  const u = new URL(API);
  for (const [k, v] of Object.entries({ format: 'json', limit: 1000, offset: off, sort: 'ems_no asc', filters: 'emi_sdate,GR,2023-12-31', fields: 'ems_no,let,emi_sdate,emi_item,emi_value' })) u.searchParams.set(k, String(v));
  u.searchParams.set('api_key', KEY);
  for (let a = 1; a <= 6; a++) {
    try { const res = await fetch(u, { signal: AbortSignal.timeout(120000) }); const t = await res.text(); return { recs: JSON.parse(t), bad: a - 1 }; }
    catch (e) { await new Promise(r => setTimeout(r, 3000 * a)); }
  }
  throw new Error('page ' + off + ' failed');
}
async function pass(conc) {
  const t = Date.now(); const pages = []; let done = false, bad = 0;
  for (let s = 0; !done; s += 1000 * conc) {
    const res = await Promise.all(Array.from({ length: conc }, (_, i) => get(s + i * 1000)));
    for (const r of res) { pages.push(r.recs); bad += r.bad; if (r.recs.length < 1000) { done = true; break; } }
  }
  let nonMono = 0, unsortedPages = 0;
  for (let i = 0; i < pages.length; i++) {
    const p = pages[i];
    if (!p.every((r, j) => j === 0 || p[j - 1].ems_no <= r.ems_no)) unsortedPages++;
    if (i && p.length && pages[i - 1].length && pages[i - 1][pages[i - 1].length - 1].ems_no > p[0].ems_no) nonMono++;
  }
  const rows = pages.flat(); const fac = new Set(rows.map(r => r.ems_no));
  console.log(`並行${conc}：${pages.length} 頁、${rows.length} 列、${fac.size} 廠、解析失敗重試 ${bad} 次、頁內未排序 ${unsortedPages} 頁、跨頁倒退 ${nonMono} 處、${Math.round((Date.now() - t) / 1000)} 秒`);
  return { fac, pages };
}
const a = await pass(1), b = await pass(1), c = await pass(3);
const diff = (x, y) => [...x.fac].filter(e => !y.fac.has(e));
console.log('第1次有、第2次沒有', diff(a, b).length, diff(a, b).slice(0, 8).join(','));
console.log('第2次有、第1次沒有', diff(b, a).length, diff(b, a).slice(0, 8).join(','));
console.log('第1次有、並行3沒有', diff(a, c).length, diff(a, c).slice(0, 8).join(','));
console.log('並行3有、第1次沒有', diff(c, a).length, diff(c, a).slice(0, 8).join(','));
// 每頁的「最後一個 ems_no」兩次單線程是否一致
let pageDiff = 0; for (let i = 0; i < Math.min(a.pages.length, b.pages.length); i++) if ((a.pages[i].at(-1) || {}).ems_no !== (b.pages[i].at(-1) || {}).ems_no) pageDiff++;
console.log('兩次單線程頁尾 ems_no 不同的頁數', pageDiff);
