# CLAUDE.md

YouTube Live の配信中に Stream Deck のボタンでタイムスタンプを記録し、配信後にアーカイブの概要欄へ
チャプターとして書き込む Stream Deck プラグイン（SDK v3 / TypeScript / rollup）。

## 開発の進め方（TDD・エージェント分担）

機能の追加・変更は、次の順でサブエージェント（`.claude/agents/`）に任せる。メインのエージェントは指揮役で、
各段階の結果を確認して次に渡す。自分でまとめて実装しない。

| 段階 | エージェント | 触ってよい場所 | 終わりの条件 |
| --- | --- | --- | --- |
| 1. 設計 | `designer` | `docs/spec/` | 仕様と「テストすべき振る舞い」の一覧ができた |
| 2. テスト作成（red） | `test-writer` | `test/` | 新しいテストが期待どおりの理由で失敗する |
| 3. 実装（green → refactor） | `implementer` | `src/`, `*.sdPlugin/`, `scripts/` | `npm run typecheck && npm test && npm run build` が通る |

- 段階の途中で仕様の不足・矛盾が見つかったら、その場で埋めずに 1 に戻す。
- 利用者向けの説明（`README.md`, `docs/*.md`）は、利用者から見た動作や手順が変わったときに更新する。

### 変更の大きさで流れを選ぶ（トークンの節約）

エージェントは起動のたびに CLAUDE.md・仕様・ソースを読み直すので、段階を増やすほどトークンを使う。

| 変更 | 流れ | 例 |
| --- | --- | --- |
| 仕様に関わる機能の追加・変更 | 3 段階（`designer` → `test-writer` → `implementer`） | OAuth の方式変更、Publish キーの状態表示 |
| 仕様を変えない小さな修正 | `implementer` 1 体の「小さな修正モード」（先に失敗するテストを足し、red を確かめてから直す） | 境界値の誤り、例外処理の漏れ、文言 |
| 定型作業 | `model: haiku` で起動したエージェント、またはメインが直接 | アイコンの書き出し、依存の更新 |
| ドキュメントだけの変更 | メインが直接 | 誤字、手順の追記 |

エージェントへの依頼の仕方:
- 前の段階の結果（`designer` の「テストすべき振る舞い」など）と、読むべきファイルを指定して渡す。全体を探させない。
- 報告は「コミットのハッシュ、テストの結果、判断が要る点」に絞らせる。
- 終わったエージェントへの追加の依頼は、新しく起動せず SendMessage で続けさせる（読み込んだ内容を引き継げる）。

### コミット

各エージェントは、自分の段階が終わったら **機能ごとに** コミットする（複数の機能をまとめない）。
自分の担当範囲のファイルだけを `git add` する（`git add -A` は使わない）。

| エージェント | メッセージの形 | 例 |
| --- | --- | --- |
| `designer` | `docs(spec): ...` | `docs(spec): store のテスト用の注入点を定義` |
| `test-writer` | `test: ...` | `test: store のセッション読み書き` |
| `implementer` | `feat: ...` / `fix: ...` / `refactor: ...` | `fix: 前回ブロックが見つからないときに中止する` |

- red の段階のテスト（失敗するテスト）もコミットしてよい。コミットメッセージ本文に「red: 実装待ち」と書く。
- 本文の最後に `Co-Authored-By` 行を付ける。

## ドキュメントの置き場所

| 場所 | 対象 | 内容 |
| --- | --- | --- |
| `README.md` | 利用者 | 概要、インストール、使い方の要点 |
| `docs/*.md` | 利用者 | 詳しい手順（Google Cloud の設定、キャリブレーションなど） |
| `docs/spec/` | 開発者 | 開発仕様。**動作の正はここ**。目次は `docs/spec/README.md` |
| `docs/adr/` | 開発者 | ADR（決定の理由の記録）。一覧は `docs/adr/README.md` |

## ADR

- 方式の選択など、覆すと影響の大きい決定をしたら `docs/adr/` に ADR を足す。仕様は「どう動くか」、ADR は「なぜそう決めたか」。
- 書き方は [docs/adr/adr-authoring.md](docs/adr/adr-authoring.md)、雛形は [docs/adr/000-format.md](docs/adr/000-format.md)。
  既存の決定と食い違う変更の前に、関係する ADR を読む。ADR はドキュメントだけの変更として扱い、コミットは `docs(adr): ...`。

## コマンド

```sh
npm run build      # rollup → com.vitivalkoinen.ytlivechapters.sdPlugin/bin/plugin.js
npm run typecheck  # tsc --noEmit
npm test           # node --test（Node の型ストリッピングで test/*.test.ts を直接実行）
npm run deploy     # build + scripts/deploy.sh（WSL → Windows の Plugins フォルダへ rsync + 再起動ディープリンク）
npx streamdeck validate com.vitivalkoinen.ytlivechapters.sdPlugin   # manifest の検証
```

## 構成

```
src/plugin.ts          エントリ。アクション登録と PI からのメッセージ処理
src/config.ts          global settings の型・既定値・パース
src/timing.ts          時刻計算（純粋関数）
src/chapters.ts        チャプターの正規化・整形・概要欄マージ（純粋関数）
src/live.ts            配信中の配信の特定とキャッシュへのフォールバック
src/store.ts           データフォルダ（token.json / sessions/*.json）
src/status.ts          PI への状態送信
src/youtube/oauth.ts   ループバック + PKCE、トークン更新
src/youtube/api.ts     liveBroadcasts.list / videos.list / videos.update
src/actions/{mark,publish}.ts
test/*.test.ts         ユニットテスト
com.vitivalkoinen.ytlivechapters.sdPlugin/  manifest.json, ui/settings.html, imgs/
```

## 規約・注意

- 純粋なロジックは副作用の無いモジュールに置き、SDK・fs・fetch を持ち込まない。
- テストは `../src/xxx.ts` のように拡張子付きで import する（Node の型ストリッピング）。`src/` 内の import は拡張子なし。
  デコレーターを使うモジュール（`src/actions/*`）はテストから直接 import できない。
- **プラグインから global settings を書き込まない。** sdpi-components の書き戻しと競合するため。トークンは `token.json`。
- `videos.update part=snippet` は snippet 全置換。title / categoryId / tags / 言語を必ず送り返す。
- ログレベルは `info`。トークンなどの秘密情報をログに出さない。

## 開発環境

- WSL2 で開発し、Stream Deck は Windows 側（`/mnt/c/Users/viti/AppData/Roaming/Elgato/StreamDeck/`）。
- Stream Deck のログ: `.../StreamDeck/logs/StreamDeck.log`、プラグインのログ: `.../Plugins/<uuid>.sdPlugin/logs/`。
- 再起動ディープリンク `streamdeck://plugins/restart/<uuid>` は Stream Deck の **開発者モードが有効なときだけ** 動く
  （無効だとログに `Feature only enabled in developer mode`）。新規プラグインの初回読み込みには Stream Deck アプリの再起動が必要。
  開発者モードは CLI 不要で、WSL から次で有効にできる（`streamdeck dev` と同じ。反映にはアプリの再起動が必要）:
  `reg.exe add "HKCU\Software\Elgato Systems GmbH\StreamDeck" /v developer_mode /t REG_DWORD /d 1 /f`
- 画像（`imgs/`）は `assets/icons/*.svg` から `npm run icons` で書き出す。PNG を直接編集しない（書き出した PNG もコミットする）。
- 作者の OAuth クライアントを埋め込むには、git 管理外の `oauth-client.json`（GCP からダウンロードした JSON。見本は
  `oauth-client.example.json`）か環境変数 `YTLC_OAUTH_CLIENT_ID` / `YTLC_OAUTH_CLIENT_SECRET` を用意してからビルドする。
  無ければ埋め込みなしでビルドされる。埋め込みありの成果物は公開しない（[docs/spec/build.md](docs/spec/build.md)）。
