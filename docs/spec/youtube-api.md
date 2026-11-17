# YouTube Data API v3

実装: `src/youtube/api.ts`。すべて OAuth の Bearer トークンで呼ぶ。タイムアウト 10 秒。

| 用途 | 呼び出し | コスト |
| --- | --- | --- |
| Mark: 配信中の配信を特定 | `GET liveBroadcasts?part=snippet,status&broadcastStatus=active&broadcastType=all&maxResults=50` | 1 unit |
| Publish: 概要欄と長さを取得 | `GET videos?part=snippet,contentDetails&id=<id>` | 1 unit |
| Publish: 概要欄を更新 | `PUT videos?part=snippet` | 50 units |

既定のクォータは 1 日 10,000 units。Mark を 1 配信で数百回押しても問題にならない。
クォータは Google Cloud のプロジェクト単位なので、内蔵の（作者の）クライアントを使う利用者全員で共有する。
Publish 1 回は 51 units で、全員合わせて 1 日 190 回程度が上限（[build.md](build.md#google-cloud-側の運用作者のクライアント)）。

## 注意点

- `liveBroadcasts.list` は `broadcastType` の既定が `event` なので、`all` を付けないと
  「今すぐ配信」（persistent broadcast）の配信が返らない。
- `broadcastStatus` を指定すると認証ユーザー自身の配信に絞られる（`mine` と併用不可）。
- 配信中の配信が複数あるときは `actualStartTime` が一番新しいものを使う。`actualStartTime` の無いものは無視する。
- 配信の ID はアーカイブ動画の ID と同じ。
- `videos.update part=snippet` は snippet を丸ごと置き換える。`title` / `categoryId` は必須で、
  `tags` / `defaultLanguage` / `defaultAudioLanguage` も送り返さないと消える。
  読み取り専用の項目（`thumbnails`, `channelId` など）は送らない。
- レスポンスの `Date` ヘッダーを時計ずれの推定に使う（[timing.md](timing.md)）。
- エラーは `YouTubeApiError(status, reason)`。`reason` は `error.errors[0].reason`。

## 使用量の超過（isQuotaError）

実装: `src/youtube/api.ts` に `export function isQuotaError(e: unknown): boolean`（純粋関数）を置く。

`e instanceof YouTubeApiError` で、`status` が `403` か `429`、かつ `reason` が次のどれかなら `true`。それ以外は `false`。

| reason | 意味 |
| --- | --- |
| `quotaExceeded` | プロジェクトの 1 日の使用量を使い切った（YouTube Data API のエラー一覧にある 403） |
| `dailyLimitExceeded` | 1 日の上限（Google API 共通の usageLimits の理由） |
| `rateLimitExceeded` | 短時間の呼び出しすぎ（同上） |
| `userRateLimitExceeded` | ユーザー単位の短時間の呼び出しすぎ（同上） |

根拠: [YouTube Data API のエラー](https://developers.google.com/youtube/v3/docs/errors) の Core API errors に
`quotaExceeded (403)`。残りの 3 つは YouTube の一覧には無いが、Google API 共通の usageLimits の理由として
403 で返りうるので含める。どれも「認可の問題ではなく、時間が経てば通る」点で同じ扱いでよい。

- 403 でも上の理由以外（`forbidden`, `insufficientPermissions` など）は使用量の超過ではない（認可エラーのまま）。
- 理由が無い（`undefined`）403 は `false`。
- 429 は理由に関係なく、`resolveLive` では元々キャッシュに切り替わる（401/403 以外のため）。`isQuotaError` が `true` になるのは上の理由のときだけ。
- `YouTubeApiError` 以外（`TypeError` など）は `false`。

使い道: Mark の `resolveLive` で、403 でもキャッシュへ切り替えるかを決める（[actions.md](actions.md#markタイムスタンプを記録)）。
Publish では使わない（使用量の超過は今どおりそのまま失敗する）。
