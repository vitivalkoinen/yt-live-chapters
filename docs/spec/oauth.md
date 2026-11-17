# OAuth

実装: `src/youtube/oauth.ts`（ログイン・トークン管理）, `src/client.ts`（使うクライアントの決定。純粋関数）,
`src/embedded-client.ts`（ビルド時に埋め込まれた値。[build.md](build.md)）

## 方式

- Google Cloud の「デスクトップアプリ」の OAuth クライアントを使う。通常は **作者のクライアントをビルド時に埋め込んだもの**
  （[build.md](build.md)）で、利用者は「ログイン」を押すだけでよい。
  自分のクライアントを使いたい利用者は、設定画面の「詳細設定（任意）」に client ID / secret を入力する（[settings.md](settings.md)）。
- デスクトップアプリの secret は Google も秘密にしきれない前提で扱っている（根拠は [build.md](build.md#配布物の扱い)）。
  埋め込みありの配布物は限られた相手にだけ渡す。
- ループバック方式: `127.0.0.1` のランダムなポートで HTTP サーバーを立て、`redirect_uri=http://127.0.0.1:<port>`。
- PKCE（S256）と `state` を使う。`state` が一致しないリクエストは拒否する。
- `access_type=offline&prompt=consent`（毎回 refresh token を確実にもらう）。
- スコープ: `https://www.googleapis.com/auth/youtube.force-ssl`（読み取りと動画の更新に必要）。
- ブラウザは `streamDeck.system.openUrl` で開く。5 分でタイムアウト。ログイン処理は同時に 1 つだけ。

## 使うクライアントの決定

実装: `src/client.ts`。SDK・fs・fetch を import しない純粋なモジュール。

```ts
export type ClientCredentials = { clientId: string; clientSecret: string };
export type OAuthClient = ClientCredentials & { source: "user" | "embedded" };
export type ResolveClientResult =
	| { ok: true; client: OAuthClient }
	| { ok: false; error: "partial" | "none" };

/** user: 設定画面の詳細設定の値（Config の clientId / clientSecret）。embedded: ビルド時に埋め込まれた値。 */
export function resolveClient(user: ClientCredentials, embedded: ClientCredentials): ResolveClientResult;
```

`user` と `embedded` の各値は、判定の前に前後の空白を除く（`parseConfig` が trim 済みでも、ここでも trim する）。
返す `client` の値も trim 後のもの。

| user の ID | user の secret | embedded（ID と secret が両方空でない） | 結果 |
| --- | --- | --- | --- |
| あり | あり | どちらでも | `{ ok: true, client: { ...user, source: "user" } }` |
| あり | 空 | どちらでも | `{ ok: false, error: "partial" }`（埋め込みに**フォールバックしない**） |
| 空 | あり | どちらでも | `{ ok: false, error: "partial" }` |
| 空 | 空 | はい | `{ ok: true, client: { ...embedded, source: "embedded" } }` |
| 空 | 空 | いいえ（片方でも空） | `{ ok: false, error: "none" }` |

片方だけ入力されているときにエラーにするのは、「自分のクライアントを入れたつもりが、気付かずに作者のクライアントで動く」のを防ぐため。

エラーのときに利用者へ出す文言（`src/client.ts` に定数として置く）:

| error | 文言 |
| --- | --- |
| `partial` | `詳細設定の Client ID と Client Secret は、両方入力するか両方空にしてください` |
| `none` | `OAuth クライアントがありません。詳細設定に Client ID と Client Secret を入力してください` |

## トークン

- global settings ではなく、データフォルダの `token.json` に保存する（[storage.md](storage.md)）。
  理由: 設定画面の sdpi-components が古い global settings を書き戻し、トークンを消してしまうのを防ぐため。
  同じ理由で、**プラグイン側からは global settings を書き込まない**。
- 期限の 60 秒前を過ぎたら refresh token で更新する。更新は同時に 1 つだけ。
- 更新で `invalid_grant` が返ったら `token.json` を消し、未ログインとして扱う（再ログインを促す）。
- ログアウト: `token.json` を消し、refresh token を revoke する（revoke の失敗は無視）。
  クライアントが決められない状態や、トークンの発行元が今のクライアントと違う状態でも、同じように消して revoke する
  （revoke はトークンだけで行え、クライアントの認証は要らない）。

### トークンと発行元のクライアント

refresh token は発行したクライアント（client ID）でしか更新できない。そのため `token.json` に発行元の `client_id` を保存し、
使う前に今のクライアントと比べる。

```ts
/** token の client_id が clientId と一致するとき true。client_id が無い・文字列でない・空のときは false。 */
export function tokenMatchesClient(token: { client_id?: unknown }, clientId: string): boolean;
```

（`src/client.ts` に置く純粋関数。比較は完全一致。trim や大文字小文字の同一視はしない。`clientId` は `resolveClient` が trim 済みのもの。）

- 一致しない → **未ログイン扱い**。`token.json` は消さない（クライアントを元に戻せばそのまま使える）。
  Google にもリクエストしない。次のログインで上書きされる。
- `client_id` の無い `token.json`（この変更より前に保存されたもの）も「一致しない」とみなす。
  発行元を確かめられないため。利用者は一度だけ再ログインになる。
- 作者がクライアント自体を作り直して client ID が変わった場合も、全員が再ログインになる。

### 関数ごとの動作

`embedded` 引数の既定値は `EMBEDDED_CLIENT`（`src/embedded-client.ts`）。

**`login(cfg, openUrl, embedded = EMBEDDED_CLIENT): Promise<void>`**

1. `resolveClient(cfg, embedded)` が失敗 → 上の文言の `Error` で reject。ブラウザは開かず、HTTP サーバーも立てず、fetch もしない。
2. 解決したクライアントの client ID / secret で、認可 URL の `client_id` とトークン交換（`authorization_code`）を行う。
3. 保存する `token.json` に `client_id`（使ったクライアントの ID）を入れる。

**`getAccessToken(cfg, embedded = EMBEDDED_CLIENT): Promise<string>`**

順に判定する。

1. `resolveClient` が失敗 → `NotLoggedInError(上の文言)`。fetch しない。`token.json` は消さない。
2. `token.json` が無い → `NotLoggedInError("ログインしていません")`。
3. `tokenMatchesClient(token, client.clientId)` が false →
   `NotLoggedInError("OAuth クライアントが変わったため、もう一度ログインしてください")`。fetch しない。`token.json` は消さない。
4. 期限まで 60 秒より長い → 保存済みの access token を返す（fetch しない）。
5. それ以外 → 解決したクライアントの ID / secret で refresh。保存するトークンの `client_id` は元の値のまま。
   `invalid_grant` なら `token.json` を消して `NotLoggedInError("ログインの有効期限が切れました。もう一度ログインしてください")`。

**`isLoggedIn(cfg, embedded = EMBEDDED_CLIENT): Promise<boolean>`**

`resolveClient` が成功し、`token.json` があり、`tokenMatchesClient` が true のときだけ true。fetch しない（期限切れかどうかは見ない）。

**`logout(): Promise<void>`** は従来どおり（クライアントは使わない）。

### テスト用の注入点

| 依存 | 差し替え方 |
| --- | --- |
| 埋め込みのクライアント | `login` / `getAccessToken` / `isLoggedIn` の第 3・第 2・第 2 引数 `embedded` に渡す。ビルド時の置換に依存しない |
| 詳細設定の値 | `cfg.clientId` / `cfg.clientSecret`（空文字列なら未入力） |
| Google のトークン / revoke エンドポイント | `globalThis.fetch` を差し替える |
| データフォルダ | `XDG_DATA_HOME`（Windows / macOS 以外）を一時ディレクトリにする（[storage.md](storage.md)） |
| ブラウザ | `login` の `openUrl` 引数 |

`src/embedded-client.ts` は置換が無い環境では空文字列を返す（[build.md](build.md#埋め込みの仕組み)）ので、
テストで `embedded` を省略すると「埋め込みなし」として動く。

## Google 側の制約

利用者向けの手順は `docs/google-cloud-setup.md`。作者のクライアントを共有する前提での注意:

| 事項 | 内容 | 根拠 |
| --- | --- | --- |
| テスト状態の利用者 | 同意画面が「テスト」だと、同意画面に登録したテストユーザー（最大 100 人）だけが使う前提。共有相手を使わせるには、その人の Google アカウントを登録する | <https://support.google.com/cloud/answer/15549945>（100 人の上限は確認済み。**要確認**: 未登録のアカウントがログインしたときの画面・エラーの文言） |
| テスト状態の失効 | refresh token が 7 日で失効する（スコープが名前・メール・プロフィールだけの場合を除く）。失効すると refresh が `invalid_grant` になり、上の処理で未ログインになる | <https://developers.google.com/identity/protocols/oauth2>（"refresh token expiring in 7 days"） |
| 本番・未審査 | 「本番」に公開すれば任意の Google アカウントでログインできる。機密性の高いスコープを未審査で使うと、同意の前に「確認されていません」の画面が出て、新規ユーザーは合計 100 人まで | <https://support.google.com/cloud/answer/7454865>（"limited to 100 new users until it is verified"）、<https://support.google.com/cloud/answer/15549945> |
| スコープの区分 | `youtube.force-ssl` は「機密性の高い（sensitive）スコープ」とされる | **要確認**: Google の公式のスコープ一覧での区分は確認できていない（Google の開発者フォーラムの事例と第三者の説明のみ）。実際に未審査で本番公開したときに警告画面が出るかで確かめる |
| クォータ | クォータはプロジェクト単位。既定 1 日 10,000 units を、作者のクライアントの利用者全員で共有する。書き込みはふつう 50 units（`videos.update` は 50） | <https://developers.google.com/youtube/v3/getting-started>, <https://developers.google.com/youtube/v3/determine_quota_cost> |
| secret の扱い | デスクトップアプリは public client で secret を秘密にできない | <https://developers.google.com/identity/protocols/oauth2/native-app> |

少人数の共有では、同意画面を「本番」に公開し、審査は受けずに運用する（7 日ごとの再ログインとテストユーザー登録が要らなくなる）。
