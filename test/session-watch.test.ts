// 仕様: docs/spec/publish-state.md「セッション監視モジュール」
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { createSessionWatcher } from "../src/session-watch.ts";

type Listener = (eventType: string, filename: string | null) => void;

function setup(over: Record<string, unknown> = {}) {
	const calls: string[] = [];
	const errors: unknown[] = [];
	let changes = 0;
	let listener: Listener | undefined;
	let errorListener: ((e: Error) => void) | undefined;
	let closed = 0;
	let watchCount = 0;
	const timers = new Map<number, { fn: () => void; ms: number }>();
	let nextId = 1;
	const cleared: unknown[] = [];

	const opts = {
		dir: "/d/sessions",
		onChange: () => {
			changes++;
		},
		onError: (e: unknown) => {
			errors.push(e);
		},
		mkdir: async (dir: string) => {
			calls.push(`mkdir:${dir}`);
		},
		watch: (dir: string, l: Listener) => {
			calls.push(`watch:${dir}`);
			watchCount++;
			listener = l;
			return {
				close() {
					closed++;
				},
				on(_ev: "error", fn: (e: Error) => void) {
					errorListener = fn;
				},
			};
		},
		setTimer: (fn: () => void, ms: number) => {
			const id = nextId++;
			timers.set(id, { fn, ms });
			return id;
		},
		clearTimer: (h: unknown) => {
			cleared.push(h);
			timers.delete(h as number);
		},
		...over,
	};
	const w = createSessionWatcher(opts as Parameters<typeof createSessionWatcher>[0]);
	return {
		w,
		calls,
		errors,
		timers,
		cleared,
		changes: () => changes,
		closed: () => closed,
		watchCount: () => watchCount,
		fire: (f: string | null, type = "change") => listener?.(type, f),
		emitError: (e: Error) => errorListener?.(e),
		runTimers: () => {
			for (const [id, t] of [...timers]) {
				timers.delete(id);
				t.fn();
			}
		},
	};
}

describe("createSessionWatcher: start", () => {
	it("mkdir してから watch し、active になる", async () => {
		const s = setup();
		await s.w.start();
		assert.deepEqual(s.calls, ["mkdir:/d/sessions", "watch:/d/sessions"]);
		assert.equal(s.w.active, true);
	});
	it("監視中の start では watch を再度呼ばない", async () => {
		const s = setup();
		await s.w.start();
		await s.w.start();
		assert.equal(s.watchCount(), 1);
	});
	it("mkdir が reject しても onError に渡し、resolve し、active は false", async () => {
		const err = new Error("mkdir");
		const s = setup({ mkdir: async () => Promise.reject(err) });
		await s.w.start();
		assert.deepEqual(s.errors, [err]);
		assert.equal(s.w.active, false);
	});
	it("watch が throw しても onError に渡し、resolve し、active は false", async () => {
		const err = new Error("watch");
		const s = setup({
			watch: () => {
				throw err;
			},
		});
		await s.w.start();
		assert.deepEqual(s.errors, [err]);
		assert.equal(s.w.active, false);
	});
	it("start の完了前に stop したら監視が残らない", async () => {
		const s = setup();
		const p = s.w.start();
		s.w.stop();
		await p;
		assert.equal(s.w.active, false);
		assert.equal(s.closed(), s.watchCount());
	});
});

describe("createSessionWatcher: 通知とデバウンス", () => {
	it(".json の通知で 500ms（既定）のタイマーを設定し、発火で onChange 1 回", async () => {
		const s = setup();
		await s.w.start();
		s.fire("x.json");
		assert.equal(s.timers.size, 1);
		assert.equal([...s.timers.values()][0].ms, 500);
		assert.equal(s.changes(), 0);
		s.runTimers();
		assert.equal(s.changes(), 1);
	});
	it("debounceMs を指定できる", async () => {
		const s = setup({ debounceMs: 123 });
		await s.w.start();
		s.fire("x.json");
		assert.equal([...s.timers.values()][0].ms, 123);
	});
	it("eventType（rename / change）は区別しない", async () => {
		const s = setup();
		await s.w.start();
		s.fire("x.json", "rename");
		s.runTimers();
		assert.equal(s.changes(), 1);
	});
	it("filename が null でも変更ありとみなす", async () => {
		const s = setup();
		await s.w.start();
		s.fire(null);
		assert.equal(s.timers.size, 1);
		s.runTimers();
		assert.equal(s.changes(), 1);
	});
	it(".json でないファイルは無視しタイマーを設定しない", async () => {
		const s = setup();
		await s.w.start();
		s.fire("x.json.123.tmp");
		assert.equal(s.timers.size, 0);
		assert.equal(s.changes(), 0);
	});
	it("デバウンス内の 3 回の通知は前のタイマーを取り消し、onChange は 1 回", async () => {
		const s = setup();
		await s.w.start();
		s.fire("a.json");
		s.fire("a.json");
		s.fire("a.json");
		assert.equal(s.cleared.length, 2);
		assert.equal(s.timers.size, 1);
		s.runTimers();
		assert.equal(s.changes(), 1);
	});
});

describe("createSessionWatcher: error / stop / onChange の例外", () => {
	it("ハンドルの error で close し、active が false になり、onError に渡り、待っているタイマーを取り消す", async () => {
		const s = setup();
		await s.w.start();
		s.fire("x.json");
		const err = new Error("boom");
		s.emitError(err);
		assert.equal(s.closed(), 1);
		assert.equal(s.w.active, false);
		assert.deepEqual(s.errors, [err]);
		assert.equal(s.timers.size, 0);
		assert.equal(s.changes(), 0);
	});
	it("error の後に start すると再開する", async () => {
		const s = setup();
		await s.w.start();
		s.emitError(new Error("boom"));
		await s.w.start();
		assert.equal(s.watchCount(), 2);
		assert.equal(s.w.active, true);
	});
	it("stop で close・タイマー取り消し・active false、その後の通知で onChange は呼ばれない", async () => {
		const s = setup();
		await s.w.start();
		s.fire("x.json");
		s.w.stop();
		assert.equal(s.closed(), 1);
		assert.equal(s.timers.size, 0);
		assert.equal(s.w.active, false);
		s.fire("y.json");
		s.runTimers();
		assert.equal(s.changes(), 0);
	});
	it("監視していないときの stop は何もしない", () => {
		const s = setup();
		s.w.stop();
		assert.equal(s.closed(), 0);
		assert.equal(s.cleared.length, 0);
	});
	it("onChange が throw したら onError に渡し、その後の通知でも onChange が呼ばれる", async () => {
		let n = 0;
		const err = new Error("change");
		const s = setup({
			onChange: () => {
				n++;
				if (n === 1) throw err;
			},
		});
		await s.w.start();
		s.fire("x.json");
		s.runTimers();
		assert.deepEqual(s.errors, [err]);
		s.fire("x.json");
		s.runTimers();
		assert.equal(n, 2);
	});
});
