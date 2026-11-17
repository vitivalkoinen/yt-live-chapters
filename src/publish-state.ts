/**
 * Publish キーの状態判定（純粋関数）。セッション JSON だけを見る。
 * 仕様: docs/spec/publish-state.md
 */
import { isValidMarks, normalizeMarks, renderBlock, validateChapters } from "./chapters";

export type PublishState = "disabled" | "ready" | "published";

/** 判定に使うセッションの部分。JSON を手で編集されうるので、各項目は型どおりとは限らない。 */
export type PublishStateInput = {
	marks?: unknown;
	publishedBlock?: unknown;
	durationSec?: unknown;
};

export function publishState(session: PublishStateInput | null | undefined): PublishState {
	if (!session) return "disabled";
	const marks = session.marks;
	if (!isValidMarks(marks)) return "disabled";
	if (!validateChapters(normalizeMarks(marks)).ok) return "disabled";

	const d = typeof session.durationSec === "number" && Number.isFinite(session.durationSec) && session.durationSec > 0 ? session.durationSec : undefined;
	const chapters = normalizeMarks(marks, d);
	if (d !== undefined && !validateChapters(chapters).ok) return "disabled";

	const published = session.publishedBlock;
	return typeof published === "string" && published === renderBlock(chapters) ? "published" : "ready";
}

const IMAGES: Record<PublishState, string> = {
	disabled: "imgs/actions/publish/key-disabled@2x.png",
	ready: "imgs/actions/publish/key@2x.png",
	published: "imgs/actions/publish/key-done@2x.png",
};

/** プラグインフォルダからの相対パス */
export function publishStateImage(state: PublishState): string {
	return IMAGES[state];
}
