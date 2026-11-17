import commonjs from "@rollup/plugin-commonjs";
import nodeResolve from "@rollup/plugin-node-resolve";
import replace from "@rollup/plugin-replace";
import terser from "@rollup/plugin-terser";
import typescript from "@rollup/plugin-typescript";
import path from "node:path";
import url from "node:url";

import { CLIENT_FILE, loadEmbeddedClient, NOT_EMBEDDED_WARNING } from "./scripts/oauth-client.mjs";

const isWatching = !!process.env.ROLLUP_WATCH;
const sdPlugin = "com.vitivalkoinen.ytlivechapters.sdPlugin";

// 埋め込む OAuth クライアント（docs/spec/build.md）。設定を作る前に読み、入力が不正ならここでビルドを失敗させる。
// secret の値はログに出さない。
const clientFile = path.join(path.dirname(url.fileURLToPath(import.meta.url)), CLIENT_FILE);
let embedded = loadEmbedded();

function loadEmbedded() {
	const c = loadEmbeddedClient(clientFile);
	if (c.source === "none") console.warn(`(!) ${NOT_EMBEDDED_WARNING}`);
	return c;
}

/**
 * @type {import('rollup').RollupOptions}
 */
const config = {
	input: "src/plugin.ts",
	output: {
		file: `${sdPlugin}/bin/plugin.js`,
		sourcemap: isWatching,
		sourcemapPathTransform: (relativeSourcePath, sourcemapPath) => {
			return url.pathToFileURL(path.resolve(path.dirname(sourcemapPath), relativeSourcePath)).href;
		}
	},
	plugins: [
		{
			name: "watch-externals",
			buildStart: function () {
				this.addWatchFile(`${sdPlugin}/manifest.json`);
			},
		},
		{
			name: "embedded-oauth-client",
			buildStart() {
				if (!isWatching) return;
				// watch では oauth-client.json の変更で読み直す（ファイルが無くてもエラーにしない）
				this.addWatchFile(clientFile);
				try {
					embedded = loadEmbedded();
				} catch (e) {
					this.error(e.message);
				}
			},
			transform(_code, id) {
				// oauth-client.json が変わったら embedded-client.ts の変換結果のキャッシュを捨てさせる
				if (isWatching && id.endsWith(path.join("src", "embedded-client.ts"))) this.addWatchFile(clientFile);
				return null;
			},
		},
		typescript({
			mapRoot: isWatching ? "./" : undefined
		}),
		// TypeScript の変換後（declare が消えた後）に置き換える
		replace({
			preventAssignment: true,
			values: {
				__YTLC_EMBEDDED_CLIENT_ID__: () => JSON.stringify(embedded.clientId),
				__YTLC_EMBEDDED_CLIENT_SECRET__: () => JSON.stringify(embedded.clientSecret),
			},
		}),
		nodeResolve({
			browser: false,
			exportConditions: ["node"],
			preferBuiltins: true
		}),
		commonjs(),
		!isWatching && terser(),
		{
			name: "emit-module-package-file",
			generateBundle() {
				this.emitFile({ fileName: "package.json", source: `{ "type": "module" }`, type: "asset" });
			}
		}
	]
};
export default config;
