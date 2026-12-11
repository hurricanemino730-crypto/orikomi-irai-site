// 配布物依頼書メーカー用 中継サーバー（Cloudflare Workers）
// 会社の Anthropic API キーはこの Worker の Secret（ANTHROPIC_API_KEY）にだけ置きます。
// サイトからは折込申込書（PDF・画像）だけを受け取り、決まった読み取り指示を付けて Claude に送り、結果の JSON だけを返します。
// 任意の質問を Claude に中継する機能はありません。
//
// 設定（Settings → Variables and Secrets）
//   Secret  ANTHROPIC_API_KEY  会社の Anthropic API キー（必須）
//   Text    ANTHROPIC_MODEL    使うモデル（未設定なら claude-opus-5-5）
//   Text    ALLOWED_ORIGINS    呼び出しを許可するサイト（カンマ区切り。未設定なら https://hurricanemino730-crypto.github.io）

const API_URL = 'https://api.anthropic.com/v1';
const API_VERSION = '2026-10-21';
const DEFAULT_MODEL = 'claude-opus-5-5';
const DEFAULT_ORIGINS = 'https://hurricanemino730-crypto.github.io';
const MAX_BASE64 = 20 * 1024 * 1024; // 約15MBのファイルまで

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
    method: { type: 'string', description: '配布方法（例：通常、集合、戸建）' },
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

const PROMPT = `これは新聞折込（リビング京都）の「折込申込書」（部数表兼申込書）です。FAXで届いたため、文字がかすれている場合があります。
JSONスキーマに従って項目を読み取ってください。
- 明細表の「実施部数」列に数字が書かれている行だけを groups に入れてください（「折込部数」列ではありません）。
- 表紙の申込書と部数表の両方がある場合は、部数表を優先してください。
- 読み取れない項目は空文字か 0 にしてください。推測で埋めないでください。`;

const MEDIA = new Set(['application/pdf', 'image/jpeg', 'image/png', 'image/gif', 'image/webp']);

function corsHeaders(origin) {
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

function json(body, status, origin) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...(origin ? corsHeaders(origin) : {}) },
  });
}

function apiHeaders(env) {
  return {
    'x-api-key': env.ANTHROPIC_API_KEY,
    'anthropic-version': API_VERSION,
    'content-type': 'application/json',
  };
}

async function apiError(res) {
  let msg = `HTTP ${res.status}`;
  try { const j = await res.json(); if (j.error && j.error.message) msg += `：${j.error.message}`; } catch { /* 本文なし */ }
  return msg;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const allowed = (env.ALLOWED_ORIGINS || DEFAULT_ORIGINS).split(',').map((s) => s.trim().replace(/\/$/, '')).filter(Boolean);
    const origin = request.headers.get('Origin') || '';
    const okOrigin = allowed.includes(origin) ? origin : '';

    if (request.method === 'OPTIONS') {
      return okOrigin ? new Response(null, { status: 204, headers: corsHeaders(okOrigin) }) : new Response(null, { status: 403 });
    }
    if (!okOrigin) return json({ ok: false, error: 'このサイトからの呼び出しは許可されていません' }, 403, '');

    const model = env.ANTHROPIC_MODEL || DEFAULT_MODEL;

    // 接続テスト：キーとモデルが使えるかを確認（料金はかかりません）
    if (url.pathname === '/health' && request.method === 'GET') {
      if (!env.ANTHROPIC_API_KEY) return json({ ok: false, step: 1, error: 'ANTHROPIC_API_KEY が登録されていません' }, 200, okOrigin);
      const res = await fetch(`${API_URL}/models/${encodeURIComponent(model)}`, { headers: apiHeaders(env) });
      if (!res.ok) return json({ ok: false, step: 2, model, error: await apiError(res) }, 200, okOrigin);
      return json({ ok: true, model }, 200, okOrigin);
    }

    // 申込書の読み取り
    if (url.pathname === '/extract' && request.method === 'POST') {
      if (!env.ANTHROPIC_API_KEY) return json({ ok: false, error: '中継サーバーに API キーが登録されていません' }, 500, okOrigin);
      let body;
      try { body = await request.json(); } catch { return json({ ok: false, error: '送信データが読めません' }, 400, okOrigin); }
      const mediaType = String(body.media_type || '');
      const data = String(body.data || '');
      if (!MEDIA.has(mediaType)) return json({ ok: false, error: 'PDF か画像（JPEG・PNG）を送ってください' }, 400, okOrigin);
      if (!data || data.length > MAX_BASE64) return json({ ok: false, error: 'ファイルが空か、大きすぎます（15MBまで）' }, 400, okOrigin);

      const media = mediaType === 'application/pdf'
        ? { type: 'document', source: { type: 'base64', media_type: mediaType, data } }
        : { type: 'image', source: { type: 'base64', media_type: mediaType, data } };

      const res = await fetch(`${API_URL}/messages`, {
        method: 'POST',
        headers: { ...apiHeaders(env), 'anthropic-beta': 'server-side-fallback-2026-07-01' },
        body: JSON.stringify({
          model,
          max_tokens: 16000,
          fallbacks: 'default',
          output_config: { format: { type: 'json_schema', schema: SCHEMA } },
          messages: [{ role: 'user', content: [media, { type: 'text', text: PROMPT }] }],
        }),
      });
      if (!res.ok) return json({ ok: false, error: 'AIの呼び出しに失敗しました：' + (await apiError(res)) }, 502, okOrigin);
      const msg = await res.json();
      if (msg.stop_reason === 'refusal') return json({ ok: false, error: '読み取りが拒否されました。手入力してください。' }, 200, okOrigin);
      if (msg.stop_reason === 'max_tokens') return json({ ok: false, error: '読み取り結果が長すぎて途中で切れました。手入力してください。' }, 200, okOrigin);
      const text = (msg.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('');
      try {
        return json({ ok: true, result: JSON.parse(text) }, 200, okOrigin);
      } catch {
        return json({ ok: false, error: '読み取り結果の形式が正しくありません' }, 502, okOrigin);
      }
    }

    return json({ ok: false, error: 'Not found' }, 404, okOrigin);
  },
};
