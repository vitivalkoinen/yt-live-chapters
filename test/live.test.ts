// 仕様: docs/spec/actions.md（Mark の 2.）、docs/spec/timing.md（時計のずれ）
// liveBroadcasts.list は globalThis.fetch の差し替えで模擬する。実際の Google には接続しない。
// データフォルダ（token.json / sessions/）は XDG_DATA_HOME の一時ディレクトリ。
// live.ts はモジュール内にメモリのキャッシュを持つので、テストごとにクエリ文字列付きの動的 import で別インスタンスを読み込む。
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it, mock } from "node:test";

const realFetch = globalThis.fetch;
const cfg = { clientId: "cid.apps.googleusercontent.com", clientSecret: "csecret", rewindSec: 5, delaySec: 0 };

const NOW = Date.parse("2026-11-17T12:00:00Z");
const HOUR = 60 * 60 * 1000;

type LiveModule = typeof import("../src/live.ts");
let live: LiveModule;
let instance = 0;

let calls: number;
let respond: () => Response | Promise<Response>;
let logs: string[];
const log = (m: string) => {
	logs.push(m);
};

let tmp: string;
let savedXdg: string | undefined;

const appDir = () => path.join(tmp, "yt-live-chapters");

async function writeToken() {
	await mkdir(appDir(), { recursive: true });
	await writeFile(
		path.join(appDir(), "token.json"),
		// client_id は docs/spec/storage.md の token.json（発行元のクライアント）に合わせて付ける。
		JSON.stringify({ access_token: "AT", refresh_token: "RT", expires_at: NOW + 24 * HOUR, client_id: cfg.clientId }),
		"utf8",
	);
}

async function writeSession(s: { broadcastId: string; title: string; actualStartTime: string; lastConfirmedAt: string }) {
	await mkdir(path.join(appDir(), "sessions"), { recursive: true });
	await writeFile(
		path.join(appDir(), "sessions", `${s.broadcastId}.json`),
		JSON.stringify({ marks: [], publishedBlock: null, ...s }),
		"utf8",
	);
}

beforeEach(async () => {
	savedXdg = process.env.XDG_DATA_HOME;
	tmp = await mkdtemp(path.join(os.tmpdir(), "ytlc-live-"));
	process.env.XDG_DATA_HOME = tmp;
	mock.timers.enable({ apis: ["Date"], now: NOW });
	await writeToken();
	calls = 0;
	logs = [];
	respond = () => {
		throw new TypeError("fetch failed");
	};
	globalThis.fetch = (async () => {
		calls++;
		return respond();
	}) as typeof fetch;
	live = (await import(`../src/live.ts?instance=${++instance}`)) as LiveModule;
});

afterEach(async () => {
	globalThis.fetch = realFetch;
	mock.timers.reset();
	if (savedXdg === undefined) delete process.env.XDG_DATA_HOME;
	else process.env.XDG_DATA_HOME = savedXdg;
	await rm(tmp, { recursive: true, force: true });
});

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
	return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });
}

function broadcast(id: string, actualStartTime: string, title = `title-${id}`) {
	return { id, snippet: { title, actualStartTime }, status: { lifeCycleStatus: "live" } };
}

/** 配信中の配信 1 つを返す。Date ヘッダーは PC の時計と同じ（ずれ 0）。 */
const activeOk = (id = "liveA", start = "2026-11-17T10:00:00Z", dateHeader = new Date(NOW).toUTCString()) => () =>
	json(200, { items: [broadcast(id, start)] }, { Date: dateHeader });

const noActive = () => json(200, { items: [] });
const networkError = () => {
	throw new TypeError("fetch failed");
};
const apiError = (status: number, reason: string) => () =>
	json(status, { error: { code: status, message: "m", errors: [{ reason }] } });

/** メモリのキャッシュを作る（API で 1 回確認させる）。 */
async function confirmOnce(id = "liveA", start = "2026-11-17T10:00:00Z", dateHeader?: string) {
	respond = activeOk(id, start, dateHeader);
	return live.resolveLive(cfg, log);
}

const isApiError = (status: number) => (e: unknown) => {
	assert.equal((e as Error).name, "YouTubeApiError");
	assert.equal((e as { status: number }).status, status);
	return true;
};

describe("API で配信中の配信を確認できたとき", () => {
	it("配信の ID・タイトル・actualStartTime を返し、confirmed は true", async () => {
		respond = activeOk("liveA", "2026-11-17T10:00:00Z");
		const ctx = await live.resolveLive(cfg, log);
		assert.equal(ctx.broadcastId, "liveA");
		assert.equal(ctx.title, "title-liveA");
		assert.equal(ctx.actualStartTime, "2026-11-17T10:00:00Z");
		assert.equal(ctx.confirmed, true);
	});
	it("12 時間以内のセッションがあっても、API の結果を使う", async () => {
		await writeSession({ broadcastId: "cached", title: "c", actualStartTime: "2026-11-17T11:00:00Z", lastConfirmedAt: new Date(NOW).toISOString() });
		respond = activeOk("liveA");
		const ctx = await live.resolveLive(cfg, log);
		assert.equal(ctx.broadcastId, "liveA");
		assert.equal(ctx.confirmed, true);
	});
});

describe("時計のずれ（clockSkewMs）", () => {
	it("Date ヘッダーがサーバー時計 10 秒進みなら、(Date + 500ms) − 送受信の中間 = 10500ms", async () => {
		// Date を固定しているので送信時刻・受信時刻とも NOW
		respond = activeOk("liveA", "2026-11-17T10:00:00Z", new Date(NOW + 10_000).toUTCString());
		const ctx = await live.resolveLive(cfg, log);
		assert.equal(ctx.clockSkewMs, 10_500);
	});
	it("PC の時計が進んでいれば負になる", async () => {
		respond = activeOk("liveA", "2026-11-17T10:00:00Z", new Date(NOW - 10_000).toUTCString());
		const ctx = await live.resolveLive(cfg, log);
		assert.equal(ctx.clockSkewMs, -9_500);
	});
	it("ずれが 2000ms 未満なら 0", async () => {
		// Date + 500 − NOW = 1500ms
		respond = activeOk("liveA", "2026-11-17T10:00:00Z", new Date(NOW + 1_000).toUTCString());
		const ctx = await live.resolveLive(cfg, log);
		assert.equal(ctx.clockSkewMs, 0);
	});
	it("ずれがちょうど 2000ms なら採用する", async () => {
		// Date ヘッダーは秒単位なので、PC 側（NOW）を 500ms ずらして 2000ms ちょうどにする
		mock.timers.setTime(NOW - 500);
		respond = activeOk("liveA", "2026-11-17T10:00:00Z", new Date(NOW + 1_000).toUTCString());
		const ctx = await live.resolveLive(cfg, log);
		assert.equal(ctx.clockSkewMs, 2_000);
	});
	it("Date ヘッダーが無ければ 0", async () => {
		respond = () => new Response(JSON.stringify({ items: [broadcast("liveA", "2026-11-17T10:00:00Z")] }), { status: 200 });
		const ctx = await live.resolveLive(cfg, log);
		assert.equal(ctx.clockSkewMs, 0);
	});
});

describe("キャッシュを使わずに失敗するとき", () => {
	it("配信中の配信が無ければ NoActiveBroadcastError", async () => {
		respond = noActive;
		await assert.rejects(live.resolveLive(cfg, log), live.NoActiveBroadcastError);
	});
	it("配信中の配信が無ければ、メモリのキャッシュがあっても使わない", async () => {
		await confirmOnce();
		respond = noActive;
		await assert.rejects(live.resolveLive(cfg, log), live.NoActiveBroadcastError);
	});
	it("配信中の配信が無ければ、12 時間以内のセッションがあっても使わない", async () => {
		await writeSession({ broadcastId: "cached", title: "c", actualStartTime: "2026-11-17T11:00:00Z", lastConfirmedAt: new Date(NOW).toISOString() });
		respond = noActive;
		await assert.rejects(live.resolveLive(cfg, log), live.NoActiveBroadcastError);
	});
	it("未ログインなら、12 時間以内のセッションがあっても使わずに失敗する", async () => {
		await writeSession({ broadcastId: "cached", title: "c", actualStartTime: "2026-11-17T11:00:00Z", lastConfirmedAt: new Date(NOW).toISOString() });
		await rm(path.join(appDir(), "token.json"));
		await assert.rejects(live.resolveLive(cfg, log), (e: unknown) => {
			assert.equal((e as Error).name, "NotLoggedInError");
			return true;
		});
		assert.equal(calls, 0);
	});
	it("未ログインなら、メモリのキャッシュがあっても使わずに失敗する", async () => {
		await confirmOnce();
		await rm(path.join(appDir(), "token.json"));
		await assert.rejects(live.resolveLive(cfg, log), (e: unknown) => {
			assert.equal((e as Error).name, "NotLoggedInError");
			return true;
		});
	});
	for (const status of [401, 403]) {
		it(`${status} なら、メモリのキャッシュがあっても使わずに失敗する`, async () => {
			await confirmOnce();
			respond = apiError(status, status === 401 ? "authError" : "forbidden");
			await assert.rejects(live.resolveLive(cfg, log), isApiError(status));
		});
		it(`${status} なら、12 時間以内のセッションがあっても使わずに失敗する`, async () => {
			await writeSession({ broadcastId: "cached", title: "c", actualStartTime: "2026-11-17T11:00:00Z", lastConfirmedAt: new Date(NOW).toISOString() });
			respond = apiError(status, status === 401 ? "authError" : "forbidden");
			await assert.rejects(live.resolveLive(cfg, log), isApiError(status));
		});
	}
});

describe("それ以外の失敗: メモリのキャッシュへのフォールバック", () => {
	it("ネットワーク断なら、このプロセスで最後に確認できた配信を confirmed=false で返す", async () => {
		await confirmOnce("liveA", "2026-11-17T10:00:00Z");
		respond = networkError;
		const ctx = await live.resolveLive(cfg, log);
		assert.equal(ctx.broadcastId, "liveA");
		assert.equal(ctx.title, "title-liveA");
		assert.equal(ctx.actualStartTime, "2026-11-17T10:00:00Z");
		assert.equal(ctx.confirmed, false);
	});
	it("5xx でもメモリのキャッシュを使う", async () => {
		await confirmOnce("liveA");
		respond = apiError(503, "backendError");
		const ctx = await live.resolveLive(cfg, log);
		assert.equal(ctx.broadcastId, "liveA");
		assert.equal(ctx.confirmed, false);
	});
	it("メモリのキャッシュは時計ずれ込み（確認したときの clockSkewMs を保つ）", async () => {
		await confirmOnce("liveA", "2026-11-17T10:00:00Z", new Date(NOW + 10_000).toUTCString());
		respond = networkError;
		const ctx = await live.resolveLive(cfg, log);
		assert.equal(ctx.clockSkewMs, 10_500);
	});
	it("最後に確認できた配信を使う（前に確認した別の配信ではない）", async () => {
		await confirmOnce("first", "2026-11-17T09:00:00Z");
		await confirmOnce("second", "2026-11-17T10:00:00Z");
		respond = networkError;
		const ctx = await live.resolveLive(cfg, log);
		assert.equal(ctx.broadcastId, "second");
	});
	it("12 時間以内のより新しいセッションがあっても、メモリのキャッシュを優先する", async () => {
		await confirmOnce("liveA", "2026-11-17T10:00:00Z");
		await writeSession({ broadcastId: "newerSession", title: "s", actualStartTime: "2026-11-17T11:00:00Z", lastConfirmedAt: new Date(NOW).toISOString() });
		respond = networkError;
		const ctx = await live.resolveLive(cfg, log);
		assert.equal(ctx.broadcastId, "liveA");
	});
	it("フォールバックしたことをログに出す", async () => {
		await confirmOnce("liveA");
		respond = networkError;
		await live.resolveLive(cfg, log);
		assert.ok(logs.length >= 1);
	});
});

describe("それ以外の失敗: セッションへのフォールバック（メモリのキャッシュが無いとき）", () => {
	it("lastConfirmedAt が 12 時間以内の最新セッションを confirmed=false で返す", async () => {
		await writeSession({ broadcastId: "sess1", title: "セッション", actualStartTime: "2026-11-17T10:00:00Z", lastConfirmedAt: new Date(NOW - HOUR).toISOString() });
		respond = networkError;
		const ctx = await live.resolveLive(cfg, log);
		assert.equal(ctx.broadcastId, "sess1");
		assert.equal(ctx.title, "セッション");
		assert.equal(ctx.actualStartTime, "2026-11-17T10:00:00Z");
		assert.equal(ctx.confirmed, false);
	});
	it("セッションにフォールバックしたときの時計ずれは 0", async () => {
		await writeSession({ broadcastId: "sess1", title: "s", actualStartTime: "2026-11-17T10:00:00Z", lastConfirmedAt: new Date(NOW - HOUR).toISOString() });
		respond = networkError;
		const ctx = await live.resolveLive(cfg, log);
		assert.equal(ctx.clockSkewMs, 0);
	});
	it("5xx でもセッションを使う", async () => {
		await writeSession({ broadcastId: "sess1", title: "s", actualStartTime: "2026-11-17T10:00:00Z", lastConfirmedAt: new Date(NOW - HOUR).toISOString() });
		respond = apiError(500, "backendError");
		const ctx = await live.resolveLive(cfg, log);
		assert.equal(ctx.broadcastId, "sess1");
	});
	it("最新（actualStartTime が一番新しい）セッションを使う", async () => {
		await writeSession({ broadcastId: "older", title: "o", actualStartTime: "2026-11-17T08:00:00Z", lastConfirmedAt: new Date(NOW - HOUR).toISOString() });
		await writeSession({ broadcastId: "newer", title: "n", actualStartTime: "2026-11-17T10:00:00Z", lastConfirmedAt: new Date(NOW - HOUR).toISOString() });
		respond = networkError;
		const ctx = await live.resolveLive(cfg, log);
		assert.equal(ctx.broadcastId, "newer");
	});
	it("lastConfirmedAt がちょうど 12 時間前なら使う（12 時間以内）", async () => {
		await writeSession({ broadcastId: "sess1", title: "s", actualStartTime: "2026-11-17T00:00:00Z", lastConfirmedAt: new Date(NOW - 12 * HOUR).toISOString() });
		respond = networkError;
		const ctx = await live.resolveLive(cfg, log);
		assert.equal(ctx.broadcastId, "sess1");
	});
	it("lastConfirmedAt が 12 時間 + 1ms 前なら使わずに失敗する", async () => {
		await writeSession({ broadcastId: "sess1", title: "s", actualStartTime: "2026-11-17T00:00:00Z", lastConfirmedAt: new Date(NOW - 12 * HOUR - 1).toISOString() });
		respond = networkError;
		await assert.rejects(live.resolveLive(cfg, log));
	});
	it("最新セッションが 12 時間より前なら、古い別のセッションが新しく確認されていても使わない", async () => {
		// 「最新セッション」の lastConfirmedAt で判定する（12 時間以内のセッションを探し回らない）
		await writeSession({ broadcastId: "latest", title: "l", actualStartTime: "2026-11-16T22:00:00Z", lastConfirmedAt: new Date(NOW - 13 * HOUR).toISOString() });
		await writeSession({ broadcastId: "olderButRecent", title: "o", actualStartTime: "2026-11-16T20:00:00Z", lastConfirmedAt: new Date(NOW - HOUR).toISOString() });
		respond = networkError;
		await assert.rejects(live.resolveLive(cfg, log));
	});
});

describe("それ以外の失敗: どちらのキャッシュも無いとき", () => {
	it("メモリのキャッシュもセッションも無ければ失敗する", async () => {
		respond = networkError;
		await assert.rejects(live.resolveLive(cfg, log));
	});
	it("5xx でキャッシュが無ければ、元の YouTubeApiError で失敗する", async () => {
		respond = apiError(503, "backendError");
		await assert.rejects(live.resolveLive(cfg, log), isApiError(503));
	});
});

describe("モジュールのキャッシュはインスタンスごと（テストの前提の確認）", () => {
	it("新しく読み込んだインスタンスにはメモリのキャッシュが無い", async () => {
		await confirmOnce("liveA");
		const fresh = (await import(`../src/live.ts?instance=${++instance}`)) as LiveModule;
		respond = networkError;
		await assert.rejects(fresh.resolveLive(cfg, log));
	});
});

describe("使用量の超過（isQuotaError）", () => {
	const reasons = ["quotaExceeded", "dailyLimitExceeded", "rateLimitExceeded", "userRateLimitExceeded"];
	let api: typeof import("../src/youtube/api.ts");
	beforeEach(async () => {
		api = await import("../src/youtube/api.ts");
	});
	for (const r of reasons) {
		it(`403 ${r} は true`, () => assert.equal((api as any).isQuotaError(new api.YouTubeApiError(403, r, "m")), true));
		it(`429 ${r} は true`, () => assert.equal((api as any).isQuotaError(new api.YouTubeApiError(429, r, "m")), true));
	}
	it("403 forbidden / insufficientPermissions / reason 無しは false", () => {
		for (const r of ["forbidden", "insufficientPermissions", undefined]) {
			assert.equal((api as any).isQuotaError(new api.YouTubeApiError(403, r, "m")), false, String(r));
		}
	});
	it("401 quotaExceeded は false", () => assert.equal((api as any).isQuotaError(new api.YouTubeApiError(401, "quotaExceeded", "m")), false));
	it("500 quotaExceeded は false", () => assert.equal((api as any).isQuotaError(new api.YouTubeApiError(500, "quotaExceeded", "m")), false));
	it("TypeError・null・undefined・ただの Error は false", () => {
		for (const e of [new TypeError("fetch failed"), null, undefined, new Error("x")]) {
			assert.equal((api as any).isQuotaError(e), false);
		}
	});
});

describe("使用量の超過: キャッシュへのフォールバック", () => {
	const sessionAt = (lastConfirmedAt: number) =>
		writeSession({ broadcastId: "sess1", title: "セッション", actualStartTime: "2026-11-17T00:00:00Z", lastConfirmedAt: new Date(lastConfirmedAt).toISOString() });
	for (const reason of ["quotaExceeded", "dailyLimitExceeded", "rateLimitExceeded", "userRateLimitExceeded"]) {
		it(`403 ${reason} でメモリのキャッシュを confirmed=false・fallback=quota・元の clockSkewMs で返す`, async () => {
			await confirmOnce("liveA", "2026-11-17T10:00:00Z", new Date(NOW + 10_000).toUTCString());
			respond = apiError(403, reason);
			const ctx = await live.resolveLive(cfg, log);
			assert.equal(ctx.broadcastId, "liveA");
			assert.equal(ctx.confirmed, false);
			assert.equal(ctx.fallback, "quota");
			assert.equal(ctx.clockSkewMs, 10_500);
		});
	}
	it("メモリのキャッシュが無ければ 12 時間以内のセッションを fallback=quota・clockSkewMs=0 で返す", async () => {
		await sessionAt(NOW - HOUR);
		respond = apiError(403, "quotaExceeded");
		const ctx = await live.resolveLive(cfg, log);
		assert.equal(ctx.broadcastId, "sess1");
		assert.equal(ctx.confirmed, false);
		assert.equal(ctx.fallback, "quota");
		assert.equal(ctx.clockSkewMs, 0);
	});
	it("ちょうど 12 時間前のセッションは使う", async () => {
		await sessionAt(NOW - 12 * HOUR);
		respond = apiError(403, "quotaExceeded");
		const ctx = await live.resolveLive(cfg, log);
		assert.equal(ctx.broadcastId, "sess1");
	});
	it("12 時間 + 1ms 前のセッションは使わず QuotaExceededError", async () => {
		await sessionAt(NOW - 12 * HOUR - 1);
		respond = apiError(403, "quotaExceeded");
		await assert.rejects(live.resolveLive(cfg, log), (e: unknown) => {
			assert.equal((e as Error).name, "QuotaExceededError");
			return true;
		});
	});
	it("キャッシュもセッションも無ければ QuotaExceededError（message・cause）", async () => {
		respond = apiError(403, "quotaExceeded");
		await assert.rejects(live.resolveLive(cfg, log), (e: unknown) => {
			assert.equal((e as Error).name, "QuotaExceededError");
			assert.ok(e instanceof (live as any).QuotaExceededError);
			assert.equal((e as Error).message, (live as any).QUOTA_NO_CACHE_MESSAGE);
			const cause = (e as { cause?: { name?: string; status?: number } }).cause;
			assert.equal(cause?.name, "YouTubeApiError");
			assert.equal(cause?.status, 403);
			return true;
		});
	});
	it("QUOTA_NO_CACHE_MESSAGE は仕様の文言", () => {
		assert.equal(
			(live as any).QUOTA_NO_CACHE_MESSAGE,
			"YouTube API の 1 日の使用量の上限に達したため、配信の開始時刻を確認できず記録できませんでした。上限は日本時間の 17 時（米国の夏時間の間は 16 時）に戻ります",
		);
	});
	it("403 forbidden はキャッシュがあっても YouTubeApiError(403) で失敗する（QuotaExceededError ではない）", async () => {
		await confirmOnce();
		respond = apiError(403, "forbidden");
		await assert.rejects(live.resolveLive(cfg, log), isApiError(403));
	});
	it("ネットワーク断でキャッシュを使ったときは fallback=error", async () => {
		await confirmOnce();
		respond = networkError;
		const ctx = await live.resolveLive(cfg, log);
		assert.equal(ctx.fallback, "error");
	});
	it("5xx でセッションを使ったときも fallback=error", async () => {
		await sessionAt(NOW - HOUR);
		respond = apiError(503, "backendError");
		const ctx = await live.resolveLive(cfg, log);
		assert.equal(ctx.fallback, "error");
	});
	it("ネットワーク断でキャッシュが無ければ元のエラー（QuotaExceededError ではない）", async () => {
		respond = networkError;
		await assert.rejects(live.resolveLive(cfg, log), (e: unknown) => {
			assert.notEqual((e as Error).name, "QuotaExceededError");
			return true;
		});
	});
	it("API で確認できたとき fallback は undefined", async () => {
		const ctx = await confirmOnce();
		assert.equal(ctx.fallback, undefined);
	});
	it("使用量の超過の後に API が通れば confirmed=true に戻る", async () => {
		await confirmOnce();
		respond = apiError(403, "quotaExceeded");
		assert.equal((await live.resolveLive(cfg, log)).confirmed, false);
		respond = activeOk("liveA");
		const ctx = await live.resolveLive(cfg, log);
		assert.equal(ctx.confirmed, true);
		assert.equal(ctx.fallback, undefined);
	});
	it("使用量の超過で使ったキャッシュの fallback はメモリに残らない", async () => {
		await confirmOnce();
		respond = apiError(403, "quotaExceeded");
		await live.resolveLive(cfg, log);
		respond = networkError;
		const ctx = await live.resolveLive(cfg, log);
		assert.equal(ctx.broadcastId, "liveA");
		assert.equal(ctx.fallback, "error");
	});
	it("切り替えたとき log が呼ばれ、文言に quota を含む", async () => {
		await confirmOnce();
		respond = apiError(403, "quotaExceeded");
		await live.resolveLive(cfg, log);
		assert.ok(logs.length >= 1);
		assert.ok(logs.some((m) => m.includes("quota")));
	});
});

describe("fallbackNote", () => {
	const note = (c: unknown) => (live as any).fallbackNote(c) as string;
	it("confirmed=true は空文字（fallback が付いていても）", () => {
		assert.equal(note({ confirmed: true, title: "T" }), "");
		assert.equal(note({ confirmed: true, fallback: "quota", title: "T" }), "");
	});
	it("quota は配信を確認できず記録した旨とタイトル", () => {
		assert.equal(note({ confirmed: false, fallback: "quota", title: "T" }), "・YouTube の使用量の上限のため配信を確認できず、「T」に記録");
	});
	it("error・fallback 無しは ・キャッシュ使用", () => {
		assert.equal(note({ confirmed: false, fallback: "error", title: "T" }), "・キャッシュ使用");
		assert.equal(note({ confirmed: false, title: "T" }), "・キャッシュ使用");
	});
});

describe("markKeyImage", () => {
	const img = (c: unknown) => (live as any).markKeyImage(c);
	it("confirmed=true は undefined（manifest の画像）", () => assert.equal(img({ confirmed: true }), undefined));
	it("confirmed=false は警告の画像（fallback によらない）", () => {
		for (const f of ["quota", "error", undefined]) {
			assert.equal(img({ confirmed: false, fallback: f }), "imgs/actions/mark/key-warn@2x.png", String(f));
		}
	});
});
