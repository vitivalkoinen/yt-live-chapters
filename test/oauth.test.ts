// 仕様: docs/spec/oauth.md（トークンの保存先は docs/spec/storage.md）
// トークンのエンドポイントは globalThis.fetch の差し替えで模擬する。実際の Google には接続しない。
// ループバックサーバーへのコールバックは、差し替え前の fetch で実際に HTTP リクエストを送って再現する。
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, stat, writeFile, mkdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it, mock } from "node:test";

import { getAccessToken, isLoggedIn, login, logout, NotLoggedInError, SCOPE } from "../src/youtube/oauth.ts";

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
		await writeToken({ access_token: "OLD", refresh_token: "RT", expires_at: NOW + 61_000, client_id: cfg.clientId });
		assert.equal(await getAccessToken(cfg), "OLD");
		assert.equal(calls.length, 0);
	});
	it("期限の 60 秒前を過ぎていれば refresh token で更新する", async () => {
		mock.timers.enable({ apis: ["Date"], now: NOW });
		await writeToken({ access_token: "OLD", refresh_token: "RT", expires_at: NOW + 59_000, client_id: cfg.clientId });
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
		await writeToken({ access_token: "OLD", refresh_token: "RT", expires_at: NOW - 3600_000, client_id: cfg.clientId });
		respond = () => json(200, { access_token: "NEW", expires_in: 3600, refresh_token: "RT" });
		assert.equal(await getAccessToken(cfg), "NEW");
	});
	it("更新したトークンを token.json に保存する", async () => {
		mock.timers.enable({ apis: ["Date"], now: NOW });
		await writeToken({ access_token: "OLD", refresh_token: "RT", expires_at: NOW, client_id: cfg.clientId });
		respond = () => json(200, { access_token: "NEW", expires_in: 3600, refresh_token: "RT" });
		await getAccessToken(cfg);
		const t = await readToken();
		assert.equal(t.access_token, "NEW");
		assert.equal(t.expires_at, NOW + 3600_000);
	});
	it("同時に呼ばれても更新は 1 回だけ", async () => {
		mock.timers.enable({ apis: ["Date"], now: NOW });
		await writeToken({ access_token: "OLD", refresh_token: "RT", expires_at: NOW, client_id: cfg.clientId });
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
		await writeToken({ access_token: "OLD", refresh_token: "RT", expires_at: NOW, client_id: cfg.clientId });
		respond = () => json(400, { error: "invalid_grant", error_description: "Token has been expired or revoked." });
		await assert.rejects(getAccessToken(cfg));
		assert.equal(await exists(tokenPath()), false);
	});
	it("invalid_grant 以外の更新失敗では token.json を消さない", async () => {
		mock.timers.enable({ apis: ["Date"], now: NOW });
		await writeToken({ access_token: "OLD", refresh_token: "RT", expires_at: NOW, client_id: cfg.clientId });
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

// ---------------------------------------------------------------------------
// 方式 B: 使うクライアントの決定（詳細設定 / 埋め込み）と、token.json の client_id による発行元の照合
// 仕様: docs/spec/oauth.md「使うクライアントの決定」「トークンと発行元のクライアント」「関数ごとの動作」
// 埋め込みのクライアントは引数 embedded で渡す。省略時は EMBEDDED_CLIENT（テストでは空）＝埋め込みなし。
// ---------------------------------------------------------------------------

const EMB = { clientId: "emb-id.apps.googleusercontent.com", clientSecret: "emb-secret" };
const NO_EMB = { clientId: "", clientSecret: "" };
const userCfg = cfg;
const emptyCfg = { ...cfg, clientId: "", clientSecret: "" };
const partialIdCfg = { ...cfg, clientSecret: "" };
const partialSecretCfg = { ...cfg, clientId: "" };

const MSG_PARTIAL = "詳細設定の Client ID と Client Secret は、両方入力するか両方空にしてください";
const MSG_NONE = "OAuth クライアントがありません。詳細設定に Client ID と Client Secret を入力してください";
const MSG_NOT_LOGGED_IN = "ログインしていません";
const MSG_CLIENT_CHANGED = "OAuth クライアントが変わったため、もう一度ログインしてください";
const MSG_EXPIRED = "ログインの有効期限が切れました。もう一度ログインしてください";

const notLoggedIn = (message: string) => (e: unknown) => {
	assert.ok(e instanceof NotLoggedInError, `NotLoggedInError ではない: ${e}`);
	assert.equal((e as Error).message, message);
	return true;
};

type Creds = { clientId: string; clientSecret: string };
type Cfg = typeof cfg;

/** login(c, openUrl, embedded) を始め、認可 URL を受け取る。URL を開かずに終われば、その結果（reject）を返す。 */
async function startLoginWith(c: Cfg, ...embedded: Creds[]) {
	let gotUrl!: (u: URL) => void;
	const urlReady = new Promise<URL>((r) => (gotUrl = r));
	const loginFn = login as (c: Cfg, open: (u: string) => Promise<void>, embedded?: Creds) => Promise<void>;
	const done = loginFn(
		c,
		async (u) => {
			gotUrl(new URL(u));
		},
		...embedded,
	);
	const authUrl = await Promise.race([
		urlReady,
		done.then(() => {
			throw new Error("login が認可 URL を開かずに終わった");
		}),
	]);
	const redirectUri = authUrl.searchParams.get("redirect_uri")!;
	const state = authUrl.searchParams.get("state")!;
	const finish = async () => {
		await realFetch(`${redirectUri}/?${new URLSearchParams({ state, code: "c" })}`);
		await done;
	};
	return { done, authUrl, finish };
}

const getAccessTokenWith = getAccessToken as (c: Cfg, embedded?: Creds) => Promise<string>;
const isLoggedInWith = isLoggedIn as unknown as (c: Cfg, embedded?: Creds) => Promise<boolean>;

describe("login: クライアントが決まらないとき", () => {
	const cases: [string, Cfg, Creds[], string][] = [
		["詳細設定が ID だけ（埋め込みあり）", partialIdCfg, [EMB], MSG_PARTIAL],
		["詳細設定が secret だけ（埋め込みあり）", partialSecretCfg, [EMB], MSG_PARTIAL],
		["詳細設定が空で埋め込みも空", emptyCfg, [NO_EMB], MSG_NONE],
		["詳細設定が空で embedded を省略（テスト環境の EMBEDDED_CLIENT は空）", emptyCfg, [], MSG_NONE],
	];
	for (const [name, c, emb, msg] of cases) {
		it(`${name}: spec の文言で reject し、ブラウザも fetch も使わない`, async () => {
			let opened = 0;
			const loginFn = login as (c: Cfg, open: (u: string) => Promise<void>, embedded?: Creds) => Promise<void>;
			await assert.rejects(
				loginFn(
					c,
					async () => {
						opened++;
					},
					...emb,
				),
				(e: unknown) => {
					assert.ok(e instanceof Error);
					assert.equal(e.message, msg);
					return true;
				},
			);
			assert.equal(opened, 0);
			assert.equal(calls.length, 0);
		});
	}
	it("クライアントが決まらないときは token.json を作らない", async () => {
		await (login as (c: Cfg, open: (u: string) => Promise<void>, embedded?: Creds) => Promise<void>)(emptyCfg, async () => undefined, NO_EMB).catch(
			() => undefined,
		);
		assert.equal(await exists(tokenPath()), false);
	});
});

describe("login: 解決したクライアントを使う", () => {
	it("詳細設定が空なら、埋め込みの client ID で認可 URL を作る", async () => {
		respond = () => json(200, tokenOk);
		const l = await startLoginWith(emptyCfg, EMB);
		await l.finish();
		assert.equal(l.authUrl.searchParams.get("client_id"), EMB.clientId);
	});
	it("詳細設定が空なら、埋め込みの client ID / secret でトークンを交換する", async () => {
		respond = () => json(200, tokenOk);
		const l = await startLoginWith(emptyCfg, EMB);
		await l.finish();
		assert.equal(calls.length, 1);
		assert.equal(calls[0].params.get("grant_type"), "authorization_code");
		assert.equal(calls[0].params.get("client_id"), EMB.clientId);
		assert.equal(calls[0].params.get("client_secret"), EMB.clientSecret);
	});
	it("詳細設定が両方あれば、埋め込みより詳細設定を使う", async () => {
		respond = () => json(200, tokenOk);
		const l = await startLoginWith(userCfg, EMB);
		await l.finish();
		assert.equal(l.authUrl.searchParams.get("client_id"), userCfg.clientId);
		assert.equal(calls[0].params.get("client_id"), userCfg.clientId);
		assert.equal(calls[0].params.get("client_secret"), userCfg.clientSecret);
	});
	it("詳細設定の値は前後の空白を除いて使う", async () => {
		respond = () => json(200, tokenOk);
		const l = await startLoginWith({ ...cfg, clientId: `  ${cfg.clientId} `, clientSecret: ` ${cfg.clientSecret}\t` }, EMB);
		await l.finish();
		assert.equal(l.authUrl.searchParams.get("client_id"), cfg.clientId);
		assert.equal(calls[0].params.get("client_id"), cfg.clientId);
		assert.equal(calls[0].params.get("client_secret"), cfg.clientSecret);
	});
});

describe("login: token.json の client_id", () => {
	it("詳細設定のクライアントでログインしたら、その client ID を保存する", async () => {
		respond = () => json(200, tokenOk);
		const l = await startLoginWith(userCfg, EMB);
		await l.finish();
		assert.equal((await readToken()).client_id, userCfg.clientId);
	});
	it("埋め込みのクライアントでログインしたら、埋め込みの client ID を保存する", async () => {
		respond = () => json(200, tokenOk);
		const l = await startLoginWith(emptyCfg, EMB);
		await l.finish();
		assert.equal((await readToken()).client_id, EMB.clientId);
	});
	it("保存する client_id は前後の空白を除いたもの", async () => {
		respond = () => json(200, tokenOk);
		const l = await startLoginWith({ ...cfg, clientId: ` ${cfg.clientId} ` }, EMB);
		await l.finish();
		assert.equal((await readToken()).client_id, cfg.clientId);
	});
	it("別のクライアントの token.json があっても、ログインで上書きされる", async () => {
		await writeToken({ access_token: "OLD", refresh_token: "OLD-RT", expires_at: Date.now() + 3600_000, client_id: "other-id" });
		respond = () => json(200, tokenOk);
		const l = await startLoginWith(emptyCfg, EMB);
		await l.finish();
		const t = await readToken();
		assert.equal(t.client_id, EMB.clientId);
		assert.equal(t.refresh_token, "RT1");
	});
	it("client secret は token.json に保存しない", async () => {
		respond = () => json(200, tokenOk);
		const l = await startLoginWith(emptyCfg, EMB);
		await l.finish();
		const raw = await readFile(tokenPath(), "utf8");
		assert.equal(raw.includes(EMB.clientSecret), false);
	});
});

describe("getAccessToken: クライアントと発行元の照合", () => {
	const NOW = Date.parse("2026-11-17T10:00:00Z");
	const valid = (client_id?: unknown) => ({
		access_token: "OLD",
		refresh_token: "RT",
		expires_at: NOW + 3600_000,
		...(client_id === undefined ? {} : { client_id }),
	});
	const expired = (client_id?: unknown) => ({ ...valid(client_id), expires_at: NOW - 1 });

	beforeEach(() => {
		mock.timers.enable({ apis: ["Date"], now: NOW });
		respond = () => json(200, { access_token: "NEW", expires_in: 3600 });
	});

	it("詳細設定が片方だけなら、partial の文言の NotLoggedInError。fetch せず、token.json も消さない", async () => {
		await writeToken(valid(cfg.clientId));
		await assert.rejects(getAccessTokenWith(partialIdCfg, EMB), notLoggedIn(MSG_PARTIAL));
		assert.equal(calls.length, 0);
		assert.equal(await exists(tokenPath()), true);
	});
	it("詳細設定が secret だけでも partial（期限切れでも fetch しない）", async () => {
		await writeToken(expired(cfg.clientId));
		await assert.rejects(getAccessTokenWith(partialSecretCfg, EMB), notLoggedIn(MSG_PARTIAL));
		assert.equal(calls.length, 0);
		assert.equal(await exists(tokenPath()), true);
	});
	it("詳細設定も埋め込みも空なら、none の文言の NotLoggedInError。fetch せず、token.json も消さない", async () => {
		await writeToken(expired(EMB.clientId));
		await assert.rejects(getAccessTokenWith(emptyCfg, NO_EMB), notLoggedIn(MSG_NONE));
		assert.equal(calls.length, 0);
		assert.equal(await exists(tokenPath()), true);
	});
	it("embedded を省略すると埋め込みなし（テスト環境）として none", async () => {
		await writeToken(valid(EMB.clientId));
		await assert.rejects(getAccessTokenWith(emptyCfg), notLoggedIn(MSG_NONE));
		assert.equal(calls.length, 0);
	});
	it("クライアントが決まらないときは、token.json が無くても none / partial の文言（判定順）", async () => {
		await assert.rejects(getAccessTokenWith(emptyCfg, NO_EMB), notLoggedIn(MSG_NONE));
		await assert.rejects(getAccessTokenWith(partialIdCfg, EMB), notLoggedIn(MSG_PARTIAL));
	});
	it("クライアントが決まり、token.json が無ければ「ログインしていません」", async () => {
		await assert.rejects(getAccessTokenWith(emptyCfg, EMB), notLoggedIn(MSG_NOT_LOGGED_IN));
		assert.equal(calls.length, 0);
	});
	it("token.json の client_id が今のクライアントと違えば、クライアントが変わった旨の NotLoggedInError", async () => {
		await writeToken(valid("other-id.apps.googleusercontent.com"));
		await assert.rejects(getAccessTokenWith(userCfg, EMB), notLoggedIn(MSG_CLIENT_CHANGED));
	});
	it("client_id が違えば、期限切れでも refresh しない（fetch しない）", async () => {
		await writeToken(expired("other-id.apps.googleusercontent.com"));
		await assert.rejects(getAccessTokenWith(userCfg, EMB), notLoggedIn(MSG_CLIENT_CHANGED));
		assert.equal(calls.length, 0);
	});
	it("client_id が違っても token.json は消さない", async () => {
		await writeToken(expired("other-id.apps.googleusercontent.com"));
		await getAccessTokenWith(userCfg, EMB).catch(() => undefined);
		assert.deepEqual(await readToken(), expired("other-id.apps.googleusercontent.com"));
	});
	it("client_id の無い古い token.json は、クライアントが変わった扱い（fetch せず、消さない）", async () => {
		await writeToken(expired());
		await assert.rejects(getAccessTokenWith(userCfg, EMB), notLoggedIn(MSG_CLIENT_CHANGED));
		assert.equal(calls.length, 0);
		assert.equal(await exists(tokenPath()), true);
	});
	it("client_id の無い古い token.json は、期限内でも access token を返さない", async () => {
		await writeToken(valid());
		await assert.rejects(getAccessTokenWith(userCfg, EMB), notLoggedIn(MSG_CLIENT_CHANGED));
	});
	it("client_id が空文字列なら、クライアントが変わった扱い", async () => {
		await writeToken(valid(""));
		await assert.rejects(getAccessTokenWith(userCfg, EMB), notLoggedIn(MSG_CLIENT_CHANGED));
	});
	it("詳細設定があるとき、埋め込みで発行したトークンは使わない", async () => {
		await writeToken(valid(EMB.clientId));
		await assert.rejects(getAccessTokenWith(userCfg, EMB), notLoggedIn(MSG_CLIENT_CHANGED));
		assert.equal(calls.length, 0);
	});
	it("詳細設定が空のとき、詳細設定で発行したトークンは使わない", async () => {
		await writeToken(valid(cfg.clientId));
		await assert.rejects(getAccessTokenWith(emptyCfg, EMB), notLoggedIn(MSG_CLIENT_CHANGED));
		assert.equal(calls.length, 0);
	});
	it("埋め込みのクライアントで発行した期限内のトークンは、そのまま返す（fetch しない）", async () => {
		await writeToken(valid(EMB.clientId));
		assert.equal(await getAccessTokenWith(emptyCfg, EMB), "OLD");
		assert.equal(calls.length, 0);
	});
	it("詳細設定の値は前後の空白を除いてから照合する", async () => {
		await writeToken(valid(cfg.clientId));
		assert.equal(await getAccessTokenWith({ ...cfg, clientId: ` ${cfg.clientId}  ` }, EMB), "OLD");
	});
	it("埋め込みのクライアントのトークンは、埋め込みの client ID / secret で refresh する", async () => {
		await writeToken(expired(EMB.clientId));
		assert.equal(await getAccessTokenWith(emptyCfg, EMB), "NEW");
		assert.equal(calls.length, 1);
		assert.equal(calls[0].params.get("grant_type"), "refresh_token");
		assert.equal(calls[0].params.get("client_id"), EMB.clientId);
		assert.equal(calls[0].params.get("client_secret"), EMB.clientSecret);
	});
	it("refresh で保存する token.json の client_id は元の値のまま", async () => {
		await writeToken(expired(EMB.clientId));
		await getAccessTokenWith(emptyCfg, EMB);
		const t = await readToken();
		assert.equal(t.access_token, "NEW");
		assert.equal(t.client_id, EMB.clientId);
	});
	it("詳細設定のクライアントでも、refresh 後の client_id は元の値のまま", async () => {
		await writeToken(expired(cfg.clientId));
		await getAccessTokenWith(userCfg, EMB);
		assert.equal((await readToken()).client_id, cfg.clientId);
	});
	it("refresh で invalid_grant なら token.json を消し、有効期限切れの文言の NotLoggedInError", async () => {
		await writeToken(expired(EMB.clientId));
		respond = () => json(400, { error: "invalid_grant" });
		await assert.rejects(getAccessTokenWith(emptyCfg, EMB), notLoggedIn(MSG_EXPIRED));
		assert.equal(await exists(tokenPath()), false);
	});
});

describe("isLoggedIn", () => {
	const NOW = Date.parse("2026-11-17T10:00:00Z");
	const tok = (client_id?: unknown, expires_at = NOW + 3600_000) => ({
		access_token: "AT",
		refresh_token: "RT",
		expires_at,
		...(client_id === undefined ? {} : { client_id }),
	});

	beforeEach(() => {
		mock.timers.enable({ apis: ["Date"], now: NOW });
		respond = () => json(200, { access_token: "NEW", expires_in: 3600 });
	});

	it("詳細設定のクライアントと token.json の client_id が一致すれば true", async () => {
		await writeToken(tok(cfg.clientId));
		assert.equal(await isLoggedInWith(userCfg, EMB), true);
	});
	it("埋め込みのクライアントと token.json の client_id が一致すれば true", async () => {
		await writeToken(tok(EMB.clientId));
		assert.equal(await isLoggedInWith(emptyCfg, EMB), true);
	});
	it("期限切れかどうかは見ない（期限切れでも true、fetch しない）", async () => {
		await writeToken(tok(EMB.clientId, NOW - 3600_000));
		assert.equal(await isLoggedInWith(emptyCfg, EMB), true);
		assert.equal(calls.length, 0);
	});
	it("token.json が無ければ false", async () => {
		assert.equal(await isLoggedInWith(emptyCfg, EMB), false);
	});
	it("client_id が違えば false（token.json は消さない）", async () => {
		await writeToken(tok("other-id"));
		assert.equal(await isLoggedInWith(emptyCfg, EMB), false);
		assert.equal(await exists(tokenPath()), true);
	});
	it("client_id の無い古い token.json なら false（token.json は消さない）", async () => {
		await writeToken(tok());
		assert.equal(await isLoggedInWith(userCfg, EMB), false);
		assert.equal(await exists(tokenPath()), true);
	});
	it("詳細設定が片方だけなら false", async () => {
		await writeToken(tok(cfg.clientId));
		assert.equal(await isLoggedInWith(partialIdCfg, EMB), false);
	});
	it("詳細設定も埋め込みも空なら false", async () => {
		await writeToken(tok(EMB.clientId));
		assert.equal(await isLoggedInWith(emptyCfg, NO_EMB), false);
	});
	it("embedded を省略すると埋め込みなし（テスト環境）として扱う", async () => {
		await writeToken(tok(EMB.clientId));
		assert.equal(await isLoggedInWith(emptyCfg), false);
	});
	it("どの場合も fetch しない", async () => {
		await writeToken(tok("other-id", NOW - 1));
		await isLoggedInWith(emptyCfg, EMB);
		await isLoggedInWith(partialIdCfg, EMB);
		await isLoggedInWith(emptyCfg, NO_EMB);
		await writeToken(tok(EMB.clientId, NOW - 1));
		await isLoggedInWith(emptyCfg, EMB);
		assert.equal(calls.length, 0);
	});
});

describe("logout: 発行元のクライアントに関係なく消して revoke する", () => {
	it("client_id が今のクライアントと違う token.json も消して revoke する", async () => {
		await writeToken({ access_token: "AT", refresh_token: "RT-other", expires_at: Date.now() + 3600_000, client_id: "other-id" });
		respond = () => new Response("", { status: 200 });
		await logout();
		assert.equal(await exists(tokenPath()), false);
		assert.equal(calls.length, 1);
		assert.ok(calls[0].url.includes("RT-other") || calls[0].params.get("token") === "RT-other", `revoke call: ${calls[0].url}`);
	});
	it("client_id の無い古い token.json も消して revoke する", async () => {
		await writeToken({ access_token: "AT", refresh_token: "RT-legacy", expires_at: Date.now() + 3600_000 });
		respond = () => new Response("", { status: 200 });
		await logout();
		assert.equal(await exists(tokenPath()), false);
		assert.equal(calls.length, 1);
		assert.ok(calls[0].url.includes("RT-legacy") || calls[0].params.get("token") === "RT-legacy", `revoke call: ${calls[0].url}`);
	});
});
