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
{ "access_token": "...", "refresh_token": "...", "expires_at": 1795000000000, "scope": "..." }
```

`expires_at` は access token の有効期限（epoch ms）。

## sessions/&lt;broadcastId&gt;.json

```json
{
  "broadcastId": "abcdefghijk",
  "title": "配信タイトル",
  "actualStartTime": "2026-11-17T10:00:00Z",
  "marks": [{ "t": 125, "label": "" }],
  "publishedBlock": null,
  "lastConfirmedAt": "2026-11-17T11:23:45.000Z"
}
```

| 項目 | 意味 |
| --- | --- |
| `marks[].t` | アーカイブ先頭からの秒数（記録時に補正済み） |
| `marks[].label` | チャプター名。ユーザーが手で編集する。空なら既定名 |
| `publishedBlock` | 前回概要欄に書き込んだブロック。未反映なら `null` |
| `lastConfirmedAt` | 最後に API で配信中と確認できた時刻。キャッシュの有効判定に使う |

`broadcastId` はファイル名に使うので `[A-Za-z0-9_-]` のみ許可する。
「最新のセッション」は `actualStartTime` が一番新しいもの。
