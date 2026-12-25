/* 示範資料：23 個完全虛構的「示範工廠」。
 * 先產生「官方欄位格式」的原始列，再走與使用者匯入相同的正規化流程（含去重），
 * 最後附上虛構的計畫事件。所有識別碼使用 DEMO 前綴，不使用真實企業名稱、門牌或人名，
 * 也不偽造任何官方文件網址。日期以應用程式基準日（今天）相對產生。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./core.js'));
  else root.WRDemo = factory(root.WRCore);
})(typeof self !== 'undefined' ? self : this, function (C) {
  'use strict';

  const SPECS = [
    { k: 'A', name: '示範金屬加工 A 廠', county: '桃園市', district: '觀音區', ind: '金屬表面處理業', permits: [[-1780, 45]],
      units: [['化學混凝沉澱', 350], ['污泥濃縮槽', 350], ['污泥脫水機（板框壓濾）', 350]], water: [300, 310, 305, 320],
      events: [{ type: 'improvement', title: '廢水處理設施污泥脫水單元改善計畫', date: -40, status: '規劃中', excerpt: '計畫書載明將增設一套污泥脫水設備，以降低污泥含水率；設備規格尚未確定。' }] },
    { k: 'B', name: '示範食品加工 B 廠', county: '彰化縣', district: '鹿港鎮', ind: '食品製造業', permits: [[-1700, 120]],
      units: [['油脂截留槽', 800], ['調勻池', 800], ['活性污泥曝氣槽', 800], ['二級沉澱池', 800]], water: [520, 560, 610, 700] },
    { k: 'C', name: '示範印刷電路板 C 廠', county: '桃園市', district: '蘆竹區', ind: '印刷電路板製造業', permits: [[-1400, 400]],
      units: [['化學沉澱槽', 1200], ['砂濾塔', 1200], ['活性碳吸附塔', 1200]], water: [1000, 1020, 990],
      events: [{ type: 'expansion', title: '第二期產線擴建環境影響說明書', date: -75, status: '審查中', excerpt: '擴建後廢水量增加，規劃新增污泥處理設備及一座化學沉澱槽；尚待審查通過。' }] },
    { k: 'D', name: '示範染整 D 廠', county: '彰化縣', district: '和美鎮', ind: '紡織染整業', permits: [[-1855, -30]], roc: true,
      units: [['調勻池', 600], ['污泥濃縮池', 600], ['帶濾式脫水機', 600]] },
    { k: 'E', name: '示範化工 E 廠', county: '高雄市', district: '大社區', ind: '化學材料製造業', permits: [[-1805, 20], [-10, 1816]],
      units: [['中和槽', 400], ['生物處理槽', 400]] },
    { k: 'F', name: '示範造紙 F 廠', county: '臺南市', district: '新營區', ind: '紙漿及紙製品製造業', permits: [['113年', 'N/A']],
      units: [['初沉池', 2000], ['污泥脫水機', 2000]] },
    { k: 'G', name: '示範電鍍 G 廠', county: '臺中市', district: '大里區', ind: '電鍍業', permits: [[-1200, 600]],
      units: [['化學沉澱', 150], ['污泥脫水（壓濾）', 150]],
      events: [{ type: 'improvement', title: '污泥壓濾機汰換工程', date: -200, status: '已完成', excerpt: '壓濾機汰換工程已完工並完成試車。' }] },
    { k: 'H', name: '示範皮革 H 廠', county: '臺南市', district: '安南區', ind: '皮革製造業', permits: [[-1575, 250]],
      units: [['篩除機', 300], ['曝氣池', 300]],
      events: [{ type: 'new', title: '新設廢水處理設施計畫', date: -25, status: '審查中', excerpt: '規劃新設廢水處理設施，含均化池、曝氣池與沉澱池；尚未核准。' }] },
    { k: 'I', name: '示範紡織 I 廠', county: '桃園市', district: '大園區', ind: '紡織業', permits: [[-1525, 300]],
      units: [['調勻池', 500], ['沉澱池', 500]] },
    { k: 'J1', name: '示範半導體 J 一廠', company: '示範半導體 J 公司', ban: 'DEMO-B010', county: '新竹市', district: '東區', ind: '半導體製造業', permits: [[-1745, 80]],
      units: [['含氟廢水處理', 3000], ['RO 回收系統', 3000], ['污泥脫水機', 3000]], water: [2800, 2850, 2820, 2900] },
    { k: 'J2', name: '示範半導體 J 二廠', company: '示範半導體 J 公司', ban: 'DEMO-B010', county: '苗栗縣', district: '竹南鎮', ind: '半導體製造業', permits: [[-925, 900]],
      units: [['研磨廢水處理', 1500], ['UF 薄膜過濾', 1500]],
      events: [{ type: 'expansion', title: '二廠擴建計畫', date: -120, status: '審查中', excerpt: '擴建製程產線，增設研磨廢水回收系統與水質連續自動監測設備。' }] },
    { k: 'K', name: '示範畜牧 K 場', county: '雲林縣', district: '崙背鄉', ind: '畜牧業', permits: [[-1725, 100]], stale: -1100,
      units: [['固液分離機', 80], ['厭氧發酵槽', 80], ['污泥乾燥床', 80]] },
    { k: 'L', name: '示範飲料 L 廠', county: '臺中市', district: '梧棲區', ind: '飲料製造業', permits: [[-1325, 500]],
      units: [['調勻池', 900], ['曝氣槽', 900]], water: [[700, 'CMD'], [720, 'CMD'], [0.52, 'CMM'], [760, 'CMD']] },
    { k: 'M', name: '示範光電 M 廠', county: '臺南市', district: '善化區', ind: '光電材料製造業', permits: [[-1125, 700]],
      units: [['化學混凝槽', 1100], ['砂濾槽', 1100]], water: [[900, ''], [950, ''], [1000, '']] },
    { k: 'N', name: '示範塑膠 N 廠', county: '高雄市', district: '仁武區', ind: '塑膠製品製造業', permits: [[-1750, 75]], dupe: true,
      units: [['MBR 膜生物反應槽', 450], ['污泥脫水機', 450]] },
    { k: 'O', name: '示範製藥 O 廠', county: '新北市', district: '樹林區', ind: '藥品製造業', permits: [[-1475, 350]],
      units: [['調勻池', 200], ['生物處理槽', 200]],
      events: [{ type: 'improvement', title: '放流水質監測設備更新計畫', date: -50, status: '公告中', excerpt: '將更新放流口水質連續自動監測設備及流量計。' }] },
    { k: 'P', name: '示範汽車零件 P 廠', county: '彰化縣', district: '秀水鄉', ind: '汽車零件製造業', permits: [[-1665, 160]],
      units: [['油水分離槽', 250], ['加壓浮除', 250], ['污泥脫水機', 250]] },
    { k: 'Q', name: '示範玻璃 Q 廠', county: '宜蘭縣', district: '五結鄉', ind: '玻璃製造業', permits: [[-1405, 420]], units: [] },
    { k: 'R', name: '示範陶瓷 R 廠', county: '苗栗縣', district: '頭份市', ind: '陶瓷製造業', permits: [[-1615, 210]],
      units: [['沉砂池', 300], ['混凝沉澱', 300], ['壓濾機', 300], ['回收水池', 300]], water: [250, 248, 255, 252] },
    { k: 'S', name: '示範肉品 S 廠', county: '屏東縣', district: '長治鄉', ind: '屠宰及肉品加工業', permits: [[-1815, 10]],
      units: [['篩除機', 600], ['厭氧處理槽', 600], ['曝氣池', 600], ['污泥脫水機', 600]] },
    { k: 'T', name: '示範洗衣 T 廠', county: '新北市', district: '三重區', ind: '洗衣業', permits: [[-1695, 130]], noEms: true,
      units: [['纖維過濾器', 60]] },
    { k: 'U', name: '示範表面處理 U 廠', county: '基隆市', district: '七堵區', ind: '金屬表面處理業', permits: [[-1125, 700]],
      units: [['化學沉澱', 120]],
      events: [{ type: 'expansion', title: '擴廠計畫', date: -300, status: '已停止', excerpt: '開發單位已撤回擴廠申請。' }] },
    { k: 'V', name: '示範石化 V 廠', county: '雲林縣', district: '麥寮鄉', ind: '石油化工業', permits: [[-1765, 60]],
      units: [['油水分離槽', 5000], ['生物處理槽', 5000], ['污泥脫水機', 5000]],
      events: [{ type: 'expansion', title: '廢水處理場擴建計畫', date: -150, status: '已核准', excerpt: '環評審查通過，將擴建廢水處理場並新設污泥脫水設施；尚未公告發包。' }] }
  ];

  const HEADER = ['EMS_NO', 'FAC_NAME', 'ADDRESS', 'BAN', 'IND_NAME', 'PER_NO', 'PER_TYPE', 'PER_SDATE', 'PER_EDATE', 'PER_ITEM', 'PER_WATER', 'LET', 'EMI_SDATE', 'EMI_EDATE', 'EMI_WATER', 'EMI_WATERUNIT'];

  function build(base) {
    base = base || C.todayLocal();
    const d = (off, roc) => {
      if (typeof off === 'string') return off;
      const x = C.addDays(base, off);
      return roc ? (x.getFullYear() - 1911) + '/' + String(x.getMonth() + 1).padStart(2, '0') + '/' + String(x.getDate()).padStart(2, '0') : C.iso(x);
    };
    const dataDate = C.iso(C.addDays(base, -22));
    const records = [];
    SPECS.forEach((s, i) => {
      const n = String(i + 1).padStart(4, '0');
      const ems = s.noEms ? '' : 'DEMO-E' + n;
      const ban = s.ban || 'DEMO-B' + n;
      const addr = s.county + s.district + '（示範地址，不提供門牌）';
      const permits = s.permits.map((p, j) => ({ no: 'DEMO-P' + n + '-' + (j + 1), sd: d(p[0], s.roc), ed: d(p[1], s.roc) }));
      const rec = (p, unit, w) => {
        const o = { EMS_NO: ems, FAC_NAME: s.name, ADDRESS: addr, BAN: ban, IND_NAME: s.ind, PER_NO: p.no, PER_TYPE: '排放許可證', PER_SDATE: p.sd, PER_EDATE: p.ed,
          PER_ITEM: unit ? unit[0] : '', PER_WATER: unit ? String(unit[1]) : '', LET: '', EMI_SDATE: '', EMI_EDATE: '', EMI_WATER: '', EMI_WATERUNIT: '' };
        if (w) Object.assign(o, w);
        return o;
      };
      permits.forEach(p => { if (!s.units.length) records.push(rec(p, null)); s.units.forEach(u => records.push(rec(p, u))); });
      (s.water || []).forEach((w, j, arr) => {
        const v = Array.isArray(w) ? w : [w, 'CMD'];
        const end = -30 - 91 * (arr.length - 1 - j);
        records.push(rec(permits[permits.length - 1], s.units[0] || null, { LET: 'D01', EMI_SDATE: d(end - 90, s.roc), EMI_EDATE: d(end, s.roc), EMI_WATER: String(v[0]), EMI_WATERUNIT: v[1] }));
      });
      if (s.dupe) records.push(Object.assign({}, records[records.length - 1]));
    });
    const map = {}; HEADER.forEach(h => { map[h] = h; });
    C.FIELDS.forEach(f => { if (!map[f.key]) map[f.key] = ''; });
    const ds = C.buildImportDataset(records, map, { sourceName: '示範資料（虛構）', dataDate, waterUnit: 'CMD', fileName: 'demo' }, base.getTime());
    ds.id = 'demo-v1'; ds.kind = 'demo'; ds.label = '示範資料'; ds.sourceName = '示範資料（虛構工廠，非官方資料）'; ds.fileName = '內建示範資料';
    ds.importedAt = null; ds.records = records; ds.header = HEADER;
    ds.facilities.forEach((f, i) => {
      const s = SPECS.find(x => x.name === f.name);
      f.id = 'demo-v1:' + s.k;
      f.isDemo = true;
      f.company = s.company || s.name;
      f.products = '';
      if (s.stale) f.dataDate = C.iso(C.addDays(base, s.stale));
      f.sources = [{ label: '示範資料（虛構）', url: '', isDatasetLink: false, recordId: f.emsNo || f.ban, dataDate: f.dataDate }];
      f.events = (s.events || []).map(e => ({ type: e.type, title: e.title, date: d(e.date), status: e.status, excerpt: e.excerpt, source: { label: '示範資料（虛構文件摘要，無原始文件）', url: '' } }));
    });
    return ds;
  }

  return { build, SPECS, HEADER };
});
