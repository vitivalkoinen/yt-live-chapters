// 仕様: docs/spec/publish-state.md
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { normalizeMarks, renderBlock } from "../src/chapters.ts";
import { publishState, publishStateImage } from "../src/publish-state.ts";

const M3 = [
	{ t: 0, label: "a" },
	{ t: 60, label: "b" },
	{ t: 120, label: "c" },
];
const B3 = renderBlock(normalizeMarks(M3));

describe("publishState: 押せない", () => {
	it("null は disabled", () => assert.equal(publishState(null), "disabled"));
	it("undefined は disabled", () => assert.equal(publishState(undefined), "disabled"));
	it("marks が無ければ disabled", () => assert.equal(publishState({}), "disabled"));
	it("marks が配列でなければ disabled", () => assert.equal(publishState({ marks: "x" }), "disabled"));
	it("不正な要素を含めば disabled（例外を投げない）", () => {
		assert.equal(publishState({ marks: [{ t: "5", label: "a" }, null] }), "disabled");
	});
	it("marks が空（正規化で 1 個）なら disabled", () => assert.equal(publishState({ marks: [] }), "disabled"));
	it("正規化後 2 個なら disabled", () => {
		assert.equal(publishState({ marks: [{ t: 30, label: "" }] }), "disabled");
	});
	it("10 秒未満の間隔で捨てられて 3 個未満なら disabled", () => {
		const marks = [
			{ t: 0, label: "" },
			{ t: 5, label: "" },
			{ t: 12, label: "" },
		];
		assert.equal(publishState({ marks }), "disabled");
	});
	it("長さなしでは OK でも、長さありで 3 個未満なら disabled", () => {
		assert.equal(publishState({ marks: M3, durationSec: 125 }), "disabled");
	});
	it("長さなしで OK のとき、長さが無効（0・負・NaN・文字列・null）なら長さ無しとして扱い ready", () => {
		for (const d of [0, -1, Number.NaN, "125", null]) {
			assert.equal(publishState({ marks: M3, durationSec: d }), "ready", String(d));
		}
	});
});

describe("publishState: ready / published", () => {
	it("publishedBlock が null なら ready", () => {
		assert.equal(publishState({ marks: M3, publishedBlock: null }), "ready");
	});
	it("publishedBlock が無い・空文字・数なら ready", () => {
		assert.equal(publishState({ marks: M3 }), "ready");
		assert.equal(publishState({ marks: M3, publishedBlock: "" }), "ready");
		assert.equal(publishState({ marks: M3, publishedBlock: 1 }), "ready");
	});
	it("publishedBlock が今のブロックと一致なら published", () => {
		assert.equal(publishState({ marks: M3, publishedBlock: B3 }), "published");
	});
	it("ラベルを変えたら ready", () => {
		const marks = [M3[0], { t: 60, label: "b2" }, M3[2]];
		assert.equal(publishState({ marks, publishedBlock: B3 }), "ready");
	});
	it("マークを追加したら ready", () => {
		const marks = [...M3, { t: 200, label: "d" }];
		assert.equal(publishState({ marks, publishedBlock: B3 }), "ready");
	});
	it("前後の空白・<> 入りのラベルでも正規化後が同じなら published", () => {
		const marks = [
			{ t: 0, label: " a " },
			{ t: 60, label: "<b>" },
			{ t: 120, label: "c" },
		];
		const block = renderBlock(normalizeMarks(marks));
		assert.equal(publishState({ marks, publishedBlock: block }), "published");
	});
	it("末尾 10 秒未満のマークは durationSec ありなら捨てた形で比べ published", () => {
		const marks = [...M3, { t: 200, label: "d" }];
		const block = renderBlock(normalizeMarks(marks, 205));
		assert.equal(block.split("\n").length, 3);
		assert.equal(publishState({ marks, durationSec: 205, publishedBlock: block }), "published");
	});
	it("同じ publishedBlock でも durationSec が無ければ ready", () => {
		const marks = [...M3, { t: 200, label: "d" }];
		const block = renderBlock(normalizeMarks(marks, 205));
		assert.equal(publishState({ marks, publishedBlock: block }), "ready");
	});
	it("引数のセッションを変更しない", () => {
		const s = { marks: [{ t: 120, label: " c " }, { t: 0, label: "a" }, { t: 60, label: "b" }], publishedBlock: B3, durationSec: 300 };
		const copy = structuredClone(s);
		publishState(s);
		assert.deepEqual(s, copy);
	});
});

describe("publishStateImage", () => {
	it("disabled", () => assert.equal(publishStateImage("disabled"), "imgs/actions/publish/key-disabled@2x.png"));
	it("ready", () => assert.equal(publishStateImage("ready"), "imgs/actions/publish/key@2x.png"));
	it("published", () => assert.equal(publishStateImage("published"), "imgs/actions/publish/key-done@2x.png"));
});
