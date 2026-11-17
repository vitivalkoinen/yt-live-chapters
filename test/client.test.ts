// 仕様: docs/spec/oauth.md（使うクライアントの決定、トークンと発行元のクライアント）
// src/client.ts は SDK・fs・fetch を持たない純粋なモジュール。
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { resolveClient, tokenMatchesClient } from "../src/client.ts";

const USER = { clientId: "user-id.apps.googleusercontent.com", clientSecret: "user-secret" };
const EMB = { clientId: "emb-id.apps.googleusercontent.com", clientSecret: "emb-secret" };
const EMPTY = { clientId: "", clientSecret: "" };

describe("resolveClient: 詳細設定（user）が両方そろっているとき", () => {
	it("埋め込みがあっても user を使う（source: user）", () => {
		assert.deepEqual(resolveClient(USER, EMB), { ok: true, client: { ...USER, source: "user" } });
	});
	it("埋め込みが無くても user を使う", () => {
		assert.deepEqual(resolveClient(USER, EMPTY), { ok: true, client: { ...USER, source: "user" } });
	});
	it("埋め込みが片方だけでも user を使う", () => {
		assert.deepEqual(resolveClient(USER, { clientId: EMB.clientId, clientSecret: "" }), {
			ok: true,
			client: { ...USER, source: "user" },
		});
	});
});

describe("resolveClient: 詳細設定が片方だけのとき（partial）", () => {
	it("ID だけなら partial（埋め込みにフォールバックしない）", () => {
		assert.deepEqual(resolveClient({ clientId: USER.clientId, clientSecret: "" }, EMB), { ok: false, error: "partial" });
	});
	it("secret だけなら partial（埋め込みにフォールバックしない）", () => {
		assert.deepEqual(resolveClient({ clientId: "", clientSecret: USER.clientSecret }, EMB), { ok: false, error: "partial" });
	});
	it("ID だけで埋め込みが無くても partial（none ではない）", () => {
		assert.deepEqual(resolveClient({ clientId: USER.clientId, clientSecret: "" }, EMPTY), { ok: false, error: "partial" });
	});
	it("secret だけで埋め込みが無くても partial（none ではない）", () => {
		assert.deepEqual(resolveClient({ clientId: "", clientSecret: USER.clientSecret }, EMPTY), { ok: false, error: "partial" });
	});
});

describe("resolveClient: 詳細設定が両方空のとき", () => {
	it("埋め込みが両方そろっていれば embedded を使う（source: embedded）", () => {
		assert.deepEqual(resolveClient(EMPTY, EMB), { ok: true, client: { ...EMB, source: "embedded" } });
	});
	it("埋め込みも両方空なら none", () => {
		assert.deepEqual(resolveClient(EMPTY, EMPTY), { ok: false, error: "none" });
	});
	it("埋め込みが ID だけなら none", () => {
		assert.deepEqual(resolveClient(EMPTY, { clientId: EMB.clientId, clientSecret: "" }), { ok: false, error: "none" });
	});
	it("埋め込みが secret だけなら none", () => {
		assert.deepEqual(resolveClient(EMPTY, { clientId: "", clientSecret: EMB.clientSecret }), { ok: false, error: "none" });
	});
});

describe("resolveClient: 空白の扱い", () => {
	it("user が空白だけなら空とみなし、埋め込みを使う", () => {
		assert.deepEqual(resolveClient({ clientId: "  ", clientSecret: "\t\n " }, EMB), { ok: true, client: { ...EMB, source: "embedded" } });
	});
	it("user の ID が空白だけで secret があれば partial", () => {
		assert.deepEqual(resolveClient({ clientId: "   ", clientSecret: USER.clientSecret }, EMB), { ok: false, error: "partial" });
	});
	it("user の secret が空白だけで ID があれば partial", () => {
		assert.deepEqual(resolveClient({ clientId: USER.clientId, clientSecret: " " }, EMB), { ok: false, error: "partial" });
	});
	it("埋め込みが空白だけなら空とみなし、none", () => {
		assert.deepEqual(resolveClient(EMPTY, { clientId: " ", clientSecret: "  " }), { ok: false, error: "none" });
	});
	it("埋め込みの片方が空白だけなら none", () => {
		assert.deepEqual(resolveClient(EMPTY, { clientId: EMB.clientId, clientSecret: "  " }), { ok: false, error: "none" });
	});
	it("user を使うとき、返す ID と secret は前後の空白を除いたもの", () => {
		const r = resolveClient({ clientId: `  ${USER.clientId}\n`, clientSecret: `\t${USER.clientSecret} ` }, EMB);
		assert.deepEqual(r, { ok: true, client: { ...USER, source: "user" } });
	});
	it("embedded を使うとき、返す ID と secret は前後の空白を除いたもの", () => {
		const r = resolveClient(EMPTY, { clientId: ` ${EMB.clientId} `, clientSecret: `\n${EMB.clientSecret}\t` });
		assert.deepEqual(r, { ok: true, client: { ...EMB, source: "embedded" } });
	});
	it("値の内側の空白は除かない", () => {
		const r = resolveClient({ clientId: " a b ", clientSecret: " c d " }, EMB);
		assert.deepEqual(r, { ok: true, client: { clientId: "a b", clientSecret: "c d", source: "user" } });
	});
});

describe("tokenMatchesClient", () => {
	const ID = "cid.apps.googleusercontent.com";

	it("client_id が完全一致なら true", () => {
		assert.equal(tokenMatchesClient({ client_id: ID }, ID), true);
	});
	it("client_id が違えば false", () => {
		assert.equal(tokenMatchesClient({ client_id: "other.apps.googleusercontent.com" }, ID), false);
	});
	it("client_id が無ければ false（古い token.json）", () => {
		assert.equal(tokenMatchesClient({}, ID), false);
	});
	it("client_id が undefined なら false", () => {
		assert.equal(tokenMatchesClient({ client_id: undefined }, ID), false);
	});
	it("client_id が空文字列なら false", () => {
		assert.equal(tokenMatchesClient({ client_id: "" }, ID), false);
	});
	it("client_id も clientId も空文字列でも false", () => {
		assert.equal(tokenMatchesClient({ client_id: "" }, ""), false);
	});
	for (const v of [null, 123, true, {}, [ID]]) {
		it(`client_id が文字列でない（${JSON.stringify(v)}）なら false`, () => {
			assert.equal(tokenMatchesClient({ client_id: v }, ID), false);
		});
	}
	it("大文字小文字が違えば false（同一視しない）", () => {
		assert.equal(tokenMatchesClient({ client_id: ID.toUpperCase() }, ID), false);
	});
	it("前後の空白が違えば false（trim しない）", () => {
		assert.equal(tokenMatchesClient({ client_id: ` ${ID} ` }, ID), false);
	});
	it("前方一致だけでは false", () => {
		assert.equal(tokenMatchesClient({ client_id: `${ID}x` }, ID), false);
	});
	it("token の他の項目は判定に使わない", () => {
		assert.equal(tokenMatchesClient({ client_id: ID, access_token: "a", refresh_token: "r", expires_at: 0 } as { client_id: unknown }, ID), true);
	});
});
