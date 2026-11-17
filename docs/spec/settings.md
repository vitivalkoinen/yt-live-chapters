# 設定画面（Property Inspector）

実装: `com.vitivalkoinen.ytlivechapters.sdPlugin/ui/settings.html`（sdpi-components v4）、`src/config.ts`、`src/plugin.ts`

Mark / Publish で同じ画面を共有し、値はすべて **global settings**（`global` 属性）。

| 項目 | キー | 型（保存時） | 既定 | 置き場所 |
| --- | --- | --- | --- | --- |
| 巻き戻し秒 | `rewindSec` | string（数値として解釈） | 5 | 通常 |
| 遅延補正秒 | `delaySec` | string（数値として解釈、負も可） | 0 | 通常 |
| Client ID | `clientId` | string | 空 | 詳細設定（任意） |
| Client Secret | `clientSecret` | string（sdpi-password） | 空 | 詳細設定（任意） |

sdpi の textfield は文字列で保存するので、`parseConfig` で数値に変換する。空・解釈不能なら既定値。
プラグインは global settings を読むだけで書き込まない（[oauth.md](oauth.md)）。

ボタン: ログイン / ログアウト / データフォルダを開く。状態欄: ログイン状態・使うクライアント・最後のメッセージ・データフォルダのパス。

### 詳細設定（任意）

Client ID / Client Secret は、自分の OAuth クライアントを使いたい人だけが入力する欄。
画面の一番下に「詳細設定（任意）」としてまとめ、既定では折りたたむ（`<details>` / `<summary>` など）。
説明として「自分の Google Cloud の OAuth クライアントを使う場合だけ入力。空なら内蔵のクライアントを使います」を添える。

- 両方入力 → そのクライアントを使う。片方だけ → ログイン時などにエラー。両方空 → ビルド時に埋め込まれたクライアントを使う
  （規則は [oauth.md](oauth.md#使うクライアントの決定)）。
- 値を変えると、それまでのログインは発行元のクライアントが違うので未ログイン扱いになる（[oauth.md](oauth.md#トークンと発行元のクライアント)）。
  PI は値の変更でプラグインに何も送らないので、状態欄の表示は次に `getStatus` を送ったとき（PI を開き直したとき）や
  Mark / Publish の結果を送ったときに変わる。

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
{ "event": "status", "loggedIn": true, "client": "embedded", "message": "18:00:01 Mark 02:05（3 件目）", "dataDir": "C:\\Users\\...\\yt-live-chapters" }
```

| 項目 | 意味 |
| --- | --- |
| `loggedIn` | `isLoggedIn(cfg)` の結果（[oauth.md](oauth.md#関数ごとの動作)）。クライアントが決まらない・発行元が違うときも `false` |
| `client` | `resolveClient` の結果。`"embedded"`（内蔵）/ `"user"`（詳細設定）/ `"partial"`（片方だけ入力）/ `"none"`（どちらも無い） |

PI の状態欄の表示: `ログイン済み` / `未ログイン` の次の行に `クライアント: 内蔵` / `クライアント: 詳細設定` /
`クライアント: 詳細設定が片方だけ入力されています` / `クライアント: なし（詳細設定に入力してください）`。

Mark / Publish の結果もこのメッセージで送る（PI が開いていなければ捨てられる）。
