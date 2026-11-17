# チャプターの規則

実装: `src/chapters.ts`（純粋関数。`test/chapters.test.ts`）

## YouTube のチャプター条件

- 先頭が `00:00`
- 3 つ以上
- 各チャプターが 10 秒以上
- 昇順

## 正規化（normalizeMarks）

1. `t` を切り捨てで整数化、負値は 0。
2. `t` の昇順に並べる（同じ秒なら記録順）。
3. 先頭の扱い:
   - 最初のマークが 10 秒未満 → そのマークを 0 秒に寄せる（名前は引き継ぐ）。
   - そうでなければ 0 秒のチャプターを補う。
4. 直前に採用したチャプターから 10 秒未満のマークは捨てる。
5. 動画の長さ（`contentDetails.duration`）が分かる場合、末尾から 10 秒未満のマークは捨てる。
6. 名前は `<` `>` を除去し、改行・連続空白を 1 つの空白に詰めて trim。空なら `チャプター N`
   （N は採用後の 1 始まりの通し番号）。

正規化後に条件（3 つ以上など）を満たさなければ書き込まない（validateChapters）。

## マークの形式の確認（isValidMarks）

セッション JSON は手で編集されるので、`normalizeMarks` に渡す前に形式を確かめる。

```ts
export function isValidMarks(value: unknown): value is Mark[];
```

`true` になるのは、`value` が配列で、各要素が次をすべて満たすときだけ（空配列は `true`）:

- `null` でないオブジェクト（配列は不可）
- `t` が有限の数（`typeof t === "number" && Number.isFinite(t)`。負値は可。正規化で 0 になる）
- `label` が文字列、または無い（`undefined`）か `null`（`normalizeMarks` は `label ?? ""` で扱う）

それ以外（`marks` が無い・配列でない、`t` が文字列・`NaN`・`Infinity`、`label` が数など）は `false`。
使う場所: Publish の手順 4（[actions.md](actions.md)）と、Publish キーの状態表示（[publish-state.md](publish-state.md)）。

## 表記（formatTimestamp）

- 1 時間未満: `MM:SS`（例 `00:00`, `05:07`）
- 1 時間以上: `H:MM:SS`（例 `1:02:03`）
- ブロックは `<時刻> <名前>` を改行でつないだもの（末尾改行なし）。

## 概要欄へのマージ（mergeIntoDescription）

| 状況 | 動作 |
| --- | --- |
| 前回のブロック（`publishedBlock`）があり、概要欄にそのまま残っている | その部分を置き換える |
| 前回のブロックがあるが見つからない（Studio で手で編集された） | 中止（重複を避ける） |
| 前回のブロックが無く、行頭が `0:00` / `00:00` / `0:00:00` の行がある | 中止（既存のチャプターと衝突する） |
| 前回のブロックが無く、既存のチャプターも無い | 末尾の空白を落とし、空行を 1 つ挟んで追記（概要欄が空ならブロックのみ） |
| 結果が 5000 バイト（UTF-8）を超える | 中止 |

手で編集したあとに再度 Publish したい場合は、概要欄からチャプターを消し、セッション JSON の
`publishedBlock` を `null` にしてから実行する。
