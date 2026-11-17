# 記録時刻の計算

実装: `src/timing.ts`（純粋関数。`test/timing.test.ts`）

## 計算式

```
offsetSec = floor( (pressAt + clockSkew - actualStartTime) / 1000 - rewindSec + delaySec )
offsetSec < 0 なら 0
```

| 項目 | 意味 |
| --- | --- |
| `pressAt` | キーが押された PC の時刻（ms）。API 呼び出しより前に取る |
| `actualStartTime` | `liveBroadcasts.snippet.actualStartTime`（YouTube 側の配信開始時刻） |
| `clockSkew` | サーバー時刻 − PC 時刻（ms）。下記 |
| `rewindSec` | 巻き戻し秒（設定、既定 5） |
| `delaySec` | 遅延補正秒（設定、既定 0。正なら後ろへずらす） |

## 時計のずれ（clockSkew）

`actualStartTime` はサーバーの時計、`pressAt` は PC の時計なので、PC の時計がずれているとその分ずれる。

- API レスポンスの `Date` ヘッダー（1 秒単位・切り捨て）を使う。
- `skew = (Date + 500ms) − (送信時刻 + 受信時刻) / 2`
- 1 秒単位で誤差が大きいので、`|skew| >= 2000ms` のときだけ採用し、それ未満は 0。
- ヘッダーが無い・解釈できない場合は 0。
- キャッシュ（セッションファイル）にフォールバックしたときは 0。

## 遅延補正の設計根拠

アーカイブ上の位置は、エンコーダー（OBS）が映像を YouTube に送った時刻を基準に決まる。
そのため、視聴者側の配信遅延はアーカイブのタイムスタンプには基本的に影響しない。効くのは次の 3 つ:

1. 送信遅延（OBS → YouTube、数秒）
2. `actualStartTime` とアーカイブの 0 秒のずれ
3. 出来事を見てからボタンを押すまでの反応の遅れ

設定は 2 つにまとめる: ③ → `rewindSec`、①② → `delaySec`。

利用者向けの説明とキャリブレーション手順は [docs/calibration.md](../calibration.md) に置く（spec には書かない）。
