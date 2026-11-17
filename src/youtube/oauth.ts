/**
 * Google OAuth 2.0（インストール型アプリ: ループバック + PKCE）。
 * 仕様: docs/spec/oauth.md
 */
import { createHash, randomBytes } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";

import { CLIENT_ERROR_MESSAGES, type ClientCredentials, type OAuthClient, resolveClient, tokenMatchesClient } from "../client";
import type { Config } from "../config";
import { EMBEDDED_CLIENT } from "../embedded-client";
import { deleteToken, loadToken, saveToken, type StoredToken } from "../store";

export const SCOPE = "https://www.googleapis.com/auth/youtube.force-ssl";
const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const LOGIN_TIMEOUT_MS = 5 * 60 * 1000;
/** 期限のこの時間前になったら更新する */
const REFRESH_MARGIN_MS = 60 * 1000;

export class NotLoggedInError extends Error {
	constructor(message = "ログインしていません") {
		super(message);
		this.name = "NotLoggedInError";
	}
}

/** 詳細設定（cfg）と埋め込みから使うクライアントを決める。決まらなければ makeError(文言) を投げる。 */
function clientOrThrow(cfg: Config, embedded: ClientCredentials, makeError: (msg: string) => Error): OAuthClient {
	const r = resolveClient(cfg, embedded);
	if (!r.ok) throw makeError(CLIENT_ERROR_MESSAGES[r.error]);
	return r.client;
}

const b64url = (buf: Buffer) => buf.toString("base64url");

type TokenResponse = {
	access_token: string;
	expires_in: number;
	refresh_token?: string;
	scope?: string;
	error?: string;
	error_description?: string;
};

async function postToken(params: Record<string, string>): Promise<TokenResponse> {
	const res = await fetch(TOKEN_URL, {
		method: "POST",
		headers: { "Content-Type": "application/x-www-form-urlencoded" },
		body: new URLSearchParams(params),
	});
	const body = (await res.json().catch(() => ({}))) as TokenResponse;
	if (!res.ok) {
		const err = new Error(`token endpoint ${res.status}: ${body.error ?? ""} ${body.error_description ?? ""}`.trim());
		(err as Error & { oauthError?: string }).oauthError = body.error;
		throw err;
	}
	return body;
}

/** 同時に複数のログインを走らせない */
let pendingLogin: Promise<void> | null = null;

/**
 * ブラウザでログインさせ、トークンを token.json に保存する。
 * @param openUrl ブラウザで URL を開く関数（streamDeck.system.openUrl）
 * @param embedded ビルド時に埋め込まれたクライアント（テストでは差し替える）
 */
export function login(cfg: Config, openUrl: (url: string) => Promise<void>, embedded: ClientCredentials = EMBEDDED_CLIENT): Promise<void> {
	let client: OAuthClient;
	try {
		client = clientOrThrow(cfg, embedded, (msg) => new Error(msg));
	} catch (e) {
		return Promise.reject(e);
	}
	pendingLogin ??= doLogin(client, openUrl).finally(() => {
		pendingLogin = null;
	});
	return pendingLogin;
}

async function doLogin(client: OAuthClient, openUrl: (url: string) => Promise<void>): Promise<void> {
	const verifier = b64url(randomBytes(32));
	const challenge = b64url(createHash("sha256").update(verifier).digest());
	const state = b64url(randomBytes(16));

	const server = http.createServer();
	await new Promise<void>((resolve, reject) => {
		server.once("error", reject);
		server.listen(0, "127.0.0.1", () => resolve());
	});
	const port = (server.address() as AddressInfo).port;
	const redirectUri = `http://127.0.0.1:${port}`;

	try {
		const codePromise = new Promise<string>((resolve, reject) => {
			const timer = setTimeout(() => reject(new Error("ログインがタイムアウトしました")), LOGIN_TIMEOUT_MS);
			server.on("request", (req, res) => {
				const url = new URL(req.url ?? "/", redirectUri);
				if (url.pathname !== "/") {
					res.writeHead(404).end();
					return;
				}
				const finish = (status: number, msg: string) => {
					res.writeHead(status, { "Content-Type": "text/html; charset=utf-8" });
					res.end(`<!doctype html><meta charset="utf-8"><title>yt-live-chapters</title><p>${msg}</p>`);
				};
				if (url.searchParams.get("state") !== state) {
					finish(400, "state が一致しません。もう一度ログインしてください。");
					return;
				}
				clearTimeout(timer);
				const error = url.searchParams.get("error");
				const code = url.searchParams.get("code");
				if (error || !code) {
					finish(400, `ログインに失敗しました: ${error ?? "code がありません"}`);
					reject(new Error(`authorization failed: ${error ?? "no code"}`));
					return;
				}
				finish(200, "ログインしました。このタブは閉じてかまいません。");
				resolve(code);
			});
		});

		const authUrl = new URL(AUTH_URL);
		authUrl.search = new URLSearchParams({
			client_id: client.clientId,
			redirect_uri: redirectUri,
			response_type: "code",
			scope: SCOPE,
			code_challenge: challenge,
			code_challenge_method: "S256",
			state,
			access_type: "offline",
			prompt: "consent",
		}).toString();
		await openUrl(authUrl.toString());

		const code = await codePromise;
		const tok = await postToken({
			client_id: client.clientId,
			client_secret: client.clientSecret,
			code,
			code_verifier: verifier,
			grant_type: "authorization_code",
			redirect_uri: redirectUri,
		});
		if (!tok.refresh_token) throw new Error("refresh_token が返されませんでした");
		await saveToken({
			access_token: tok.access_token,
			refresh_token: tok.refresh_token,
			expires_at: Date.now() + tok.expires_in * 1000,
			scope: tok.scope,
			client_id: client.clientId,
		});
	} finally {
		server.close();
		server.closeAllConnections();
	}
}

let pendingRefresh: Promise<StoredToken> | null = null;

/**
 * 有効な access token を返す。期限が近ければ refresh token で更新する。
 * トークンの発行元が今のクライアントと違えば未ログイン扱い（token.json は消さない）。
 */
export async function getAccessToken(cfg: Config, embedded: ClientCredentials = EMBEDDED_CLIENT): Promise<string> {
	const client = clientOrThrow(cfg, embedded, (msg) => new NotLoggedInError(msg));
	const tok = await loadToken();
	if (!tok) throw new NotLoggedInError();
	if (!tokenMatchesClient(tok, client.clientId)) {
		throw new NotLoggedInError("OAuth クライアントが変わったため、もう一度ログインしてください");
	}
	if (tok.expires_at - REFRESH_MARGIN_MS > Date.now()) return tok.access_token;

	pendingRefresh ??= refresh(client, tok).finally(() => {
		pendingRefresh = null;
	});
	return (await pendingRefresh).access_token;
}

async function refresh(client: OAuthClient, tok: StoredToken): Promise<StoredToken> {
	try {
		const res = await postToken({
			client_id: client.clientId,
			client_secret: client.clientSecret,
			refresh_token: tok.refresh_token,
			grant_type: "refresh_token",
		});
		const next: StoredToken = {
			access_token: res.access_token,
			refresh_token: res.refresh_token ?? tok.refresh_token,
			expires_at: Date.now() + res.expires_in * 1000,
			scope: res.scope ?? tok.scope,
			// 発行元は変わらないので元の値を保つ
			client_id: tok.client_id,
		};
		await saveToken(next);
		return next;
	} catch (e) {
		if ((e as { oauthError?: string }).oauthError === "invalid_grant") {
			// refresh token が失効した（テスト状態の 7 日失効、取り消しなど）
			await deleteToken();
			throw new NotLoggedInError("ログインの有効期限が切れました。もう一度ログインしてください");
		}
		throw e;
	}
}

/** クライアントが決まり、token.json があり、その発行元が今のクライアントのとき true。fetch しない。 */
export async function isLoggedIn(cfg: Config, embedded: ClientCredentials = EMBEDDED_CLIENT): Promise<boolean> {
	const r = resolveClient(cfg, embedded);
	if (!r.ok) return false;
	const tok = await loadToken();
	return tok !== null && tokenMatchesClient(tok, r.client.clientId);
}

export async function logout(): Promise<void> {
	const tok = await loadToken();
	await deleteToken();
	if (tok) {
		// 失敗しても手元のトークンは消えているので無視する
		await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(tok.refresh_token)}`, { method: "POST" }).catch(() => undefined);
	}
}
