// 仕様: docs/spec/build.md（埋め込みの仕組み）
// node --test の型ストリッピングではビルド時の置き換えが無いので、埋め込みなし（空文字列）になる。
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { EMBEDDED_CLIENT } from "../src/embedded-client.ts";

describe("EMBEDDED_CLIENT（置き換えの無い環境）", () => {
	it("プレースホルダーが置き換えられていなくても読み込めて、ID と secret は空文字列", () => {
		assert.deepEqual(EMBEDDED_CLIENT, { clientId: "", clientSecret: "" });
	});
});
