# Publish キーの状態表示

Publish を押して反映できるかどうかを、Publish キーの画像で示す。

判定には手元のセッション JSON だけを使い、YouTube API は呼ばない（クォータは全利用者で共有のため。
[youtube-api.md](youtube-api.md)）。配信中かどうか・概要欄が手で編集されたかどうかは分からないので、
これまでどおり Publish を押したときに確かめる（[actions.md](actions.md#publishアーカイブへ反映)）。

## 状態

| 状態 | 値 | 条件 | 画像 |
| --- | --- | --- | --- |
| 押せない | `"disabled"` | 下の判定の 1〜4 のどれか | `imgs/actions/publish/key-disabled@2x.png` |
| 反映できる | `"ready"` | 押せないではなく、今のブロックが `publishedBlock` と違う | `imgs/actions/publish/key@2x.png` |
| 反映済み | `"published"` | 押せないではなく、今のブロックが `publishedBlock` と一致 | `imgs/actions/publish/key-done@2x.png` |

「反映できる」は「押せば必ず成功する」ではない（まだ配信中、概要欄が手で編集された、などで失敗しうる）。

## 判定（純粋関数）

実装: `src/publish-state.ts`（新規。SDK・fs・fetch を持ち込まない。`test/publish-state.test.ts`）

```ts
import type { Mark } from "./chapters";

export type PublishState = "disabled" | "ready" | "published";

/** 判定に使うセッションの部分。JSON を手で編集されうるので、各項目は型どおりとは限らない前提で扱う。 */
export type PublishStateInput = {
	marks?: unknown;
	publishedBlock?: unknown;
	durationSec?: unknown;
};

export function publishState(session: PublishStateInput | null | undefined): PublishState;
export function publishStateImage(state: PublishState): string;
```

`src/store.ts` の `Session` はそのまま `publishState` に渡せること（型として代入可能）。
`publish-state.ts` から `store.ts` を import しない（fs を持ち込まないため）。

### publishState の手順

1. `session` が `null` / `undefined` → `"disabled"`
2. `isValidMarks(session.marks)` が `false`（[chapters.md](chapters.md#マークの形式の確認isvalidmarks)）→ `"disabled"`
3. `validateChapters(normalizeMarks(marks))`（動画の長さを**渡さない**）が NG → `"disabled"`
4. `durationSec` が「有効な長さ」（有限の数で 0 より大きい）なら、
   `validateChapters(normalizeMarks(marks, durationSec))` も確かめ、NG → `"disabled"`
   （Publish 時の判定と同じ結果になる。押しても必ず失敗すると分かっているため）
5. `block = renderBlock(normalizeMarks(marks, d))`。`d` は `durationSec` が有効な長さならその値、そうでなければ `undefined`。
6. `typeof session.publishedBlock === "string"` かつ `session.publishedBlock === block` → `"published"`
7. それ以外 → `"ready"`（`publishedBlock` が `null`・無い・文字列以外・空文字・違う文字列）

`durationSec` を比較に使う理由: Publish は動画の長さを渡して正規化する（末尾 10 秒未満のマークを捨てる）ので、
長さを渡さずに作ったブロックは `publishedBlock` と一致しないことがある。その場合、反映後もずっと
「反映できる」のままになってしまう。そのため Publish 時に得た長さをセッションに保存し（[storage.md](storage.md)）、
比較に使う。長さが保存されていない古いセッションでは長さなしで比べる。

判定は例外を投げない（手順 2 で形式を確かめてから `normalizeMarks` を呼ぶ）。

### publishStateImage

| 引数 | 戻り値 |
| --- | --- |
| `"disabled"` | `"imgs/actions/publish/key-disabled@2x.png"` |
| `"ready"` | `"imgs/actions/publish/key@2x.png"` |
| `"published"` | `"imgs/actions/publish/key-done@2x.png"` |

パスはプラグインフォルダ（`*.sdPlugin/`）からの相対パスで、拡張子付き。

## 表示方法: setImage（manifest の States は使わない）

`KeyAction.setImage(image)` で画像のパスを渡す。manifest の `States` は今の 1 つのまま変えない。

根拠（`node_modules/@elgato/streamdeck/dist/plugin/actions/key.d.ts`、
`node_modules/@elgato/schemas/dist/streamdeck/plugins/manifest/latest.d.ts`、
[Elgato のキーのガイド](https://docs.elgato.com/streamdeck/sdk/guides/keys)）:

- `setState(state)` の説明は「this be either 0, or 1」。公式ガイドも「Stream Deck supports up to two states」で、
  3 つ以上は「functionality is not fully supported」。必要な状態は 3 つなので States では表せない。
- `States` が 2 つ以上あると、押すたびに Stream Deck が状態を切り替える（`DisableAutomaticStates` で止められるが、
  既定は切り替える）。States を 1 つのままにすれば、押しても画像は勝手に変わらない。
- `setImage` は「a path to a local file within the plugin's folder」・base64・SVG 文字列を受け付ける。
  公式ガイドの例はパスを拡張子付きで渡している（`setImage("imgs/actions/counter/key.png")`）。
  SDK はパスをそのまま Stream Deck に送る（`dist/plugin/actions/key.js`）。
- `setImage` の @2x 自動選択はドキュメントに無いので、144×144 の `@2x.png` を渡す（72×72 のキーでは縮小される）。
- 利用者がキーに独自の画像を設定している場合、`setImage` は効かない（d.ts の注記）。その場合は状態表示も出ないが、それでよい。

manifest の Publish の `States[0].Image` は `imgs/actions/publish/key`（= 反映できるの画像）のまま。
判定が終わるまでの一瞬はこの画像が出る。

## 判定し直すきっかけ

どのきっかけでも「表示中の全 Publish キーを判定し直す」（以下、再判定）。

| きっかけ | 実装 |
| --- | --- |
| Publish キーが表示されたとき | `onWillAppear` |
| Mark の後 | Mark の記録（セッション保存）が成功した後。Mark が失敗したときは要らない |
| Publish の後 | 成功・失敗のどちらでも、`#busy` を戻す前に |
| セッション JSON を手で編集したとき | `sessions/` フォルダの監視（下記） |

Mark の後の再判定は、MarkAction から PublishAction の再判定を呼べるようにする（方法は問わない。
例: `plugin.ts` で PublishAction のインスタンスの再判定メソッドを MarkAction に渡す）。
フォルダの監視でも Mark の書き込みは検知されるが、監視が使えない環境でもすぐ反映されるよう明示的にも呼ぶ。

### 再判定の手順

1. `latestSession()` を読む。例外は `null` 扱い（→ 押せない）。
2. `publishState` で判定し、`publishStateImage` のパスを、表示中の Publish キーのうち
   `isKey()` かつ `!isInMultiAction()` のものすべてに `setImage` する。
3. 再判定が重なったとき（読み込み中に次のきっかけが来た）は、**最後に始めた再判定の結果だけ**を表示する
   （通し番号を持ち、読み終わったときに自分が最新でなければ setImage しない）。
4. 表示中の Publish キーが 0 個なら何もしない（`latestSession` も読まない）。
5. setImage の失敗はログ（warn）に出すだけで、例外を外に出さない。

キーのタイトルは変えない。`showOk` / `showAlert` は今までどおり（一時表示なので画像の設定と衝突しない）。

## 手編集の検知: fs.watch でフォルダを監視する

`sessions/` フォルダを `fs.watch`（非再帰）で監視する。更新時刻の定期確認（ポーリング）は使わない。

理由:

- 手で JSON を保存したら、すぐキーに反映されてほしい。ポーリングでは間隔の分だけ遅れ、
  間隔を短くすると何もしていない間もフォルダを読み続ける（セッションが増えるほど重くなる）。
- 対象は Windows / macOS のみ（[README.md](README.md#識別子)）。どちらも `fs.watch` のフォルダ監視は
  OS の通知（ReadDirectoryChangesW / FSEvents）で動き、Node のドキュメント上も利用可能な環境。
  再帰監視は使わない。
- ファイルではなく**フォルダ**を監視する。エディタの多くは「一時ファイルに書いて rename」で保存し、
  ファイル単位の監視は rename で切れるため。プラグイン自身の保存（`writeJsonAtomic`）も同じ形。
- `fs.watch` は 1 回の保存で複数回通知したり、ファイル名が `null` のことがあるので、
  デバウンスし、名前が分からないときは変更ありとみなす。
- 監視できない環境（`watch` が例外を投げる、`error` イベント）でも、他のきっかけでは再判定される。

### セッション監視モジュール

実装: `src/session-watch.ts`（新規。`test/session-watch.test.ts`）。SDK を持ち込まない。

```ts
export type WatchHandle = {
	close(): void;
	on(event: "error", listener: (err: Error) => void): unknown;
};
export type WatchFn = (dir: string, listener: (eventType: string, filename: string | null) => void) => WatchHandle;

export type SessionWatcherOptions = {
	/** 監視するフォルダ。本番は store の sessionsDir() */
	dir: string;
	/** 変更があったとき（デバウンス後）に呼ぶ */
	onChange: () => void;
	/** 監視の失敗を知らせる（ログ用）。既定は何もしない */
	onError?: (err: unknown) => void;
	/** 既定: (dir, l) => fs.watch(dir, { persistent: false }, l) */
	watch?: WatchFn;
	/** フォルダを作る。既定: (dir) => fs.promises.mkdir(dir, { recursive: true }) */
	mkdir?: (dir: string) => Promise<unknown>;
	/** 既定 500 */
	debounceMs?: number;
	/** 既定: globalThis.setTimeout / clearTimeout */
	setTimer?: (fn: () => void, ms: number) => unknown;
	clearTimer?: (handle: unknown) => void;
};

export function createSessionWatcher(opts: SessionWatcherOptions): {
	/** 監視を始める。既に監視中なら何もしない。失敗しても reject しない（onError に渡す） */
	start(): Promise<void>;
	/** 監視をやめ、待っているデバウンスも取り消す。監視していなければ何もしない */
	stop(): void;
	/** 監視中か */
	readonly active: boolean;
};
```

動作:

1. `start()`: `mkdir(dir)` してから `watch(dir, listener)` を呼ぶ（フォルダがまだ無い初回でも監視できるように）。
   - `mkdir` か `watch` が例外 → `onError(err)` を呼び、`active` は `false` のまま。`start()` は resolve する。
   - 成功 → `active` が `true`。ハンドルの `error` イベントを購読する。
   - 監視中にもう一度 `start()` → `watch` を呼ばない。
   - `start()` の完了前に `stop()` が呼ばれた場合、完了時に監視を始めない（`watch` を呼ばない、または呼んだら直ちに `close`）。
2. 通知（listener）:
   - `filename` が `.json` で終わる → 変更あり。
   - `filename` が `null` → 変更あり。
   - それ以外（例: `abc.json.1234.tmp`）→ 無視。
   - 変更ありなら、待っているタイマーを `clearTimer` で取り消し、`setTimer(fire, debounceMs)` を設定し直す
     （最後の通知から `debounceMs` 後に `onChange` を 1 回）。
   - `eventType`（`"rename"` / `"change"`）は区別しない。
3. ハンドルの `error` イベント → `close()` し、待っているタイマーを取り消し、`active` を `false` にして `onError(err)`。
   自動では再開しない（次の `start()` で再開する）。
4. `stop()` → ハンドルを `close()`、待っているタイマーを取り消す。`active` は `false`。以後の通知では `onChange` を呼ばない。
5. `onChange` が例外を投げても、監視は続ける（例外は `onError` に渡す）。

### PublishAction での使い方

- `store.ts` の `sessionsDir` を export する（今は非公開の関数）。
- Publish キーが 1 つでも表示されたら（`onWillAppear`）`start()`、最後の 1 つが消えたら（`onWillDisappear` で
  表示中の Publish キーが 0 個）`stop()`。表示されていない間はフォルダを監視しない。
- `onChange` → 再判定。`onError` → `streamDeck.logger.warn`（メッセージだけ。ファイルの中身は出さない）。

## 画像

`assets/icons/` に置き、`npm run icons`（`scripts/build-icons.mjs`）で書き出す。

| SVG | 出力先（拡張子なし） | 大きさ | 状態 | 備考 |
| --- | --- | --- | --- | --- |
| `publish-key.svg` | `actions/publish/key` | 72 / 144 | 反映できる | 既存。変えない |
| `publish-key-disabled.svg`（新規） | `actions/publish/key-disabled` | 72 / 144 | 押せない | `publish-key.svg` と同じ図柄を灰色・低コントラストにしたもの |
| `publish-key-done.svg`（新規） | `actions/publish/key-done` | 72 / 144 | 反映済み | `publish-key.svg` の図柄にチェックの印を重ねたもの。`showOk` の緑の丸チェックと見分けられるよう、印は小さく隅に置く |

`scripts/build-icons.mjs` の `targets` に 2 行を足す:

```js
["publish-key-disabled.svg", "actions/publish/key-disabled", 72, 144],
["publish-key-done.svg", "actions/publish/key-done", 72, 144],
```

書き出した PNG（`key-disabled.png`, `key-disabled@2x.png`, `key-done.png`, `key-done@2x.png`）もコミットする。
タイトルを重ねないので、図柄はキー全体を使ってよい。

## テストすべき振る舞い

マークの例: `M3 = [{t:0,label:"a"},{t:60,label:"b"},{t:120,label:"c"}]`（そのまま 3 チャプターになる）。
`B3 = renderBlock(normalizeMarks(M3))` = `"00:00 a\n01:00 b\n02:00 c"`。

`isValidMarks`（`test/chapters.test.ts`）:
- `[]` → true。`M3` → true。`label` が無い・`null` の要素 → true。`t` が負 → true。
- `undefined` / `null` / `{}` / `"x"` → false。
- 要素が `null`・数・配列 → false。`t` が `"5"`・`NaN`・`Infinity`・無い → false。`label` が `1`・`{}` → false。

`publishState`（`test/publish-state.test.ts`）:
- `null` / `undefined` → `"disabled"`。
- `marks` が無い・配列でない・不正な要素を含む → `"disabled"`（例外を投げない）。
- `marks: []` → `"disabled"`（正規化で 1 個）。
- 正規化後 2 個（例 `[{t:30,label:""}]` → 0 秒補完 + 30 秒）→ `"disabled"`。
- 10 秒未満の間隔で捨てられて 3 個未満になる（例 `[{t:0},{t:5},{t:12}]` 相当）→ `"disabled"`。
- `M3`、`publishedBlock: null` → `"ready"`。`publishedBlock` が無い・`""`・数 → `"ready"`。
- `M3`、`publishedBlock: B3` → `"published"`。
- `M3`、`publishedBlock: B3` だがラベルを `"b2"` に変更 → `"ready"`。マークを 1 つ追加 → `"ready"`。
- 前後の空白・`<>` 入りのラベルでも、正規化後のブロックが同じなら `"published"`（比較は正規化後）。
- 末尾 10 秒未満のマークを含む例: マーク `t: 0, 60, 120, 200`、`durationSec: 205`、
  `publishedBlock` = 長さありのブロック（3 行。200 秒は捨てられる）→ `"published"`。
  同じマーク・`publishedBlock` で `durationSec` 無し → `"ready"`（長さなしのブロックは 4 行で一致しない）。
- `durationSec` が `0`・負・`NaN`・文字列・`null` → 長さ無しとして扱う。
- 長さなしでは OK、長さありでは 3 個未満（マーク `t: 0, 60, 120`、`durationSec: 125`）→ `"disabled"`。
- 引数のセッションを変更しない。

`publishStateImage`: 3 つの状態それぞれが上の表のパスを返す。

`createSessionWatcher`（`test/session-watch.test.ts`。`watch` / `mkdir` / `setTimer` / `clearTimer` を差し替える）:
- `start()` で `mkdir(dir)` → `watch(dir, …)` の順に呼ばれ、`active` が true。
- 監視中の `start()` では `watch` が再度呼ばれない。
- `mkdir` が reject / `watch` が throw → `onError` が呼ばれ、`start()` は resolve、`active` は false。
- `"x.json"` の通知 → `setTimer(…, debounceMs)`。タイマー発火で `onChange` 1 回。
- `filename` が `null` → 変更あり。`"x.json.123.tmp"` → 無視（タイマーを設定しない）。
- `debounceMs` 内に 3 回通知 → 前のタイマーが `clearTimer` され、発火後の `onChange` は 1 回。
- `debounceMs` の既定は 500。
- ハンドルの `error` → `close` され、`active` が false、`onError` に渡る。待っているタイマーは取り消される。
- `stop()` → `close`、タイマー取り消し、`active` false。その後の通知で `onChange` が呼ばれない。監視していないときの `stop()` は何もしない。
- `start()` の完了前に `stop()` → 監視が残らない（`watch` を呼ばないか、呼んだハンドルが `close` される）。
- `onChange` が throw → `onError` に渡り、その後の通知でも `onChange` が呼ばれる。

SDK に依存する部分（PublishAction / MarkAction の再判定の呼び出し、setImage、最新の再判定だけを表示）は
デコレーターのためユニットテストの対象外。実機で確かめる。
