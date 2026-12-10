// 折込申込書（Excel）から項目を抽出する
/* global XLSX */

const norm = (v) => (v == null ? '' : String(v).normalize('NFKC').replace(/[\s　]/g, ''));
const isLabel = (s) => /[:：]$/.test(norm(s)) || /^(折込号|部数|単価|料金|納品日|納品部数|支払日)$/.test(norm(s));

function toNumber(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return v;
  const n = Number(norm(v).replace(/[,円部]/g, ''));
  return Number.isFinite(n) ? n : null;
}

// 年が書かれていない日付（12/26、12月10日）は今日に近い年を補う
export function toDate(v) {
  if (v == null || v === '') return null;
  if (v instanceof Date) return new Date(v.getFullYear(), v.getMonth(), v.getDate());
  if (typeof v === 'number') { // Excelシリアル値
    const d = new Date(Math.round((v - 25569) * 86400000));
    return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  }
  const s = norm(v);
  let m = s.match(/(\d{4})[年/.\-](\d{1,2})[月/.\-](\d{1,2})/);
  if (m) return new Date(+m[1], +m[2] - 1, +m[3]);
  m = s.match(/(\d{1,2})[月/](\d{1,2})/);
  if (m) {
    const now = new Date();
    let y = now.getFullYear();
    const mon = +m[1] - 1;
    if (mon < now.getMonth() - 3) y += 1;       // 例：12月に「1/9」→翌年
    if (mon > now.getMonth() + 8) y -= 1;
    return new Date(y, mon, +m[2]);
  }
  return null;
}

export function normalizeSize(v) {
  const s = norm(v).toUpperCase();
  const m = s.match(/([AB])(\d)/);
  if (!m) return '';
  return m[1] + m[2] + (/厚|変/.test(s) ? '厚・変' : '');
}

export function editionFrom(text) {
  const s = norm(text);
  if (s.includes('西南')) return '西南版';
  if (s.includes('東南')) return '東南版';
  if (s.includes('中央')) return '中央版';
  return '';
}

// サイズ欄の下（明細表の見出しまで）に書かれた住所などの指示を集める
function notesBelowSize(find, cell, headerRow) {
  const size = find(/^サイズ/);
  if (!size) return [];
  const company = find(/御社名/);
  const lastCol = company && company.c > size.c ? company.c - 1 : size.c + 2;
  const lastRow = headerRow > size.r ? headerRow - 1 : size.r + 3;
  const notes = [];
  for (let r = size.r + 1; r <= lastRow; r++) {
    const parts = [];
    for (let c = size.c; c <= lastCol; c++) {
      const v = cell(r, c);
      if (v == null || v instanceof Date || typeof v === 'number') continue;
      const s = String(v).replace(/[\r\n]+/g, ' ').replace(/[ 　]+/g, ' ').trim();
      if (!s || /^※/.test(s) || /^\d{4}年\d+月/.test(norm(s)) || /^(配布町丁|戸建部数|集合部数|地区|グループ|折込部数|実施部数|CD|No)$/.test(norm(s))) continue;
      parts.push(s);
    }
    if (parts.length) notes.push(parts.join(' '));
  }
  // 「教室住所：」の次の行が続き（例：「梅津 集会室」）の場合はつなげる
  return notes.reduce((acc, s) => {
    if (acc.length && !/[:：]/.test(s) && /[:：]/.test(acc[acc.length - 1])) acc[acc.length - 1] += ' ' + s;
    else acc.push(s);
    return acc;
  }, []);
}

export function parseWorkbook(arrayBuffer) {
  const wb = XLSX.read(arrayBuffer, { type: 'array', cellDates: true });
  // 複数シートの場合は「グループ」「実施部数」の見出しがある部数表のシートを使う（表紙の申込書は飛ばす）
  const toRows = (name) => XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: true, defval: null, blankrows: true });
  const score = (rs) => {
    let s = 0;
    rs.slice(0, 40).forEach((row) => (row || []).forEach((v) => {
      const t = norm(v);
      if (t === 'グループ' || t === '実施部数') s += 2;
      if (/^リビング京都/.test(t)) s += 1;
      if (/^折込号/.test(t)) s += 1;
    }));
    return s;
  };
  let rows = toRows(wb.SheetNames[0]);
  let best = score(rows);
  wb.SheetNames.slice(1).forEach((name) => {
    const rs = toRows(name);
    const sc = score(rs);
    if (sc > best) { rows = rs; best = sc; }
  });
  const cell = (r, c) => (rows[r] && rows[r][c] != null ? rows[r][c] : null);

  // ラベルを探す（最初の15行の見出し部分）
  function find(re) {
    for (let r = 0; r < Math.min(rows.length, 15); r++) {
      const row = rows[r] || [];
      for (let c = 0; c < row.length; c++) {
        if (row[c] != null && re.test(norm(row[c]))) return { r, c, text: String(row[c]) };
      }
    }
    return null;
  }
  // ラベルの値：同じセル内の「：」の後 → 右のセル → 下のセル
  function valueOf(re) {
    const hit = find(re);
    if (!hit) return null;
    const inline = hit.text.split(/[:：]/).slice(1).join(':').replace(/[\s　]+/g, ' ').trim();
    if (inline) return inline;
    for (let c = hit.c + 1; c <= hit.c + 4; c++) {
      const v = cell(hit.r, c);
      if (v == null || norm(v) === '') continue;
      if (typeof v === 'string' && (isLabel(v) || /[:：]/.test(v))) break;
      return v;
    }
    const below = cell(hit.r + 1, hit.c);
    if (below != null && !(typeof below === 'string' && isLabel(below))) return below;
    return null;
  }

  // 版名（例：リビング京都中央）
  let edition = '';
  for (let r = 0; r < 3 && !edition; r++) (rows[r] || []).forEach((v) => { if (!edition && /リビング/.test(norm(v))) edition = editionFrom(v); });

  const out = {
    edition,
    orikomiGo: toDate(valueOf(/^折込号/)),
    busu: toNumber(valueOf(/^部数/)),
    tanka: toNumber(valueOf(/^単価/)),
    nouhinDate: toDate(valueOf(/^納品日/)),
    nouhinBusu: toNumber(valueOf(/^納品部数/)),
    advertiser: norm(valueOf(/^広告主/)) ? String(valueOf(/^広告主/)).trim() : '',
    chirashi: valueOf(/^チラシ内容/) ? String(valueOf(/^チラシ内容/)).trim() : '',
    method: valueOf(/^配布方法/) ? norm(valueOf(/^配布方法/)) : '',
    size: normalizeSize(valueOf(/^サイズ/)),
    company: valueOf(/御社名/) ? String(valueOf(/御社名/)).trim() : '',
    tantou: valueOf(/担当者名/) ? String(valueOf(/担当者名/)).trim() : '',
    groups: {},
  };

  // 明細表：「グループ」「実施部数」の見出し行を探す
  let hr = -1, gc = -1, jc = -1, oc = -1;
  for (let r = 0; r < rows.length && hr < 0; r++) {
    const row = rows[r] || [];
    row.forEach((v, c) => {
      const s = norm(v);
      if (s === 'グループ') gc = c;
      if (s === '実施部数') jc = c;
      if (s === '折込部数') oc = c;
    });
    if (gc >= 0 && jc >= 0) hr = r; else { gc = jc = oc = -1; }
  }
  if (hr >= 0) {
    for (let r = hr + 1; r < rows.length; r++) {
      const row = rows[r] || [];
      if (row.some((v) => /合計/.test(norm(v)))) break;
      const g = toNumber(row[gc]);
      const n = toNumber(row[jc]);
      if (g && n && n > 0) out.groups[g] = n;
    }
  }
  out.notes = notesBelowSize(find, cell, hr);
  if (!out.busu) out.busu = Object.values(out.groups).reduce((a, b) => a + b, 0) || null;
  return out;
}
