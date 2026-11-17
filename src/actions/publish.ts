import streamDeck, { action, type KeyDownEvent, SingletonAction } from "@elgato/streamdeck";

import { mergeIntoDescription, normalizeMarks, renderBlock, validateChapters } from "../chapters";
import { loadConfig } from "../config";
import { errorMessage, reportStatus } from "../status";
import { latestSession, updateSession } from "../store";
import { getVideo, parseIsoDuration, updateVideoSnippet } from "../youtube/api";

class PublishError extends Error {}

/**
 * 一番新しいセッションのマークを、アーカイブの概要欄へチャプターとして書き込む。
 * 仕様: docs/spec/actions.md
 */
@action({ UUID: "com.vitivalkoinen.ytlivechapters.publish" })
export class PublishAction extends SingletonAction {
	#busy = false;

	override async onKeyDown(ev: KeyDownEvent): Promise<void> {
		if (this.#busy) return;
		this.#busy = true;
		try {
			const message = await this.#publish();
			if (ev.action.isKey()) await ev.action.showOk();
			await reportStatus(message);
		} catch (e) {
			if (!(e instanceof PublishError)) streamDeck.logger.error(e);
			if (ev.action.isKey()) await ev.action.showAlert();
			await reportStatus(`Publish 失敗: ${errorMessage(e)}`);
		} finally {
			this.#busy = false;
		}
	}

	async #publish(): Promise<string> {
		const cfg = await loadConfig();
		const session = await latestSession();
		if (!session) throw new PublishError("記録したセッションがありません");

		const video = await getVideo(cfg, session.broadcastId);
		if (!video) throw new PublishError(`動画 ${session.broadcastId} が見つかりません`);
		if (video.snippet.liveBroadcastContent === "live") throw new PublishError("まだ配信中です。配信終了後に実行してください");

		const chapters = normalizeMarks(session.marks, parseIsoDuration(video.contentDetails?.duration));
		const v = validateChapters(chapters);
		if (!v.ok) throw new PublishError(v.reason);

		const block = renderBlock(chapters);
		const merged = mergeIntoDescription(video.snippet.description ?? "", block, session.publishedBlock);
		if (!merged.ok) throw new PublishError(merged.reason);

		if (merged.description !== video.snippet.description) {
			await updateVideoSnippet(cfg, video.id, video.snippet, merged.description);
		}
		await updateSession(
			session.broadcastId,
			() => session,
			(s) => {
				s.publishedBlock = block;
			},
		);
		return `Publish 完了: 「${video.snippet.title}」に ${chapters.length} 個のチャプター`;
	}
}
