/**
 * 使う OAuth クライアントの決定（純粋関数）。SDK・fs・fetch を持ち込まない。
 * 仕様: docs/spec/oauth.md（使うクライアントの決定、トークンと発行元のクライアント）
 */

export type ClientCredentials = { clientId: string; clientSecret: string };
export type OAuthClient = ClientCredentials & { source: "user" | "embedded" };
export type ResolveClientError = "partial" | "none";
export type ResolveClientResult = { ok: true; client: OAuthClient } | { ok: false; error: ResolveClientError };

/** resolveClient が失敗したときに利用者へ出す文言 */
export const CLIENT_ERROR_MESSAGES: Record<ResolveClientError, string> = {
	partial: "詳細設定の Client ID と Client Secret は、両方入力するか両方空にしてください",
	none: "OAuth クライアントがありません。詳細設定に Client ID と Client Secret を入力してください",
};

/**
 * @param user 設定画面の詳細設定の値（Config の clientId / clientSecret）
 * @param embedded ビルド時に埋め込まれた値
 */
export function resolveClient(user: ClientCredentials, embedded: ClientCredentials): ResolveClientResult {
	const userId = user.clientId.trim();
	const userSecret = user.clientSecret.trim();
	if (userId && userSecret) return { ok: true, client: { clientId: userId, clientSecret: userSecret, source: "user" } };
	// 片方だけなら埋め込みにフォールバックしない（気付かずに作者のクライアントで動くのを防ぐ）
	if (userId || userSecret) return { ok: false, error: "partial" };

	const embId = embedded.clientId.trim();
	const embSecret = embedded.clientSecret.trim();
	if (embId && embSecret) return { ok: true, client: { clientId: embId, clientSecret: embSecret, source: "embedded" } };
	return { ok: false, error: "none" };
}

/** token の client_id が clientId と一致するとき true。client_id が無い・文字列でない・空のときは false。 */
export function tokenMatchesClient(token: { client_id?: unknown }, clientId: string): boolean {
	return typeof token.client_id === "string" && token.client_id !== "" && token.client_id === clientId;
}
