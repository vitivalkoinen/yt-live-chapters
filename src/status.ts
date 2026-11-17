/**
 * Property Inspector に表示する状態（ログイン状態・使うクライアント・最後のメッセージ）。
 * 仕様: docs/spec/settings.md
 */
import streamDeck from "@elgato/streamdeck";

import { resolveClient } from "./client";
import { loadConfig } from "./config";
import { EMBEDDED_CLIENT } from "./embedded-client";
import { dataDir } from "./store";
import { isLoggedIn } from "./youtube/oauth";

let lastMessage = "";

export async function reportStatus(message?: string): Promise<void> {
	if (message !== undefined) {
		lastMessage = `${new Date().toLocaleTimeString()} ${message}`;
		streamDeck.logger.info(message);
	}
	const cfg = await loadConfig();
	const r = resolveClient(cfg, EMBEDDED_CLIENT);
	// PI が開いていなければ送れないが、それで問題ない
	await streamDeck.ui
		.sendToPropertyInspector({
			event: "status",
			loggedIn: await isLoggedIn(cfg),
			client: r.ok ? r.client.source : r.error,
			message: lastMessage,
			dataDir: dataDir(),
		})
		.catch(() => undefined);
}

export function errorMessage(e: unknown): string {
	return e instanceof Error ? e.message : String(e);
}
