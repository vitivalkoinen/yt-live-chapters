// ビルド時に埋め込む OAuth クライアント（client ID / secret）の読み取り。
// 仕様: docs/spec/build.md
// secret の値はログ・エラーメッセージに出さない（client ID は出してよい）。
import { readFileSync } from "node:fs";

export const ENV_ID = "YTLC_OAUTH_CLIENT_ID";
export const ENV_SECRET = "YTLC_OAUTH_CLIENT_SECRET";
export const CLIENT_FILE = "oauth-client.json";

export const NOT_EMBEDDED_WARNING =
	`OAuth クライアントが埋め込まれていません。${ENV_ID} / ${ENV_SECRET} か ${CLIENT_FILE} を用意してください（詳細設定に入力すれば動きます）`;

/**
 * 埋め込む値を決める。入力が正しくなければ Error を投げる。
 * @param {{ env: Record<string, string | undefined>, readFile: () => string | null }} input
 *   readFile は oauth-client.json の中身を返す。ファイルが無ければ null。
 * @returns {{ clientId: string, clientSecret: string, source: "env" | "file" | "none" }}
 */
export function resolveEmbeddedClient({ env, readFile }) {
	const id = (env[ENV_ID] ?? "").trim();
	const secret = (env[ENV_SECRET] ?? "").trim();
	if (id && secret) return { clientId: id, clientSecret: secret, source: "env" };
	if (id || secret) {
		throw new Error(`環境変数 ${id ? ENV_SECRET : ENV_ID} がありません（${ENV_ID} と ${ENV_SECRET} は両方設定してください）`);
	}

	const text = readFile();
	if (text === null) return { clientId: "", clientSecret: "", source: "none" };

	let json;
	try {
		json = JSON.parse(text);
	} catch {
		// JSON.parse のメッセージには中身の一部が入ることがあるので出さない
		throw new Error(`${CLIENT_FILE} を JSON として読めません`);
	}
	const installed = json?.installed;
	const missing = ["client_id", "client_secret"].filter((k) => typeof installed?.[k] !== "string" || installed[k].trim() === "");
	if (missing.length > 0) {
		throw new Error(
			`${CLIENT_FILE} に ${missing.map((k) => `installed.${k}`).join(" / ")} がありません` +
				`（Google Cloud で「デスクトップアプリ」の OAuth クライアントを作り、その JSON を置いてください）`,
		);
	}
	return { clientId: installed.client_id.trim(), clientSecret: installed.client_secret.trim(), source: "file" };
}

/** process.env と、リポジトリ直下の oauth-client.json（file のパス）から読む。 */
export function loadEmbeddedClient(file, env = process.env) {
	return resolveEmbeddedClient({
		env,
		readFile: () => {
			try {
				return readFileSync(file, "utf8");
			} catch (e) {
				if (e?.code === "ENOENT") return null;
				throw new Error(`${CLIENT_FILE} を読めません: ${e?.code ?? e}`);
			}
		},
	});
}
