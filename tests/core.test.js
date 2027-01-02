// 執行：node --test tests/core.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const C = require('../core.js');
const D = require('../demo.js');
const { SAMPLE_CSV } = require('../sample.js');

const BASE = new Date(2026, 11, 25);
const demo = D.build(BASE);
const evalAll = (profile, ds = demo) => ds.facilities.map(fac => ({ fac, lead: C.evaluate(fac, profile, { base: BASE }) }));
const byName = (rows, n) => rows.find(r => r.fac.name.includes(n));
const prof = (patch) => Object.assign(C.defaultProfile(), patch || {});

test('日期：西元、民國、8/7 碼與無法解析時保留原值', () => {
  assert.equal(C.parseDate('2026-03-01').iso, '2026-03-01');
  assert.equal(C.parseDate('2026/3/1').iso, '2026-03-01');
  assert.equal(C.parseDate('20260301').iso, '2026-03-01');
  assert.equal(C.parseDate('115/03/01').iso, '2026-03-01');
  assert.equal(C.parseDate('1150301').iso, '2026-03-01');
  assert.equal(C.parseDate('民國115年3月1日').iso, '2026-03-01');
  assert.equal(C.parseDate('2026-03-01 00:00:00').iso, '2026-03-01');
  const bad = C.parseDate('2026/13/45');
  assert.equal(bad.iso, null); assert.equal(bad.raw, '2026/13/45');
  assert.equal(C.parseDate('99/01/01').iso, null, '兩碼年份有歧義，不猜測');
  assert.equal(C.parseDate('').iso, null);
});

test('CSV：BOM、引號內逗號與換行、跳脫雙引號、CRLF', () => {
  const rows = C.parseCSV('\uFEFFa,b,c\r\n1,"x, y","he said ""hi"""\r\n2,"line1\nline2",\r\n');
  assert.deepEqual(rows[0], ['a', 'b', 'c']);
  assert.deepEqual(rows[1], ['1', 'x, y', 'he said "hi"']);
  assert.deepEqual(rows[2], ['2', 'line1\nline2', '']);
});

test('JSON：支援物件陣列與 {records:[...]}', () => {
  const a = C.parseTable('[{"EMS_NO":"X1","FAC_NAME":"甲"}]', 'a.json');
  assert.equal(a.records.length, 1);
  const b = C.parseTable('{"records":[{"ems_no":"X1","fac_name":"甲"},{"ems_no":"X2","fac_name":"乙"}]}', 'b.json');
  assert.equal(b.records.length, 2);
  assert.throws(() => C.parseTable('{"foo":1}', 'c.json'), /找不到資料陣列/);
});

test('欄位映射：大小寫差異與中文別名，並檢查必要欄位', () => {
  const m = C.suggestMapping(['ems_no', '事業名稱', 'Address', 'per_edate']);
  assert.equal(m.EMS_NO, 'ems_no'); assert.equal(m.FAC_NAME, '事業名稱'); assert.equal(m.ADDRESS, 'Address'); assert.equal(m.PER_EDATE, 'per_edate');
  assert.equal(C.validateMapping({ EMS_NO: 'x' }).ok, false);
  assert.equal(C.validateMapping(m).ok, true);
});

test('Big5 編碼可解碼', () => {
  // 「事業名稱」的 Big5 位元組
  const big5 = Buffer.from([0xa8, 0xc6, 0xb7, 0x7e, 0xa6, 0x57, 0xba, 0xd9]);
  assert.equal(C.decodeBuffer(big5).text, '事業名稱');
  assert.equal(C.decodeBuffer(Buffer.from('\uFEFF事業名稱', 'utf8')).encoding, 'UTF-8');
});

test('匯入格式樣本：去重、無效列、衝突、未解析日期、缺單位、座標與候選關聯都被辨識', () => {
  const t = C.parseTable(SAMPLE_CSV, 'sample.csv');
  const ds = C.buildImportDataset(t.records, C.suggestMapping(t.headers), { sourceName: 't', sourceUrl: 'javascript:alert(1)', dataDate: '2026-12-01' }, 1);
  const q = ds.quality;
  assert.equal(q.totalRows, 10); assert.equal(q.duplicateRows, 1); assert.equal(q.invalidRows, 1);
  assert.equal(q.facilities, 4, '多列對應同一廠區時只算一家');
  assert.equal(q.permitConflicts, 1); assert.equal(q.unparsedDates, 1); assert.equal(q.missingUnits, 2);
  assert.equal(q.badCoords, 1); assert.equal(q.candidateKeys, 1);
  assert.equal(ds.sourceUrl, '', '非 https 網址不可成為連結');
  const a = ds.facilities.find(f => f.emsNo === 'SAMPLE-0001');
  assert.equal(a.units.length, 3); assert.ok(a.units.some(u => u.name === '混凝沉澱, 二段'));
  assert.equal(a.county, '桃園市');
  assert.equal(a.units[0].waterUnit, '', '未確認單位時不填單位');
  assert.equal(ds.facilities.every(f => !f.isDemo), true);
});

test('統編以字串保存並保留前導零', () => {
  const recs = [{ EMS_NO: 'Z1', FAC_NAME: '甲', ADDRESS: '臺中市西屯區', BAN: '00123456' }];
  const ds = C.buildImportDataset(recs, { EMS_NO: 'EMS_NO', FAC_NAME: 'FAC_NAME', ADDRESS: 'ADDRESS', BAN: 'BAN' }, {}, 1);
  assert.equal(ds.facilities[0].ban, '00123456');
});

test('示範資料：至少 20 個、全部 DEMO 前綴、不含網址、與匯入不同資料集 ID', () => {
  assert.ok(demo.facilities.length >= 20);
  assert.equal(demo.id, 'demo-v1'); assert.equal(demo.kind, 'demo');
  demo.facilities.forEach(f => {
    assert.ok(f.name.startsWith('示範'));
    assert.ok(!f.emsNo || f.emsNo.startsWith('DEMO-'));
    assert.ok(f.ban.startsWith('DEMO-'));
    assert.equal(f.isDemo, true);
    f.sources.forEach(s => assert.equal(s.url, ''));
    f.events.forEach(e => assert.equal(e.source.url, ''));
  });
  assert.equal(demo.quality.duplicateRows, 1, '示範中的重複列被去除');
  const j = demo.facilities.filter(f => f.ban === 'DEMO-B010');
  assert.equal(j.length, 2, '同企業兩個廠區保持分開');
});

test('許可規則：到期、已展延、已過期待確認、日期缺失', () => {
  const rows = evalAll(prof({ productId: 'consulting' }));
  const s = byName(rows, '肉品 S').lead; assert.equal(s.permit.state, 'expiring'); assert.ok(s.activeSignals.some(x => x.type === 'permit'));
  const e = byName(rows, '化工 E').lead; assert.equal(e.permit.state, 'renewed'); assert.ok(!e.signals.some(x => x.type === 'permit'));
  const d = byName(rows, '染整 D').lead; assert.equal(d.permit.state, 'expired');
  assert.ok(d.breakdown.find(b => b.key === 'time').got === 0, '過期不加分');
  const f = byName(rows, '造紙 F').lead; assert.equal(f.permit.state, 'unknown');
});

test('同一許可期限訊號不會讓所有產品都高分', () => {
  const s1 = byName(evalAll(prof({ productId: 'consulting' })), '肉品 S').lead;
  const s2 = byName(evalAll(prof({ productId: 'media' })), '肉品 S').lead;
  assert.ok(s1.score >= 75);
  assert.ok(s2.score <= 49, '濾材類別沒有匹配證據，上限 49');
  assert.equal(s2.matchLevel, 'none');
});

test('計畫事件：已完成／已停止不計分；審查中仍保留限制說明', () => {
  const rows = evalAll(prof());
  const g = byName(rows, '電鍍 G').lead;
  assert.ok(g.signals.some(x => x.type === 'project' && !x.active));
  assert.notEqual(g.matchLevel, 'explicit');
  const a = byName(rows, '金屬加工 A').lead;
  assert.equal(a.matchLevel, 'explicit'); assert.equal(a.tier, 'priority');
  assert.ok(a.signals.find(x => x.type === 'project').limit.includes('不代表已核准'));
});

test('趨勢：同單位 3 期以上才計算；不同單位、缺單位不生成趨勢', () => {
  const rows = evalAll(prof({ productId: 'om' }));
  const b = byName(rows, '食品加工 B').lead; assert.ok(b.activeSignals.some(x => x.type === 'trend'));
  const l = byName(rows, '飲料 L').lead; assert.ok(!l.signals.some(x => x.type === 'trend')); assert.ok(l.notes.some(n => n.includes('單位不一致')));
  const m = byName(rows, '光電 M').lead; assert.ok(!m.signals.some(x => x.type === 'trend')); assert.ok(m.notes.some(n => n.includes('缺少單位')));
  const r = byName(rows, '陶瓷 R').lead; assert.ok(!r.signals.some(x => x.type === 'trend'), '持平不算上升');
});

test('分數 0–100、分項加總一致；資料過舊上限 59 且信心低', () => {
  for (const p of C.PRODUCTS) {
    evalAll(prof({ productId: p.id })).forEach(({ lead }) => {
      assert.ok(lead.score >= 0 && lead.score <= 100);
      assert.equal(lead.rawScore, lead.breakdown.reduce((s, b) => s + b.got, 0));
      lead.breakdown.forEach(b => assert.ok(b.got <= b.max));
      if (lead.matchLevel === 'none' || lead.matchLevel === 'industry') assert.ok(lead.score <= 49);
    });
  }
  const k = byName(evalAll(prof({ productId: 'consulting' })), '畜牧 K').lead;
  assert.equal(k.confidence, '低'); assert.ok(k.score <= 59); assert.ok(k.caps.length);
});

test('產品設定：地區、產業、排除關鍵字與最小規模造成排除並說明原因', () => {
  const rows = evalAll(prof({ regions: ['桃園市'], excludes: ['紡織'], minScale: { value: 400, unit: 'CMD' } }));
  const inc = rows.filter(r => !r.lead.excluded.length).map(r => r.fac.name);
  assert.deepEqual(inc.sort(), ['示範印刷電路板 C 廠']);
  assert.ok(byName(rows, '金屬加工 A').lead.excluded.some(x => x.includes('規模低於')));
  assert.ok(byName(rows, '紡織 I').lead.excluded.some(x => x.includes('排除關鍵字')));
  assert.ok(byName(rows, '食品加工 B').lead.excluded.includes('不在服務地區'));
  // 單位不同時不套用規模條件
  const rows2 = evalAll(prof({ minScale: { value: 99999, unit: 'CMH' } }));
  assert.equal(rows2.filter(r => r.lead.excluded.length).length, 0);
});

test('篩選、排序與聚合一致', () => {
  const rows = evalAll(prof());
  const none = () => null;
  const pri = C.filterRows(rows, { tier: 'priority' }, none);
  assert.ok(pri.length >= 2 && pri.every(r => r.lead.score >= 75));
  const ty = C.filterRows(rows, { tier: 'priority', county: '桃園市' }, none);
  assert.ok(ty.length >= 1 && ty.every(r => r.fac.county === '桃園市'));
  assert.equal(C.filterRows(rows, { q: 'DEMO-E0001' }, none).length, 1);
  assert.equal(C.filterRows(rows, { q: '不存在的字' }, none).length, 0);
  const sorted = C.sortRows(rows, 'score', 'desc');
  for (let i = 1; i < sorted.length; i++) assert.ok(sorted[i - 1].lead.score >= sorted[i].lead.score);
  const starredId = rows[3].fac.key;
  const st = C.filterRows(rows, { watch: 'starred' }, f => f.key === starredId ? { starred: true } : null);
  assert.equal(st.length, 1);
  const counts = C.countBy(rows, r => r.fac.county);
  assert.equal(counts.reduce((s, x) => s + x[1], 0), rows.length);
});

test('CSV 匯出：UTF-8 BOM、標示資料模式、防公式注入', () => {
  assert.equal(C.csvCell('=1+1'), "'=1+1");
  assert.equal(C.csvCell('@SUM(A1)'), "'@SUM(A1)");
  assert.equal(C.csvCell('-12.5'), '-12.5');
  assert.equal(C.csvCell('a,b'), '"a,b"');
  const csv = C.leadsCSV(evalAll(prof()).slice(0, 3), demo, () => null);
  assert.ok(csv.startsWith('\uFEFF'));
  assert.ok(csv.includes('示範資料（虛構，非真實工廠）'));
  assert.equal(csv.trim().split('\r\n').length, 4);
});

test('Markdown 摘要包含分數拆解、證據、限制與資料模式', () => {
  const r = byName(evalAll(prof()), '金屬加工 A');
  const md = C.leadMarkdown(r.fac, r.lead, demo, { status: '已聯繫', note: '測試', remind: '2027-01-05' });
  ['示範資料', '產品匹配度', '限制：', '建議下一步', '已聯繫', '不是環保合規判定'].forEach(s => assert.ok(md.includes(s), s));
});

test('樣本 CSV 檔與程式內建樣本一致', () => {
  const file = fs.readFileSync(path.join(__dirname, '..', 'samples', 'sample_ems_s_03_format.csv'), 'utf8');
  // 換行符號依作業系統可能是 \r\n 或 \n（Windows 簽出會轉換），比對前先統一
  const norm = s => s.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  assert.equal(norm(file), norm(SAMPLE_CSV));
});

test('一站式總覽：每類獨立計分、與單類別結果一致、依商機數排序', () => {
  const p = prof();
  const rows = demo.facilities.map(fac => ({ fac, all: C.evaluateAll(fac, p, { base: BASE }) }));
  rows.forEach(({ fac, all }) => {
    assert.equal(all.per.length, C.PRODUCTS.length);
    all.per.forEach(x => assert.equal(x.lead.score, C.evaluate(fac, prof({ productId: x.productId }), { base: BASE }).score, fac.name + ' ' + x.productId));
    assert.equal(all.count, all.per.filter(x => x.lead.score >= 50).length);
    assert.ok(all.priorityCount <= all.count);
    assert.equal(all.best.lead.score, Math.max(...all.per.map(x => x.lead.score)));
  });
  const sorted = C.sortBundle(rows, 'stack');
  for (let i = 1; i < sorted.length; i++) assert.ok(sorted[i - 1].all.count >= sorted[i].all.count, '商機數由多到少');
  assert.ok(sorted[0].all.count >= 3, '示範資料中有多類別疊加的廠區');
  // 沒有任何訊號的廠區（Q 廠）每一類都低於 50，不會被算成商機
  const g = byName(rows, '玻璃 Q');
  assert.equal(g.all.count, 0);
});

test('一站式總覽：篩選商機數、必含類別、排除條件一致套用', () => {
  const p = prof({ regions: ['桃園市'] });
  const rows = demo.facilities.map(fac => ({ fac, all: C.evaluateAll(fac, p, { base: BASE }) }));
  const none = () => null;
  const shown = C.filterBundle(rows, { min: 0 }, none);
  assert.ok(shown.every(r => r.fac.county === '桃園市'), '服務地區外的廠區預設隱藏');
  assert.ok(C.filterBundle(rows, { showExcluded: true }, none).length > shown.length);
  rows.forEach(r => r.all.per.forEach(x => assert.deepEqual(x.lead.excluded, r.all.excluded)));
  const all = demo.facilities.map(fac => ({ fac, all: C.evaluateAll(fac, prof(), { base: BASE }) }));
  assert.ok(C.filterBundle(all, { min: 3 }, none).every(r => r.all.count >= 3));
  assert.ok(C.filterBundle(all, { has: 'consulting' }, none).every(r => r.all.opps.some(x => x.productId === 'consulting')));
});

test('一站式 CSV 與摘要：標示模式、各類別分數、防公式注入、不宣稱成交', () => {
  const rows = demo.facilities.map(fac => ({ fac, all: C.evaluateAll(fac, prof(), { base: BASE }) }));
  rows[0].fac = Object.assign({}, rows[0].fac, { name: '=HYPERLINK("x")' });
  const csv = C.bundleCSV(rows, demo, () => null);
  assert.ok(csv.startsWith('\uFEFF'));
  assert.ok(csv.includes('示範資料（虛構，非真實工廠）'));
  C.PRODUCTS.forEach(pr => assert.ok(csv.split('\r\n')[0].includes(pr.name + ' 分數')));
  assert.ok(csv.includes(`"'=HYPERLINK(""x"")"`));
  const r = rows.find(x => x.all.count >= 3);
  const md = C.leadMarkdown(r.fac, r.all.best.lead, demo, null, r.all);
  assert.ok(md.includes('一站式總覽'));
  assert.ok(md.includes('不是成交數或預算'));
  C.PRODUCTS.forEach(pr => assert.ok(md.includes(pr.name)));
});

test('環評：分類、過濾非工業案、撤回案不計分、保守比對廠區', () => {
  const emsRows = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/ems_s_03.json'), 'utf8')).records;
  const eiaRows = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/eia_p_12.json'), 'utf8')).records;
  const ds = C.buildImportDataset(emsRows, C.suggestMapping(Object.keys(emsRows[0])), { dataDate: '2026-12-03' }, 1);
  const items = C.normalizeEia(eiaRows);
  assert.equal(items.length, 5);
  const byDoc = d => items.find(x => x.docno === d);
  assert.equal(byDoc('TEST-1130001').type, 'expansion');
  assert.equal(byDoc('TEST-1130003').type, 'new');
  assert.equal(byDoc('TEST-1130004').industrial, false, '道路案不算工業相關');
  assert.equal(byDoc('TEST-1130005').inactive, true, '撤回案');
  assert.equal(byDoc('TEST-1130003').county, '臺中市');
  C.attachEia(ds, items);
  assert.equal(byDoc('TEST-1130001').matchState, 'matched');
  assert.equal(byDoc('TEST-1130002').matchState, 'ambiguous', '同公司兩個廠區時不掛事件');
  assert.equal(byDoc('TEST-1130003').matchState, 'none');
  const a = ds.facilities.find(f => f.emsNo === 'TEST-A0001');
  const b1 = ds.facilities.find(f => f.emsNo === 'TEST-B0001');
  assert.equal(a.events.length, 1);
  assert.equal(b1.events.length, 0);
  const lead = C.evaluate(a, prof({ productId: 'engineering' }), { base: BASE });
  assert.equal(lead.matchLevel, 'explicit', '擴建環評案命中工程關鍵字');
  assert.ok(lead.confidenceReasons.some(r => r.includes('開發單位名稱比對')), '名稱比對需標示並降低信心');
  assert.notEqual(lead.confidence, '高');
  assert.equal(C.normCompany('測試虛構甲化工股份有限公司'), C.normCompany('測試虛構甲化工'));
});

test('自動抓取腳本：離線測試檔可產生資料，第二次無變更不重寫，缺金鑰時停止', () => {
  const { execFileSync, spawnSync } = require('node:child_process');
  const os = require('node:os');
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'wr-'));
  const env = Object.assign({}, process.env, { OFFLINE_FIXTURES: path.join(__dirname, 'fixtures'), OUT_DIR: out, FAKE_NOW: '2026-12-31T00:00:00Z', MOENV_API_KEY: '' });
  const script = path.join(__dirname, '..', 'scripts', 'fetch-official.mjs');
  execFileSync(process.execPath, [script], { env, stdio: 'pipe' });
  const js = fs.readFileSync(path.join(out, 'official.js'), 'utf8');
  const sandbox = {}; new Function('window', js)(sandbox);
  assert.equal(sandbox.WROfficial.format, C.COMPACT_FORMAT, '官方資料以精簡格式寫出');
  const d = C.expandOfficial(sandbox.WROfficial);
  assert.equal(d.kind, 'official');
  assert.equal(JSON.parse(fs.readFileSync(path.join(out, 'official-meta.json'), 'utf8')).format, C.COMPACT_VERSION);
  assert.equal(d.facilities.length, 3);
  assert.equal(d.dataDate, '2026-12-03', '資料日期取自官方 importdate');
  assert.equal(d.eia.items.length, 4, '非工業且未對應的道路案被濾掉');
  // 產業別來自 EMS_S_01，用管制編號對應；官方沒填的維持空白，不猜
  const indOf = ems => (d.facilities.find(f => f.emsNo === ems) || {}).industry;
  assert.equal(indOf('TEST-A0001'), '測試虛構化學原材料製造業');
  assert.equal(indOf('TEST-B0001'), '測試虛構半導體製造業');
  assert.equal(indOf('TEST-B0002'), '', '官方未填產業別時不補值');
  assert.equal(JSON.parse(fs.readFileSync(path.join(out, 'official-meta.json'), 'utf8')).industryMatched, 2);
  const mtime = fs.statSync(path.join(out, 'official.js')).mtimeMs;
  const second = execFileSync(process.execPath, [script], { env, encoding: 'utf8' });
  assert.ok(second.includes('沒有變更'));
  assert.equal(fs.statSync(path.join(out, 'official.js')).mtimeMs, mtime);
  const noKey = spawnSync(process.execPath, [script], { env: Object.assign({}, env, { OFFLINE_FIXTURES: '' }), encoding: 'utf8' });
  assert.equal(noKey.status, 2);
  assert.ok(noKey.stderr.includes('MOENV_API_KEY'));
});

test('分頁抓取：同廠區內順序每次不同時，邊界廠區整批重抓，結果不漏不重', async () => {
  const { fetchSortedPages } = await import('../scripts/paging.mjs');
  // 假資料：300 個廠區，每廠 1～40 列（含一個超過一頁的大廠）
  const truth = [];
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let f = 0; f < 300; f++) {
    const n = f === 123 ? 260 : 1 + Math.floor(rnd() * 40);
    for (let j = 0; j < n; j++) truth.push({ ems_no: 'E' + String(f).padStart(4, '0'), seq: j });
  }
  // 模擬 API：依 ems_no 排序，但同一 ems_no 內每次請求都重新洗牌
  const sortedShuffled = () => {
    const groups = {};
    truth.forEach(r => (groups[r.ems_no] = groups[r.ems_no] || []).push(r));
    return Object.keys(groups).sort().flatMap(k => groups[k].map(r => ({ ...r })).sort(() => rnd() - 0.5));
  };
  const pageSize = 100;
  let calls = 0;
  const res = await fetchSortedPages({
    pageSize, concurrency: 3, keyOf: r => r.ems_no,
    getPage: async off => { calls++; return sortedShuffled().slice(off, off + pageSize); },
    refetchKey: async k => truth.filter(r => r.ems_no === k).map(r => ({ ...r }))
  });
  const sig = r => r.ems_no + '#' + r.seq;
  const got = res.rows.map(sig);
  assert.equal(new Set(got).size, got.length, '不應有重複列');
  assert.deepEqual([...got].sort(), truth.map(sig).sort(), '應與真實資料完全相同');
  assert.ok(res.boundaryKeys > 0, '測試資料應包含切在廠區中間的分頁邊界');

  // 對照組：不處理邊界時，同樣的洗牌會造成漏列或重複（證明這個測試抓得到問題）
  let naive = [];
  for (let off = 0; off < truth.length; off += pageSize) naive.push(...sortedShuffled().slice(off, off + pageSize));
  const ns = naive.map(sig);
  assert.ok(new Set(ns).size < ns.length, '不處理邊界時應出現重複列');

  // 超過上限要明確失敗，不能默默回傳不完整資料
  await assert.rejects(fetchSortedPages({ pageSize: 10, concurrency: 2, maxRows: 50, keyOf: r => r.ems_no,
    getPage: async off => truth.slice(off, off + 10), refetchKey: async () => [] }), /超過上限/);
});

/* ---------------- 官方資料精簡格式（compact v2） ---------------- */
const FIX_DIR = path.join(__dirname, 'fixtures');
const readFix = n => { const j = JSON.parse(fs.readFileSync(path.join(FIX_DIR, n + '.json'), 'utf8')); return Array.isArray(j) ? j : j.records; };
/** 產生接近官方 EMS_S_03 形狀的假資料（含申報）：每廠 2 個處理單元、12 期、5 個水質項目。 */
function synthEms(nFac) {
  const items = [['化學需氧量', 'mg/L'], ['生化需氧量', 'mg/L'], ['懸浮固體', 'mg/L'], ['氫離子濃度指數', ''], ['真色色度', '']];
  const rows = [];
  for (let f = 0; f < nFac; f++) {
    const ems = 'SYN-' + String(f).padStart(5, '0');
    for (let u = 0; u < 2; u++) for (let p = 0; p < 12; p++) for (const [it, unit] of items) {
      const y = 2024 + Math.floor(p / 4), q = p % 4;
      const roc = f % 7 === 3; // 部分廠區用民國日期
      const sd = roc ? (y - 1911) + '/' + String(q * 3 + 1).padStart(2, '0') + '/01' : y + '-' + String(q * 3 + 1).padStart(2, '0') + '-01';
      rows.push({
        ems_no: f % 11 === 5 ? '' : ems, fac_name: '假資料化工股份有限公司第' + f + '廠', address: '桃園市觀音區假資料路' + f + '號', ban: String(10000000 + f),
        per_no: '桃市環水排許字第' + String(f).padStart(6, '0') + '號', per_type: '排放許可', per_sdate: '2022-03-01', per_edate: f % 5 === 0 ? '無' : '2027-0' + (1 + f % 9) + '-01',
        per_item: u ? '污泥脫水機' : '生物處理槽', per_water: String(100 + f), per_recycle: f % 3 ? '' : '12.5',
        let: 'D0' + (1 + (f % 2)), let_watertype: '河川', emi_sdate: p === 5 && f % 4 === 1 ? '待補' : sd, emi_edate: y + '-' + String(q * 3 + 3).padStart(2, '0') + '-28',
        emi_water: String(50 + p * f % 97), emi_waterunit: f % 13 === 7 ? '' : 'CMD', emi_item: it, emi_value: p % 6 === 2 ? 'ND' : String((p * 1.7 + f) % 50), emi_units: unit,
        longitude: String(121 + (f % 10) / 100), latitude: String(25 - (f % 10) / 100)
      });
    }
  }
  return rows;
}
/** 與 scripts/fetch-official.mjs 相同的組裝流程（不連網）。 */
function buildOfficial(emsRows, eiaRaw) {
  const ds = C.buildImportDataset(emsRows, C.suggestMapping(Object.keys(emsRows[0])), {
    sourceName: '環境部 水污染源許可及申報資料（EMS_S_03）', sourceUrl: 'https://data.moenv.gov.tw/dataset/detail/EMS_S_03',
    dataDate: '2026-12-03', fileName: 'API ems_s_03', waterUnit: ''
  }, 1);
  ds.id = 'official-0123456789ab';
  ds.facilities.forEach((f, i) => { f.id = ds.id + ':' + i; f.sources[0].dataDate = '2026-12-03'; });
  Object.assign(ds, { kind: 'official', label: '環境部公開資料', fetchedAt: '2026-12-31T00:00:00.000Z', importedAt: '2026-12-31T00:00:00.000Z' });
  C.attachEia(ds, C.normalizeEia(eiaRaw));
  ds.eia.totalRaw = eiaRaw.length;
  // 同 trimDataset：每條申報序列最近 8 期、原始列 1 列
  ds.facilities.forEach(f => {
    const g = {};
    f.discharges.forEach(d => { (g[d.kind + '|' + d.outlet + '|' + d.item] = g[d.kind + '|' + d.outlet + '|' + d.item] || []).push(d); });
    f.discharges = Object.values(g).flatMap(l => l.sort((a, b) => String(a.start || a.startRaw).localeCompare(String(b.start || b.startRaw))).slice(-8));
    f.rawRows = f.rawRows.slice(0, 1);
  });
  return ds;
}
const viaJson = x => JSON.parse(JSON.stringify(x));

test('精簡格式：官方測試檔與合成申報資料 compact → JSON → expand 與原物件完全相同', () => {
  const eiaRaw = readFix('eia_p_12');
  for (const ems of [readFix('ems_s_03'), synthEms(40)]) {
    const ds = buildOfficial(ems, eiaRaw);
    const compact = viaJson(C.compactOfficial(ds));
    assert.equal(compact.format, C.COMPACT_FORMAT);
    assert.equal(compact.v, C.COMPACT_VERSION);
    assert.deepEqual(C.expandOfficial(compact), viaJson(ds));
  }
  // 測試檔：環評對應到的事件改存成環評案索引、一般廠區不需要覆寫物件
  const ds = buildOfficial(readFix('ems_s_03'), eiaRaw);
  const compact = viaJson(C.compactOfficial(ds));
  assert.ok(ds.eia.matched > 0);
  assert.ok(compact.facilities.some(a => a[13].length && a[13].every(e => typeof e === 'number')), '環評事件存成索引');
  assert.ok(compact.facilities.every(a => a.length === 14), '有 EMS_NO 且無衝突的廠區不需覆寫');
  assert.ok(compact.eia.items.every(a => a.length === 16), '環評案不需覆寫');
});

test('精簡格式：還原後計分、趨勢、環評對應與原物件一致', () => {
  const ds = buildOfficial(synthEms(40).concat(readFix('ems_s_03')), readFix('eia_p_12'));
  const back = C.expandOfficial(viaJson(C.compactOfficial(ds)));
  assert.ok(back.facilities.some(f => f.discharges.length >= 8), '合成資料應有申報序列');
  const p = prof({ productId: 'engineering' });
  ds.facilities.forEach((f, i) => {
    assert.deepEqual(viaJson(C.evaluate(back.facilities[i], p, { base: BASE })), viaJson(C.evaluate(f, p, { base: BASE })));
    assert.deepEqual(C.trendAnalysis(back.facilities[i]), C.trendAnalysis(f));
  });
  assert.equal(back.eia.matched, ds.eia.matched);
  assert.deepEqual(back.eia.items.map(it => it.matchState), ds.eia.items.map(it => it.matchState));
});

test('精簡格式：規則推導不出的欄位以覆寫物件原樣保存；舊格式與 null 原樣通過', () => {
  const ds = buildOfficial(synthEms(12), readFix('eia_p_12'));
  const f0 = ds.facilities[0], f1 = ds.facilities[1];
  f0.conflicts.push('名稱不一致：測試'); f0.products = '特殊'; f0.units[0].water = '非數字字串';
  f1.discharges.push({ kind: 'other', outlet: 'X', item: 'Y', start: null, end: null, startRaw: '', endRaw: '', value: 1, raw: '1', unit: '' });
  delete f1.isDemo;
  ds.eia.items[0].matchFacIds = ['外部-id']; ds.eia.items[0].matchState = 'matched';
  const compact = viaJson(C.compactOfficial(ds));
  assert.equal(compact.facilities[0].length, 15, '有覆寫物件');
  assert.deepEqual(C.expandOfficial(compact), viaJson(ds));
  const old = viaJson(ds);
  assert.equal(C.expandOfficial(old), old, '舊的完整格式原樣使用');
  assert.equal(C.expandOfficial(null), null);
  assert.equal(C.expandOfficial(undefined), null);
  assert.throws(() => C.expandOfficial(Object.assign({}, compact, { v: 99 })), /版本/);
});

test('精簡格式：檔案大小明顯小於完整格式', () => {
  const ds = buildOfficial(synthEms(150), readFix('eia_p_12'));
  const full = Buffer.byteLength(JSON.stringify(ds), 'utf8');
  const small = Buffer.byteLength(JSON.stringify(C.compactOfficial(ds)), 'utf8');
  assert.ok(small < full * 0.3, '精簡後 ' + small + ' bytes，完整 ' + full + ' bytes（比例 ' + (small / full).toFixed(3) + '）');
});

test('自動抓取腳本：official.js 超過大小上限時報錯停止，不寫出任何檔案', () => {
  const { spawnSync } = require('node:child_process');
  const os = require('node:os');
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'wr-big-'));
  const env = Object.assign({}, process.env, { OFFLINE_FIXTURES: FIX_DIR, OUT_DIR: out, FAKE_NOW: '2026-12-31T00:00:00Z', MOENV_API_KEY: '', MAX_OFFICIAL_BYTES: '500' });
  const r = spawnSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'fetch-official.mjs')], { env, encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /official\.js 有 .*bytes.*超過.*GitHub 單檔上限 100 MB/);
  assert.match(r.stdout, /official\.js 大小 [\d.]+ KB\s*（\d+ bytes/);
  assert.equal(fs.existsSync(path.join(out, 'official.js')), false);
  assert.equal(fs.existsSync(path.join(out, 'official-meta.json')), false);
});

test('分頁抓取：伺服器偶爾回錯頁時會偵測並重抓；一直錯就停止', async () => {
  const { fetchSortedPages } = await import('../scripts/paging.mjs');
  const truth = [];
  for (let f = 0; f < 50; f++) for (let j = 0; j < 7; j++) truth.push({ ems_no: 'E' + String(f).padStart(3, '0'), seq: j });
  const pageSize = 20;
  let wrongOnce = new Set([40, 120, 200]); // 這幾頁第一次回成別頁的內容
  const res = await fetchSortedPages({
    pageSize, keyOf: r => r.ems_no,
    getPage: async off => {
      if (wrongOnce.has(off)) { wrongOnce.delete(off); return truth.slice(0, pageSize); }
      return truth.slice(off, off + pageSize);
    },
    refetchKey: async k => truth.filter(r => r.ems_no === k)
  });
  const sig = r => r.ems_no + '#' + r.seq;
  assert.deepEqual(res.rows.map(sig).sort(), truth.map(sig).sort());
  await assert.rejects(fetchSortedPages({ pageSize, keyOf: r => r.ems_no,
    getPage: async off => off === 60 ? truth.slice(0, pageSize) : truth.slice(off, off + pageSize),
    refetchKey: async () => [] }), /順序錯誤/);
});

test('分頁抓取：伺服器排序不分大小寫（含小寫管制編號）時不誤判為錯頁', async () => {
  const { fetchSortedPages } = await import('../scripts/paging.mjs');
  // 伺服器的順序：i2601031 排在 I2601102 前面（不分大小寫），且剛好跨頁
  const keys = ['H0000001', 'H0000002', 'i2601031', 'I2601102', 'i2602690', 'I2602707', 'J0000001', 'J0000002'];
  const truth = keys.map(k => ({ emsno: k }));
  const res = await fetchSortedPages({
    pageSize: 3, keyOf: r => r.emsno,
    getPage: async off => truth.slice(off, off + 3),
    refetchKey: async k => truth.filter(r => r.emsno === k)
  });
  assert.deepEqual(res.rows.map(r => r.emsno).sort(), keys.slice().sort());
});
