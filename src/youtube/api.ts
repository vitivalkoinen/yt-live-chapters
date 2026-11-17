/**
 * YouTube Data API v3 の最小ラッパー。
 * 仕様: docs/spec/youtube-api.md
 */
import type { Config } from "../config";
import { getAccessToken } from "./oauth";

const BASE = "https://www.googleapis.com/youtube/v3";
const TIMEOUT_MS = 10_000;

export class YouTubeApiError extends Error {
	// パラメータプロパティは Node の型ストリッピングで読めないので、明示して宣言する
	readonly status: number;
	readonly reason: string | undefined;

	constructor(status: number, reason: string | undefined, message: string) {
		super(message);
		this.name = "YouTubeApiError";
		this.status = status;
		this.reason = reason;
	}
}

const QUOTA_REASONS = new Set(["quotaExceeded", "dailyLimitExceeded", "rateLimitExceeded", "userRateLimitExceeded"]);

/** 使用量の超過（時間が経てば通る 403 / 429）か。認可エラーとは区別する。 */
export function isQuotaError(e: unknown): boolean {
	return e instanceof YouTubeApiError && (e.status === 403 || e.status === 429) && e.reason !== undefined && QUOTA_REASONS.has(e.reason);
}

export type ApiResult<T> = {
	data: T;
	/** レスポンスの Date ヘッダー（時計ずれの推定に使う） */
	dateHeader: string | null;
	sentAt: number;
	receivedAt: number;
};

async function request<T>(cfg: Config, method: "GET" | "PUT", path: string, query: Record<string, string>, body?: unknown): Promise<ApiResult<T>> {
	const token = await getAccessToken(cfg);
	const url = `${BASE}/${path}?${new URLSearchParams(query)}`;
	const sentAt = Date.now();
	const res = await fetch(url, {
		method,
		headers: {
			Authorization: `Bearer ${token}`,
			...(body !== undefined ? { "Content-Type": "application/json" } : {}),
		},
		body: body !== undefined ? JSON.stringify(body) : undefined,
		signal: AbortSignal.timeout(TIMEOUT_MS),
	});
	const receivedAt = Date.now();
	const json = (await res.json().catch(() => ({}))) as T & {
		error?: { message?: string; errors?: { reason?: string }[] };
	};
	if (!res.ok) {
		const reason = json.error?.errors?.[0]?.reason;
		throw new YouTubeApiError(res.status, reason, `${method} ${path} ${res.status} ${reason ?? ""}: ${json.error?.message ?? ""}`);
	}
	return { data: json, dateHeader: res.headers.get("date"), sentAt, receivedAt };
}

export type LiveBroadcast = {
	id: string;
	snippet: { title: string; actualStartTime?: string };
	status: { lifeCycleStatus: string };
};

/**
 * 自分の配信中（active）の配信を返す。複数あれば actualStartTime が一番新しいもの。
 * broadcastType=all を付けないと、既定（event）では「今すぐ配信」の配信が返らない。1 unit。
 */
export async function getActiveBroadcast(cfg: Config): Promise<ApiResult<LiveBroadcast | null>> {
	const r = await request<{ items?: LiveBroadcast[] }>(cfg, "GET", "liveBroadcasts", {
		part: "snippet,status",
		broadcastStatus: "active",
		broadcastType: "all",
		maxResults: "50",
	});
	const items = (r.data.items ?? []).filter((b) => b.snippet.actualStartTime);
	items.sort((a, b) => Date.parse(b.snippet.actualStartTime!) - Date.parse(a.snippet.actualStartTime!));
	return { ...r, data: items[0] ?? null };
}

export type VideoSnippet = {
	title: string;
	description: string;
	categoryId: string;
	tags?: string[];
	defaultLanguage?: string;
	defaultAudioLanguage?: string;
	liveBroadcastContent?: "live" | "upcoming" | "none";
};

export type Video = {
	id: string;
	snippet: VideoSnippet;
	contentDetails?: { duration?: string };
};

/** 1 unit */
export async function getVideo(cfg: Config, id: string): Promise<Video | null> {
	const r = await request<{ items?: Video[] }>(cfg, "GET", "videos", { part: "snippet,contentDetails", id });
	return r.data.items?.[0] ?? null;
}

/**
 * snippet を更新する（50 units）。snippet は丸ごと置き換わるので、
 * 書き換えない項目（title / categoryId / tags / 言語）も必ず送り返す。
 */
export async function updateVideoSnippet(cfg: Config, id: string, current: VideoSnippet, description: string): Promise<void> {
	const snippet: VideoSnippet = {
		title: current.title,
		description,
		categoryId: current.categoryId,
	};
	if (current.tags) snippet.tags = current.tags;
	if (current.defaultLanguage) snippet.defaultLanguage = current.defaultLanguage;
	if (current.defaultAudioLanguage) snippet.defaultAudioLanguage = current.defaultAudioLanguage;
	await request(cfg, "PUT", "videos", { part: "snippet" }, { id, snippet });
}

/** ISO 8601 の期間（PT1H2M3S）を秒にする。解釈できなければ undefined。 */
export function parseIsoDuration(d: string | undefined): number | undefined {
	if (!d) return undefined;
	const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(d);
	if (!m) return undefined;
	const [, dd, h, mi, s] = m.map((x) => Number(x ?? 0));
	const total = dd * 86400 + h * 3600 + mi * 60 + s;
	return total > 0 ? total : undefined;
}
