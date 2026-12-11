# 中継サーバーの設置手順（Cloudflare Workers・無料）

FAX（PDF・画像）のAI読み取りに使う、会社の Anthropic API キーを中継サーバーに置きます。
使う人はキーを入力する必要がありません。所要時間は約10分です。
キーは Cloudflare の画面にだけ入力し、サイトやGitHubには入れません。

## 1. Cloudflare のアカウントを作る
1. https://dash.cloudflare.com/sign-up を開き、メールアドレスとパスワードで登録（無料。カード登録は不要）
2. メールの確認リンクを押す。プランの案内が出ても **Free** のまま進める

## 2. Worker を作る
1. 左のメニュー「Workers & Pages」→「Create」→「Create Worker」
2. 名前を `orikomi-proxy` にして「Deploy」
3. 「Edit code」を開き、中身をすべて消して、このリポジトリの `worker.js` の内容を貼り付ける
4. 右上の「Deploy」を押す

## 3. APIキーなどを登録する
Worker の「Settings」→「Variables and Secrets」で次を追加し、保存（Deploy）します。

| 種類 | 名前 | 値 |
|---|---|---|
| **Secret** | `ANTHROPIC_API_KEY` | 会社の Anthropic API キー（`sk-ant-...`） |
| Text（任意） | `ANTHROPIC_MODEL` | 使うモデル名（未設定なら `claude-opus-5-5`） |
| Text（任意） | `ALLOWED_ORIGINS` | サイトのURL（未設定なら `https://hurricanemino730-crypto.github.io`） |

## 4. サイトにURLを設定する
1. Worker の画面に表示されるURL（`https://orikomi-proxy.○○○.workers.dev`）をコピー
2. リポジトリの `config.js` を開き、`window.ORIKOMI_PROXY_URL = "コピーしたURL";` に書き換えて保存（Commit）
3. 1〜2分後にサイトを開く（Cmd+Shift+R）。「AI読み取り：設定済み」と表示されていれば完了です
4. 「接続テスト」を押して「② API呼び出し OK」になることを確認（接続テストに料金はかかりません）

## 5. 費用の使いすぎを防ぐ
Anthropic Console（https://console.anthropic.com ）の Settings → Limits で、月額の利用上限を設定してください。
キーを差し替えたいときは、Worker の Secret を更新するだけで、サイトの修正は不要です。

## 補足
- 中継サーバーは、折込申込書の読み取り以外の用途には使えない作りです（読み取り指示は `worker.js` の中に固定）。
- `ALLOWED_ORIGINS` 以外のサイトからブラウザで呼び出すと拒否します。ただし合言葉は設けていないため、URLを知った人がブラウザ以外から呼び出すことは防げません。上限額の設定は必ず行ってください。
- `worker.js` を修正したときは、手順2の3〜4（貼り付けて Deploy）をやり直します。
