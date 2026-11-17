/**
 * 「今の配信」の特定。API で確認し、失敗したらキャッシュに頼る。
 * 仕様: docs/spec/actions.md (Mark)
 */
import type { Config } from "./config";
import { latestSession, type Session } from "./store";
import { computeClockSkew } from "./timing";
import { getActiveBroadcast, isQuotaError, YouTubeApiError } from "./youtube/api";
import { NotLoggedInError } from "./youtube/oauth";

export type LiveContext = {
	broadcastId: string;
	title: string;
	actualStartTime: string;
	clockSkewMs: number;
	/** API で確認できたか（false ならキャッシュ） */
	confirmed: boolean;
	/** キャッシュを使った理由。confirmed が true のときは undefined */
	fallback?: "quota" | "error";
};

/** API が使えないときに、キャッシュしたセッションを信用する最大の経過時間 */
export const CACHE_MAX_AGE_MS = 12 * 60 * 60 * 1000;

/** キャッシュしたセッションがまだ信用できるか（lastConfirmedAt がちょうど 12 時間前も含む）。 */
export function isCacheFresh(s: Pick<Session, "lastConfirmedAt">, now: number = Date.now()): boolean {
	return now - Date.parse(s.lastConfirmedAt) <= CACHE_MAX_AGE_MS;
}

export class NoActiveBroadcastError extends Error {
	constructor() {
		super("配信中の配信が見つかりません");
		this.name = "NoActiveBroadcastError";
	}
}

export const QUOTA_NO_CACHE_MESSAGE =
	"YouTube API の 1 日の使用量の上限に達したため、配信の開始時刻を確認できず記録できませんでした。上限は日本時間の 17 時（米国の夏時間の間は 16 時）に戻ります";

export class QuotaExceededError extends Error {
	constructor(cause: unknown) {
		super(QUOTA_NO_CACHE_MESSAGE, { cause });
		this.name = "QuotaExceededError";
	}
}

/** PI の状態に付ける、キャッシュを使ったことの注記 */
export function fallbackNote(ctx: Pick<LiveContext, "confirmed" | "fallback" | "title">): string {
	if (ctx.confirmed) return "";
	if (ctx.fallback === "quota") return `・YouTube の使用量の上限のため配信を確認できず、「${ctx.title}」に記録`;
	return "・キャッシュ使用";
}

/** Mark キーの画像。undefined は manifest の画像 */
export function markKeyImage(ctx: Pick<LiveContext, "confirmed">): string | undefined {
	return ctx.confirmed ? undefined : "imgs/actions/mark/key-warn@2x.png";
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
		const quota = isQuotaError(e);
		if (!quota && e instanceof YouTubeApiError && (e.status === 401 || e.status === 403)) throw e;

		log(`liveBroadcasts.list failed${quota ? " (quota exceeded)" : ""}, falling back to cache: ${e}`);
		const fallback = quota ? "quota" : "error";
		if (memoryCache) return { ...memoryCache, confirmed: false, fallback };
		const s = await latestSession();
		if (s && isCacheFresh(s)) {
			return {
				broadcastId: s.broadcastId,
				title: s.title,
				actualStartTime: s.actualStartTime,
				clockSkewMs: 0,
				confirmed: false,
				fallback,
			};
		}
		throw quota ? new QuotaExceededError(e) : e;
	}
}
