# データの保存場所

実装: `src/store.ts`

| OS | パス |
| --- | --- |
| Windows | `%APPDATA%\yt-live-chapters\` |
| macOS | `~/Library/Application Support/yt-live-chapters/` |
| その他（開発用） | `$XDG_DATA_HOME/yt-live-chapters/`（既定 `~/.local/share/...`） |

書き込みは一時ファイルに書いてから rename する（途中で落ちても壊れない）。
セッションの更新はプロセス内で直列化する。

## token.json

```json
{
  "access_token": "...",
  "refresh_token": "...",
  "expires_at": 1795000000000,
  "scope": "...",
  "client_id": "123456789012-xxxxxxxx.apps.googleusercontent.com"
}
```

| 項目 | 意味 |
| --- | --- |
| `expires_at` | access token の有効期限（epoch ms） |
| `scope` | 任意。Google が返した値 |
| `client_id` | このトークンを発行したクライアントの ID。ログイン時に保存し、refresh では元の値を保つ |

型（`src/store.ts` の `StoredToken`）では `client_id?: string`（任意）とする。この項目の無い古い `token.json` も読めること。
読み込み（`loadToken`）は中身を検証しない。`client_id` の有無・一致は `src/client.ts` の `tokenMatchesClient` で判定し、
無ければ未ログイン扱い（[oauth.md](oauth.md#トークンと発行元のクライアント)）。

client secret は `token.json` に保存しない。

## sessions/&lt;broadcastId&gt;.json

```json
{
  "broadcastId": "abcdefghijk",
  "title": "配信タイトル",
  "actualStartTime": "2026-11-17T10:00:00Z",
  "marks": [{ "t": 125, "label": "" }],
  "publishedBlock": null,
  "durationSec": null,
  "lastConfirmedAt": "2026-11-17T11:23:45.000Z"
}
```

| 項目 | 意味 |
| --- | --- |
| `marks[].t` | アーカイブ先頭からの秒数（記録時に補正済み） |
| `marks[].label` | チャプター名。ユーザーが手で編集する。空なら既定名 |
| `publishedBlock` | 前回概要欄に書き込んだブロック。未反映なら `null` |
| `durationSec` | 最後に Publish が成功したときの動画の長さ（秒）。分からなければ `null`。Publish キーの状態表示で使う（[publish-state.md](publish-state.md)） |
| `lastConfirmedAt` | 最後に API で配信中と確認できた時刻。キャッシュの有効判定に使う |

型（`Session`）では `durationSec?: number | null`（任意）とする。この項目の無い古いセッションも読めること。
Mark が新しく作るセッションでは `null` にする。Publish 成功時だけ書き込み、Mark は今の値を変えない。

`broadcastId` はファイル名に使うので `[A-Za-z0-9_-]` のみ許可する。

`sessions/` フォルダのパスを返す `sessionsDir()` を export する（フォルダ監視で使う。[publish-state.md](publish-state.md)）。
「最新のセッション」は `actualStartTime` が一番新しいもの。
