---
id: ADR-002
status: Accepted
date: 2026-11-17
---

# ADR-002: トークンはデータフォルダの token.json に保存し、プラグインから global settings を書き込まない

## Context

OAuth のトークン（access token と refresh token）は、Stream Deck の再起動をまたいで保持する必要がある。
Stream Deck SDK にはプラグインごとの global settings があり、設定値の保存先として自然な候補になる。

一方、設定画面（Property Inspector）は sdpi-components で作っており、sdpi-components は設定画面が開いている間、
自分が読み込んだ時点の global settings を書き戻す。プラグイン側が global settings にトークンを書き込むと、
設定画面が持っている古い内容で上書きされ、トークンが消えることがある。
global settings は書き込みのたびに全体を置き換えるため、両者が同じ場所に書く限りこの競合は避けにくい。

このプラグインは、記録したタイムスタンプ（セッション）を保存するために、すでに OS ごとのデータフォルダを持っている。

## Decision

- トークンは global settings ではなく、データフォルダのファイル（`token.json`）に保存する。
- global settings は設定画面が書き込む利用者の設定値だけに使い、**プラグイン側からは global settings を書き込まない**（読むだけ）。

### 本 ADR で決定しないこと

- データフォルダの場所とファイル形式の細部（`docs/spec/storage.md`）。
- トークンの暗号化や OS の資格情報ストアの利用。現時点では採用していないが、この ADR はそれを禁じない。

## Consequences

- 設定画面の書き戻しでトークンが消える問題が起きない。
- 設定値（global settings）と状態（データフォルダ）の書き手がそれぞれ一つに決まり、競合を考えなくてよい。
- プラグインから利用者の設定値を変えたくなった場合も、global settings には書けない。設定画面に値を送って画面側に書かせるなど、別の手段が要る。
- トークンは平文のファイルとして PC に残る。保護は OS のユーザーごとのフォルダの権限に頼る。
- ログアウトや「データフォルダを開く」など、ファイルを扱う処理をプラグインが受け持つ。

## Alternatives Considered

- **global settings に保存する**: sdpi-components の書き戻しと競合してトークンが消えるため採らない。
- **アクションごとの settings に保存する**: キーごとに分かれ、キーを消すと失われる。書き戻しの問題も同じ。
- **OS の資格情報ストア（Windows の資格情報マネージャー、macOS のキーチェーン）**: OS ごとの実装やネイティブの依存が要り、配布物が複雑になるため、現時点では採らない。
