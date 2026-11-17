// テスト用のモジュール解決フック。
// src/ 内の相対 import は拡張子なし（rollup / tsc の Bundler 解決向け）なので、
// Node の型ストリッピングで直接読み込むと解決に失敗する。
// 拡張子なしの相対指定が見つからないときだけ、`.ts` を付けて解決し直す。
// package.json の test スクリプトで `--import ./test/resolve-ts.mjs` として登録する。
import { registerHooks } from "node:module";

const hasExtension = (spec) => /\.[cm]?[jt]sx?$|\.json$/.test(spec);

registerHooks({
	resolve(specifier, context, nextResolve) {
		const relative = specifier.startsWith("./") || specifier.startsWith("../");
		// 親がクエリ文字列付きで読み込まれていても（例: live.ts?instance=1）.ts とみなす
		const parent = context.parentURL?.replace(/[?#].*$/, "");
		if (!relative || hasExtension(specifier) || !parent?.endsWith(".ts")) {
			return nextResolve(specifier, context);
		}
		try {
			return nextResolve(specifier, context);
		} catch (e) {
			if (e?.code !== "ERR_MODULE_NOT_FOUND") throw e;
			return nextResolve(`${specifier}.ts`, context);
		}
	},
});
