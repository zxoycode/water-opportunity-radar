/* 依鍵值（ems_no）排序的分頁抓取。
 *
 * 環境部 API 不排序時，每次回傳的順序都不同，用 offset 分頁會漏列又重複；
 * 依 ems_no 排序後，每頁的「集合」固定，但同一個 ems_no 內的順序仍可能每次不同。
 * 所以：分頁邊界若切在同一個廠區中間（上一頁最後一列與下一頁第一列同一個 ems_no），
 * 就丟掉那個廠區已抓到的列，改用 refetchKey 單獨整批重抓，確保不漏不重。
 * 預設一次一個請求：同時多個請求時官方伺服器偶爾回錯頁。
 */
// 官方伺服器排序不分大小寫（資料裡有少數小寫的管制編號，例如 i2601031），比較時一律轉大寫
const norm = v => String(v == null ? '' : v).toUpperCase();
function pageInOrder(recs, prevPage, keyOf) {
  for (let j = 1; j < recs.length; j++) if (norm(keyOf(recs[j - 1])) > norm(keyOf(recs[j]))) return false;
  if (prevPage && prevPage.length && recs.length && norm(keyOf(prevPage[prevPage.length - 1])) > norm(keyOf(recs[0]))) return false;
  return true;
}

export async function fetchSortedPages({ getPage, refetchKey, keyOf, pageSize = 1000, concurrency = 1, maxRows = 1500000, log = () => {} }) {
  const pages = [];
  let done = false;
  for (let start = 0; !done && start < maxRows; start += pageSize * concurrency) {
    const offsets = [];
    for (let i = 0; i < concurrency && start + i * pageSize < maxRows; i++) offsets.push(start + i * pageSize);
    const results = await Promise.all(offsets.map(o => getPage(o)));
    for (let i = 0; i < results.length; i++) {
      // 防呆：頁內必須依鍵值遞增，且不能比上一頁最後一列還小；不符合代表伺服器回了錯頁，重抓最多 3 次
      let recs = results[i];
      for (let attempt = 1; !pageInOrder(recs, pages[pages.length - 1], keyOf); attempt++) {
        if (attempt > 3) throw new Error('offset ' + offsets[i] + ' 連續回傳順序錯誤的資料，停止（不覆蓋既有檔案）');
        log('offset', offsets[i], '順序不對（疑似錯頁），重抓第', attempt, '次');
        recs = await getPage(offsets[i]);
      }
      pages.push(recs);
      if (recs.length < pageSize) { done = true; break; }
    }
    if (pages.length % 60 < concurrency) log('已抓', pages.length, '頁，約', pages.length * pageSize, '列');
  }
  if (!done) throw new Error('超過上限 ' + maxRows + ' 列仍未抓完，停止（不覆蓋既有檔案）');

  // 邊界廠區：以大寫比對，但重抓時用原本的寫法查詢（伺服器的「等於」篩選可能分大小寫）
  const boundary = new Map();
  for (let i = 0; i + 1 < pages.length; i++) {
    const a = pages[i], b = pages[i + 1];
    if (a.length && b.length && norm(keyOf(a[a.length - 1])) === norm(keyOf(b[0]))) {
      const k = norm(keyOf(b[0]));
      const originals = boundary.get(k) || new Set();
      [...a, ...b].forEach(r => { if (norm(keyOf(r)) === k) originals.add(String(keyOf(r))); });
      boundary.set(k, originals);
    }
  }
  const rows = pages.flat().filter(r => !boundary.has(norm(keyOf(r))));
  const keys = [...boundary.values()].flatMap(set => [...set]);
  for (let i = 0; i < keys.length; i += concurrency) {
    const chunk = await Promise.all(keys.slice(i, i + concurrency).map(k => refetchKey(k)));
    chunk.forEach(list => rows.push(...list));
  }
  return { rows, pages: pages.length, boundaryKeys: keys.length };
}
