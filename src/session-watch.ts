/**
 * sessions/ フォルダの監視（変更をデバウンスして通知する）。SDK を持ち込まない。
 * 仕様: docs/spec/publish-state.md
 */
import { watch as fsWatch } from "node:fs";
import { mkdir } from "node:fs/promises";

export type WatchHandle = {
	close(): void;
	on(event: "error", listener: (err: Error) => void): unknown;
};
export type WatchFn = (dir: string, listener: (eventType: string, filename: string | null) => void) => WatchHandle;

export type SessionWatcherOptions = {
	dir: string;
	onChange: () => void;
	onError?: (err: unknown) => void;
	watch?: WatchFn;
	mkdir?: (dir: string) => Promise<unknown>;
	debounceMs?: number;
	setTimer?: (fn: () => void, ms: number) => unknown;
	clearTimer?: (handle: unknown) => void;
};

export function createSessionWatcher(opts: SessionWatcherOptions) {
	const onError = opts.onError ?? (() => {});
	const watch: WatchFn = opts.watch ?? ((dir, l) => fsWatch(dir, { persistent: false }, l));
	const makeDir = opts.mkdir ?? ((dir: string) => mkdir(dir, { recursive: true }));
	const debounceMs = opts.debounceMs ?? 500;
	const setTimer = opts.setTimer ?? ((fn, ms) => globalThis.setTimeout(fn, ms));
	const clearTimer = opts.clearTimer ?? ((h) => globalThis.clearTimeout(h as ReturnType<typeof setTimeout>));

	let handle: WatchHandle | undefined;
	let timer: unknown;
	let hasTimer = false;
	/** start / stop のたびに増やし、start 完了前の stop を見分ける */
	let generation = 0;
	let starting = false;

	function cancelTimer(): void {
		if (!hasTimer) return;
		clearTimer(timer);
		hasTimer = false;
	}

	function shutdown(): void {
		cancelTimer();
		const h = handle;
		handle = undefined;
		h?.close();
	}

	function fire(): void {
		hasTimer = false;
		try {
			opts.onChange();
		} catch (e) {
			onError(e);
		}
	}

	return {
		async start(): Promise<void> {
			if (handle || starting) return;
			starting = true;
			const gen = ++generation;
			try {
				await makeDir(opts.dir);
				if (gen !== generation) return;
				const h = watch(opts.dir, (_type, filename) => {
					if (h !== handle) return;
					if (filename !== null && !filename.endsWith(".json")) return;
					cancelTimer();
					timer = setTimer(fire, debounceMs);
					hasTimer = true;
				});
				handle = h;
				h.on("error", (err) => {
					if (h !== handle) return;
					shutdown();
					onError(err);
				});
			} catch (e) {
				onError(e);
			} finally {
				starting = false;
			}
		},
		stop(): void {
			generation++;
			shutdown();
		},
		get active(): boolean {
			return handle !== undefined;
		},
	};
}
