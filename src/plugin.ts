import { pathToFileURL } from "node:url";
import { mkdir } from "node:fs/promises";

import streamDeck from "@elgato/streamdeck";

import { MarkAction } from "./actions/mark";
import { PublishAction } from "./actions/publish";
import { loadConfig } from "./config";
import { errorMessage, reportStatus } from "./status";
import { dataDir } from "./store";
import { login, logout } from "./youtube/oauth";

// トークンなどの秘密情報がログに出ないよう、trace にはしない
streamDeck.logger.setLevel("info");

const markAction = new MarkAction();
const publishAction = new PublishAction();
markAction.onMarked = () => void publishAction.refresh();
streamDeck.actions.registerAction(markAction);
streamDeck.actions.registerAction(publishAction);

/** Property Inspector（ui/settings.html）からのメッセージ。仕様: docs/spec/settings.md */
type PiMessage = { event: "getStatus" | "login" | "logout" | "openDataDir" };

streamDeck.ui.onSendToPlugin<PiMessage>(async (ev) => {
	try {
		switch (ev.payload.event) {
			case "getStatus":
				await reportStatus();
				break;
			case "login":
				await reportStatus("ブラウザでログインしてください…");
				await login(await loadConfig(), (url) => streamDeck.system.openUrl(url));
				await reportStatus("ログインしました");
				break;
			case "logout":
				await logout();
				await reportStatus("ログアウトしました");
				break;
			case "openDataDir":
				await mkdir(dataDir(), { recursive: true });
				await streamDeck.system.openUrl(pathToFileURL(dataDir()).href);
				break;
		}
	} catch (e) {
		streamDeck.logger.error(e);
		await reportStatus(`エラー: ${errorMessage(e)}`);
	}
});

streamDeck.connect();
