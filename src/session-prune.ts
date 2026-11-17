/**
 * 古いセッションのファイルのうち、削除するものを決める（純粋関数）。迷うものは消さない。
 * 仕様: docs/spec/storage.md
 */

/** 読めたファイル 1 つ。actualStartTime は JSON の値そのまま（型は確かめていない） */
export type SessionFileEntry = { name: string; actualStartTime: unknown };

const NAME_RE = /^[A-Za-z0-9_-]+\.json$/;

/**
 * 削除するファイル名を返す（並びは古い順）。
 * @param entries 読めた .json ファイル
 * @param keep 残す件数
 * @param protect 絶対に消さないファイル名
 */
export function sessionFilesToPrune(entries: readonly SessionFileEntry[], keep: number, protect: readonly string[] = []): string[] {
	if (!Number.isInteger(keep) || keep < 1) return [];
	const seen = new Set<string>();
	const counted: { name: string; time: number }[] = [];
	for (const e of entries) {
		if (typeof e?.name !== "string" || !NAME_RE.test(e.name) || seen.has(e.name)) continue;
		if (typeof e.actualStartTime !== "string") continue;
		const time = Date.parse(e.actualStartTime);
		if (!Number.isFinite(time)) continue;
		seen.add(e.name);
		counted.push({ name: e.name, time });
	}
	// 新しい順（同時刻は名前の昇順）
	counted.sort((a, b) => b.time - a.time || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
	const protectedNames = new Set(protect);
	return counted
		.slice(keep)
		.filter((c) => !protectedNames.has(c.name))
		.map((c) => c.name)
		.reverse();
}
