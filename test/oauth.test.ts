// 仕様: docs/spec/oauth.md（トークンの保存先は docs/spec/storage.md）
// トークンのエンドポイントは globalThis.fetch の差し替えで模擬する。実際の Google には接続しない。
// ループバックサーバーへのコールバックは、差し替え前の fetch で実際に HTTP リクエストを送って再現する。
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, stat, writeFile, mkdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it, mock } from "node:test";

import { getAccessToken, login, logout, SCOPE } from "../src/youtube/oauth.ts";

const realFetch = globalThis.fetch;
const cfg = { clientId: "cid.apps.googleusercontent.com", clientSecret: "csecret", rewindSec: 5, delaySec: 0 };

type Call = { url: string; method: string; params: URLSearchParams };
let calls: Call[];
let respond: (c: Call) => Response | Promise<Response>;

let tmp: string;
let savedXdg: string | undefined;

beforeEach(async () => {
	savedXdg = process.env.XDG_DATA_HOME;
	tmp = await mkdtemp(path.join(os.tmpdir(), "ytlc-oauth-"));
	process.env.XDG_DATA_HOME = tmp;
	calls = [];
	respond = () => json(500, { error: "unexpected" });
	globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
		const url = String(input instanceof Request ? input.url : input);
		const body = init?.body;
		const c: Call = {
			url,
			method: init?.method ?? "GET",
			params: new URLSearchParams(body === undefined || body === null ? "" : String(body)),
		};
		calls.push(c);
		return respond(c);
	}) as typeof fetch;
});

afterEach(async () => {
	globalThis.fetch = realFetch;
	mock.timers.reset();
	if (savedXdg === undefined) delete process.env.XDG_DATA_HOME;
	else process.env.XDG_DATA_HOME = savedXdg;
	await rm(tmp, { recursive: true, force: true });
});

function json(status: number, body: unknown): Response {
	return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

const tokenPath = () => path.join(tmp, "yt-live-chapters", "token.json");
const readToken = async () => JSON.parse(await readFile(tokenPath(), "utf8"));
const exists = (p: string) =>
	stat(p).then(
		() => true,
		() => false,
	);
async function writeToken(t: object) {
	await mkdir(path.dirname(tokenPath()), { recursive: true });
	await writeFile(tokenPath(), JSON.stringify(t), "utf8");
}

/** login を始め、openUrl に渡された認可 URL を受け取る。 */
async function startLogin() {
	const opened: URL[] = [];
	let gotUrl!: (u: URL) => void;
	const urlReady = new Promise<URL>((r) => (gotUrl = r));
	const done = login(cfg, async (u) => {
		const url = new URL(u);
		opened.push(url);
		gotUrl(url);
	});
	const authUrl = await urlReady;
	const redirectUri = authUrl.searchParams.get("redirect_uri")!;
	const state = authUrl.searchParams.get("state")!;
	const callback = (q: Record<string, string>) => realFetch(`${redirectUri}/?${new URLSearchParams(q)}`);
	return { done, authUrl, redirectUri, state, opened, callback };
}

const tokenOk = { access_token: "AT1", refresh_token: "RT1", expires_in: 3599, scope: SCOPE, token_type: "Bearer" };

describe("login: 認可 URL", () => {
	it("redirect_uri は 127.0.0.1 のポート付きループバック", async () => {
		respond = () => json(200, tokenOk);
		const l = await startLogin();
		assert.match(l.redirectUri, /^http:\/\/127\.0\.0\.1:\d+$/);
		await l.callback({ state: l.state, code: "c" });
		await l.done;
	});
	it("PKCE は S256 で code_challenge を付ける", async () => {
		respond = () => json(200, tokenOk);
		const l = await startLogin();
		assert.equal(l.authUrl.searchParams.get("code_challenge_method"), "S256");
		assert.ok(l.authUrl.searchParams.get("code_challenge"));
		await l.callback({ state: l.state, code: "c" });
		await l.done;
	});
	it("state を付ける", async () => {
		respond = () => json(200, tokenOk);
		const l = await startLogin();
		assert.ok(l.state);
		await l.callback({ state: l.state, code: "c" });
		await l.done;
	});
	it("access_type=offline と prompt=consent を付ける", async () => {
		respond = () => json(200, tokenOk);
		const l = await startLogin();
		assert.equal(l.authUrl.searchParams.get("access_type"), "offline");
		assert.equal(l.authUrl.searchParams.get("prompt"), "consent");
		await l.callback({ state: l.state, code: "c" });
		await l.done;
	});
	it("スコープは youtube.force-ssl", async () => {
		respond = () => json(200, tokenOk);
		const l = await startLogin();
		assert.equal(l.authUrl.searchParams.get("scope"), "https://www.googleapis.com/auth/youtube.force-ssl");
		await l.callback({ state: l.state, code: "c" });
		await l.done;
	});
	it("設定の client ID を使う", async () => {
		respond = () => json(200, tokenOk);
		const l = await startLogin();
		assert.equal(l.authUrl.searchParams.get("client_id"), cfg.clientId);
		await l.callback({ state: l.state, code: "c" });
		await l.done;
	});
});

describe("login: コールバックとトークン交換", () => {
	it("state が一致しないコールバックは拒否し、トークン交換をしない", async () => {
		respond = () => json(200, tokenOk);
		const l = await startLogin();
		const res = await l.callback({ state: "wrong", code: "evil" });
		assert.ok(res.status >= 400, `status ${res.status}`);
		assert.equal(calls.length, 0);
		// 正しいコールバックが来ればログインは続けられる
		await l.callback({ state: l.state, code: "good" });
		await l.done;
		assert.equal(calls.length, 1);
		assert.equal(calls[0].params.get("code"), "good");
	});
	it("認可コードを、同じ redirect_uri と code_verifier（challenge と一致）付きで交換する", async () => {
		respond = () => json(200, tokenOk);
		const l = await startLogin();
		await l.callback({ state: l.state, code: "the-code" });
		await l.done;
		assert.equal(calls.length, 1);
		const p = calls[0].params;
		assert.equal(calls[0].method, "POST");
		assert.equal(p.get("grant_type"), "authorization_code");
		assert.equal(p.get("code"), "the-code");
		assert.equal(p.get("redirect_uri"), l.redirectUri);
		assert.equal(p.get("client_id"), cfg.clientId);
		assert.equal(p.get("client_secret"), cfg.clientSecret);
		const verifier = p.get("code_verifier")!;
		const challenge = createHash("sha256").update(verifier).digest("base64url");
		assert.equal(challenge, l.authUrl.searchParams.get("code_challenge"));
	});
	it("取得したトークンを token.json に保存する（expires_at は epoch ms）", async () => {
		respond = () => json(200, tokenOk);
		const l = await startLogin();
		await l.callback({ state: l.state, code: "c" });
		const before = Date.now();
		await l.done;
		const after = Date.now();
		const t = await readToken();
		assert.equal(t.access_token, "AT1");
		assert.equal(t.refresh_token, "RT1");
		assert.equal(t.scope, SCOPE);
		assert.ok(t.expires_at >= before + 3599_000 - 1000 && t.expires_at <= after + 3599_000, `expires_at ${t.expires_at}`);
	});
	it("ログイン中に再度 login しても、ブラウザは 1 回しか開かない", async () => {
		respond = () => json(200, tokenOk);
		let opens = 0;
		let gotUrl!: (u: URL) => void;
		const urlReady = new Promise<URL>((r) => (gotUrl = r));
		const open = async (u: string) => {
			opens++;
			gotUrl(new URL(u));
		};
		const a = login(cfg, open);
		const b = login(cfg, open);
		const u = await urlReady;
		await realFetch(`${u.searchParams.get("redirect_uri")}/?${new URLSearchParams({ state: u.searchParams.get("state")!, code: "c" })}`);
		await Promise.allSettled([a, b]);
		assert.equal(opens, 1);
		assert.equal(calls.length, 1);
	});
});

describe("login: タイムアウト", () => {
	it("5 分でタイムアウトして失敗する", async () => {
		mock.timers.enable({ apis: ["setTimeout"] });
		const l = await startLogin();
		let settled = false;
		l.done.catch(() => undefined).finally(() => (settled = true));
		mock.timers.tick(5 * 60 * 1000 - 1);
		await new Promise((r) => setImmediate(r));
		assert.equal(settled, false, "5 分経つ前に終わってしまった");
		mock.timers.tick(1);
		await assert.rejects(l.done);
		assert.equal(calls.length, 0);
	});
});

describe("getAccessToken", () => {
	const NOW = Date.parse("2026-11-17T10:00:00Z");

	it("未ログイン（token.json が無い）なら失敗し、トークンのエンドポイントを呼ばない", async () => {
		await assert.rejects(getAccessToken(cfg));
		assert.equal(calls.length, 0);
	});
	it("期限まで 60 秒より長く残っていれば、保存済みの access token をそのまま返す", async () => {
		mock.timers.enable({ apis: ["Date"], now: NOW });
		await writeToken({ access_token: "OLD", refresh_token: "RT", expires_at: NOW + 61_000 });
		assert.equal(await getAccessToken(cfg), "OLD");
		assert.equal(calls.length, 0);
	});
	it("期限の 60 秒前を過ぎていれば refresh token で更新する", async () => {
		mock.timers.enable({ apis: ["Date"], now: NOW });
		await writeToken({ access_token: "OLD", refresh_token: "RT", expires_at: NOW + 59_000 });
		respond = () => json(200, { access_token: "NEW", expires_in: 3600, refresh_token: "RT" });
		assert.equal(await getAccessToken(cfg), "NEW");
		assert.equal(calls.length, 1);
		const p = calls[0].params;
		assert.equal(calls[0].method, "POST");
		assert.equal(p.get("grant_type"), "refresh_token");
		assert.equal(p.get("refresh_token"), "RT");
		assert.equal(p.get("client_id"), cfg.clientId);
		assert.equal(p.get("client_secret"), cfg.clientSecret);
	});
	it("期限切れ後も refresh token で更新する", async () => {
		mock.timers.enable({ apis: ["Date"], now: NOW });
		await writeToken({ access_token: "OLD", refresh_token: "RT", expires_at: NOW - 3600_000 });
		respond = () => json(200, { access_token: "NEW", expires_in: 3600, refresh_token: "RT" });
		assert.equal(await getAccessToken(cfg), "NEW");
	});
	it("更新したトークンを token.json に保存する", async () => {
		mock.timers.enable({ apis: ["Date"], now: NOW });
		await writeToken({ access_token: "OLD", refresh_token: "RT", expires_at: NOW });
		respond = () => json(200, { access_token: "NEW", expires_in: 3600, refresh_token: "RT" });
		await getAccessToken(cfg);
		const t = await readToken();
		assert.equal(t.access_token, "NEW");
		assert.equal(t.expires_at, NOW + 3600_000);
	});
	it("同時に呼ばれても更新は 1 回だけ", async () => {
		mock.timers.enable({ apis: ["Date"], now: NOW });
		await writeToken({ access_token: "OLD", refresh_token: "RT", expires_at: NOW });
		let release!: () => void;
		const gate = new Promise<void>((r) => (release = r));
		respond = async () => {
			await gate;
			return json(200, { access_token: "NEW", expires_in: 3600, refresh_token: "RT" });
		};
		const ps = [getAccessToken(cfg), getAccessToken(cfg), getAccessToken(cfg)];
		// 3 つとも token.json を読み終えて更新待ちになるまで待つ
		await new Promise((r) => setTimeout(r, 50));
		release();
		assert.deepEqual(await Promise.all(ps), ["NEW", "NEW", "NEW"]);
		assert.equal(calls.length, 1);
	});
	it("更新で invalid_grant が返ったら token.json を消して失敗する", async () => {
		mock.timers.enable({ apis: ["Date"], now: NOW });
		await writeToken({ access_token: "OLD", refresh_token: "RT", expires_at: NOW });
		respond = () => json(400, { error: "invalid_grant", error_description: "Token has been expired or revoked." });
		await assert.rejects(getAccessToken(cfg));
		assert.equal(await exists(tokenPath()), false);
	});
	it("invalid_grant 以外の更新失敗では token.json を消さない", async () => {
		mock.timers.enable({ apis: ["Date"], now: NOW });
		await writeToken({ access_token: "OLD", refresh_token: "RT", expires_at: NOW });
		respond = () => json(500, { error: "internal_failure" });
		await assert.rejects(getAccessToken(cfg));
		assert.equal(await exists(tokenPath()), true);
	});
});

describe("logout", () => {
	const tok = { access_token: "AT", refresh_token: "RT-to-revoke", expires_at: Date.now() + 3600_000 };

	it("token.json を消す", async () => {
		await writeToken(tok);
		respond = () => new Response("", { status: 200 });
		await logout();
		assert.equal(await exists(tokenPath()), false);
	});
	it("refresh token を revoke する", async () => {
		await writeToken(tok);
		respond = () => new Response("", { status: 200 });
		await logout();
		assert.equal(calls.length, 1);
		const c = calls[0];
		assert.ok(c.url.includes("RT-to-revoke") || c.params.get("token") === "RT-to-revoke", `revoke call: ${c.url}`);
	});
	it("revoke がネットワークエラーでも失敗せず、token.json は消える", async () => {
		await writeToken(tok);
		respond = () => {
			throw new TypeError("fetch failed");
		};
		await logout();
		assert.equal(await exists(tokenPath()), false);
	});
	it("revoke がエラー応答でも失敗せず、token.json は消える", async () => {
		await writeToken(tok);
		respond = () => json(400, { error: "invalid_token" });
		await logout();
		assert.equal(await exists(tokenPath()), false);
	});
});
