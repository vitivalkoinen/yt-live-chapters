# YT Live Chapters（Stream Deck プラグイン）

YouTube Live の配信中に Stream Deck のボタンを押して「ここからチャプター」という位置を記録し、
配信が終わったらボタン 1 つでアーカイブ動画の概要欄にチャプターを書き込みます。

- 配信中は時刻を記録するだけです。チャプター名は後から付けられます。
- 時刻は YouTube 側の配信開始時刻を基準にするので、アーカイブの位置とずれにくくなっています。
- ボタンを押すまでの反応の遅れや、配信の送信遅延を補正できます。

## 必要なもの

- Stream Deck アプリ 7.1 以上（Windows 10 以上 / macOS 12 以上）
- YouTube Data API を使うための Google Cloud の OAuth クライアント（無料）
  → 作り方: [docs/google-cloud-setup.md](docs/google-cloud-setup.md)

## インストール

まだ配布用のパッケージはありません。開発者向けの手順でビルドして入れてください（[開発](#開発)）。

## 初期設定

1. Stream Deck アプリで「YT Live Chapters」の **Mark** と **Publish** をキーに置きます。
2. どちらかのキーを選び、設定欄に **Client ID** と **Client Secret** を入力します。
3. **ログイン** を押すとブラウザが開くので、配信に使う Google アカウントでログインして許可します。
   「状態」が「ログイン済み」になれば完了です。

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

### YouTube のチャプターの条件

チャプターは「先頭が 00:00」「3 つ以上」「それぞれ 10 秒以上」のときだけ YouTube に表示されます。
このプラグインは自動で 00:00 を補い、前のチャプターから 10 秒未満の記録は捨てます。
それでも 3 つに届かないときは書き込みません。

## 注意

- Google Cloud の OAuth 同意画面が「テスト」のままだと、**7 日ごとにログインし直す**必要があります。
  → [docs/google-cloud-setup.md](docs/google-cloud-setup.md#7-日ごとのログインをなくす)
- 概要欄にすでにチャプター（`00:00` で始まる行）がある動画には書き込みません。

## 開発

```sh
npm install
npm test
npm run build
npm run deploy   # WSL から Windows の Stream Deck へ配置
```

開発の進め方と仕様は [CLAUDE.md](CLAUDE.md) と [docs/spec/](docs/spec/README.md) を参照してください。
