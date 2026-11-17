# Publish キーの状態表示

Publish を押して反映できるかどうかを、Publish キーの画像で示す。

判定には手元のセッション JSON と、プラグインのメモリにある「Publish を押したら配信中だった配信」だけを使い、
YouTube API は呼ばない（クォータは全利用者で共有のため。[youtube-api.md](youtube-api.md)）。
配信中かどうかを定期的に問い合わせることもしない。配信中かどうか・概要欄が手で編集されたかどうかは、
これまでどおり Publish を押したときに確かめる（[actions.md](actions.md#publishアーカイブへ反映)）。
押して配信中と分かったときだけ、それを「配信中」の表示で知らせる（[配信中の表示](#配信中の表示)）。

## 状態

| 状態 | 値 | 条件 | 画像 |
| --- | --- | --- | --- |
| 押せない | `"disabled"` | 下の判定の 1〜4 のどれか | `imgs/actions/publish/key-disabled@2x.png` |
| 配信中 | `"live"` | 押せないではなく、最新セッションの配信が「押したら配信中だった配信」と同じ | `imgs/actions/publish/key-live@2x.png` |
| 反映できる | `"ready"` | 上のどれでもなく、今のブロックが `publishedBlock` と違う | `imgs/actions/publish/key@2x.png` |
| 反映済み | `"published"` | 上のどれでもなく、今のブロックが `publishedBlock` と一致 | `imgs/actions/publish/key-done@2x.png` |

「反映できる」は「押せば必ず成功する」ではない（まだ配信中、概要欄が手で編集された、などで失敗しうる）。
配信中かどうかは押すまで分からないので、配信中でも最初は「反映できる」に見える。押して配信中と分かった時点で「配信中」に変わる。

## 判定（純粋関数）

実装: `src/publish-state.ts`（新規。SDK・fs・fetch を持ち込まない。`test/publish-state.test.ts`）

```ts
import type { Mark } from "./chapters";

export type PublishState = "disabled" | "live" | "ready" | "published";

/** 判定に使うセッションの部分。JSON を手で編集されうるので、各項目は型どおりとは限らない前提で扱う。 */
export type PublishStateInput = {
	broadcastId?: unknown;
	marks?: unknown;
	publishedBlock?: unknown;
	durationSec?: unknown;
};

/**
 * @param liveBroadcastId Publish を押したら配信中だった配信の ID（メモリ上の値。無ければ null / undefined）
 */
export function publishState(session: PublishStateInput | null | undefined, liveBroadcastId?: string | null): PublishState;
export function publishStateImage(state: PublishState): string;

/** Publish を押したときに分かった配信の状態。videos.list の応答を得られなかったときは undefined */
export type LiveCheck = { broadcastId: string; live: boolean };
export function nextLiveBroadcastId(prev: string | null, check: LiveCheck | undefined): string | null;

/** 配信中で Publish が失敗したときに PI の状態へ出す文言（"Publish 失敗: " の後ろに付く部分） */
export const PUBLISH_LIVE_MESSAGE: string;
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
5. `liveBroadcastId` が空でない文字列で、`typeof session.broadcastId === "string"` かつ
   `session.broadcastId === liveBroadcastId` → `"live"`
6. `block = renderBlock(normalizeMarks(marks, d))`。`d` は `durationSec` が有効な長さならその値、そうでなければ `undefined`。
7. `typeof session.publishedBlock === "string"` かつ `session.publishedBlock === block` → `"published"`
8. それ以外 → `"ready"`（`publishedBlock` が `null`・無い・文字列以外・空文字・違う文字列）

「押せない」を「配信中」より優先する理由: 押せないはマークを直さない限り配信が終わっても失敗する（先に直すべき）。
マークを直せば次の再判定で「配信中」に変わる。`"live"` を `"published"` より優先する理由: 配信中の Publish は
書き込まずに失敗するので、通常は両方が同時に成り立つことは無い（JSON を手で書き換えたときだけ）。
押したら配信中だった、という新しい事実の方を見せる。

`durationSec` を比較に使う理由: Publish は動画の長さを渡して正規化する（末尾 10 秒未満のマークを捨てる）ので、
長さを渡さずに作ったブロックは `publishedBlock` と一致しないことがある。その場合、反映後もずっと
「反映できる」のままになってしまう。そのため Publish 時に得た長さをセッションに保存し（[storage.md](storage.md)）、
比較に使う。長さが保存されていない古いセッションでは長さなしで比べる。

判定は例外を投げない（手順 2 で形式を確かめてから `normalizeMarks` を呼ぶ）。

### publishStateImage

| 引数 | 戻り値 |
| --- | --- |
| `"disabled"` | `"imgs/actions/publish/key-disabled@2x.png"` |
| `"live"` | `"imgs/actions/publish/key-live@2x.png"` |
| `"ready"` | `"imgs/actions/publish/key@2x.png"` |
| `"published"` | `"imgs/actions/publish/key-done@2x.png"` |

パスはプラグインフォルダ（`*.sdPlugin/`）からの相対パスで、拡張子付き。

## 配信中の表示

Publish を押して `videos.list` が `snippet.liveBroadcastContent === "live"` を返したら
（[actions.md](actions.md#publishアーカイブへ反映) の手順 3）、その配信の ID をメモリに覚え、
Publish キーを「配信中」の画像にする。

### 知らせ方: 専用の画像（`key-live`）

キーのタイトルは使わず、4 つ目の画像として setImage の仕組みに乗せる。理由:

- 既存の状態表示と同じ仕組み（`publishState` → `publishStateImage` → setImage）で済み、
  「最後に始めた再判定の結果だけを表示する」規則にそのまま乗る。タイトルにすると、画像とは別に
  タイトルの出し入れ（いつ消すか、ほかの状態のときに空にするか）を管理する必要が出る。
- `setTitle` は利用者が Stream Deck で付けたタイトルを上書きする。この仕様では「キーのタイトルは変えない」としている。
- 画像は 72×72 の小さなキーでも、色と図柄で一目で分かる。タイトルの文字は小さく、他の画像と重なって読みにくい。

`showAlert` は今までどおり出す（押した瞬間の「失敗した」の合図）。その後、再判定で「配信中」の画像が残る。

### いつまで続けるか: 同じ配信が最新である間、次に Publish を押すまで

覚えた配信 ID（`liveBroadcastId`）は、次の Publish の押下の結果で更新する（`nextLiveBroadcastId`）。
時間では消さない（数秒で戻すと showAlert と同じく見落とされる。配信が終わったかどうかは押すまで分からない）。

`nextLiveBroadcastId(prev, check)`（純粋関数）:

| `check` | 戻り値 | 例 |
| --- | --- | --- |
| `undefined`（`videos.list` の応答を得られなかった） | `prev`（変えない） | セッションが無い、未ログイン、401/403、ネットワーク断 |
| `{ broadcastId, live: true }` | `broadcastId` | まだ配信中 |
| `{ broadcastId, live: false }` | `null` | 配信が終わっていた（その後の成功・失敗は問わない）、動画が見つからなかった |

- 応答を得られなかったときに消さない理由: 配信中かどうかについて何も分かっていないため。
- 動画が見つからない（`videos.list` は成功したが items が空）は `live: false` として扱う。
- `upcoming` など `"live"` 以外の値は `live: false`（Publish 手順 3 が失敗にするのは `"live"` だけなので、それに合わせる）。

再判定は、ディスクのセッションとメモリの `liveBroadcastId` から毎回計算し直す。そのため:

- 手で JSON を保存したときの再判定（フォルダ監視）や、配信中の Mark の後の再判定でも「配信中」は消えない。
- 新しい配信を始めて最新セッションが別の配信になれば、ID が一致しないので自然に「配信中」ではなくなる
  （`liveBroadcastId` を消す処理は要らない）。
- 「最後に始めた再判定の結果だけを表示する」とは矛盾しない。`liveBroadcastId` は Publish の押下の中で、
  `finally` の再判定を**始める前に**更新する。再判定は `latestSession()` を読み終えた後に `liveBroadcastId` を読む
  （読み込みの前に値を取っておかない）。これで、古い再判定が後から終わっても最新の値で表示する。
- 配信が終わった後も、次に押すまでは「配信中」のまま。PI の文言で「配信を終えてから、もう一度押す」ことを示し、
  画像も押せない見た目にはしない（下記）。

### 保存しない（メモリだけ）

`liveBroadcastId` はセッション JSON にも global settings にも保存しない。`PublishAction` のフィールドに持つ。理由:

- 「押した時点で配信中だった」は時間が経つと正しくなくなる情報で、残しておく価値が低い。
- 失敗の経路でセッションを書くと、書き込みが増え、フォルダ監視の再判定も余計に起きる。
- プラグインの再起動（Stream Deck の再起動を含む）で消え、「反映できる」に戻る。押せばまた確かめられるので困らない。

### PI の状態の文言

配信中で失敗したとき、PI の状態は次の文言にする（`reportStatus(\`Publish 失敗: ${PUBLISH_LIVE_MESSAGE}\`)`）:

```
まだ配信中のため反映できません。配信を終了してから、もう一度 Publish を押してください（記録したマークはそのまま残ります）
```

`PUBLISH_LIVE_MESSAGE` はこの文字列そのもの（`publish-state.ts` に置く）。今の文言「まだ配信中です。配信終了後に実行してください」は置き換える。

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
2. `publishState(session, liveBroadcastId)` で判定し（`liveBroadcastId` は読み終えた後のメモリの値）、`publishStateImage` のパスを、表示中の Publish キーのうち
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
| `publish-key-live.svg`（新規） | `actions/publish/key-live` | 72 / 144 | 配信中 | 下記 |

`publish-key-live.svg` の図柄:

- 「反映できる」の矢印は使わない（押せば送れそうに見えるのを避けるため）。
- 赤い「LIVE」の帯（または赤丸 + LIVE）を大きく置き、配信中であることを示す。`showAlert` の黄色の三角と見分けられる色・形にする。
- 灰色にはしない（「押せない」と区別する。配信を終えたら押してよいキーのため）。
- 文字はパスに変換して描く（書き出す環境のフォントに依存しないため）。

`scripts/build-icons.mjs` の `targets` に 3 行を足す:

```js
["publish-key-disabled.svg", "actions/publish/key-disabled", 72, 144],
["publish-key-done.svg", "actions/publish/key-done", 72, 144],
["publish-key-live.svg", "actions/publish/key-live", 72, 144],
```

書き出した PNG（`key-disabled.png`, `key-disabled@2x.png`, `key-done.png`, `key-done@2x.png`,
`key-live.png`, `key-live@2x.png`）もコミットする。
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
- 配信中（`S = { broadcastId: "X", marks: M3 }`）:
  - `publishState(S, "X")` → `"live"`。
  - `publishState(S, "Y")` → `"ready"`（別の配信）。`publishState(S, null)` / `publishState(S)` → `"ready"`。
  - `publishState(S, "")` → `"ready"`。`publishState({ marks: M3 }, "X")`（`broadcastId` 無し）→ `"ready"`。
    `broadcastId` が数・`null` → `"live"` にならない。
  - `publishState({ ...S, publishedBlock: B3 }, "X")` → `"live"`（反映済みより優先）。`"Y"` なら `"published"`。
  - マークが押せない条件（例 `marks: []`、`broadcastId: "X"`）で `liveBroadcastId: "X"` → `"disabled"`（押せないが優先）。
  - `publishState(null, "X")` → `"disabled"`。

`publishStateImage`: 4 つの状態それぞれが上の表のパスを返す（`"live"` → `"imgs/actions/publish/key-live@2x.png"`）。

`nextLiveBroadcastId`（`test/publish-state.test.ts`）:
- `(null, undefined)` → `null`。`("X", undefined)` → `"X"`。
- `(null, { broadcastId: "X", live: true })` → `"X"`。`("Y", { broadcastId: "X", live: true })` → `"X"`。
- `("X", { broadcastId: "X", live: false })` → `null`。`("Y", { broadcastId: "X", live: false })` → `null`。

`PUBLISH_LIVE_MESSAGE`: 上の「PI の状態の文言」と完全に一致する。「配信を終了してから」と「もう一度 Publish を押して」を含む。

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

SDK に依存する部分（PublishAction / MarkAction の再判定の呼び出し、setImage、最新の再判定だけを表示、
Publish の押下での `liveBroadcastId` の更新）はデコレーターのためユニットテストの対象外。実機で確かめる:
- 配信中に Publish → showAlert の後、キーが「配信中」の画像になり、PI に `PUBLISH_LIVE_MESSAGE` が出る。
- その後 Mark を押す・JSON を手で保存する → 「配信中」のまま。
- 配信を終えて Publish → 成功なら「反映済み」、配信以外の理由で失敗なら「反映できる」/「押せない」に戻る。
- ネットワークを切って Publish → 「配信中」のまま。
- プラグインを再起動 → 「反映できる」に戻る。
