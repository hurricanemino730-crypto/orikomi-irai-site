import { LAYOUT, SET_GROUPS, MASTER, SIZES_A, SIZES_B, METHODS } from './data.js';
import { parseWorkbook } from './parse.js';
import { proxyUrl, testProxy, extractWithClaude } from './ai.js';

const $ = (s) => document.querySelector(s);
const form = $('#form');
const WEEK = ['日', '月', '火', '水', '木', '金', '土'];

const state = { groups: {}, fileBase: '' };

// ---------- 選択肢 ----------
$('#sizeSel').innerHTML = '<option value="">（未選択）</option>' + [...SIZES_A, ...SIZES_B].map((s) => `<option>${s}</option>`).join('');
$('#methodChecks').innerHTML = METHODS.map((s) => `<label class="inline"><input type="checkbox" name="method" value="${s}"> ${s}</label>`).join('');

// 申込書の配布方法（例：「戸建のみ」「飛出」「同配」）→ 依頼書のチェック項目
function methodsFrom(text) {
  const s = (text || '').normalize('NFKC').replace(/\s/g, '');
  if (!s || /^通常$/.test(s)) return [];
  const hit = [];
  if (/戸建/.test(s)) hit.push('戸建');
  if (/集合/.test(s)) hit.push('集合');
  if (/同配|リビング/.test(s)) hit.push('リビング同配');
  if (/飛[出び]/.test(s)) hit.push('飛出折込');
  return hit;
}

// ---------- ユーティリティ ----------
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fmt = (n) => (n || n === 0 ? Number(n).toLocaleString('ja-JP') : '');
const ymd = (d) => (d ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` : '');
const parseYmd = (s) => { if (!s) return null; const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };

function status(msg, kind = 'info') {
  const el = $('#status');
  el.hidden = !msg;
  el.className = 'status ' + kind;
  el.textContent = msg || '';
}

function values() {
  const fd = new FormData(form);
  const f = Object.fromEntries(fd);
  f.methods = fd.getAll('method');
  f.withChirashi = form.withChirashi.checked;
  return f;
}

// ---------- 抽出結果をフォームへ ----------
function applyExtracted(x) {
  form.edition.value = x.edition || '';
  const company = x.company || '';
  form.toriatsukai.value = /サンケイリビング/.test(company) || !company ? 'サンケイリビング新聞社（大阪）' : company;
  form.tantou.value = x.tantou || '';
  form.advertiser.value = x.advertiser || '';
  form.chirashi.value = x.chirashi || '';
  form.orikomiGo.value = ymd(x.orikomiGo);
  form.size.value = [...SIZES_A, ...SIZES_B].includes(x.size) ? x.size : '';
  const ms = methodsFrom(x.method);
  form.querySelectorAll('input[name=method]').forEach((cb) => { cb.checked = ms.includes(cb.value); });
  form.busu.value = x.busu ?? '';
  form.nouhinDate.value = ymd(x.nouhinDate);
  form.nouhinBusu.value = x.nouhinBusu ?? '';
  form.bikou.value = [...(x.notes || []), x.tanka ? `単価：${x.tanka}円` : ''].filter(Boolean).join('\n');
  state.groups = { ...x.groups };
  render();
}

// ---------- ファイル読み込み ----------
async function handleFile(file) {
  if (!file) return;
  state.fileBase = file.name.replace(/\.[^.]+$/, '');
  $('#sourceView').hidden = true;
  $('#sourceView').innerHTML = '';
  try {
    if (/\.(xlsx|xls)$/i.test(file.name)) {
      const x = parseWorkbook(await file.arrayBuffer());
      applyExtracted(x);
      const n = Object.keys(x.groups).length;
      status(n ? `Excelを読み取りました（配布グループ ${n} 件）。内容を確認してください。` : 'Excelは読めましたが、実施部数の入ったグループが見つかりませんでした。下で追加してください。', n ? 'ok' : 'warn');
      return;
    }
    await showSource(file);
    if (!proxyUrl()) {
      status('PDF・画像を表示しました。AI読み取りが未設定のため、原本を見ながら手入力してください。', 'warn');
      return;
    }
    status('AIで読み取り中です（30秒〜1分ほどかかります）…', 'info');
    const x = await extractWithClaude(file);
    applyExtracted(x);
    status(`AIで読み取りました（配布グループ ${Object.keys(x.groups).length} 件）。FAXは誤読の可能性があるので、必ず原本と見比べてください。`, 'warn');
  } catch (e) {
    console.error(e);
    status('読み取りに失敗しました：' + (e.message || e), 'error');
  }
}

async function showSource(file) {
  const box = $('#sourceView');
  box.hidden = false;
  if (/\.pdf$/i.test(file.name) || file.type === 'application/pdf') {
    const pdfjs = await import('https://cdn.jsdelivr.net/npm/pdfjs-dist@6.4.299/build/pdf.min.mjs');
    pdfjs.GlobalWorkerOptions.workerSrc = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@6.4.299/build/pdf.worker.min.mjs';
    const pdf = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
    for (let i = 1; i <= Math.min(pdf.numPages, 3); i++) {
      const page = await pdf.getPage(i);
      const vp = page.getViewport({ scale: 1.6 });
      const c = document.createElement('canvas');
      c.width = vp.width; c.height = vp.height;
      await page.render({ canvas: c, canvasContext: c.getContext('2d'), viewport: vp }).promise;
      box.appendChild(c);
    }
  } else {
    const img = document.createElement('img');
    img.src = URL.createObjectURL(file);
    box.appendChild(img);
  }
}

$('#file').addEventListener('change', (e) => handleFile(e.target.files[0]));
const drop = $('#drop');
['dragover', 'dragenter'].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.add('over'); }));
['dragleave', 'drop'].forEach((t) => drop.addEventListener(t, () => drop.classList.remove('over')));
drop.addEventListener('drop', (e) => { e.preventDefault(); handleFile(e.dataTransfer.files[0]); });

// ---------- AI読み取り（中継サーバー）の状態表示と接続テスト ----------
try { localStorage.removeItem('anthropicKey'); } catch { /* 旧版で保存したキーを消す */ }
async function runTest() {
  const el = $('#aiState');
  el.className = '';
  el.textContent = '接続テスト中…';
  try {
    const r = await testProxy();
    if (r.ok) { el.textContent = `AI読み取り：使えます（① 中継サーバー OK ② API呼び出し OK／${r.model}）`; el.className = 'ok'; }
    else { el.textContent = `AI読み取り：① 中継サーバー OK ② API呼び出し NG（${r.error}）`; el.className = 'err'; }
  } catch (e) {
    el.textContent = 'AI読み取り：① 中継サーバー NG（' + e.message + '）';
    el.className = 'err';
  }
}
if (proxyUrl()) {
  $('#aiState').textContent = 'AI読み取り：設定済み（FAXのPDF・画像をドロップすると自動で読み取ります）';
  $('#testBtn').hidden = false;
  $('#testBtn').addEventListener('click', runTest);
} else {
  $('#aiState').textContent = 'AI読み取り：未設定（FAXのPDF・画像は手入力になります）';
}

// ---------- グループ編集 ----------
function toggleGroup(g) {
  if (state.groups[g]) delete state.groups[g];
  else state.groups[g] = MASTER[g] || Number(prompt(`グループ ${g} の部数を入力してください`)) || 0;
  render();
}
$('#addBtn').addEventListener('click', () => {
  const g = Number($('#addG').value);
  if (!LAYOUT.some((l) => l.cells.includes(g))) { status(`グループ ${g || ''} は依頼書にありません。`, 'error'); return; }
  const n = Number($('#addN').value) || MASTER[g];
  if (!n) { status(`グループ ${g} の部数を入れてください（この版の全数は未登録です）。`, 'error'); return; }
  state.groups[g] = n;
  $('#addG').value = ''; $('#addN').value = '';
  status('');
  render();
});

function renderGroupList() {
  const gs = Object.keys(state.groups).map(Number).sort((a, b) => a - b);
  $('#groups').innerHTML = gs.length
    ? gs.map((g) => {
      const part = MASTER[g] && state.groups[g] !== MASTER[g] ? `<em title="全数 ${fmt(MASTER[g])}">一部</em>` : '';
      return `<span class="chip"><b>${g}</b><input type="number" data-g="${g}" value="${state.groups[g]}">${part}<button type="button" data-del="${g}" aria-label="削除">×</button></span>`;
    }).join('')
    : '<p class="muted">まだありません</p>';
}
$('#groups').addEventListener('change', (e) => {
  const g = e.target.dataset.g;
  if (g) { state.groups[g] = Number(e.target.value) || 0; render(); }
});
$('#groups').addEventListener('click', (e) => {
  const g = e.target.dataset.del;
  if (g) { delete state.groups[g]; render(); }
});

// ---------- チェック ----------
function renderChecks(v, total) {
  const out = [];
  const busu = Number(v.busu) || 0;
  const nb = Number(v.nouhinBusu) || 0;
  if (busu && total !== busu) out.push(['warn', `配布部数合計 ${fmt(total)} と申込部数 ${fmt(busu)} が一致しません。`]);
  if (total && nb && nb < total * 1.01) out.push(['warn', `搬入部数 ${fmt(nb)} は予備（1～3％）が足りない可能性があります（合計の1％増＝${fmt(Math.ceil(total * 1.01))}）。`]);
  const d = parseYmd(v.nouhinDate);
  if (d && (d.getDay() === 0 || d.getDay() === 6)) out.push(['warn', '搬入日が土日です（土・日・祝日は搬入できません）。']);
  if (!v.size) out.push(['warn', 'サイズが未選択です。']);
  if (v.edition) {
    const other = Object.keys(state.groups).filter((g) => !LAYOUT.some((l) => l.ban === v.edition && l.cells.includes(Number(g))));
    if (other.length) out.push(['warn', `${v.edition}以外のグループが含まれています：${other.join(', ')}`]);
  }
  if (!out.length && total) out.push(['ok', 'チェック項目に問題はありません。']);
  $('#checks').innerHTML = out.map(([k, t]) => `<li class="${k}">${esc(t)}</li>`).join('');
}

// ---------- 依頼書 ----------
const circ = (txt, on) => (on ? `<span class="circ">${txt}</span>` : txt);

function render() {
  const v = values();
  renderGroupList();
  const d = parseYmd(v.orikomiGo);
  const nd = parseYmd(v.nouhinDate);
  const sponsor = (v.advertiser || '') + (v.withChirashi && v.chirashi ? '/' + v.chirashi : '');

  // 行政区・版名の結合範囲
  const kuSpan = [], banSpan = [];
  LAYOUT.forEach((l, i) => {
    kuSpan[i] = i > 0 && LAYOUT[i - 1].ku === l.ku && LAYOUT[i - 1].ban === l.ban ? 0 : LAYOUT.slice(i).findIndex((x) => x.ku !== l.ku || x.ban !== l.ban);
    if (kuSpan[i] < 0) kuSpan[i] = LAYOUT.length - i;
    banSpan[i] = i > 0 && LAYOUT[i - 1].ban === l.ban ? 0 : LAYOUT.filter((x) => x.ban === l.ban).length;
  });

  let total = 0;
  const groupRows = LAYOUT.map((l, i) => {
    let rowSum = 0;
    const cells = Array.from({ length: 12 }, (_, k) => {
      const g = l.cells[k];
      if (g == null) return '<td class="g"></td>';
      const on = !!state.groups[g];
      if (on) rowSum += Number(state.groups[g]) || 0;
      const label = SET_GROUPS.has(g) ? `<span class="setg">${g}</span>` : g;
      return `<td class="g click" data-g="${g}">${circ(label, on)}</td>`;
    }).join('');
    total += rowSum;
    const ban = banSpan[i] ? `<td class="ban" rowspan="${banSpan[i]}">${l.ban}</td>` : '';
    const ku = kuSpan[i] ? `<td class="ku" rowspan="${kuSpan[i]}">${l.ku}</td>` : '';
    return `<tr class="gr">${ban}${ku}${cells}<td class="cnt" colspan="2">${rowSum ? rowSum : ''}</td></tr>`;
  }).join('');

  const sizeCells = (list) => list.map((s, k) => `<td class="sz${k >= 5 ? ' small' : ''}">${circ(s.replace(/\d/, (n) => n), v.size === s)}</td>`).join('');
  const methods = METHODS.map((m) => (v.methods.includes(m) ? `<span class="chkw"><span class="chk">✔</span>${m}</span>` : m)).join('・');

  $('#sheet').innerHTML = `
  <div class="title"><span>配布物依頼書</span><span style="margin-left:6mm">(京都)</span></div>
  <table class="frm">
    <colgroup><col style="width:12mm"><col style="width:17mm">${'<col style="width:11.5mm">'.repeat(12)}<col style="width:9mm"><col style="width:14mm"></colgroup>
    <tr class="h4"><td class="lbl" colspan="2" rowspan="2">取扱店名</td><td colspan="12" rowspan="2" class="big">${esc(v.toriatsukai)}</td><td class="tiny">責任者</td><td class="tiny">営業担当</td></tr>
    <tr class="h5"><td></td><td class="mid">${esc(v.tantou)}</td></tr>
    <tr class="h6"><td class="lbl" colspan="2">スポンサー名</td><td colspan="10" class="sponsor">${esc(sponsor)}</td><td colspan="4" class="tel">TEL：（　　　）</td></tr>
    <tr class="h7"><td class="lbl" colspan="2">配布日</td><td colspan="9" class="big">${d ? `${d.getFullYear()}年　${d.getMonth() + 1}月　${d.getDate()}日号` : '年　　月　　日号'}</td><td colspan="5" class="method">${methods}</td></tr>
    <tr class="h8"><td class="lbl" rowspan="3">折込<br>種別</td><td class="lbl" rowspan="2">チラシ</td>${sizeCells(SIZES_A)}<td colspan="6" class="tiny left">その他サイズ・規定外の形状</td></tr>
    <tr class="h8">${sizeCells(SIZES_B)}<td colspan="6"></td></tr>
    <tr class="h10"><td class="lbl">その他</td><td colspan="14" class="left">　マグネット　・　小冊子（　　　　　ｇ）　・　サンプル（　　　　　ｇ）　・</td></tr>
    <tr class="h11"><td class="lbl">版名</td><td class="lbl">行政区</td><td colspan="12">配布グループ№　<span class="tiny">※部数調整は1エリアのみ・斜め下線箇所はセットでの注文</span></td><td colspan="2">配布部数</td></tr>
    ${groupRows}
    <tr class="h38"><td class="lbl" rowspan="2">搬入日</td><td colspan="3" class="big2">${nd ? `${nd.getMonth() + 1}月${nd.getDate()}日` : ''}</td><td class="big2">${nd ? WEEK[nd.getDay()] : ''}</td><td></td>
      <td colspan="3" rowspan="2" class="small">搬入部数<br>（1～3％の予備要）</td><td colspan="3" rowspan="2" class="big">${fmt(v.nouhinBusu)}</td>
      <td colspan="2" rowspan="2" class="small">配布部数合計</td><td colspan="2" rowspan="2" class="total">${fmt(total)}</td></tr>
    <tr class="h39"><td colspan="5" class="tiny">土・日・祝日は搬入できません</td></tr>
    <tr class="hb"><td class="lbl" rowspan="3">備考</td><td colspan="15" rowspan="3" class="bikou">${esc(v.bikou).replace(/\n/g, '<br>')}</td></tr>
    <tr class="hb"></tr><tr class="hb"></tr>
    <tr class="hb"><td class="lbl" rowspan="3">プロシード<br>使用欄</td><td colspan="15" rowspan="3"></td></tr>
    <tr class="hb"></tr><tr class="hb"></tr>
  </table>
  <div class="foot">2025.10</div>`;

  renderChecks(v, total);
}

$('#sheet').addEventListener('click', (e) => {
  const td = e.target.closest('td.click');
  if (td) toggleGroup(Number(td.dataset.g));
});
form.addEventListener('input', render);
form.addEventListener('change', render);

// ---------- PDF ----------
$('#pdfBtn').addEventListener('click', async () => {
  const btn = $('#pdfBtn');
  btn.disabled = true; btn.textContent = '作成中…';
  try {
    const sheet = $('#sheet');
    sheet.classList.add('printing');
    const canvas = await window.html2canvas(sheet, { scale: 3, backgroundColor: '#ffffff', useCORS: true });
    sheet.classList.remove('printing');
    const { jsPDF } = window.jspdf;
    const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    pdf.addImage(canvas.toDataURL('image/jpeg', 0.95), 'JPEG', 0, 0, 210, 297);
    const v = values();
    const date = (v.orikomiGo || '').replace(/-/g, '');
    const name = `配布物依頼書_${(v.advertiser || state.fileBase || '').replace(/[\\/:*?"<>|\s]/g, '')}_${date}号.pdf`;
    pdf.save(name);
  } catch (e) {
    console.error(e);
    status('PDFの作成に失敗しました：' + (e.message || e), 'error');
  } finally {
    $('#sheet').classList.remove('printing');
    btn.disabled = false; btn.textContent = 'PDFをダウンロード';
  }
});

render();
