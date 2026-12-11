// FAX（PDF・画像）の折込申込書を、中継サーバー（Cloudflare Worker）経由で Claude に読み取らせる
// APIキーは中継サーバーにだけあり、このサイトには入っていません。読み取り指示も中継サーバー側（worker.js）にあります。
import { toDate, normalizeSize, editionFrom } from './parse.js';

export const proxyUrl = () => String(window.ORIKOMI_PROXY_URL || '').trim().replace(/\/$/, '');

function toBase64(buf) {
  let s = '';
  const bytes = new Uint8Array(buf);
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

async function call(path, init) {
  let res;
  try {
    res = await fetch(proxyUrl() + path, init);
  } catch {
    throw new Error('中継サーバーにつながりません（URLの設定かネットワークを確認してください）');
  }
  let body = null;
  try { body = await res.json(); } catch { /* JSONでない */ }
  if (!body) throw new Error(`中継サーバーの応答が読めません（HTTP ${res.status}）`);
  return body;
}

// 接続テスト（料金はかかりません）
export async function testProxy() {
  return call('/health', { method: 'GET' });
}

export async function extractWithClaude(file) {
  if (!proxyUrl()) throw new Error('AI読み取りの接続先（中継サーバー）が設定されていません');
  const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
  const mediaType = isPdf ? 'application/pdf' : (file.type || 'image/jpeg');
  const body = await call('/extract', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ media_type: mediaType, data: toBase64(await file.arrayBuffer()) }),
  });
  if (!body.ok) throw new Error(body.error || '読み取りに失敗しました');
  const j = body.result || {};
  const groups = {};
  (j.groups || []).forEach((g) => { if (g.group && g.count > 0) groups[g.group] = g.count; });
  return {
    edition: editionFrom(j.edition),
    orikomiGo: toDate(j.orikomi_go),
    busu: j.busu || null,
    tanka: j.tanka || null,
    nouhinDate: toDate(j.nouhin_date),
    nouhinBusu: j.nouhin_busu || null,
    advertiser: j.advertiser || '',
    chirashi: j.chirashi || '',
    method: (j.method || '').replace(/\s/g, ''),
    size: normalizeSize(j.size),
    company: j.company || '',
    tantou: j.tantou || '',
    notes: Array.isArray(j.notes) ? j.notes.filter(Boolean) : [],
    groups,
  };
}
