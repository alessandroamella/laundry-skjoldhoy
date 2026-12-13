import { test, expect, setSystemTime, afterEach } from "bun:test";
import { SwrCache } from "./cache.ts";

afterEach(() => setSystemTime());

function counter() {
  let calls = 0;
  const load = async () => {
    calls++;
    await Bun.sleep(20);
    return calls;
  };
  return { load, calls: () => calls };
}

test("concurrent cold requests share one upstream load", async () => {
  const c = counter();
  const cache = new SwrCache(c.load, 60_000);
  const results = await Promise.all(Array.from({ length: 100 }, () => cache.get()));
  expect(c.calls()).toBe(1);
  expect(new Set(results.map((r) => r.data))).toEqual(new Set([1]));
});

test("fresh within ttl: no reload", async () => {
  const c = counter();
  const cache = new SwrCache(c.load, 60_000);
  await cache.get();
  setSystemTime(Date.now() + 59_000);
  await cache.get();
  expect(c.calls()).toBe(1);
});

test("stale: serves old data instantly, refreshes once in background", async () => {
  const c = counter();
  const cache = new SwrCache(c.load, 60_000);
  await cache.get();
  setSystemTime(Date.now() + 61_000);
  const stale = await Promise.all(Array.from({ length: 50 }, () => cache.get()));
  expect(stale.every((s) => s.data === 1)).toBe(true);
  await Bun.sleep(40);
  expect(c.calls()).toBe(2);
  expect((await cache.get()).data).toBe(2);
});

test("upstream failure keeps serving last good data", async () => {
  let fail = false;
  const cache = new SwrCache(async () => {
    if (fail) throw new Error("boom");
    return "ok";
  }, 1000, 1000);
  await cache.get();
  fail = true;
  setSystemTime(Date.now() + 5000); // past maxStale -> awaits refresh, which fails
  const s = await cache.get();
  expect(s.data).toBe("ok");
  expect(s.error).toBe("boom");
});

test("strict get waits for a refresh instead of serving stale data", async () => {
  let n = 0;
  const c = new SwrCache(async () => ++n, 10, 60_000);
  expect((await c.get()).data).toBe(1);
  await Bun.sleep(20);
  expect((await c.get({ strict: true })).data).toBe(2);
  expect((await c.get({ strict: true })).data).toBe(2); // still fresh: no new upstream call
});
