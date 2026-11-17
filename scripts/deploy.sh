#!/usr/bin/env bash
# WSL から Windows 側の Stream Deck にプラグインを配置して再起動する。
# 事前に `npm run build` しておくこと（`npm run deploy` なら両方やる）。
set -euo pipefail

UUID="com.vitivalkoinen.ytlivechapters"
SRC="$(cd "$(dirname "$0")/.." && pwd)/${UUID}.sdPlugin"
WIN_USER="${WIN_USER:-$(cmd.exe /c 'echo %USERNAME%' 2>/dev/null | tr -d '\r')}"
DEST="${PLUGINS_DIR:-/mnt/c/Users/${WIN_USER}/AppData/Roaming/Elgato/StreamDeck/Plugins}/${UUID}.sdPlugin"

if [[ ! -f "${SRC}/bin/plugin.js" ]]; then
	echo "bin/plugin.js がありません。先に npm run build してください" >&2
	exit 1
fi

mkdir -p "${DEST}"
# logs はプラグイン実行中に Stream Deck が書き込むので触らない
rsync -a --delete --exclude logs/ "${SRC}/" "${DEST}/"
echo "copied to ${DEST}"

# ディープリンクでプラグインを再起動する
(cd /mnt/c && cmd.exe /c start "" "streamdeck://plugins/restart/${UUID}") || echo "再起動に失敗しました。Stream Deck を手動で再起動してください" >&2
