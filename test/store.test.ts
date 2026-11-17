// 仕様: docs/spec/storage.md
// Linux では XDG_DATA_HOME でデータフォルダを一時ディレクトリに差し替える。
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";

import {
	dataDir,
	deleteToken,
	latestSession,
	loadSession,
	loadToken,
	saveSession,
	saveToken,
	sessionsDir as storeSessionsDir,
	updateSession,
	type Session,
} from "../src/store.ts";

let tmp: string;
let savedXdg: string | undefined;

beforeEach(async () => {
	savedXdg = process.env.XDG_DATA_HOME;
	tmp = await mkdtemp(path.join(os.tmpdir(), "ytlc-store-"));
	process.env.XDG_DATA_HOME = tmp;
});

afterEach(async () => {
	if (savedXdg === undefined) delete process.env.XDG_DATA_HOME;
	else process.env.XDG_DATA_HOME = savedXdg;
	await rm(tmp, { recursive: true, force: true });
});

const appDir = () => path.join(tmp, "yt-live-chapters");
const sessionsDir = () => path.join(appDir(), "sessions");

function session(over: Partial<Session> = {}): Session {
	return {
		broadcastId: "abcdefghijk",
		title: "配信タイトル",
		actualStartTime: "2026-11-17T10:00:00Z",
		marks: [],
		publishedBlock: null,
		lastConfirmedAt: "2026-11-17T11:23:45.000Z",
		...over,
	};
}

const exists = (p: string) =>
	stat(p).then(
		() => true,
		() => false,
	);

describe("dataDir（Linux）", { skip: process.platform !== "linux" }, () => {
	it("XDG_DATA_HOME が設定されていれば $XDG_DATA_HOME/yt-live-chapters", () => {
		assert.equal(dataDir(), path.join(tmp, "yt-live-chapters"));
	});
	it("XDG_DATA_HOME が無ければ ~/.local/share/yt-live-chapters", () => {
		delete process.env.XDG_DATA_HOME;
		assert.equal(dataDir(), path.join(os.homedir(), ".local", "share", "yt-live-chapters"));
	});
});

describe("token.json", () => {
	const token = { access_token: "at", refresh_token: "rt", expires_at: 1795000000000, scope: "s" };

	it("保存したトークンはデータフォルダの token.json に JSON で書かれる", async () => {
		await saveToken(token);
		const raw = JSON.parse(await readFile(path.join(appDir(), "token.json"), "utf8"));
		assert.deepEqual(raw, token);
	});
	it("保存したトークンを読み戻せる", async () => {
		await saveToken(token);
		assert.deepEqual(await loadToken(), token);
	});
	it("token.json が無ければ null", async () => {
		assert.equal(await loadToken(), null);
	});
	it("削除すると token.json が消え、読み込みは null になる", async () => {
		await saveToken(token);
		await deleteToken();
		assert.equal(await exists(path.join(appDir(), "token.json")), false);
		assert.equal(await loadToken(), null);
	});
	it("書き込み後に一時ファイルが残らない", async () => {
		await saveToken(token);
		assert.deepEqual(await readdir(appDir()), ["token.json"]);
	});
});

describe("token.json の client_id（発行元のクライアント）", () => {
	const withClient = { access_token: "at", refresh_token: "rt", expires_at: 1795000000000, scope: "s", client_id: "cid.apps.googleusercontent.com" };
	const legacy = { access_token: "at", refresh_token: "rt", expires_at: 1795000000000, scope: "s" };
	const writeRaw = async (t: unknown) => {
		await mkdir(appDir(), { recursive: true });
		await writeFile(path.join(appDir(), "token.json"), JSON.stringify(t), "utf8");
	};

	it("client_id 付きのトークンを保存すると、token.json に client_id が書かれる", async () => {
		await saveToken(withClient);
		const raw = JSON.parse(await readFile(path.join(appDir(), "token.json"), "utf8"));
		assert.equal(raw.client_id, withClient.client_id);
	});
	it("client_id 付きのトークンを読み戻せる", async () => {
		await saveToken(withClient);
		assert.deepEqual(await loadToken(), withClient);
	});
	it("client_id の無い古い token.json も読める（client_id は足さない）", async () => {
		await writeRaw(legacy);
		const t = await loadToken();
		assert.deepEqual(t, legacy);
		assert.equal("client_id" in (t as object), false);
	});
	it("client_id の無いトークンも保存できる", async () => {
		await saveToken(legacy);
		assert.deepEqual(await loadToken(), legacy);
	});
	it("読み込みは client_id を検証しない（文字列でなくてもそのまま返す）", async () => {
		await writeRaw({ ...legacy, client_id: 123 });
		assert.deepEqual(await loadToken(), { ...legacy, client_id: 123 });
	});
});

describe("sessions/<broadcastId>.json", () => {
	it("保存したセッションは sessions/<broadcastId>.json に JSON で書かれる", async () => {
		const s = session({ marks: [{ t: 125, label: "" }] });
		await saveSession(s);
		const raw = JSON.parse(await readFile(path.join(sessionsDir(), "abcdefghijk.json"), "utf8"));
		assert.deepEqual(raw, s);
	});
	it("保存したセッションを読み戻せる", async () => {
		const s = session({ marks: [{ t: 125, label: "OP" }], publishedBlock: "00:00 OP" });
		await saveSession(s);
		assert.deepEqual(await loadSession("abcdefghijk"), s);
	});
	it("セッションが無ければ null", async () => {
		assert.equal(await loadSession("abcdefghijk"), null);
	});
	it("書き込み後に一時ファイルが残らない", async () => {
		await saveSession(session());
		assert.deepEqual(await readdir(sessionsDir()), ["abcdefghijk.json"]);
	});
	it("英数字・_・- だけの broadcastId は使える", async () => {
		const s = session({ broadcastId: "aZ09_-x" });
		await saveSession(s);
		assert.deepEqual(await loadSession("aZ09_-x"), s);
	});
	for (const bad of ["../evil", "a/b", "a.b", "", "a b", "配信"]) {
		it(`broadcastId ${JSON.stringify(bad)} は保存を拒否する`, async () => {
			await assert.rejects(saveSession(session({ broadcastId: bad })));
		});
		it(`broadcastId ${JSON.stringify(bad)} は読み込みを拒否する`, async () => {
			await assert.rejects(loadSession(bad));
		});
	}
	it("不正な broadcastId ではデータフォルダの外にファイルを作らない", async () => {
		await saveSession(session({ broadcastId: "../../escaped" })).catch(() => undefined);
		assert.equal(await exists(path.join(tmp, "escaped.json")), false);
	});
});

describe("updateSession", () => {
	it("セッションが無ければ init で作り、mutate を適用して保存する", async () => {
		const r = await updateSession(
			"abcdefghijk",
			() => session(),
			(s) => s.marks.push({ t: 10, label: "" }),
		);
		assert.deepEqual(r.marks, [{ t: 10, label: "" }]);
		assert.deepEqual((await loadSession("abcdefghijk"))?.marks, [{ t: 10, label: "" }]);
	});
	it("既存のセッションがあれば init を使わずに更新する", async () => {
		await saveSession(session({ title: "既存", marks: [{ t: 1, label: "a" }] }));
		const r = await updateSession(
			"abcdefghijk",
			() => session({ title: "新規" }),
			(s) => s.marks.push({ t: 2, label: "" }),
		);
		assert.equal(r.title, "既存");
		assert.deepEqual(r.marks, [
			{ t: 1, label: "a" },
			{ t: 2, label: "" },
		]);
	});
	it("同時に呼んでも直列化され、更新が失われない", async () => {
		const n = 30;
		await Promise.all(
			Array.from({ length: n }, (_, i) =>
				updateSession(
					"abcdefghijk",
					() => session(),
					(s) => s.marks.push({ t: i, label: "" }),
				),
			),
		);
		const s = await loadSession("abcdefghijk");
		assert.equal(s?.marks.length, n);
	});
});

describe("latestSession", () => {
	it("sessions フォルダが無ければ null", async () => {
		assert.equal(await latestSession(), null);
	});
	it("セッションが 1 つも無ければ null", async () => {
		await mkdir(sessionsDir(), { recursive: true });
		assert.equal(await latestSession(), null);
	});
	it("actualStartTime が一番新しいセッションを返す（ファイル名や保存順ではない）", async () => {
		await saveSession(session({ broadcastId: "zzz", actualStartTime: "2026-11-17T10:00:00Z" }));
		await saveSession(session({ broadcastId: "aaa", actualStartTime: "2026-11-18T09:00:00Z" }));
		await saveSession(session({ broadcastId: "mmm", actualStartTime: "2026-11-16T23:00:00Z" }));
		assert.equal((await latestSession())?.broadcastId, "aaa");
	});
	it("タイムゾーン表記が違っても時刻として比較する", async () => {
		await saveSession(session({ broadcastId: "utc", actualStartTime: "2026-11-17T10:00:00Z" }));
		// 2026-11-17T10:30:00Z と同じ瞬間
		await saveSession(session({ broadcastId: "jst", actualStartTime: "2026-11-17T19:30:00+09:00" }));
		assert.equal((await latestSession())?.broadcastId, "jst");
	});
});

describe("sessionsDir（export）", () => {
	it("データフォルダの sessions を返す", () => {
		assert.equal(storeSessionsDir(), sessionsDir());
	});
});

describe("durationSec", () => {
	it("durationSec を保存して読み戻せる", async () => {
		await saveSession(session({ durationSec: 205 }));
		assert.equal((await loadSession("abcdefghijk"))?.durationSec, 205);
	});
	it("durationSec が null のセッションも読み戻せる", async () => {
		await saveSession(session({ durationSec: null }));
		assert.equal((await loadSession("abcdefghijk"))?.durationSec, null);
	});
	it("durationSec の無い古いセッションも読める", async () => {
		await mkdir(sessionsDir(), { recursive: true });
		const old = session();
		await writeFile(path.join(sessionsDir(), "abcdefghijk.json"), JSON.stringify(old));
		assert.deepEqual(await loadSession("abcdefghijk"), old);
	});
	it("updateSession で durationSec を変えない mutate は今の値を保つ", async () => {
		await saveSession(session({ durationSec: 205 }));
		const r = await updateSession(
			"abcdefghijk",
			() => session(),
			(s) => s.marks.push({ t: 1, label: "" }),
		);
		assert.equal(r.durationSec, 205);
	});
});
