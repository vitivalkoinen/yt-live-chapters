/**
 * Property Inspector に表示する状態（ログイン状態・最後のメッセージ）。
 */
import streamDeck from "@elgato/streamdeck";

import { dataDir } from "./store";
import { isLoggedIn } from "./youtube/oauth";

let lastMessage = "";

export async function reportStatus(message?: string): Promise<void> {
	if (message !== undefined) {
		lastMessage = `${new Date().toLocaleTimeString()} ${message}`;
		streamDeck.logger.info(message);
	}
	// PI が開いていなければ送れないが、それで問題ない
	await streamDeck.ui
		.sendToPropertyInspector({
			event: "status",
			loggedIn: await isLoggedIn(),
			message: lastMessage,
			dataDir: dataDir(),
		})
		.catch(() => undefined);
}

export function errorMessage(e: unknown): string {
	return e instanceof Error ? e.message : String(e);
}
