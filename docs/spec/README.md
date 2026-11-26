# yt-live-chapters 仕様

YouTube Live の配信中に Stream Deck のボタンでタイムスタンプ（チャプター候補）を記録し、
配信後にアーカイブ動画の概要欄へチャプターとして自動で追記する Stream Deck プラグイン。

## 要件（ユーザー決定事項）

- 記録するのは時刻だけ。チャプター名は後から付ける（セッション JSON を編集するか、反映後に YouTube Studio で直す）。
- 時刻の基準は YouTube API（`liveBroadcasts.snippet.actualStartTime`）。OAuth を実装する。
- 実際のプレイ画面と配信画面のずれ（遅延）を補正して記録する。
- 将来はゲーム内イベントをきっかけに自動でチャプターを付けたい。ただし、チートと判定されうる仕組み
  （ゲームのプロセスやメモリを読むなど）は使わない。→ [roadmap.md](roadmap.md)

## 構成

| ドキュメント | 内容 |
| --- | --- |
| [actions.md](actions.md) | Mark / Publish アクションの動作 |
| [publish-state.md](publish-state.md) | Publish キーの状態表示（押せない / 反映できる / 反映済み）と判定し直すきっかけ |
| [timing.md](timing.md) | 記録時刻の計算と遅延補正の考え方 |
| [chapters.md](chapters.md) | チャプターの正規化・概要欄への書き込み規則 |
| [youtube-api.md](youtube-api.md) | 使う API、クォータ、注意点 |
| [oauth.md](oauth.md) | ログイン方式、使うクライアントの決定、トークン管理 |
| [storage.md](storage.md) | データフォルダとファイル形式 |
| [settings.md](settings.md) | 設定画面（Property Inspector）と PI ⇔ プラグインのメッセージ |
| [build.md](build.md) | ビルド、OAuth クライアントの埋め込み、配布物の扱い |
| [roadmap.md](roadmap.md) | フェーズ 2 以降（自動チャプター） |

利用者向けの説明は `README.md` と `docs/*.md`。spec は開発者向けで、動作の正とする。決定の理由は [../adr/](../adr/README.md)。

## 識別子

- プラグイン UUID: `com.vitivalkoinen.ytlivechapters`
- アクション UUID: `com.vitivalkoinen.ytlivechapters.mark` / `com.vitivalkoinen.ytlivechapters.publish`
- Stream Deck SDK v3（`SDKVersion: 3`）、Node.js 24（Stream Deck 同梱）、Stream Deck 7.1 以上、Windows 10+ / macOS 12+
