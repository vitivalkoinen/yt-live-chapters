/**
 * Publish キーの状態判定（純粋関数）。セッション JSON だけを見る。
 * 仕様: docs/spec/publish-state.md
 */
import { isValidMarks, normalizeMarks, renderBlock, validateChapters } from "./chapters";

export type PublishState = "disabled" | "live" | "ready" | "published";

/** 判定に使うセッションの部分。JSON を手で編集されうるので、各項目は型どおりとは限らない。 */
export type PublishStateInput = {
	broadcastId?: unknown;
	marks?: unknown;
	publishedBlock?: unknown;
	durationSec?: unknown;
};

export function publishState(session: PublishStateInput | null | undefined, liveBroadcastId?: string | null): PublishState {
	if (!session) return "disabled";
	const marks = session.marks;
	if (!isValidMarks(marks)) return "disabled";
	if (!validateChapters(normalizeMarks(marks)).ok) return "disabled";

	const d = typeof session.durationSec === "number" && Number.isFinite(session.durationSec) && session.durationSec > 0 ? session.durationSec : undefined;
	const chapters = normalizeMarks(marks, d);
	if (d !== undefined && !validateChapters(chapters).ok) return "disabled";

	if (typeof liveBroadcastId === "string" && liveBroadcastId !== "" && typeof session.broadcastId === "string" && session.broadcastId === liveBroadcastId) {
		return "live";
	}

	const published = session.publishedBlock;
	return typeof published === "string" && published === renderBlock(chapters) ? "published" : "ready";
}

const IMAGES: Record<PublishState, string> = {
	disabled: "imgs/actions/publish/key-disabled@2x.png",
	live: "imgs/actions/publish/key-live@2x.png",
	ready: "imgs/actions/publish/key@2x.png",
	published: "imgs/actions/publish/key-done@2x.png",
};

/** プラグインフォルダからの相対パス */
export function publishStateImage(state: PublishState): string {
	return IMAGES[state];
}

/** Publish を押したときに分かった配信の状態。videos.list の応答を得られなかったときは undefined */
export type LiveCheck = { broadcastId: string; live: boolean };

export function nextLiveBroadcastId(prev: string | null, check: LiveCheck | undefined): string | null {
	if (!check) return prev;
	return check.live ? check.broadcastId : null;
}

/** 配信中で Publish が失敗したときに PI の状態へ出す文言（"Publish 失敗: " の後ろに付く部分） */
export const PUBLISH_LIVE_MESSAGE = "まだ配信中のため反映できません。配信を終了してから、もう一度 Publish を押してください（記録したマークはそのまま残ります）";
