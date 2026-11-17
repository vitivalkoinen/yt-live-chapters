# アクション

両アクションとも設定画面は共通（[settings.md](settings.md)）。結果はキーの ✓ / ⚠ 表示と、
設定画面の「状態」欄・プラグインログ（`<uuid>.sdPlugin/logs/`）に出す。

## Mark（タイムスタンプを記録）

実装: `src/actions/mark.ts`, `src/live.ts`

1. キーが押された瞬間に `pressAt = Date.now()` を取る（API 呼び出しより前）。
2. 配信中の配信を特定する（`liveBroadcasts.list`、1 unit。[youtube-api.md](youtube-api.md)）。
   - 配信中の配信が無い → 失敗（showAlert）。キャッシュは使わない。
   - 未ログイン / 401 / 403 → 失敗。キャッシュは使わない。
   - それ以外の API 失敗（ネットワーク断・5xx・タイムアウト 10 秒）→ キャッシュにフォールバック:
     1. このプロセスで最後に確認できた配信（時計ずれ込み）
     2. 無ければ、`lastConfirmedAt` が 12 時間以内の最新セッション（時計ずれは 0 とみなす）
     3. どちらも無ければ失敗
3. 時刻を計算する（[timing.md](timing.md)）。
4. セッション JSON にマーク `{ t, label: "" }` を追加する。API で確認できたときだけ
   `title` / `actualStartTime` / `lastConfirmedAt` を更新する。書き込みは直列化され、連打しても失われない。
5. 表示中の全 Mark キーのタイトルを `<記録数>\n<最後の時刻>` にして、押したキーで showOk。
6. Publish キーの状態表示を判定し直す（[publish-state.md](publish-state.md)）。失敗したとき（手順 2 で中止など）は要らない。

キーが表示されたとき（onWillAppear）は、最新セッションが 12 時間以内に確認されたものならそのタイトルを出す。

## Publish（アーカイブへ反映）

実装: `src/actions/publish.ts`

1. 実行中に再度押されても無視する。
2. 対象は `actualStartTime` が一番新しいセッション。動画 ID = broadcast ID。
3. `videos.list part=snippet,contentDetails`（1 unit）で現在の概要欄と長さを取る。
   - 動画が無い → 失敗。
   - `snippet.liveBroadcastContent === "live"`（まだ配信中）→ 失敗。PI の状態は `PUBLISH_LIVE_MESSAGE`
     （配信を終えてからもう一度押すよう案内する）。キーは「配信中」の表示になる
     （[publish-state.md](publish-state.md#配信中の表示)）。
   - 応答を得られたら、配信中かどうかをメモリの `liveBroadcastId` に反映する（`nextLiveBroadcastId`。
     動画が無いときは配信中でないとみなす）。応答を得られなかったときは変えない。
4. マークの形式を確かめ（`isValidMarks`。NG なら「セッションのマークの形式が正しくありません」で失敗）、
   正規化・検証する（[chapters.md](chapters.md)）。条件を満たさなければ書き込まずに失敗。
5. 概要欄にマージする。失敗条件（手で編集された、既存チャプターあり、5000 バイト超過）なら書き込まずに失敗。
6. 内容が変わる場合だけ `videos.update part=snippet`（50 units）。
7. セッションの `publishedBlock` に今回のブロックを、`durationSec` に手順 3 で得た動画の長さ（秒。
   `parseIsoDuration` の結果。分からなければ `null`）を保存し、showOk。
8. 成功・失敗のどちらでも、Publish キーの状態表示を判定し直す（[publish-state.md](publish-state.md)）。

何度押しても同じ結果になる（冪等）。チャプター名を JSON で直して再度押せば、前回のブロックが置き換わる。

キーの画像は「押せない / 配信中 / 反映できる / 反映済み」を示す（[publish-state.md](publish-state.md)）。
判定はセッション JSON と、押したときに配信中だった配信の ID（メモリ）だけで行い、API は呼ばない（定期的な問い合わせもしない）。
キーの表示時・Mark の後・Publish の後・JSON の手編集時に判定し直す。
