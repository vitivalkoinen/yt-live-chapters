# 設定画面（Property Inspector）

実装: `com.vitivalkoinen.ytlivechapters.sdPlugin/ui/settings.html`（sdpi-components v4）、`src/config.ts`、`src/plugin.ts`

Mark / Publish で同じ画面を共有し、値はすべて **global settings**（`global` 属性）。

| 項目 | キー | 型（保存時） | 既定 |
| --- | --- | --- | --- |
| Client ID | `clientId` | string | — |
| Client Secret | `clientSecret` | string（sdpi-password） | — |
| 巻き戻し秒 | `rewindSec` | string（数値として解釈） | 5 |
| 遅延補正秒 | `delaySec` | string（数値として解釈、負も可） | 0 |

sdpi の textfield は文字列で保存するので、`parseConfig` で数値に変換する。空・解釈不能なら既定値。
プラグインは global settings を読むだけで書き込まない（[oauth.md](oauth.md)）。

ボタン: ログイン / ログアウト / データフォルダを開く。状態欄: ログイン状態・最後のメッセージ・データフォルダのパス。

## PI → プラグイン（sendToPlugin）

`SDPIComponents.streamDeckClient.send("sendToPlugin", { event })`

| event | 動作 |
| --- | --- |
| `getStatus` | 状態を送り返す（PI 表示時に送る） |
| `login` | ブラウザでログイン（[oauth.md](oauth.md)） |
| `logout` | ログアウト |
| `openDataDir` | データフォルダを作成して開く |

## プラグイン → PI（sendToPropertyInspector）

```json
{ "event": "status", "loggedIn": true, "message": "18:00:01 Mark 02:05（3 件目）", "dataDir": "C:\\Users\\...\\yt-live-chapters" }
```

Mark / Publish の結果もこのメッセージで送る（PI が開いていなければ捨てられる）。
