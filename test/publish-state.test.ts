// 仕様: docs/spec/publish-state.md
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { normalizeMarks, renderBlock } from "../src/chapters.ts";
import { publishState, publishStateImage } from "../src/publish-state.ts";
// 新しい export は、未実装でも既存のテストを巻き込まないよう名前空間で参照する
import * as publishStateModule from "../src/publish-state.ts";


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
	it("live", () => assert.equal(publishStateImage("live"), "imgs/actions/publish/key-live@2x.png"));
});

describe("publishState: 配信中（liveBroadcastId）", () => {
	const S = { broadcastId: "X", marks: M3 };
	it("broadcastId が liveBroadcastId と一致すれば live", () => assert.equal(publishState(S, "X"), "live"));
	it("別の配信なら ready", () => assert.equal(publishState(S, "Y"), "ready"));
	it("liveBroadcastId が null / 省略なら ready", () => {
		assert.equal(publishState(S, null), "ready");
		assert.equal(publishState(S), "ready");
	});
	it("liveBroadcastId が空文字なら ready", () => assert.equal(publishState(S, ""), "ready"));
	it("セッションに broadcastId が無ければ ready", () => assert.equal(publishState({ marks: M3 }, "X"), "ready"));
	it("broadcastId が数・null なら live にならない", () => {
		assert.notEqual(publishState({ broadcastId: 1, marks: M3 }, "1"), "live");
		assert.notEqual(publishState({ broadcastId: null, marks: M3 }, "null"), "live");
	});
	it("反映済みより live を優先する", () => {
		assert.equal(publishState({ ...S, publishedBlock: B3 }, "X"), "live");
		assert.equal(publishState({ ...S, publishedBlock: B3 }, "Y"), "published");
	});
	it("押せない条件（marks: []）なら liveBroadcastId が一致しても disabled", () => {
		assert.equal(publishState({ broadcastId: "X", marks: [] }, "X"), "disabled");
	});
	it("session が null でも disabled", () => assert.equal(publishState(null, "X"), "disabled"));
});

describe("nextLiveBroadcastId", () => {
	const next = (prev: string | null, check: { broadcastId: string; live: boolean } | undefined) =>
		(publishStateModule as any).nextLiveBroadcastId(prev, check);
	it("応答なしで prev が null なら null", () => assert.equal(next(null, undefined), null));
	it("応答なしなら prev のまま", () => assert.equal(next("X", undefined), "X"));
	it("live: true なら broadcastId（prev が null）", () => assert.equal(next(null, { broadcastId: "X", live: true }), "X"));
	it("live: true なら broadcastId（prev が別の配信）", () => assert.equal(next("Y", { broadcastId: "X", live: true }), "X"));
	it("live: false なら null（同じ配信）", () => assert.equal(next("X", { broadcastId: "X", live: false }), null));
	it("live: false なら null（別の配信）", () => assert.equal(next("Y", { broadcastId: "X", live: false }), null));
});

describe("PUBLISH_LIVE_MESSAGE", () => {
	const msg: string = (publishStateModule as any).PUBLISH_LIVE_MESSAGE;
	it("仕様の文言と完全に一致する", () => {
		assert.equal(
			msg,
			"まだ配信中のため反映できません。配信を終了してから、もう一度 Publish を押してください（記録したマークはそのまま残ります）",
		);
	});
	it("「配信を終了してから」と「もう一度 Publish を押して」を含む", () => {
		assert.ok(msg.includes("配信を終了してから"));
		assert.ok(msg.includes("もう一度 Publish を押して"));
	});
});
