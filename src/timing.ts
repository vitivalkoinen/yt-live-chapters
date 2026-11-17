/**
 * Mark の時刻計算（純粋関数）。
 * 仕様: docs/spec/timing.md
 */

/** Date ヘッダーは 1 秒単位なので、この値未満の差は誤差として無視する */
export const CLOCK_SKEW_THRESHOLD_MS = 2000;

/**
 * API レスポンスの Date ヘッダーから PC の時計のずれ（サーバー − PC, ms）を求める。
 * リクエスト送信〜受信の中間時刻を PC 側の基準にする。
 * ヘッダーが無い・解釈できない・差が閾値未満なら 0。
 */
export function computeClockSkew(dateHeader: string | null | undefined, sentAt: number, receivedAt: number): number {
	if (!dateHeader) return 0;
	const server = Date.parse(dateHeader);
	if (Number.isNaN(server)) return 0;
	// Date ヘッダーは秒の切り捨てなので、平均的には +500ms 遅れている
	const skew = server + 500 - (sentAt + receivedAt) / 2;
	return Math.abs(skew) >= CLOCK_SKEW_THRESHOLD_MS ? Math.round(skew) : 0;
}

export type OffsetInput = {
	/** ボタンが押された PC 時刻 (ms) */
	pressAt: number;
	/** サーバー − PC の時計のずれ (ms) */
	clockSkewMs: number;
	/** liveBroadcasts.snippet.actualStartTime (ms) */
	actualStartMs: number;
	/** 巻き戻し秒（反応の遅れの分、前にずらす） */
	rewindSec: number;
	/** 遅延補正秒（送信遅延・開始時刻のずれの分。正なら後ろへずらす） */
	delaySec: number;
};

/** アーカイブ先頭からの秒数（整数, 0 未満は 0）。 */
export function computeOffsetSec(i: OffsetInput): number {
	const elapsedMs = i.pressAt + i.clockSkewMs - i.actualStartMs;
	const sec = elapsedMs / 1000 - i.rewindSec + i.delaySec;
	return Math.max(0, Math.floor(sec));
}
