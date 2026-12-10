// FAX（PDF・画像）の折込申込書を Claude API で読み取る（任意機能）
import { toDate, normalizeSize, editionFrom } from './parse.js';

const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['edition', 'orikomi_go', 'busu', 'tanka', 'nouhin_date', 'nouhin_busu', 'advertiser', 'chirashi', 'method', 'size', 'company', 'tantou', 'notes', 'groups'],
  properties: {
    edition: { type: 'string', description: '左上の版名。例：リビング京都西南 → 西南' },
    orikomi_go: { type: 'string', description: '折込号。YYYY-MM-DD または M/D' },
    busu: { type: 'integer', description: '部数' },
    tanka: { type: 'number', description: '単価（円）' },
    nouhin_date: { type: 'string', description: '納品日。YYYY-MM-DD または M/D' },
    nouhin_busu: { type: 'integer', description: '納品部数' },
    advertiser: { type: 'string', description: '広告主' },
    chirashi: { type: 'string', description: 'チラシ内容' },
    method: { type: 'string', description: '配布方法（例：通常）' },
    size: { type: 'string', description: 'サイズ（例：B4）' },
    company: { type: 'string', description: '御社名' },
    tantou: { type: 'string', description: 'ご担当者名' },
    notes: { type: 'array', items: { type: 'string' }, description: 'サイズ欄の下から明細表までの間に書かれた指示（教室住所など）。1件ずつ。印刷済みの定型注意書き（※上記 必要事項…、2026年9月～ など）は除く。なければ空配列' },
    groups: {
      type: 'array',
      description: '明細表で「実施部数」欄に数字が書かれている行だけ',
      items: {
        type: 'object', additionalProperties: false, required: ['group', 'count'],
        properties: { group: { type: 'integer', description: 'グループ番号（3桁）' }, count: { type: 'integer', description: '実施部数' } },
      },
    },
  },
};

const PROMPT = `これは新聞折込（リビング京都）の「折込申込書」です。FAXで届いたため、文字がかすれている場合があります。
JSONスキーマに従って項目を読み取ってください。
- 明細表の「実施部数」列に数字が書かれている行だけを groups に入れてください（「折込部数」列ではありません）。
- 読み取れない項目は空文字か 0 にしてください。推測で埋めないでください。`;

function toBase64(buf) {
  let s = '';
  const bytes = new Uint8Array(buf);
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export async function extractWithClaude(file, apiKey) {
  const { default: Anthropic } = await import('https://cdn.jsdelivr.net/npm/@anthropic-ai/sdk@1.13.0/+esm');
  const client = new Anthropic({ apiKey, dangerouslyAllowBrowser: true });
  const data = toBase64(await file.arrayBuffer());
  const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
  const media = isPdf
    ? { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data } }
    : { type: 'image', source: { type: 'base64', media_type: file.type || 'image/jpeg', data } };

  const res = await client.beta.messages.create({
    model: 'claude-opus-5-5',
    max_tokens: 16000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { format: { type: 'json_schema', schema: SCHEMA } },
    messages: [{ role: 'user', content: [media, { type: 'text', text: PROMPT }] }],
  });
  if (res.stop_reason === 'refusal') throw new Error('読み取りが拒否されました。手入力してください。');
  const text = res.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  const j = JSON.parse(text);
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
