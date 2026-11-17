// 仕様: docs/spec/settings.md
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { parseConfig } from "../src/config.ts";

describe("parseConfig: Client ID / Client Secret", () => {
	it("Client ID と Client Secret をそのまま返す", () => {
		const c = parseConfig({ clientId: "id.apps.googleusercontent.com", clientSecret: "secret" });
		assert.equal(c.clientId, "id.apps.googleusercontent.com");
		assert.equal(c.clientSecret, "secret");
	});
});

describe("parseConfig: 巻き戻し秒（rewindSec）", () => {
	it("未設定なら既定値 5", () => {
		assert.equal(parseConfig({}).rewindSec, 5);
	});
	it("空文字なら既定値 5", () => {
		assert.equal(parseConfig({ rewindSec: "" }).rewindSec, 5);
	});
	it("数値として解釈できない文字列なら既定値 5", () => {
		assert.equal(parseConfig({ rewindSec: "abc" }).rewindSec, 5);
	});
	it("文字列の数値を数値に変換する", () => {
		assert.equal(parseConfig({ rewindSec: "8" }).rewindSec, 8);
	});
	it("文字列の 0 は既定値ではなく 0 として扱う", () => {
		assert.equal(parseConfig({ rewindSec: "0" }).rewindSec, 0);
	});
	it("小数の文字列を小数として解釈する", () => {
		assert.equal(parseConfig({ rewindSec: "2.5" }).rewindSec, 2.5);
	});
});

describe("parseConfig: 遅延補正秒（delaySec）", () => {
	it("未設定なら既定値 0", () => {
		assert.equal(parseConfig({}).delaySec, 0);
	});
	it("空文字なら既定値 0", () => {
		assert.equal(parseConfig({ delaySec: "" }).delaySec, 0);
	});
	it("数値として解釈できない文字列なら既定値 0", () => {
		assert.equal(parseConfig({ delaySec: "x1" }).delaySec, 0);
	});
	it("文字列の数値を数値に変換する", () => {
		assert.equal(parseConfig({ delaySec: "3" }).delaySec, 3);
	});
	it("負の値を受け付ける", () => {
		assert.equal(parseConfig({ delaySec: "-2" }).delaySec, -2);
	});
});
