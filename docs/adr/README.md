# ADR 一覧

アーキテクチャ上の決定とその理由の記録。書き方は [adr-authoring.md](adr-authoring.md)、雛形は [000-format.md](000-format.md)。
動作の正は `docs/spec/`（[ADR-003](003-spec-as-source-of-truth.md)）で、ADR は「なぜそう決めたか」を残す。

| ID | タイトル | 状態 | 日付 |
| --- | --- | --- | --- |
| [ADR-001](001-own-oauth-loopback-pkce.md) | 認証は自前の OAuth（ループバックと PKCE）で行い、公式 YouTube プラグインのアカウント連携は使わない | Accepted | 2026-11-17 |
| [ADR-002](002-token-in-data-folder.md) | トークンはデータフォルダの token.json に保存し、プラグインから global settings を書き込まない | Accepted | 2026-11-17 |
| [ADR-003](003-spec-as-source-of-truth.md) | 動作の正を docs/spec/ に置くドキュメント構成 | Accepted | 2026-11-17 |
| [ADR-004](004-tdd-with-role-agents.md) | 開発は TDD と役割別サブエージェントの分担で進める | Accepted | 2026-11-17 |
| [ADR-005](005-embed-author-oauth-client.md) | 作者の OAuth クライアントをビルド時に埋め込み、埋め込みありの配布物は公開しない | Accepted | 2026-11-17 |
| [ADR-006](006-time-base-youtube-start-time.md) | 記録時刻の基準を YouTube 側の配信開始時刻とする | Accepted | 2026-11-17 |
| [ADR-007](007-no-game-intrusive-auto-chapters.md) | 自動チャプターにはゲームへ介入・読み取りをする方法を使わない | Accepted | 2026-11-17 |

ADR-001〜007 は、ADR の運用を始めた 2026-11-27 に過去の決定をさかのぼって記録したもの。日付は決定した日（git 履歴による）。
