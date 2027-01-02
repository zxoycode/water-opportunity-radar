// 暫時診斷：EMS_S_01 在 offset 81000 附近的排序長什麼樣子。不輸出金鑰。
const KEY = process.env.MOENV_API_KEY;
async function get(off) {
  const u = new URL('https://data.moenv.gov.tw/api/v2/ems_s_01');
  for (const [k, v] of Object.entries({ format: 'json', limit: 1000, offset: off, sort: 'emsno asc', filters: 'iswater,EQ,1', fields: 'emsno,industryname' })) u.searchParams.set(k, String(v));
  u.searchParams.set('api_key', KEY);
  return JSON.parse(await (await fetch(u)).text());
}
const prev = await get(80000), cur = await get(81000);
console.log('上一頁最後 5 個', JSON.stringify(prev.slice(-5).map(r => r.emsno)));
console.log('這一頁前 5 個', JSON.stringify(cur.slice(0, 5).map(r => r.emsno)));
const bad = [];
for (let j = 1; j < cur.length; j++) if (String(cur[j - 1].emsno) > String(cur[j].emsno)) bad.push([j, cur[j - 1].emsno, cur[j].emsno]);
console.log('頁內倒退', bad.length, JSON.stringify(bad.slice(0, 10)));
const odd = cur.map(r => r.emsno).filter(e => !/^[A-Z][0-9A-Z]{7}$/.test(e));
console.log('格式特殊的管制編號', odd.length, JSON.stringify(odd.slice(0, 15)));
const again = await get(81000);
console.log('同頁再抓一次是否相同', JSON.stringify(again.map(r => r.emsno)) === JSON.stringify(cur.map(r => r.emsno)));
