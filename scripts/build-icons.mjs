// assets/icons/*.svg から com.vitivalkoinen.ytlivechapters.sdPlugin/imgs/ の PNG を書き出す。
// 実行: npm run icons（書き出した PNG はコミットする）
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Resvg } from "@resvg/resvg-js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const srcDir = join(root, "assets/icons");
const outDir = join(root, "com.vitivalkoinen.ytlivechapters.sdPlugin/imgs");

/** [元の SVG, 出力先（拡張子なし）, 1x の大きさ, 2x の大きさ] */
const targets = [
	["mark-key.svg", "actions/mark/key", 72, 144],
	["publish-key.svg", "actions/publish/key", 72, 144],
	["publish-key-disabled.svg", "actions/publish/key-disabled", 72, 144],
	["publish-key-done.svg", "actions/publish/key-done", 72, 144],
	["publish-key-live.svg", "actions/publish/key-live", 72, 144],
	["mark-key-warn.svg", "actions/mark/key-warn", 72, 144],
	["mark-icon.svg", "actions/mark/icon", 20, 40],
	["publish-icon.svg", "actions/publish/icon", 20, 40],
	["category-icon.svg", "plugin/category-icon", 28, 56],
	["marketplace.svg", "plugin/marketplace", 288, 512],
];

for (const [svgName, out, size1x, size2x] of targets) {
	const svg = readFileSync(join(srcDir, svgName));
	for (const [size, suffix] of [[size1x, ""], [size2x, "@2x"]]) {
		const png = new Resvg(svg, { fitTo: { mode: "width", value: size } }).render().asPng();
		const file = join(outDir, `${out}${suffix}.png`);
		mkdirSync(dirname(file), { recursive: true });
		writeFileSync(file, png);
		console.log(`${file.slice(root.length + 1)} (${size}x${size})`);
	}
}
