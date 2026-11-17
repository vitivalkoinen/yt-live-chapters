// 仕様: docs/spec/storage.md（古いセッションの削除）
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { sessionFilesToPrune } from "../src/session-prune.ts";

const T0 = Date.parse("2026-01-01T00:00:00Z");
const iso = (i: number) => new Date(T0 + i * 3600_000).toISOString();
const f = (name: string, t: string | number | unknown) => ({ name: name + ".json", actualStartTime: typeof t === "number" ? iso(t) : t });
/** i = 0..n-1。i が大きいほど新しい */
const many = (n: number) => Array.from({ length: n }, (_, i) => f(`s${String(i).padStart(2, "0")}`, i));
const nm = (i: number) => `s${String(i).padStart(2, "0")}.json`;

describe("sessionFilesToPrune: 件数", () => {
	it("20 件以下なら空", () => assert.deepEqual(sessionFilesToPrune(many(5), 20), []));
	it("ちょうど 20 件なら空", () => assert.deepEqual(sessionFilesToPrune(many(20), 20), []));
	it("21 件なら一番古い 1 件", () => assert.deepEqual(sessionFilesToPrune(many(21), 20), [nm(0)]));
	it("25 件なら古い 5 件を古い順に返す", () => {
		assert.deepEqual(sessionFilesToPrune(many(25), 20), [0, 1, 2, 3, 4].map(nm));
	});
});

describe("sessionFilesToPrune: 順序", () => {
	it("渡す順が時刻順でなくても actualStartTime で決まる", () => {
		const e = many(5).reverse();
		assert.deepEqual(sessionFilesToPrune([e[2], e[0], e[4], e[1], e[3]], 3), [nm(0), nm(1)]);
	});
	it("名前の順ではなく時刻で決まる", () => {
		const e = [f("a", 5), f("b", 1), f("c", 3)];
		assert.deepEqual(sessionFilesToPrune(e, 2), ["b.json"]);
	});
	it("時刻として比べる（表記が違っても同じ時刻）", () => {
		const e = [f("a", "2026-11-17T10:00:00Z"), f("b", "2026-11-17T19:00:00+09:00"), f("c", "2026-11-17T09:00:00Z")];
		// a と b は同時刻 → 名前の昇順で a を残す。c が一番古い
		assert.deepEqual(sessionFilesToPrune(e, 2), ["c.json"]);
	});
	it("文字列の大小ではなく時刻で比べる", () => {
		// 文字列では "…+09:00" の方が大きいが、時刻は 01:00Z で古い
		const e = [f("a", "2026-11-17T10:00:00Z"), f("b", "2026-11-17T10:00:00+09:00")];
		assert.deepEqual(sessionFilesToPrune(e, 1), ["b.json"]);
	});
	it("同時刻はファイル名の昇順（keep:1 で a を残して b を返す）", () => {
		const e = [f("b", "2026-11-17T10:00:00Z"), f("a", "2026-11-17T10:00:00Z")];
		assert.deepEqual(sessionFilesToPrune(e, 1), ["b.json"]);
	});
});

describe("sessionFilesToPrune: 対象外", () => {
	const old = "2000-01-01T00:00:00Z";
	it("名前の形が違うものは古くても返さず、数えない", () => {
		const names = ["abc (1).json", "配信.json", "x.json.123.tmp", "x.bak", ".json"];
		const e = [...names.map((name) => ({ name, actualStartTime: old })), f("a", 1), f("b", 2)];
		assert.deepEqual(sessionFilesToPrune(e, 2), []);
	});
	it("actualStartTime が不正なものは返さず、数えない", () => {
		const bad = [undefined, null, 5, "", "not a date"];
		const e = [...bad.map((v, i) => ({ name: `bad${i}.json`, actualStartTime: v })), f("a", 1), f("b", 2)];
		assert.deepEqual(sessionFilesToPrune(e, 2), []);
	});
	it("不正な要素があっても例外を投げず無視する", () => {
		const e: any[] = [null, { name: 1, actualStartTime: iso(1) }, undefined, f("a", 1), f("b", 2)];
		assert.deepEqual(sessionFilesToPrune(e, 1), ["a.json"]);
	});
});

describe("sessionFilesToPrune: protect", () => {
	it("protect は残す件数を超えていても返さず、数えない", () => {
		// 4 件。keep 2。一番古い s00 を protect → 2 番目に古い s01 だけ返す
		assert.deepEqual(sessionFilesToPrune(many(4), 2, [nm(0)]), [nm(1)]);
	});
});

describe("sessionFilesToPrune: keep の不正値", () => {
	for (const k of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
		it(`keep=${k} なら空`, () => assert.deepEqual(sessionFilesToPrune(many(30), k), []));
	}
});

describe("sessionFilesToPrune: その他", () => {
	it("重複した名前は 1 回だけ返す", () => {
		const e = [f("a", 1), f("a", 1), f("b", 2)];
		assert.deepEqual(sessionFilesToPrune(e, 1), ["a.json"]);
	});
	it("引数を変更しない", () => {
		const e = many(5).reverse();
		const copy = structuredClone(e);
		const p = ["s00.json"];
		sessionFilesToPrune(e, 2, p);
		assert.deepEqual(e, copy);
		assert.deepEqual(p, ["s00.json"]);
	});
});
