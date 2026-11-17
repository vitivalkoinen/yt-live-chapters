import streamDeck from "@elgato/streamdeck";

/**
 * Property Inspector（sdpi-components）が書き込む global settings。
 * sdpi の textfield は文字列で保存するので、数値も文字列で来ることがある。
 * プラグイン側からは global settings を書き込まない（PI との書き戻し競合を避けるため）。
 */
export type GlobalSettings = {
	clientId?: string;
	clientSecret?: string;
	rewindSec?: string | number;
	delaySec?: string | number;
};

export type Config = {
	clientId: string;
	clientSecret: string;
	rewindSec: number;
	delaySec: number;
};

export const DEFAULT_REWIND_SEC = 5;
export const DEFAULT_DELAY_SEC = 0;

function toNumber(v: unknown, fallback: number): number {
	if (v === undefined || v === null || v === "") return fallback;
	const n = Number(v);
	return Number.isFinite(n) ? n : fallback;
}

export function parseConfig(s: GlobalSettings): Config {
	return {
		clientId: (s.clientId ?? "").trim(),
		clientSecret: (s.clientSecret ?? "").trim(),
		rewindSec: toNumber(s.rewindSec, DEFAULT_REWIND_SEC),
		delaySec: toNumber(s.delaySec, DEFAULT_DELAY_SEC),
	};
}

export async function loadConfig(): Promise<Config> {
	return parseConfig(await streamDeck.settings.getGlobalSettings<GlobalSettings>());
}
