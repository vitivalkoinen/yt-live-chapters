import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { computeClockSkew, computeOffsetSec } from "../src/timing.ts";

describe("computeOffsetSec", () => {
	const base = { pressAt: 1_000_000 + 125_400, clockSkewMs: 0, actualStartMs: 1_000_000, rewindSec: 0, delaySec: 0 };

	it("経過秒を切り捨てで返す", () => {
		assert.equal(computeOffsetSec(base), 125);
	});
	it("巻き戻し秒を引き、遅延補正秒を足す", () => {
		assert.equal(computeOffsetSec({ ...base, rewindSec: 5, delaySec: 2 }), 122);
	});
	it("時計のずれを足す", () => {
		assert.equal(computeOffsetSec({ ...base, clockSkewMs: 3000 }), 128);
	});
	it("0 未満は 0", () => {
		assert.equal(computeOffsetSec({ ...base, rewindSec: 500 }), 0);
	});
});

describe("computeClockSkew", () => {
	const at = Date.parse("2026-11-17T10:00:00.000Z");

	it("2 秒未満のずれは 0", () => {
		assert.equal(computeClockSkew("Tue, 17 Nov 2026 10:00:01 GMT", at, at + 200), 0);
	});
	it("サーバーが進んでいれば正", () => {
		assert.equal(computeClockSkew("Tue, 17 Nov 2026 10:00:05 GMT", at, at), 5500);
	});
	it("PC が進んでいれば負", () => {
		assert.equal(computeClockSkew("Tue, 17 Nov 2026 09:59:50 GMT", at, at), -9500);
	});
	it("ヘッダーが無い・壊れていれば 0", () => {
		assert.equal(computeClockSkew(null, at, at), 0);
		assert.equal(computeClockSkew("garbage", at, at), 0);
	});
});
