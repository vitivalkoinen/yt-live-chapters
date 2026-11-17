import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
	formatTimestamp,
	isValidMarks,
	mergeIntoDescription,
	normalizeMarks,
	renderBlock,
	sanitizeLabel,
	validateChapters,
} from "../src/chapters.ts";

describe("formatTimestamp", () => {
	it("1 時間未満は MM:SS", () => {
		assert.equal(formatTimestamp(0), "00:00");
		assert.equal(formatTimestamp(65), "01:05");
		assert.equal(formatTimestamp(3599), "59:59");
	});
	it("1 時間以上は H:MM:SS", () => {
		assert.equal(formatTimestamp(3600), "1:00:00");
		assert.equal(formatTimestamp(3600 * 12 + 61), "12:01:01");
	});
	it("小数は切り捨て・負値は 0", () => {
		assert.equal(formatTimestamp(9.9), "00:09");
		assert.equal(formatTimestamp(-3), "00:00");
	});
});

describe("sanitizeLabel", () => {
	it("< > と改行を取り除く", () => {
		assert.equal(sanitizeLabel("  <boss>\nfight  "), "boss fight");
	});
});

describe("normalizeMarks", () => {
	it("先頭に 00:00 を補い、空の名前に通し番号を付ける", () => {
		assert.deepEqual(normalizeMarks([{ t: 100, label: "" }, { t: 200, label: "B" }]), [
			{ t: 0, label: "チャプター 1" },
			{ t: 100, label: "チャプター 2" },
			{ t: 200, label: "B" },
		]);
	});
	it("最初のマークが 10 秒未満なら 0 秒に寄せる", () => {
		assert.deepEqual(normalizeMarks([{ t: 7, label: "OP" }, { t: 50, label: "" }]), [
			{ t: 0, label: "OP" },
			{ t: 50, label: "チャプター 2" },
		]);
	});
	it("昇順に並べ、直前から 10 秒未満のマークを捨てる", () => {
		const r = normalizeMarks([
			{ t: 120, label: "c" },
			{ t: 30, label: "a" },
			{ t: 35, label: "a2" },
			{ t: 40, label: "b" },
		]);
		assert.deepEqual(
			r.map((c) => c.t),
			[0, 30, 40, 120],
		);
	});
	it("末尾から 10 秒未満のマークを捨てる", () => {
		const r = normalizeMarks([{ t: 30, label: "" }, { t: 595, label: "" }], 600);
		assert.deepEqual(
			r.map((c) => c.t),
			[0, 30],
		);
	});
	it("マークが無ければ 00:00 だけ", () => {
		assert.deepEqual(normalizeMarks([]), [{ t: 0, label: "チャプター 1" }]);
	});
});

describe("validateChapters", () => {
	it("3 個未満は NG", () => {
		const r = validateChapters([{ t: 0, label: "a" }, { t: 20, label: "b" }]);
		assert.equal(r.ok, false);
	});
	it("条件を満たせば OK", () => {
		assert.deepEqual(validateChapters(normalizeMarks([{ t: 20, label: "" }, { t: 40, label: "" }])), { ok: true });
	});
	it("10 秒未満の間隔は NG", () => {
		const r = validateChapters([{ t: 0, label: "a" }, { t: 5, label: "b" }, { t: 30, label: "c" }]);
		assert.equal(r.ok, false);
	});
});

describe("mergeIntoDescription", () => {
	const block = renderBlock(normalizeMarks([{ t: 20, label: "A" }, { t: 40, label: "B" }]));

	it("renderBlock の形式", () => {
		assert.equal(block, "00:00 チャプター 1\n00:20 A\n00:40 B");
	});
	it("初回は末尾に空行を挟んで追記する", () => {
		assert.deepEqual(mergeIntoDescription("説明文\n\n", block), { ok: true, description: `説明文\n\n${block}` });
	});
	it("概要欄が空ならブロックだけ", () => {
		assert.deepEqual(mergeIntoDescription("", block), { ok: true, description: block });
	});
	it("既存のチャプターがあれば中止する", () => {
		assert.equal(mergeIntoDescription("intro\n0:00 start\n1:00 x", block).ok, false);
		assert.equal(mergeIntoDescription("intro\n00:00 start", block).ok, false);
	});
	it("前回のブロックを置き換える", () => {
		const prev = "00:00 a\n00:20 b\n00:40 c";
		const r = mergeIntoDescription(`head\n\n${prev}\n\nfoot`, block, prev);
		assert.deepEqual(r, { ok: true, description: `head\n\n${block}\n\nfoot` });
	});
	it("前回のブロックが見つからなければ中止する", () => {
		assert.equal(mergeIntoDescription("head\n00:00 edited", block, "00:00 a\n00:20 b").ok, false);
	});
	it("5000 バイトを超えたら中止する", () => {
		assert.equal(mergeIntoDescription("あ".repeat(1660), block).ok, false);
	});
});

describe("isValidMarks", () => {
	const M3 = [
		{ t: 0, label: "a" },
		{ t: 60, label: "b" },
		{ t: 120, label: "c" },
	];
	it("空配列は true", () => assert.equal(isValidMarks([]), true));
	it("正しいマークの配列は true", () => assert.equal(isValidMarks(M3), true));
	it("label が無い要素は true", () => assert.equal(isValidMarks([{ t: 1 }]), true));
	it("label が null の要素は true", () => assert.equal(isValidMarks([{ t: 1, label: null }]), true));
	it("t が負でも true", () => assert.equal(isValidMarks([{ t: -5, label: "a" }]), true));
	for (const [name, v] of [
		["undefined", undefined],
		["null", null],
		["オブジェクト", {}],
		["文字列", "x"],
	] as const) {
		it(`配列でない値（${name}）は false`, () => assert.equal(isValidMarks(v), false));
	}
	for (const [name, el] of [
		["null", null],
		["数", 1],
		["配列", []],
	] as const) {
		it(`要素が ${name} なら false`, () => assert.equal(isValidMarks([{ t: 0, label: "a" }, el]), false));
	}
	for (const [name, t] of [
		["文字列", "5"],
		["NaN", Number.NaN],
		["Infinity", Number.POSITIVE_INFINITY],
		["無い", undefined],
	] as const) {
		it(`t が ${name} なら false`, () => assert.equal(isValidMarks([{ t, label: "a" }]), false));
	}
	it("label が数なら false", () => assert.equal(isValidMarks([{ t: 0, label: 1 }]), false));
	it("label がオブジェクトなら false", () => assert.equal(isValidMarks([{ t: 0, label: {} }]), false));
});
