import { describe, expect, it, vi } from "vitest";
import { createScheduler } from "./scheduler.js";
import { createLogger } from "./logger.js";

const silentLogger = createLogger("error", () => {}, () => {});

function flush(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

describe("createScheduler", () => {
  it("does not schedule the next tick until the current tick's promise resolves", async () => {
    const { promise: tickPromise, resolve: resolveTick } = deferred<void>();
    const tick = vi.fn().mockReturnValue(tickPromise);
    const setTimeoutFn = vi.fn();
    const clearTimeoutFn = vi.fn();
    const scheduler = createScheduler({ intervalMs: 1000, tick, logger: silentLogger, setTimeoutFn, clearTimeoutFn });

    scheduler.start();
    await flush();

    expect(tick).toHaveBeenCalledTimes(1);
    expect(setTimeoutFn).not.toHaveBeenCalled();
    expect(scheduler.isRunning()).toBe(true);

    resolveTick();
    await flush();

    expect(setTimeoutFn).toHaveBeenCalledTimes(1);
    expect(setTimeoutFn).toHaveBeenCalledWith(expect.any(Function), 1000);
    expect(scheduler.isRunning()).toBe(false);
  });

  it("never invokes tick again while one is already in flight", async () => {
    const { promise: tickPromise, resolve: resolveTick } = deferred<void>();
    const tick = vi.fn().mockReturnValue(tickPromise);
    const scheduler = createScheduler({
      intervalMs: 1000,
      tick,
      logger: silentLogger,
      setTimeoutFn: vi.fn(),
      clearTimeoutFn: vi.fn(),
    });

    scheduler.start();
    await flush();
    scheduler.start(); // second call while the first tick is still in flight
    await flush();

    expect(tick).toHaveBeenCalledTimes(1);
    resolveTick();
    await flush();
  });

  it("stop() prevents scheduling a next tick once the current one resolves", async () => {
    const { promise: tickPromise, resolve: resolveTick } = deferred<void>();
    const tick = vi.fn().mockReturnValue(tickPromise);
    const setTimeoutFn = vi.fn();
    const scheduler = createScheduler({
      intervalMs: 1000,
      tick,
      logger: silentLogger,
      setTimeoutFn,
      clearTimeoutFn: vi.fn(),
    });

    scheduler.start();
    await flush();
    scheduler.stop();
    resolveTick();
    await flush();

    expect(setTimeoutFn).not.toHaveBeenCalled();
  });

  it("stop() clears an already-pending timer", async () => {
    const tick = vi.fn().mockResolvedValue(undefined);
    const fakeTimer = {} as NodeJS.Timeout;
    const setTimeoutFn = vi.fn().mockReturnValue(fakeTimer);
    const clearTimeoutFn = vi.fn();
    const scheduler = createScheduler({ intervalMs: 1000, tick, logger: silentLogger, setTimeoutFn, clearTimeoutFn });

    scheduler.start();
    await flush();
    await flush();

    expect(setTimeoutFn).toHaveBeenCalledTimes(1);
    scheduler.stop();
    expect(clearTimeoutFn).toHaveBeenCalledWith(fakeTimer);
  });

  it("logs and still reschedules when the tick promise rejects", async () => {
    const tick = vi.fn().mockRejectedValue(new Error("boom"));
    const setTimeoutFn = vi.fn();
    const scheduler = createScheduler({
      intervalMs: 500,
      tick,
      logger: silentLogger,
      setTimeoutFn,
      clearTimeoutFn: vi.fn(),
    });

    scheduler.start();
    await flush();
    await flush();

    expect(setTimeoutFn).toHaveBeenCalledTimes(1);
    expect(setTimeoutFn).toHaveBeenCalledWith(expect.any(Function), 500);
  });
});
