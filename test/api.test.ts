// 仕様: docs/spec/youtube-api.md
// YouTube Data API は globalThis.fetch の差し替えで模擬する。実際の Google には接続しない。
// アクセストークンは XDG_DATA_HOME の一時ディレクトリに置いた token.json（期限内）から取らせる。
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";

import { getActiveBroadcast, getVideo, parseIsoDuration, updateVideoSnippet, YouTubeApiError } from "../src/youtube/api.ts";

const realFetch = globalThis.fetch;
const cfg = { clientId: "cid.apps.googleusercontent.com", clientSecret: "csecret", rewindSec: 5, delaySec: 0 };
const ACCESS_TOKEN = "AT-api";

type Call = { url: URL; method: string; headers: Headers; body: unknown };
let calls: Call[];
let respond: (c: Call) => Response | Promise<Response>;

let tmp: string;
let savedXdg: string | undefined;

beforeEach(async () => {
	savedXdg = process.env.XDG_DATA_HOME;
	tmp = await mkdtemp(path.join(os.tmpdir(), "ytlc-api-"));
	process.env.XDG_DATA_HOME = tmp;
	// 期限内のトークン。client_id は docs/spec/storage.md の token.json（発行元のクライアント）に合わせて付ける。
	const tokenPath = path.join(tmp, "yt-live-chapters", "token.json");
	await mkdir(path.dirname(tokenPath), { recursive: true });
	await writeFile(
		tokenPath,
		JSON.stringify({ access_token: ACCESS_TOKEN, refresh_token: "RT", expires_at: Date.now() + 3600_000, client_id: cfg.clientId }),
		"utf8",
	);
	calls = [];
	respond = () => json(500, { error: { message: "unexpected" } });
	globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
		const url = new URL(String(input instanceof Request ? input.url : input));
		const raw = init?.body;
		const c: Call = {
			url,
			method: init?.method ?? "GET",
			headers: new Headers(init?.headers),
			body: raw === undefined || raw === null ? undefined : JSON.parse(String(raw)),
		};
		calls.push(c);
		return respond(c);
	}) as typeof fetch;
});

afterEach(async () => {
	globalThis.fetch = realFetch;
	if (savedXdg === undefined) delete process.env.XDG_DATA_HOME;
	else process.env.XDG_DATA_HOME = savedXdg;
	await rm(tmp, { recursive: true, force: true });
});

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
	return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });
}

function broadcast(id: string, actualStartTime?: string) {
	return {
		id,
		snippet: { title: `title-${id}`, ...(actualStartTime ? { actualStartTime } : {}) },
		status: { lifeCycleStatus: "live" },
	};
}

describe("parseIsoDuration", () => {
	it("PT1H2M3S は 3723 秒", () => {
		assert.equal(parseIsoDuration("PT1H2M3S"), 3723);
	});
	it("時・分・秒の一部だけでも解釈する", () => {
		assert.equal(parseIsoDuration("PT45S"), 45);
		assert.equal(parseIsoDuration("PT10M"), 600);
		assert.equal(parseIsoDuration("PT2H"), 7200);
		assert.equal(parseIsoDuration("PT1H5S"), 3605);
	});
	it("日の指定（P1DT2H3M4S）も秒にする", () => {
		assert.equal(parseIsoDuration("P1DT2H3M4S"), 86400 + 7200 + 180 + 4);
	});
	it("undefined なら undefined", () => {
		assert.equal(parseIsoDuration(undefined), undefined);
	});
	it("空文字列なら undefined", () => {
		assert.equal(parseIsoDuration(""), undefined);
	});
	it("解釈できない文字列なら undefined", () => {
		assert.equal(parseIsoDuration("1:02:03"), undefined);
		assert.equal(parseIsoDuration("PT1X"), undefined);
		assert.equal(parseIsoDuration("abc"), undefined);
	});
});

describe("リクエストの共通部分", () => {
	it("token.json の access token を Bearer で付ける", async () => {
		respond = () => json(200, { items: [] });
		await getActiveBroadcast(cfg);
		assert.equal(calls.length, 1);
		assert.equal(calls[0].headers.get("authorization"), `Bearer ${ACCESS_TOKEN}`);
	});
	it("YouTube Data API v3 のエンドポイントに送る", async () => {
		respond = () => json(200, { items: [] });
		await getActiveBroadcast(cfg);
		assert.equal(calls[0].url.origin + calls[0].url.pathname, "https://www.googleapis.com/youtube/v3/liveBroadcasts");
	});
});

describe("getActiveBroadcast（liveBroadcasts.list）", () => {
	it("GET liveBroadcasts?part=snippet,status&broadcastStatus=active&broadcastType=all&maxResults=50", async () => {
		respond = () => json(200, { items: [] });
		await getActiveBroadcast(cfg);
		const c = calls[0];
		assert.equal(c.method, "GET");
		assert.equal(c.url.pathname, "/youtube/v3/liveBroadcasts");
		const q = c.url.searchParams;
		assert.equal(q.get("part"), "snippet,status");
		assert.equal(q.get("broadcastStatus"), "active");
		assert.equal(q.get("broadcastType"), "all");
		assert.equal(q.get("maxResults"), "50");
	});
	it("broadcastStatus と併用できない mine は付けない", async () => {
		respond = () => json(200, { items: [] });
		await getActiveBroadcast(cfg);
		assert.equal(calls[0].url.searchParams.has("mine"), false);
	});
	it("配信中の配信が 1 つならそれを返す", async () => {
		respond = () => json(200, { items: [broadcast("aaa", "2026-11-17T10:00:00Z")] });
		const r = await getActiveBroadcast(cfg);
		assert.equal(r.data?.id, "aaa");
		assert.equal(r.data?.snippet.actualStartTime, "2026-11-17T10:00:00Z");
	});
	it("複数あれば actualStartTime が一番新しいものを返す（並び順に依らない）", async () => {
		respond = () =>
			json(200, {
				items: [
					broadcast("old", "2026-11-17T08:00:00Z"),
					broadcast("newest", "2026-11-17T10:00:00Z"),
					broadcast("mid", "2026-11-17T09:00:00Z"),
				],
			});
		const r = await getActiveBroadcast(cfg);
		assert.equal(r.data?.id, "newest");
	});
	it("actualStartTime はタイムゾーン表記が違っても時刻として比べる", async () => {
		respond = () =>
			json(200, {
				items: [
					// 2026-11-17T10:30:00Z
					broadcast("later", "2026-11-17T19:30:00+09:00"),
					broadcast("earlier", "2026-11-17T11:00:00+01:00"),
				],
			});
		const r = await getActiveBroadcast(cfg);
		assert.equal(r.data?.id, "later");
	});
	it("actualStartTime の無いものは、他より新しく見えても無視する", async () => {
		respond = () => json(200, { items: [broadcast("nostart"), broadcast("started", "2026-11-17T10:00:00Z")] });
		const r = await getActiveBroadcast(cfg);
		assert.equal(r.data?.id, "started");
	});
	it("actualStartTime の無いものしか無ければ null", async () => {
		respond = () => json(200, { items: [broadcast("nostart1"), broadcast("nostart2")] });
		const r = await getActiveBroadcast(cfg);
		assert.equal(r.data, null);
	});
	it("items が空なら null", async () => {
		respond = () => json(200, { items: [] });
		const r = await getActiveBroadcast(cfg);
		assert.equal(r.data, null);
	});
	it("items が無いレスポンスでも null", async () => {
		respond = () => json(200, {});
		const r = await getActiveBroadcast(cfg);
		assert.equal(r.data, null);
	});
	it("レスポンスの Date ヘッダーと送受信時刻を返す（時計ずれの推定用）", async () => {
		const date = "Tue, 17 Nov 2026 10:00:00 GMT";
		respond = () => json(200, { items: [] }, { Date: date });
		const before = Date.now();
		const r = await getActiveBroadcast(cfg);
		const after = Date.now();
		assert.equal(r.dateHeader, date);
		assert.ok(before <= r.sentAt && r.sentAt <= r.receivedAt && r.receivedAt <= after, `sentAt ${r.sentAt} receivedAt ${r.receivedAt}`);
	});
	it("Date ヘッダーが無ければ dateHeader は null", async () => {
		respond = () => new Response(JSON.stringify({ items: [] }), { status: 200 });
		const r = await getActiveBroadcast(cfg);
		assert.equal(r.dateHeader, null);
	});
});

describe("getVideo（videos.list）", () => {
	it("GET videos?part=snippet,contentDetails&id=<id>", async () => {
		respond = () => json(200, { items: [] });
		await getVideo(cfg, "vid123");
		const c = calls[0];
		assert.equal(c.method, "GET");
		assert.equal(c.url.pathname, "/youtube/v3/videos");
		assert.equal(c.url.searchParams.get("part"), "snippet,contentDetails");
		assert.equal(c.url.searchParams.get("id"), "vid123");
	});
	it("動画があれば snippet と contentDetails を返す", async () => {
		const v = {
			id: "vid123",
			snippet: { title: "t", description: "d", categoryId: "20", liveBroadcastContent: "none" },
			contentDetails: { duration: "PT1H" },
		};
		respond = () => json(200, { items: [v] });
		assert.deepEqual(await getVideo(cfg, "vid123"), v);
	});
	it("動画が無ければ null", async () => {
		respond = () => json(200, { items: [] });
		assert.equal(await getVideo(cfg, "vid123"), null);
	});
});

describe("updateVideoSnippet（videos.update）", () => {
	const current = {
		title: "配信タイトル",
		description: "古い概要欄",
		categoryId: "20",
		tags: ["game", "live"],
		defaultLanguage: "ja",
		defaultAudioLanguage: "ja-JP",
		// 以下は読み取り専用・送ってはいけない項目
		liveBroadcastContent: "none" as const,
		thumbnails: { default: { url: "https://i.ytimg.com/vi/x/default.jpg", width: 120, height: 90 } },
		channelId: "UCxxxx",
		channelTitle: "チャンネル",
		publishedAt: "2026-11-17T10:00:00Z",
		localized: { title: "配信タイトル", description: "古い概要欄" },
	};

	it("PUT videos?part=snippet で送る", async () => {
		respond = () => json(200, {});
		await updateVideoSnippet(cfg, "vid123", current, "新しい概要欄");
		const c = calls[0];
		assert.equal(c.method, "PUT");
		assert.equal(c.url.pathname, "/youtube/v3/videos");
		assert.equal(c.url.searchParams.get("part"), "snippet");
	});
	it("本文は JSON で、Content-Type は application/json", async () => {
		respond = () => json(200, {});
		await updateVideoSnippet(cfg, "vid123", current, "新しい概要欄");
		assert.match(calls[0].headers.get("content-type") ?? "", /^application\/json/);
	});
	it("本文の id は動画の ID", async () => {
		respond = () => json(200, {});
		await updateVideoSnippet(cfg, "vid123", current, "新しい概要欄");
		assert.equal((calls[0].body as { id: string }).id, "vid123");
	});
	it("description は新しい値に置き換える", async () => {
		respond = () => json(200, {});
		await updateVideoSnippet(cfg, "vid123", current, "新しい概要欄");
		assert.equal((calls[0].body as { snippet: { description: string } }).snippet.description, "新しい概要欄");
	});
	it("title / categoryId / tags / defaultLanguage / defaultAudioLanguage を送り返す", async () => {
		respond = () => json(200, {});
		await updateVideoSnippet(cfg, "vid123", current, "新しい概要欄");
		const s = (calls[0].body as { snippet: Record<string, unknown> }).snippet;
		assert.equal(s.title, current.title);
		assert.equal(s.categoryId, current.categoryId);
		assert.deepEqual(s.tags, current.tags);
		assert.equal(s.defaultLanguage, current.defaultLanguage);
		assert.equal(s.defaultAudioLanguage, current.defaultAudioLanguage);
	});
	it("読み取り専用の項目（thumbnails, channelId, liveBroadcastContent など）は送らない", async () => {
		respond = () => json(200, {});
		await updateVideoSnippet(cfg, "vid123", current, "新しい概要欄");
		const s = (calls[0].body as { snippet: Record<string, unknown> }).snippet;
		for (const k of ["thumbnails", "channelId", "channelTitle", "liveBroadcastContent", "publishedAt", "localized"]) {
			assert.equal(k in s, false, `${k} を送っている`);
		}
	});
	it("snippet の項目は title / description / categoryId / tags / defaultLanguage / defaultAudioLanguage だけ", async () => {
		respond = () => json(200, {});
		await updateVideoSnippet(cfg, "vid123", current, "新しい概要欄");
		const s = (calls[0].body as { snippet: Record<string, unknown> }).snippet;
		assert.deepEqual(Object.keys(s).sort(), ["categoryId", "defaultAudioLanguage", "defaultLanguage", "description", "tags", "title"]);
	});
	it("tags や言語が元から無い動画では、それらを足さずに送る", async () => {
		respond = () => json(200, {});
		await updateVideoSnippet(cfg, "vid123", { title: "t", description: "d", categoryId: "22" }, "新");
		const s = (calls[0].body as { snippet: Record<string, unknown> }).snippet;
		assert.deepEqual(s, { title: "t", description: "新", categoryId: "22" });
	});
});

describe("エラーの変換（YouTubeApiError）", () => {
	const apiError = (status: number, reason: string, message = "msg") =>
		json(status, { error: { code: status, message, errors: [{ reason, message, domain: "youtube" }] } });

	it("HTTP エラーは YouTubeApiError になり、status を持つ", async () => {
		respond = () => apiError(404, "videoNotFound");
		await assert.rejects(getVideo(cfg, "vid123"), (e: unknown) => {
			assert.ok(e instanceof YouTubeApiError);
			assert.equal(e.status, 404);
			return true;
		});
	});
	it("reason は error.errors[0].reason", async () => {
		respond = () =>
			json(403, {
				error: { code: 403, message: "m", errors: [{ reason: "quotaExceeded" }, { reason: "second" }] },
			});
		await assert.rejects(getActiveBroadcast(cfg), (e: unknown) => {
			assert.ok(e instanceof YouTubeApiError);
			assert.equal(e.status, 403);
			assert.equal(e.reason, "quotaExceeded");
			return true;
		});
	});
	it("401 も YouTubeApiError（status 401）", async () => {
		respond = () => apiError(401, "authError");
		await assert.rejects(getActiveBroadcast(cfg), (e: unknown) => {
			assert.ok(e instanceof YouTubeApiError);
			assert.equal(e.status, 401);
			assert.equal(e.reason, "authError");
			return true;
		});
	});
	it("5xx も YouTubeApiError（status をそのまま持つ）", async () => {
		respond = () => apiError(503, "backendError");
		await assert.rejects(getActiveBroadcast(cfg), (e: unknown) => {
			assert.ok(e instanceof YouTubeApiError);
			assert.equal(e.status, 503);
			assert.equal(e.reason, "backendError");
			return true;
		});
	});
	it("videos.update のエラーも YouTubeApiError", async () => {
		respond = () => apiError(400, "invalidDescription");
		await assert.rejects(updateVideoSnippet(cfg, "vid123", { title: "t", description: "d", categoryId: "22" }, "新"), (e: unknown) => {
			assert.ok(e instanceof YouTubeApiError);
			assert.equal(e.status, 400);
			assert.equal(e.reason, "invalidDescription");
			return true;
		});
	});
	it("errors が無いエラー応答では reason は undefined", async () => {
		respond = () => json(500, { error: { code: 500, message: "m" } });
		await assert.rejects(getActiveBroadcast(cfg), (e: unknown) => {
			assert.ok(e instanceof YouTubeApiError);
			assert.equal(e.status, 500);
			assert.equal(e.reason, undefined);
			return true;
		});
	});
	it("本文が JSON でないエラー応答でも YouTubeApiError（reason は undefined）", async () => {
		respond = () => new Response("<html>Bad Gateway</html>", { status: 502, headers: { "Content-Type": "text/html" } });
		await assert.rejects(getActiveBroadcast(cfg), (e: unknown) => {
			assert.ok(e instanceof YouTubeApiError);
			assert.equal(e.status, 502);
			assert.equal(e.reason, undefined);
			return true;
		});
	});
	it("成功（2xx）なら YouTubeApiError にしない", async () => {
		respond = () => json(200, { items: [] });
		await assert.doesNotReject(getActiveBroadcast(cfg));
	});
});
