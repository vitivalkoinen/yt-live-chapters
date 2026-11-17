/**
 * データフォルダ（トークン・セッション JSON）の読み書き。
 * 仕様: docs/spec/storage.md
 */
import { mkdir, readFile, readdir, rename, rm, unlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import type { Mark } from "./chapters";
import { sessionFilesToPrune, type SessionFileEntry } from "./session-prune";

export type Session = {
	broadcastId: string;
	title: string;
	/** ISO 8601 */
	actualStartTime: string;
	marks: Mark[];
	/** 前回概要欄に書き込んだブロック。未反映なら null */
	publishedBlock: string | null;
	/** 最後に Publish が成功したときの動画の長さ（秒）。古いセッションには無い */
	durationSec?: number | null;
	/** 最後に API で「配信中」と確認できた時刻 (ISO 8601) */
	lastConfirmedAt: string;
};

export type StoredToken = {
	access_token: string;
	refresh_token: string;
	/** access_token の有効期限 (epoch ms) */
	expires_at: number;
	scope?: string;
	/** このトークンを発行したクライアントの ID。古い token.json には無い */
	client_id?: string;
};

export function dataDir(): string {
	if (process.platform === "win32") {
		const base = process.env.APPDATA ?? path.join(os.homedir(), "AppData", "Roaming");
		return path.join(base, "yt-live-chapters");
	}
	if (process.platform === "darwin") {
		return path.join(os.homedir(), "Library", "Application Support", "yt-live-chapters");
	}
	return path.join(process.env.XDG_DATA_HOME ?? path.join(os.homedir(), ".local", "share"), "yt-live-chapters");
}

export const sessionsDir = () => path.join(dataDir(), "sessions");
const tokenPath = () => path.join(dataDir(), "token.json");

/** 書き込み途中で落ちても壊れないよう、一時ファイルに書いてから rename する。 */
async function writeJsonAtomic(file: string, data: unknown): Promise<void> {
	await mkdir(path.dirname(file), { recursive: true });
	const tmp = `${file}.${process.pid}.tmp`;
	await writeFile(tmp, JSON.stringify(data, null, 2) + "\n", "utf8");
	await rename(tmp, file);
}

async function readJson<T>(file: string): Promise<T | null> {
	try {
		return JSON.parse(await readFile(file, "utf8")) as T;
	} catch (e) {
		if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
		throw e;
	}
}

/** セッション更新を直列化する（連打で書き込みが失われないように）。 */
let queue: Promise<unknown> = Promise.resolve();
function serialize<T>(fn: () => Promise<T>): Promise<T> {
	const p = queue.then(fn, fn);
	queue = p.catch(() => undefined);
	return p;
}

function safeId(id: string): string {
	if (!/^[A-Za-z0-9_-]+$/.test(id)) throw new Error(`invalid broadcast id: ${id}`);
	return id;
}

export async function loadSession(broadcastId: string): Promise<Session | null> {
	return readJson<Session>(path.join(sessionsDir(), `${safeId(broadcastId)}.json`));
}

export async function saveSession(s: Session): Promise<void> {
	await writeJsonAtomic(path.join(sessionsDir(), `${safeId(s.broadcastId)}.json`), s);
}

/** セッションを読み込み（無ければ init で作り）、mutate を適用して保存する。 */
export function updateSession(broadcastId: string, init: () => Session, mutate: (s: Session) => void): Promise<Session> {
	return serialize(async () => {
		const s = (await loadSession(broadcastId)) ?? init();
		mutate(s);
		await saveSession(s);
		return s;
	});
}

/** 残すセッションのファイル数 */
export const SESSION_KEEP = 20;

export type PruneOptions = {
	/** 既定 SESSION_KEEP */
	keep?: number;
	/** 消さないファイルの broadcastId（拡張子なし） */
	protect?: string[];
	/** ファイルを消す。既定: unlink */
	remove?: (file: string) => Promise<void>;
	/** 失敗のログ。既定は何もしない（ファイル名とエラーコードだけを出す） */
	log?: (msg: string) => void;
};

const errCode = (e: unknown): string => String((e as NodeJS.ErrnoException)?.code ?? "unknown");

/** 古いセッションのファイルを消し、新しい keep 件を残す。reject しない。updateSession と同じキューで実行する。 */
export function pruneSessions(opts: PruneOptions = {}): Promise<{ deleted: string[]; failed: string[] }> {
	const { keep = SESSION_KEEP, protect = [], remove = (f: string) => unlink(f), log = () => {} } = opts;
	return serialize(async () => {
		const deleted: string[] = [];
		const failed: string[] = [];
		try {
			const dir = sessionsDir();
			let names: string[];
			try {
				names = await readdir(dir);
			} catch (e) {
				if (errCode(e) !== "ENOENT") log(`セッションフォルダを読めませんでした: ${errCode(e)}`);
				return { deleted, failed };
			}
			const entries: SessionFileEntry[] = [];
			for (const name of names) {
				if (!name.endsWith(".json")) continue;
				const s = await readJson<unknown>(path.join(dir, name)).catch(() => null);
				if (s === null || typeof s !== "object" || Array.isArray(s)) continue;
				entries.push({ name, actualStartTime: (s as { actualStartTime?: unknown }).actualStartTime });
			}
			for (const name of sessionFilesToPrune(entries, keep, protect.map((id) => `${id}.json`))) {
				try {
					await remove(path.join(dir, name));
					deleted.push(name);
				} catch (e) {
					if (errCode(e) === "ENOENT") continue;
					log(`セッションの削除に失敗: ${name} (${errCode(e)})`);
					failed.push(name);
				}
			}
		} catch (e) {
			log(`セッションの削除に失敗: ${errCode(e)}`);
		}
		return { deleted, failed };
	});
}

/** actualStartTime が一番新しいセッション。 */
export async function latestSession(): Promise<Session | null> {
	let names: string[];
	try {
		names = await readdir(sessionsDir());
	} catch (e) {
		if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
		throw e;
	}
	let best: Session | null = null;
	for (const n of names) {
		if (!n.endsWith(".json")) continue;
		const s = await readJson<Session>(path.join(sessionsDir(), n)).catch(() => null);
		if (!s?.actualStartTime) continue;
		if (!best || Date.parse(s.actualStartTime) > Date.parse(best.actualStartTime)) best = s;
	}
	return best;
}

export async function loadToken(): Promise<StoredToken | null> {
	return readJson<StoredToken>(tokenPath());
}

export async function saveToken(t: StoredToken): Promise<void> {
	await writeJsonAtomic(tokenPath(), t);
}

export async function deleteToken(): Promise<void> {
	await rm(tokenPath(), { force: true });
}
