/**
 * チャプターの整形・正規化・概要欄へのマージを行う純粋関数群。
 * 副作用を持たないこと（node --test で直接テストする）。
 * 仕様: docs/spec/chapters.md
 */

export type Mark = {
	/** アーカイブ先頭からの秒数 */
	t: number;
	/** チャプター名（空なら既定名を付ける） */
	label: string;
};

export type Chapter = {
	t: number;
	label: string;
};

/** YouTube がチャプターとして認識する最小の長さ（秒） */
export const MIN_CHAPTER_SEC = 10;
/** YouTube がチャプターとして認識する最小の数 */
export const MIN_CHAPTERS = 3;
/** 概要欄の上限（バイト, UTF-8） */
export const DESCRIPTION_MAX_BYTES = 5000;

export function defaultLabel(index: number): string {
	return `チャプター ${index + 1}`;
}

/** 秒数を YouTube のタイムスタンプ表記にする。1 時間未満は MM:SS、それ以上は H:MM:SS。 */
export function formatTimestamp(sec: number): string {
	const s = Math.max(0, Math.floor(sec));
	const h = Math.floor(s / 3600);
	const m = Math.floor((s % 3600) / 60);
	const r = s % 60;
	const mm = String(m).padStart(2, "0");
	const ss = String(r).padStart(2, "0");
	return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

/** 概要欄で使えない文字（< >）と改行を取り除き、空白を詰める。 */
export function sanitizeLabel(label: string): string {
	return label
		.replace(/[<>]/g, "")
		.replace(/\s+/g, " ")
		.trim();
}

/**
 * マークをチャプターの並びに正規化する。
 * - 秒は切り捨てで整数化し、負値は 0 にする
 * - 昇順に並べる（同じ秒なら記録順）
 * - 先頭が 0 秒でなければ、最初のマークが 10 秒未満なら 0 秒に寄せ、そうでなければ 0 秒のチャプターを補う
 * - 直前に採用したチャプターから 10 秒未満のマークは捨てる
 * - 動画の長さが分かっている場合、末尾から 10 秒未満のマークは捨てる
 * - 名前を整え、空なら「チャプター N」（N は採用後の通し番号）
 */
export function normalizeMarks(marks: readonly Mark[], durationSec?: number): Chapter[] {
	const sorted = marks
		.map((m, i) => ({ t: Math.max(0, Math.floor(m.t)), label: sanitizeLabel(m.label ?? ""), i }))
		.sort((a, b) => a.t - b.t || a.i - b.i);

	const kept: { t: number; label: string }[] = [];
	if (sorted.length === 0 || sorted[0].t >= MIN_CHAPTER_SEC) {
		kept.push({ t: 0, label: "" });
	} else {
		kept.push({ t: 0, label: sorted[0].label });
		sorted.shift();
	}

	for (const m of sorted) {
		const prev = kept[kept.length - 1];
		if (m.t - prev.t < MIN_CHAPTER_SEC) continue;
		if (durationSec !== undefined && durationSec - m.t < MIN_CHAPTER_SEC) continue;
		kept.push({ t: m.t, label: m.label });
	}

	return kept.map((c, i) => ({ t: c.t, label: c.label || defaultLabel(i) }));
}

/** セッション JSON（手で編集されうる）のマークが Mark[] の形か確かめる。 */
export function isValidMarks(value: unknown): value is Mark[] {
	if (!Array.isArray(value)) return false;
	return value.every((m) => {
		if (typeof m !== "object" || m === null || Array.isArray(m)) return false;
		const { t, label } = m as Record<string, unknown>;
		return typeof t === "number" && Number.isFinite(t) && (label === undefined || label === null || typeof label === "string");
	});
}

export type ValidationResult = { ok: true } | { ok: false; reason: string };

/** YouTube のチャプター条件を満たしているか確認する。 */
export function validateChapters(chapters: readonly Chapter[]): ValidationResult {
	if (chapters.length < MIN_CHAPTERS) {
		return { ok: false, reason: `チャプターが ${chapters.length} 個しかありません（${MIN_CHAPTERS} 個以上必要）` };
	}
	if (chapters[0].t !== 0) {
		return { ok: false, reason: "先頭のチャプターが 00:00 ではありません" };
	}
	for (let i = 1; i < chapters.length; i++) {
		if (chapters[i].t - chapters[i - 1].t < MIN_CHAPTER_SEC) {
			return { ok: false, reason: `${formatTimestamp(chapters[i - 1].t)} のチャプターが ${MIN_CHAPTER_SEC} 秒未満です` };
		}
	}
	return { ok: true };
}

/** チャプターを概要欄に書き込むテキストブロックにする（末尾改行なし）。 */
export function renderBlock(chapters: readonly Chapter[]): string {
	return chapters.map((c) => `${formatTimestamp(c.t)} ${c.label}`).join("\n");
}

/** 行頭が 0:00 / 00:00 / 0:00:00 のタイムスタンプで始まる行（既存のチャプターの目印） */
const EXISTING_CHAPTER_RE = /^[ \t]*(?:0?0:00|0:00:00)(?:\s|$)/m;

export type MergeResult = { ok: true; description: string } | { ok: false; reason: string };

/**
 * 概要欄にチャプターのブロックを入れる。
 * - previousBlock があり、概要欄にそのまま残っていれば置き換える
 * - previousBlock があるのに見つからなければ中止（手で編集された可能性。重複を避ける）
 * - previousBlock が無いとき、既存のチャプターらしき行があれば中止。無ければ末尾に追記する
 * - 結果が上限バイト数を超えたら中止
 */
export function mergeIntoDescription(description: string, block: string, previousBlock?: string | null): MergeResult {
	let next: string;
	if (previousBlock) {
		const idx = description.indexOf(previousBlock);
		if (idx < 0) {
			return { ok: false, reason: "前回書き込んだチャプターが概要欄に見つかりません（手で編集された可能性があります）" };
		}
		next = description.slice(0, idx) + block + description.slice(idx + previousBlock.length);
	} else {
		if (EXISTING_CHAPTER_RE.test(description)) {
			return { ok: false, reason: "概要欄に既にチャプター（00:00 で始まる行）があります" };
		}
		const trimmed = description.replace(/\s+$/, "");
		next = trimmed.length > 0 ? `${trimmed}\n\n${block}` : block;
	}

	const bytes = new TextEncoder().encode(next).length;
	if (bytes > DESCRIPTION_MAX_BYTES) {
		return { ok: false, reason: `概要欄が ${DESCRIPTION_MAX_BYTES} バイトを超えます（${bytes} バイト）` };
	}
	return { ok: true, description: next };
}
