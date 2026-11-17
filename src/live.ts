/**
 * 「今の配信」の特定。API で確認し、失敗したらキャッシュに頼る。
 * 仕様: docs/spec/actions.md (Mark)
 */
import type { Config } from "./config";
import { latestSession } from "./store";
import { computeClockSkew } from "./timing";
import { getActiveBroadcast, YouTubeApiError } from "./youtube/api";
import { NotLoggedInError } from "./youtube/oauth";

export type LiveContext = {
	broadcastId: string;
	title: string;
	actualStartTime: string;
	clockSkewMs: number;
	/** API で確認できたか（false ならキャッシュ） */
	confirmed: boolean;
};

/** API が使えないときに、キャッシュしたセッションを信用する最大の経過時間 */
export const CACHE_MAX_AGE_MS = 12 * 60 * 60 * 1000;

export class NoActiveBroadcastError extends Error {
	constructor() {
		super("配信中の配信が見つかりません");
		this.name = "NoActiveBroadcastError";
	}
}

let memoryCache: LiveContext | null = null;

export async function resolveLive(cfg: Config, log: (msg: string) => void): Promise<LiveContext> {
	try {
		const r = await getActiveBroadcast(cfg);
		if (!r.data) {
			memoryCache = null;
			throw new NoActiveBroadcastError();
		}
		const ctx: LiveContext = {
			broadcastId: r.data.id,
			title: r.data.snippet.title,
			actualStartTime: r.data.snippet.actualStartTime!,
			clockSkewMs: computeClockSkew(r.dateHeader, r.sentAt, r.receivedAt),
			confirmed: true,
		};
		memoryCache = ctx;
		return ctx;
	} catch (e) {
		// 「配信していない」「ログインしていない」「認可エラー」はキャッシュで誤魔化さない
		if (e instanceof NoActiveBroadcastError || e instanceof NotLoggedInError) throw e;
		if (e instanceof YouTubeApiError && (e.status === 401 || e.status === 403)) throw e;

		log(`liveBroadcasts.list failed, falling back to cache: ${e}`);
		if (memoryCache) return { ...memoryCache, confirmed: false };
		const s = await latestSession();
		if (s && Date.now() - Date.parse(s.lastConfirmedAt) < CACHE_MAX_AGE_MS) {
			return {
				broadcastId: s.broadcastId,
				title: s.title,
				actualStartTime: s.actualStartTime,
				clockSkewMs: 0,
				confirmed: false,
			};
		}
		throw e;
	}
}
