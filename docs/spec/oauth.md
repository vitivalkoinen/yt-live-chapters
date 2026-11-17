# OAuth

実装: `src/youtube/oauth.ts`

## 方式

- Google Cloud で「デスクトップアプリ」の OAuth クライアントを作る。client ID / secret はユーザーが設定画面に入力する
  （デスクトップアプリの secret は機密扱いではないが、配布物には含めない）。
- ループバック方式: `127.0.0.1` のランダムなポートで HTTP サーバーを立て、`redirect_uri=http://127.0.0.1:<port>`。
- PKCE（S256）と `state` を使う。`state` が一致しないリクエストは拒否する。
- `access_type=offline&prompt=consent`（毎回 refresh token を確実にもらう）。
- スコープ: `https://www.googleapis.com/auth/youtube.force-ssl`（読み取りと動画の更新に必要）。
- ブラウザは `streamDeck.system.openUrl` で開く。5 分でタイムアウト。ログイン処理は同時に 1 つだけ。

## トークン

- global settings ではなく、データフォルダの `token.json` に保存する（[storage.md](storage.md)）。
  理由: 設定画面の sdpi-components が古い global settings を書き戻し、トークンを消してしまうのを防ぐため。
  同じ理由で、**プラグイン側からは global settings を書き込まない**。
- 期限の 60 秒前を過ぎたら refresh token で更新する。更新は同時に 1 つだけ。
- 更新で `invalid_grant` が返ったら `token.json` を消し、未ログインとして扱う（再ログインを促す）。
- ログアウト: `token.json` を消し、refresh token を revoke する（revoke の失敗は無視）。

## 注意

Google Cloud の OAuth 同意画面が「テスト」状態だと、refresh token が 7 日で失効する。
長く使うなら同意画面を「本番」にする（個人利用なら審査なしで「未確認のアプリ」警告が出るだけ）。利用者向けの説明は `docs/google-cloud-setup.md`。
