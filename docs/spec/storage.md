# データの保存場所

実装: `src/store.ts`

| OS | パス |
| --- | --- |
| Windows | `%APPDATA%\yt-live-chapters\` |
| macOS | `~/Library/Application Support/yt-live-chapters/` |
| その他（開発用） | `$XDG_DATA_HOME/yt-live-chapters/`（既定 `~/.local/share/...`） |

書き込みは一時ファイルに書いてから rename する（途中で落ちても壊れない）。
セッションの更新はプロセス内で直列化する。

## token.json

```json
{
  "access_token": "...",
  "refresh_token": "...",
  "expires_at": 1795000000000,
  "scope": "...",
  "client_id": "123456789012-xxxxxxxx.apps.googleusercontent.com"
}
```

| 項目 | 意味 |
| --- | --- |
| `expires_at` | access token の有効期限（epoch ms） |
| `scope` | 任意。Google が返した値 |
| `client_id` | このトークンを発行したクライアントの ID。ログイン時に保存し、refresh では元の値を保つ |

型（`src/store.ts` の `StoredToken`）では `client_id?: string`（任意）とする。この項目の無い古い `token.json` も読めること。
読み込み（`loadToken`）は中身を検証しない。`client_id` の有無・一致は `src/client.ts` の `tokenMatchesClient` で判定し、
無ければ未ログイン扱い（[oauth.md](oauth.md#トークンと発行元のクライアント)）。

client secret は `token.json` に保存しない。

## sessions/&lt;broadcastId&gt;.json

```json
{
  "broadcastId": "abcdefghijk",
  "title": "配信タイトル",
  "actualStartTime": "2026-11-17T10:00:00Z",
  "marks": [{ "t": 125, "label": "" }],
  "publishedBlock": null,
  "durationSec": null,
  "lastConfirmedAt": "2026-11-17T11:23:45.000Z"
}
```

| 項目 | 意味 |
| --- | --- |
| `marks[].t` | アーカイブ先頭からの秒数（記録時に補正済み） |
| `marks[].label` | チャプター名。ユーザーが手で編集する。空なら既定名 |
| `publishedBlock` | 前回概要欄に書き込んだブロック。未反映なら `null` |
| `durationSec` | 最後に Publish が成功したときの動画の長さ（秒）。分からなければ `null`。Publish キーの状態表示で使う（[publish-state.md](publish-state.md)） |
| `lastConfirmedAt` | 最後に API で配信中と確認できた時刻。キャッシュの有効判定に使う |

型（`Session`）では `durationSec?: number | null`（任意）とする。この項目の無い古いセッションも読めること。
Mark が新しく作るセッションでは `null` にする。Publish 成功時だけ書き込み、Mark は今の値を変えない。

`broadcastId` はファイル名に使うので `[A-Za-z0-9_-]` のみ許可する。

`sessions/` フォルダのパスを返す `sessionsDir()` を export する（フォルダ監視で使う。[publish-state.md](publish-state.md)）。
「最新のセッション」は `actualStartTime` が一番新しいもの。

## 古いセッションの削除（新しい 20 件だけ残す）

セッションのファイルは新しい 20 件だけを残し、それより古いものを削除する。
利用者のデータを消す処理なので、**迷うものは消さない**。

### 対象と順序

- 対象（「数えるファイル」）は、名前が `^[A-Za-z0-9_-]+\.json$` に一致し、読み込んで JSON として解釈でき、
  オブジェクトで、`actualStartTime` が文字列で `Date.parse` が有限の値になるもの。
- 対象にならないものは**消さず、数えもしない**:
  - `.json` 以外（`abc.json.1234.tmp` などの一時ファイル、`.bak`、メモ）。書き込み途中の一時ファイルを消さないため。
  - 名前の形が違う `.json`（`abc (1).json`、`配信.json` など。利用者が手で複製したものとみなす）。
  - 読めない（使用中・権限・フォルダ）、JSON として壊れている、`actualStartTime` が無い・解釈できない。
    手で編集中に壊れただけかもしれず、順序も決められないため。
- 「新しい」は `actualStartTime`（時刻として比較）で決める。「最新のセッション」（`latestSession`）と同じ基準なので、
  最新のセッションは必ず残る。ファイルの更新時刻は使わない（手編集や Publish で変わり、配信の新しさと関係ないため）。
- 同じ時刻のものはファイル名の昇順で並べる（結果を決定的にするため）。

### 件数: 固定の 20

`export const SESSION_KEEP = 20`（`src/store.ts`）。設定にはしない。理由: 設定画面・`config.ts` のパース・既定値・
不正値の扱いが増える割に、変えたい利用者はほぼいない（Publish に使うのは最新のセッションだけで、20 件は 20 配信分）。
必要になったら設定にする。

### 残し方を決める純粋関数

`src/session-prune.ts`（新規。SDK・fs を持ち込まない。`test/session-prune.test.ts`）:

```ts
/** 読めたファイル 1 つ。actualStartTime は JSON の値そのまま（型は確かめていない） */
export type SessionFileEntry = { name: string; actualStartTime: unknown };

/**
 * 削除するファイル名を返す（並びは古い順）。
 * @param entries 読めた .json ファイル（読めなかったものは呼び出し側で入れない）
 * @param keep 残す件数
 * @param protect 絶対に消さないファイル名（例: 作ったばかりのセッション）
 */
export function sessionFilesToPrune(entries: readonly SessionFileEntry[], keep: number, protect: readonly string[] = []): string[];
```

手順:

1. `keep` が 1 以上の整数でなければ `[]`（消さない側に倒す）。
2. `name` が `^[A-Za-z0-9_-]+\.json$` に一致し、`actualStartTime` が文字列で `Date.parse` が有限のものだけを残す（それ以外は消さない）。
3. `actualStartTime` の新しい順（同時刻は `name` の昇順）に並べる。
4. 先頭 `keep` 件を残す。残りのうち `protect` に含まれる名前を除いたものを、古い順（3 の逆順）に返す。
   `protect` の名前は残す件数に数えない（そのため残るのは最大 `keep + protect` 件）。
5. 引数を変更しない。例外を投げない。同じ名前が重複して渡されたら 1 回だけ返す。

### 削除する処理（副作用）

`src/store.ts` に追加:

```ts
export type PruneOptions = {
	/** 既定 SESSION_KEEP */
	keep?: number;
	/** 消さないファイルの broadcastId（拡張子なし） */
	protect?: string[];
	/** ファイルを消す。既定: (file) => fs.promises.unlink(file) */
	remove?: (file: string) => Promise<void>;
	/** 失敗のログ。既定は何もしない */
	log?: (msg: string) => void;
};
export function pruneSessions(opts?: PruneOptions): Promise<{ deleted: string[]; failed: string[] }>;
```

- フォルダは `sessionsDir()`（テストでは `XDG_DATA_HOME` で一時ディレクトリに差し替える。`test/store.test.ts` と同じ）。
  `remove` は削除の失敗を試すための注入点。
- **`updateSession` と同じ直列化のキューで実行する**。プロセス内のセッションの書き込み（Mark・Publish）と重ならない。
- 手順: `readdir` → 名前が `.json` で終わるものを読み、JSON として解釈できたオブジェクトだけ `{ name, actualStartTime }` にする
  （読めない・壊れているものは入れない）→ `sessionFilesToPrune(entries, keep, protect.map(id => id + ".json"))` → 返った順に 1 つずつ `remove`。
- `readdir` が `ENOENT` → 何もしない（`{ deleted: [], failed: [] }`）。それ以外の例外 → `log` して何もしない。
- `remove` が `ENOENT` → 消えている扱い（`deleted` にも `failed` にも入れない。ログも出さない）。
  それ以外の失敗（`EBUSY`, `EPERM` など）→ `log`（ファイル名とエラーコードだけ。中身は出さない）し、`failed` に入れて次のファイルへ進む。
- **reject しない**。戻り値の `deleted` / `failed` はファイル名（パスではない）。
- 消すのはファイルだけ（`unlink`）。`rm -r` 相当は使わない。

### 消す時機: Mark が新しいセッションを作ったときだけ

- Mark の `updateSession` で `init` が呼ばれた（＝その配信のファイルが無く、新しく作った）とき、保存が成功した後に
  `pruneSessions({ protect: [live.broadcastId], log })` を呼ぶ（[actions.md](actions.md#markタイムスタンプを記録)）。
  作ったかどうかは `init` の中でフラグを立てて知る（`updateSession` の形は変えない）。
- `showOk` と PI の状態を出した後に `await` する。`pruneSessions` は reject しないので Mark は失敗にならない。念のため例外は握りつぶして warn に出す。
- 起動時・Publish 時には消さない。理由: 新しい配信を始めたとき（利用者の操作）に限ると、いつ消えるかが分かりやすい。
  更新前から 20 件を超えていた分は、次に新しい配信で Mark を押したときに消える。
- 作ったばかりのセッションは `protect` で、いま書き込み中のセッションは直列化で守る。最新のセッションは並び順で必ず残る。
  プロセス外（手編集）の書き込みは守れないが、手編集するのは普通は新しいセッションで、21 件目以降を編集中に新しい配信を始めた場合だけが問題になる。

### フォルダ監視との関係

削除は `sessions/` の `x.json` の通知になり、Publish キーの再判定のきっかけになる（[publish-state.md](publish-state.md#手編集の検知-fswatch-でフォルダを監視する)）。
問題はない: デバウンスで 1 回にまとまり、再判定は最新のセッションしか見ず、最新のセッションは消さないので表示は変わらない。

### テストすべき振る舞い

`sessionFilesToPrune`（`test/session-prune.test.ts`。`f(name, iso)` = `{ name: name + ".json", actualStartTime: iso }`）:
- 20 件以下 → `[]`。ちょうど 20 件 → `[]`。
- 21 件（開始時刻がすべて違う）・`keep: 20` → 一番古い 1 件だけ。25 件 → 古い 5 件を古い順に返す。
- 渡す順が時刻順でなくても、結果は `actualStartTime` で決まる（ファイル名の順や配列の順に依存しない）。
- `actualStartTime` は時刻として比べる（`"2026-11-17T10:00:00Z"` と `"2026-11-17T19:00:00+09:00"` は同じ時刻。文字列の大小ではない）。
- 同じ時刻のものはファイル名の昇順に並べる（`keep: 1` で `b` と `a` が同時刻なら、`a` を残して `b` を返す）。
- 名前が `^[A-Za-z0-9_-]+\.json$` に一致しないもの（`abc (1).json`、`配信.json`、`x.json.123.tmp`、`x.bak`、`.json`）は、
  古くても返さず、件数にも数えない。
- `actualStartTime` が無い・`null`・数・`""`・`"not a date"` のものは、返さず、件数にも数えない。
- `protect` の名前は、残す件数を超えていても返さない。件数にも数えない（`keep: 2`・4 件・一番古いものを `protect`
  → 2 番目に古い 1 件だけ返す）。
- `keep` が `0`・負・小数・`NaN`・`Infinity` → `[]`。
- 同じ名前が重複して渡されても 1 回だけ返す。
- 引数の配列と要素を変更しない。不正な要素（`null`、`name` が文字列でない）があっても例外を投げず、その要素は無視する。

`pruneSessions`（`test/store.test.ts`。`XDG_DATA_HOME` を一時ディレクトリに差し替え、`saveSession` や直接の書き込みでファイルを置く）:
- `SESSION_KEEP` が `20`。
- 22 件のセッションを置いて `pruneSessions()` → 古い 2 件のファイルが消え、`deleted` にそのファイル名（パスではない）、`failed` は `[]`。
  `latestSession()` の結果は変わらない。
- `keep` を指定するとその件数を残す。
- `protect: ["id"]` の `id.json` は、古くても消えない。
- `.tmp`・`.bak`・名前の形が違う `.json`・壊れた JSON・`actualStartTime` の無い JSON は、古くても消えず、件数にも数えない。
- `sessions/` が無い → `{ deleted: [], failed: [] }` で resolve し、フォルダを作らない。
- `remove` が `EBUSY` で失敗するファイルがある → そのファイルを `failed` に入れ、残りは消し続ける。`log` にファイル名とエラーコードが出て、
  ファイルの中身（タイトルなど）は出ない。reject しない。
- `remove` が `ENOENT` → `deleted` にも `failed` にも入れず、`log` も呼ばない。
- `readdir` が `ENOENT` 以外で失敗しても reject しない（フォルダの代わりに同名のファイルを置いて再現する）。
- 直列化: `updateSession` の書き込みと同時に呼んでも、その書き込みは失われず、書き込み中のファイルは消えない
  （`updateSession` と `pruneSessions({ keep: 1, protect: [] })` を同時に始め、両方の完了後に更新したセッションの内容を確かめる。
  更新したセッションが一番新しくなるように置く）。

Mark から呼ぶ部分（新しいセッションを作ったときだけ呼ぶこと、例外を握りつぶすこと）は `mark.ts` にありデコレーターのため対象外。
実機で、21 配信目の最初の Mark で一番古いファイルが消えることを確かめる。
