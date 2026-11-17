# ビルドと OAuth クライアントの埋め込み

実装: `rollup.config.mjs`, `src/embedded-client.ts`（ビルド時に値が入る）, `src/client.ts`（使うクライアントの決定。[oauth.md](oauth.md#使うクライアントの決定)）

作者が作った「デスクトップアプリ」の OAuth クライアント（client ID / secret）を、ビルド時に bundle
（`com.vitivalkoinen.ytlivechapters.sdPlugin/bin/plugin.js`）へ埋め込む。利用者は client ID / secret を入力しなくてよい。

**埋め込む値は git に入れない。** 値はビルド時に、git 管理外の入力（環境変数かファイル）から読む。

## 入力

次の順に探し、最初に見つかったものを使う。

| 優先 | 入力 | 形式 |
| --- | --- | --- |
| 1 | 環境変数 `YTLC_OAUTH_CLIENT_ID` と `YTLC_OAUTH_CLIENT_SECRET` | 文字列（前後の空白は除く） |
| 2 | リポジトリ直下の `oauth-client.json` | Google Cloud の「JSON をダウンロード」で得られる形式（下記） |
| — | どちらも無い | 埋め込みなし（空文字列）でビルドする |

`oauth-client.json` は Google Cloud コンソールの OAuth クライアントの画面からダウンロードした JSON を、
そのまま名前を変えて置けばよい形式にする。読むのは `installed.client_id` と `installed.client_secret` だけで、他の項目は無視する。

```json
{
  "installed": {
    "client_id": "123456789012-xxxxxxxx.apps.googleusercontent.com",
    "client_secret": "GOCSPX-xxxxxxxxxxxxxxxx"
  }
}
```

- `oauth-client.json` は `.gitignore` に入れる。
- 形式の見本として `oauth-client.example.json`（値はダミー。上の例と同じ形）をコミットする。
  中身が見本のダミー値のままかは判定しない（ダミーのまま使うとログイン時に Google がエラーを返す）。

### 判定の規則（ビルドを失敗させるかどうか）

| 状況 | 動作 |
| --- | --- |
| 環境変数が 2 つとも空でない | 環境変数の値を埋め込む。`oauth-client.json` は読まない |
| 環境変数が片方だけ空でない | **ビルド失敗**（どちらの変数が足りないかを表示） |
| 環境変数が 2 つとも未設定・空で、`oauth-client.json` が無い | 埋め込みなしでビルドし、**警告**を 1 行出す（`OAuth クライアントが埋め込まれていません。…`） |
| `oauth-client.json` が JSON として読めない | **ビルド失敗** |
| `oauth-client.json` に `installed.client_id` か `installed.client_secret` が無い・空・文字列でない | **ビルド失敗**（`"web"` 形式のクライアントの JSON もここに入る。デスクトップアプリのクライアントを作り直す） |
| `oauth-client.json` が正しい | その値を埋め込む |

埋め込みなしでもビルドを通すのは、`npm run typecheck` / `npm test` / 自分のクライアントを使う開発者のビルドを妨げないため。
埋め込みなしの bundle は、詳細設定に client ID / secret を入力すれば動く（入力しなければログイン時にエラー。[oauth.md](oauth.md#使うクライアントの決定)）。

ビルドログ・エラーメッセージに **secret の値を出さない**（client ID は出してよい）。

## 埋め込みの仕組み

- `@rollup/plugin-replace`（devDependencies に追加）で、ソース中のプレースホルダーを JSON 文字列リテラルに置き換える。
  `preventAssignment: true`。プレースホルダーは次の 2 つ:
  - `__YTLC_EMBEDDED_CLIENT_ID__`
  - `__YTLC_EMBEDDED_CLIENT_SECRET__`
- 置き換えは毎回行う。埋め込みなしのときは `""` に置き換える。
- 入力の読み取りと上の判定は `rollup.config.mjs`（または `scripts/` の小さなモジュール）で、rollup の設定を作る前に行う。
  判定はファイル・環境変数を引数で受け取る関数にしておくと確かめやすい（テストは必須ではない）。
- watch モードでは `oauth-client.json` も `addWatchFile` の対象にする（無くてもエラーにしない）。

`src/embedded-client.ts` はプレースホルダーを読むだけのモジュールにする。置き換えのない環境（`node --test` の型ストリッピング、
`tsc --noEmit`）でも読み込めるよう、`typeof` で守る:

```ts
declare const __YTLC_EMBEDDED_CLIENT_ID__: string;
declare const __YTLC_EMBEDDED_CLIENT_SECRET__: string;

/** ビルド時に埋め込まれた OAuth クライアント。埋め込みなしなら空文字列。 */
export const EMBEDDED_CLIENT: { clientId: string; clientSecret: string } = {
	clientId: typeof __YTLC_EMBEDDED_CLIENT_ID__ === "string" ? __YTLC_EMBEDDED_CLIENT_ID__ : "",
	clientSecret: typeof __YTLC_EMBEDDED_CLIENT_SECRET__ === "string" ? __YTLC_EMBEDDED_CLIENT_SECRET__ : "",
};
```

テストでは `EMBEDDED_CLIENT` に頼らず、埋め込みの値を引数で渡す（[oauth.md](oauth.md#テスト用の注入点)）。

## 配布物の扱い

- `npm run build` の後、`npx streamdeck pack com.vitivalkoinen.ytlivechapters.sdPlugin` で `.streamDeckPlugin` を作る
  （`*.streamDeckPlugin` と `*.sdPlugin/bin` は `.gitignore` 済み）。
- **埋め込みありの `bin/plugin.js` と `.streamDeckPlugin` には client secret が平文で入る。** 渡すのは作者が選んだ相手だけにし、
  公開の場所（GitHub Releases、公開のダウンロードリンク、Marketplace など）には置かない。
- 根拠: Google はデスクトップアプリを「秘密を保てない public client」として扱っている
  （"Desktop apps are public clients and cannot keep secrets confidential." /
  "the client secret is obviously not treated as a secret"。
  <https://developers.google.com/identity/protocols/oauth2/native-app>, <https://developers.google.com/identity/protocols/oauth2>）。
  つまり secret が漏れても、それだけで利用者のアカウントにアクセスされるわけではない（ログインには利用者本人の同意が要る）。
  それでも公開しないのは、(1) 他人がこのクライアントの名前で同意画面を出せる、(2) API の使用量（1 日のクォータ）が
  プロジェクト全体で共有されるため、他人に使われると利用者全員の Publish が止まりうる、(3) 未審査アプリの利用者数の上限を消費する、ため。
- 漏れた・漏れた疑いがあるとき: Google Cloud でクライアントの secret を作り直し（新しい secret を追加して古い secret を無効にする）、
  ビルドし直して配り直す。client ID が同じなら利用者の `token.json` はそのまま使える見込み（**要確認**: secret の交換後も、
  同じ client ID で発行済みの refresh token が新しい secret で更新できること）。
  クライアント自体を作り直した場合は client ID が変わるので、利用者全員が再ログインになる（[oauth.md](oauth.md#トークンと発行元のクライアント)）。

## Google Cloud 側の運用（作者のクライアント）

利用者向けの手順は `docs/google-cloud-setup.md`。要点:

- 同意画面が「テスト」状態の間は、ログインできるのは同意画面に登録したテストユーザー（最大 100 人）だけで、
  refresh token は 7 日で失効する。共有相手が使うには、作者がその人の Google アカウントをテストユーザーに登録する必要がある。
- 「本番」に公開すれば誰でもログインできる。未審査の場合、ログイン時に「Google で確認されていません」の画面が出て、
  利用者は 100 人まで（未確認アプリの画面を出したあとの新規ユーザー数の合計）。少人数の共有はこれで運用し、審査は受けない。
- API のクォータは **プロジェクトごと**（既定 1 日 10,000 units）なので、作者のクライアントを使う利用者全員で共有する。
  Publish 1 回 = `videos.list` 1 + `videos.update` 50 = 51 units（[youtube-api.md](youtube-api.md)）。全員合わせて 1 日 190 回程度が上限。
  Mark は 1 回 1 unit。

根拠と確認状況は [oauth.md](oauth.md#google-側の制約) を参照。
