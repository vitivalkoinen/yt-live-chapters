import streamDeck, { action, type KeyDownEvent, SingletonAction, type WillAppearEvent } from "@elgato/streamdeck";

import { formatTimestamp } from "../chapters";
import { loadConfig } from "../config";
import { fallbackNote, isCacheFresh, markKeyImage, resolveLive } from "../live";
import { errorMessage, reportStatus } from "../status";
import { latestSession, pruneSessions, type Session, updateSession } from "../store";
import { computeOffsetSec } from "../timing";

/**
 * 押した瞬間の配信上の位置をチャプター候補として記録する。
 * 仕様: docs/spec/actions.md
 */
@action({ UUID: "com.vitivalkoinen.ytlivechapters.mark" })
export class MarkAction extends SingletonAction {
	/** Mark の記録が成功した後に呼ぶ（Publish キーの状態表示を判定し直す） */
	onMarked: () => void = () => {};

	override async onWillAppear(ev: WillAppearEvent): Promise<void> {
		if (!ev.action.isKey()) return;
		const s = await latestSession().catch(() => null);
		const recent = s && isCacheFresh(s);
		await ev.action.setTitle(recent ? keyTitle(s) : "");
	}

	override async onKeyDown(ev: KeyDownEvent): Promise<void> {
		// API 呼び出しより前に時刻を取る
		const pressAt = Date.now();
		try {
			const cfg = await loadConfig();
			const live = await resolveLive(cfg, (m) => streamDeck.logger.warn(m));
			const t = computeOffsetSec({
				pressAt,
				clockSkewMs: live.clockSkewMs,
				actualStartMs: Date.parse(live.actualStartTime),
				rewindSec: cfg.rewindSec,
				delaySec: cfg.delaySec,
			});
			const nowIso = new Date().toISOString();
			let created = false;
			const s = await updateSession(
				live.broadcastId,
				() => {
					created = true;
					return {
						broadcastId: live.broadcastId,
						title: live.title,
						actualStartTime: live.actualStartTime,
						marks: [],
						publishedBlock: null,
						durationSec: null,
						lastConfirmedAt: nowIso,
					};
				},
				(s) => {
					s.marks.push({ t, label: "" });
					if (live.confirmed) {
						s.title = live.title;
						s.actualStartTime = live.actualStartTime;
						s.lastConfirmedAt = nowIso;
					}
				},
			);
			const title = keyTitle(s);
			const image = markKeyImage(live);
			await Promise.all(
				[...this.actions].map(async (a) => {
					if (!a.isKey()) return;
					await a.setTitle(title);
					await a.setImage(image);
				}),
			);
			this.onMarked();
			if (ev.action.isKey()) await ev.action.showOk();
			await reportStatus(`Mark ${formatTimestamp(t)}（${s.marks.length} 件目${fallbackNote(live)}）`);
			// 新しいセッションを作ったときだけ、古いセッションを削除する（失敗しても Mark は成功のまま）
			if (created) {
				await pruneSessions({ protect: [live.broadcastId], log: (m) => streamDeck.logger.warn(m) }).catch((e) =>
					streamDeck.logger.warn(`セッションの削除に失敗: ${errorMessage(e)}`),
				);
			}
		} catch (e) {
			streamDeck.logger.error(e);
			if (ev.action.isKey()) await ev.action.showAlert();
			await reportStatus(`Mark 失敗: ${errorMessage(e)}`);
		}
	}
}

function keyTitle(s: Session | null): string {
	if (!s || s.marks.length === 0) return "";
	const last = s.marks[s.marks.length - 1];
	return `${s.marks.length}\n${formatTimestamp(last.t)}`;
}
