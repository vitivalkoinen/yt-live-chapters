# YT Live Chapters（Stream Deck プラグイン）

YouTube Live の配信中に Stream Deck のボタンを押して「ここからチャプター」という位置を記録し、
配信が終わったらボタン 1 つでアーカイブ動画の概要欄にチャプターを書き込みます。

- 配信中は時刻を記録するだけです。チャプター名は後から付けられます。
- 時刻は YouTube 側の配信開始時刻を基準にするので、アーカイブの位置とずれにくくなっています。
- ボタンを押すまでの反応の遅れや、配信の送信遅延を補正できます。

## 必要なもの

- Stream Deck アプリ 7.1 以上（Windows 10 以上 / macOS 12 以上）
- 配信に使う Google アカウント

Google Cloud の設定は要りません（作者の設定を使います）。自分の Google Cloud の OAuth クライアントを使いたい場合だけ
[docs/google-cloud-setup.md](docs/google-cloud-setup.md) を見てください。

## インストール

作者から受け取った `.streamDeckPlugin` ファイルをダブルクリックすると、Stream Deck アプリに追加されます。

- このファイルは公開していません。**他の人に渡さないでください**（作者の Google Cloud の設定が入っているため）。
- 自分でビルドする場合は [開発](#開発) を見てください。

## 初期設定

1. Stream Deck アプリで「YT Live Chapters」の **Mark** と **Publish** をキーに置きます。
2. どちらかのキーを選び、設定欄の **ログイン** を押します。
3. ブラウザが開くので、配信に使う Google アカウントでログインして許可します。
   「状態」が「ログイン済み」になれば完了です。

ログインの途中で「このアプリは Google で確認されていません」と表示されることがあります。
作者が個人で用意したもので Google の審査を受けていないためです。**詳細** → **（アプリ名）に移動** で進んでください。
ログインできないとき（「アクセスをブロック」など）は作者に連絡してください（作者の側で、あなたのアカウントの登録が必要なことがあります）。

## 使い方

1. **配信中**: チャプターを区切りたいところで **Mark** を押します。
   キーには記録した数と最後の位置（例 `3` / `12:34`）が表示されます。
2. **配信後**: **Publish** を押すと、アーカイブの概要欄の末尾にチャプターが追記されます。
   名前を付けていないチャプターは「チャプター 1」「チャプター 2」…になります。
3. **名前を付ける**: YouTube Studio で概要欄を直接編集するか、記録ファイルを編集してからもう一度 Publish します。
   → [docs/usage.md](docs/usage.md)

キーに ⚠ が出たときは、設定欄の「状態」に理由が表示されます。→ [docs/usage.md#うまくいかないとき](docs/usage.md#うまくいかないとき)

### 設定項目

| 項目 | 既定 | 説明 |
| --- | --- | --- |
| 巻き戻し秒 | 5 | 押した位置より何秒前からチャプターを始めるか（反応の遅れの分） |
| 遅延補正秒 | 0 | 記録とアーカイブのずれの補正。合わせ方: [docs/calibration.md](docs/calibration.md) |
| 詳細設定（任意）: Client ID / Client Secret | 空 | 自分の OAuth クライアントを使う場合だけ入力します。空なら内蔵のものを使います。→ [docs/google-cloud-setup.md](docs/google-cloud-setup.md) |

### YouTube のチャプターの条件

チャプターは「先頭が 00:00」「3 つ以上」「それぞれ 10 秒以上」のときだけ YouTube に表示されます。
このプラグインは自動で 00:00 を補い、前のチャプターから 10 秒未満の記録は捨てます。
それでも 3 つに届かないときは書き込みません。

## 注意

- 7 日ごとにログインが切れる場合は、Google Cloud 側の設定が「テスト」のままです。作者（自分のクライアントを使っている場合は自分）が
  「本番」に切り替えると直ります。→ [docs/google-cloud-setup.md](docs/google-cloud-setup.md#7-日ごとのログインをなくす本番に公開する)
- YouTube の API の 1 日の使用量の上限は、同じプラグインを使う全員で共有しています。Publish は 1 回でその約 0.5% を使うので、
  必要なときだけ押してください（Mark はほとんど使いません）。
- 概要欄にすでにチャプター（`00:00` で始まる行）がある動画には書き込みません。

## 開発

```sh
npm install
npm test
npm run build
npm run deploy   # WSL から Windows の Stream Deck へ配置
```

ビルドすると、リポジトリ直下の `oauth-client.json`（git 管理外。Google Cloud からダウンロードした OAuth クライアントの JSON。
見本は `oauth-client.example.json`）か、環境変数 `YTLC_OAUTH_CLIENT_ID` / `YTLC_OAUTH_CLIENT_SECRET` の値がプラグインに埋め込まれます。
どちらも無ければ埋め込みなしでビルドされ、設定欄の詳細設定に入力して使います。
埋め込んだビルド（`.streamDeckPlugin`）は client secret を含むので、渡す相手を限ってください。→ [docs/spec/build.md](docs/spec/build.md)

開発の進め方と仕様は [CLAUDE.md](CLAUDE.md) と [docs/spec/](docs/spec/README.md) を参照してください。
