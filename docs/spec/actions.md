# アクション

両アクションとも設定画面は共通（[settings.md](settings.md)）。結果はキーの ✓ / ⚠ 表示と、
設定画面の「状態」欄・プラグインログ（`<uuid>.sdPlugin/logs/`）に出す。

## Mark（タイムスタンプを記録）

実装: `src/actions/mark.ts`, `src/live.ts`

1. キーが押された瞬間に `pressAt = Date.now()` を取る（API 呼び出しより前）。
2. 配信中の配信を特定する（`liveBroadcasts.list`、1 unit。[youtube-api.md](youtube-api.md)）。
   - 配信中の配信が無い → 失敗（showAlert）。キャッシュは使わない。
   - 未ログイン / 401 / 403 → 失敗。キャッシュは使わない。ただし使用量の超過（`isQuotaError`。
     [youtube-api.md](youtube-api.md#使用量の超過isquotaerror)）の 403 は除く（次の項）。
   - それ以外の API 失敗（ネットワーク断・5xx・タイムアウト 10 秒・使用量の超過）→ キャッシュにフォールバック:
     1. このプロセスで最後に確認できた配信（時計ずれ込み）
     2. 無ければ、`lastConfirmedAt` が 12 時間以内の最新セッション（時計ずれは 0 とみなす）
     3. どちらも無ければ失敗。使用量の超過のときは `QuotaExceededError`（下記）、それ以外は元のエラー。
   - 使用量の超過でも、毎回 API を呼ぶ（呼ばずに済ませる仕組みは作らない）。上限が戻れば自然に確認できた状態に戻る。
3. 時刻を計算する（[timing.md](timing.md)）。
4. セッション JSON にマーク `{ t, label: "" }` を追加する。API で確認できたときだけ
   `title` / `actualStartTime` / `lastConfirmedAt` を更新する。書き込みは直列化され、連打しても失われない。
5. 表示中の全 Mark キーのタイトルを `<記録数>\n<最後の時刻>` にして、押したキーで showOk。
   PI の状態は `Mark <時刻>（<n> 件目<fallbackNote(live)>）`（下記）。
   全 Mark キーの画像を `markKeyImage(live)` にする（キャッシュで記録したときは警告の表示。下記「キーの警告表示」）。
6. Publish キーの状態表示を判定し直す（[publish-state.md](publish-state.md)）。失敗したとき（手順 2 で中止など）は要らない。
7. 手順 4 で新しいセッションを作ったときだけ、古いセッションを削除する（`pruneSessions({ protect: [broadcastId] })`。
   [storage.md](storage.md#古いセッションの削除新しい-20-件だけ残す)）。削除に失敗しても Mark は成功のまま（ログに warn）。

キーが表示されたとき（onWillAppear）は、最新セッションが 12 時間以内に確認されたものならそのタイトルを出す。

### 使用量の超過でも記録を続ける

実装: `src/live.ts`（`resolveLive`, `QuotaExceededError`, `fallbackNote`）、`src/youtube/api.ts`（`isQuotaError`）

YouTube API の使用量は全利用者で共有なので、配信の途中で超過しうる。そのときも記録を止めない。

**キャッシュへの切り替え**: ネットワーク断と同じ扱い（同じ順・同じ 12 時間の期限）。理由:

- 使用量の超過は、認可の問題（キャッシュで誤魔化すと別アカウントに記録しうる）ではなく、時間が経てば通る一時的な失敗で、
  ネットワーク断と性質が同じ。
- 期限を別にする理由が無い。1 日の上限は太平洋時間の 0 時に戻るので数時間〜1 日続きうるが、12 時間を超える配信はまれで、
  12 時間を超えたら古いセッションに記録するおそれの方が大きい。
- 使用量の超過は長く続くので、配信を終えて次の配信を始めた場合に前の配信へ記録してしまうおそれは、ネットワーク断より大きい。
  そのため PI に記録先の配信のタイトルを出す（下記）。

**`LiveContext` に足す項目**:

```ts
export type LiveContext = {
	// …既存…
	/** キャッシュを使った理由。confirmed が true のときは undefined */
	fallback?: "quota" | "error";
};
```

- API で確認できた → `confirmed: true`、`fallback` は `undefined`（項目なし）。
- 使用量の超過でキャッシュ → `fallback: "quota"`。それ以外の理由でキャッシュ → `fallback: "error"`。
- メモリのキャッシュに保存するのは確認できたときの値（`fallback` なし）で、返すときに `confirmed: false` と `fallback` を付ける。

**キャッシュが無いとき（その配信の最初の Mark ですでに超過）**: 失敗にする（showAlert）。

```ts
export class QuotaExceededError extends Error {
	// name: "QuotaExceededError"
	// message: QUOTA_NO_CACHE_MESSAGE
}
export const QUOTA_NO_CACHE_MESSAGE =
	"YouTube API の 1 日の使用量の上限に達したため、配信の開始時刻を確認できず記録できませんでした。上限は日本時間の 17 時（米国の夏時間の間は 16 時）に戻ります";
```

理由: 配信の開始時刻（`actualStartTime`）が分からないと、マークの時刻（配信開始からの秒数）を計算できない。
押した時刻だけを残して後で開始時刻と突き合わせる方法もあるが、保存形式と Publish の流れが変わる大きな変更になるので、今回はしない。
`cause` に元の `YouTubeApiError` を入れる。PI には `Mark 失敗: <QUOTA_NO_CACHE_MESSAGE>` と出る。

**知らせ方**: キーは showOk（記録はできているため。showAlert だと「記録できなかった」と誤解される）。
PI の状態に警告として、キャッシュを使った理由と記録先の配信のタイトルを出す。
加えて、Mark キーの画像を警告の表示（`key-warn`）に変える（下記「キーの警告表示」）。

#### キーの警告表示

PI は配信中に見ないので、キーだけで「配信を確認できずに記録した（前の配信に入っているかもしれない）」と分かるようにする。

- 対象: API で確認できずキャッシュで記録したとき（`confirmed: false`）。`fallback` が `"quota"` でも `"error"` でも同じ。
  理由: どちらも前の配信に記録するおそれは同じで、出し分けると利用者が覚えることが増える。
- 表示: 表示中の全 Mark キーに `setImage("imgs/actions/mark/key-warn@2x.png")`。押したキーには showOk も出す（記録はできたため）。
  showOk はキーの上に一瞬出るだけなので、その後も警告の画像が残る。
- 戻すとき: 次の Mark が API で確認できた（`confirmed: true`）とき、表示中の全 Mark キーを `setImage()`（引数なし。manifest の画像に戻る）。
  Mark が失敗したときは画像を変えない。
- 保存しない（メモリだけ）。プラグインの再起動・キーの再表示（onWillAppear）では manifest の画像に戻る。
- 画像: `assets/icons/mark-key-warn.svg`（`mark-key.svg` の右下に黄色の ⚠ の小さな印。`publish-key-done.svg` のチェックと同じ位置・大きさ）を
  `scripts/build-icons.mjs` の targets に `["mark-key-warn.svg", "actions/mark/key-warn", 72, 144]` として足し、`npm run icons` で書き出す。

純粋関数 `markKeyImage(ctx: Pick<LiveContext, "confirmed">): string | undefined`（`src/live.ts`）:
`confirmed: true` → `undefined`（manifest の画像）、`false` → `"imgs/actions/mark/key-warn@2x.png"`。

`fallbackNote(ctx: Pick<LiveContext, "confirmed" | "fallback" | "title">): string`（純粋関数。`src/live.ts`）:

| ctx | 戻り値 |
| --- | --- |
| `confirmed: true` | `""` |
| `confirmed: false`, `fallback: "quota"` | `` `・YouTube の使用量の上限のため配信を確認できず、「${title}」に記録` `` |
| `confirmed: false`, それ以外（`"error"`・無い） | `"・キャッシュ使用"`（今と同じ） |

Mark の PI の状態は `` `Mark ${formatTimestamp(t)}（${n} 件目${fallbackNote(live)}）` `` にする（今の `・キャッシュ使用` の出し分けを置き換える）。

上限が戻る時刻の根拠: クォータは太平洋時間の 0 時に戻る（Google Cloud の割り当ての説明）。PST（UTC−8）なら日本時間 17 時、
PDT（UTC−7）なら 16 時。

ログ: キャッシュに切り替えたときのログ（`log`）に、使用量の超過かどうかが分かる文言を入れる（例 `quota exceeded`）。トークンは出さない。

Publish は、使用量の超過なら今どおり失敗する（`videos.list` / `videos.update` の `YouTubeApiError` がそのまま PI に出る）。

#### テストすべき振る舞い

`isQuotaError`（`src/youtube/api.ts`。`test/live.test.ts` か新しい `test/api.test.ts` で直接）:
- `new YouTubeApiError(403, r, "m")` で `r` が `quotaExceeded` / `dailyLimitExceeded` / `rateLimitExceeded` /
  `userRateLimitExceeded` → `true`。同じ理由で `429` → `true`。
- 403 で `forbidden` / `insufficientPermissions` / `undefined` → `false`。401 で `quotaExceeded` → `false`。
  500 で `quotaExceeded` → `false`。
- `new TypeError("fetch failed")`・`null`・`undefined`・ただの `Error` → `false`。

`resolveLive`（`test/live.test.ts`。既存の `apiError(status, reason)` で模擬）:
- メモリのキャッシュあり → 403 `quotaExceeded` で、その配信を `confirmed: false`・`fallback: "quota"`、
  確認時の `clockSkewMs` のまま返す。`dailyLimitExceeded` / `rateLimitExceeded` / `userRateLimitExceeded` でも同じ。
- メモリのキャッシュ無し・`lastConfirmedAt` が 12 時間以内のセッションあり → 403 `quotaExceeded` で、そのセッションを
  `confirmed: false`・`fallback: "quota"`・`clockSkewMs: 0` で返す。
- 12 時間ちょうど前 → 使う。12 時間 + 1ms 前 → 使わずに `QuotaExceededError`。
- キャッシュもセッションも無い → `QuotaExceededError`（`name` が `"QuotaExceededError"`、`message` が
  `QUOTA_NO_CACHE_MESSAGE`、`cause` が元の `YouTubeApiError`（status 403））。
- 403 `forbidden` は今どおり、キャッシュがあっても `YouTubeApiError(403)` で失敗（`QuotaExceededError` ではない）。
- ネットワーク断・5xx でキャッシュを使ったとき → `fallback: "error"`。キャッシュが無ければ今どおり元のエラー（`QuotaExceededError` ではない）。
- API で確認できたとき → `fallback` が `undefined`。
- 使用量の超過の後に API が通れば `confirmed: true` に戻る（1 回目 403 `quotaExceeded`、2 回目 200）。
- 使用量の超過でキャッシュを使っても、メモリのキャッシュは変わらない（続けてネットワーク断で同じ配信が返る。返り値に付けた
  `fallback` がメモリに残らない: その後 API で確認 → `fallback` 無し）。
- 使用量の超過でキャッシュに切り替えたとき、`log` が 1 回以上呼ばれ、文言に `quota` を含む。

`fallbackNote`（`test/live.test.ts`）:
- `{ confirmed: true, title: "T" }` → `""`（`fallback` が付いていても `""`）。
- `{ confirmed: false, fallback: "quota", title: "T" }` → `"・YouTube の使用量の上限のため配信を確認できず、「T」に記録"`。
- `{ confirmed: false, fallback: "error", title: "T" }` → `"・キャッシュ使用"`。`fallback` 無し → `"・キャッシュ使用"`。

`markKeyImage`（`test/live.test.ts`）:
- `{ confirmed: true }` → `undefined`。
- `{ confirmed: false }` → `"imgs/actions/mark/key-warn@2x.png"`（`fallback` が `"quota"`・`"error"`・無い、のどれでも同じ）。

Mark の showOk・setImage と PI の文言の組み立て（`mark.ts`）はデコレーターのためユニットテストの対象外。実機で確かめる。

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
