import streamDeck, { action, type KeyDownEvent, SingletonAction, type WillAppearEvent, type WillDisappearEvent } from "@elgato/streamdeck";

import { isValidMarks, mergeIntoDescription, normalizeMarks, renderBlock, validateChapters } from "../chapters";
import { loadConfig } from "../config";
import { errorMessage, reportStatus } from "../status";
import { nextLiveBroadcastId, PUBLISH_LIVE_MESSAGE, publishState, publishStateImage } from "../publish-state";
import { createSessionWatcher } from "../session-watch";
import { latestSession, sessionsDir, updateSession } from "../store";
import { getVideo, parseIsoDuration, updateVideoSnippet } from "../youtube/api";

class PublishError extends Error {}

/**
 * 一番新しいセッションのマークを、アーカイブの概要欄へチャプターとして書き込む。
 * 仕様: docs/spec/actions.md
 */
@action({ UUID: "com.vitivalkoinen.ytlivechapters.publish" })
export class PublishAction extends SingletonAction {
	#busy = false;
	/** Publish を押したら配信中だった配信の ID（メモリだけ。保存しない） */
	#liveBroadcastId: string | null = null;
	/** 最後に始めた再判定の通し番号 */
	#refreshSeq = 0;
	#watcher = createSessionWatcher({
		dir: sessionsDir(),
		onChange: () => void this.refresh(),
		onError: (e) => streamDeck.logger.warn(`セッションフォルダの監視に失敗: ${errorMessage(e)}`),
	});

	override async onWillAppear(_ev: WillAppearEvent): Promise<void> {
		await this.#watcher.start();
		await this.refresh();
	}

	override onWillDisappear(ev: WillDisappearEvent): void {
		// 消えるキー自身がまだ this.actions に残っていても、自分を除いて数える
		if (![...this.actions].some((a) => a.id !== ev.action.id)) this.#watcher.stop();
	}

	/** 表示中の全 Publish キーの画像を、最新セッションの状態に合わせる。 */
	async refresh(): Promise<void> {
		const seq = ++this.#refreshSeq;
		try {
			if (![...this.actions].length) return;
			const session = await latestSession().catch(() => null);
			if (seq !== this.#refreshSeq) return;
			const image = publishStateImage(publishState(session, this.#liveBroadcastId));
			await Promise.all(
				[...this.actions].map(async (a) => {
					if (!a.isKey() || a.isInMultiAction()) return;
					try {
						await a.setImage(image);
					} catch (e) {
						streamDeck.logger.warn(`Publish キーの画像の設定に失敗: ${errorMessage(e)}`);
					}
				}),
			);
		} catch (e) {
			streamDeck.logger.warn(`Publish キーの状態判定に失敗: ${errorMessage(e)}`);
		}
	}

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
			await this.refresh();
			this.#busy = false;
		}
	}

	async #publish(): Promise<string> {
		const cfg = await loadConfig();
		const session = await latestSession();
		if (!session) throw new PublishError("記録したセッションがありません");

		const video = await getVideo(cfg, session.broadcastId);
		const live = video?.snippet.liveBroadcastContent === "live";
		this.#liveBroadcastId = nextLiveBroadcastId(this.#liveBroadcastId, { broadcastId: session.broadcastId, live });
		if (!video) throw new PublishError(`動画 ${session.broadcastId} が見つかりません`);
		if (live) throw new PublishError(PUBLISH_LIVE_MESSAGE);

		if (!isValidMarks(session.marks)) throw new PublishError("セッションのマークの形式が正しくありません");
		const durationSec = parseIsoDuration(video.contentDetails?.duration);
		const chapters = normalizeMarks(session.marks, durationSec);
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
				s.durationSec = durationSec ?? null;
			},
		);
		return `Publish 完了: 「${video.snippet.title}」に ${chapters.length} 個のチャプター`;
	}
}
