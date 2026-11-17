# ロードマップ

## フェーズ 1（現在）

手動の Mark / Publish。[actions.md](actions.md)

## フェーズ 2: 自動チャプター（候補）

**制約: チートと判定されうる方法（ゲームのプロセス・メモリを読む、入力に介入するなど）は使わない。**

| 方法 | 概要 | ゲームへの接触 |
| --- | --- | --- |
| OBS WebSocket | シーン切り替え・リプレイバッファ保存などのイベントで Mark | なし |
| ゲーム公式の連携 API | CS2 / Dota 2 の Game State Integration（Valve 公式）、League of Legends の Live Client Data API（`localhost:2999`、公式） | 公式が提供する出力のみ |
| 配信映像の画像認識 | OBS の `GetSourceScreenshot` で取った画像を解析 | なし |

### 今すぐできる方法

Stream Deck のマルチアクションで、OBS のシーン切り替えと Mark を同時に実行する。

### 実装時の方針メモ

- Mark の記録処理（配信特定 → 時刻計算 → セッション追記）を、キー操作以外からも呼べる関数に切り出す。
- 自動マークにはラベルを自動で付けられる（例: シーン名、ラウンド番号）。
