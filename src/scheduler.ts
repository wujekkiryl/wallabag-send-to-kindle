import type { Logger } from "./logger.js";

export interface SchedulerOptions {
  intervalMs: number;
  tick: () => Promise<unknown>;
  logger: Logger;
  setTimeoutFn?: (fn: () => void, ms: number) => NodeJS.Timeout;
  clearTimeoutFn?: (timer: NodeJS.Timeout) => void;
}

export interface Scheduler {
  start(): void;
  stop(): void;
  isRunning(): boolean;
}

export function createScheduler(opts: SchedulerOptions): Scheduler {
  const setTimeoutFn = opts.setTimeoutFn ?? setTimeout;
  const clearTimeoutFn = opts.clearTimeoutFn ?? clearTimeout;

  let inFlight = false;
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;

  async function runOnce(): Promise<void> {
    if (inFlight) {
      opts.logger.warn("scheduler.skip_overlap");
      return;
    }
    inFlight = true;
    try {
      await opts.tick();
    } catch (err) {
      opts.logger.error("scheduler.tick_failed", { error: String(err) });
    } finally {
      inFlight = false;
      // Scheduling the next tick only happens here, after `tick()` has fully
      // settled — there is no code path that can schedule a new timer while a
      // tick is still in progress, so ticks structurally cannot overlap.
      if (!stopped) {
        timer = setTimeoutFn(() => {
          void runOnce();
        }, opts.intervalMs);
      }
    }
  }

  return {
    start(): void {
      void runOnce();
    },
    stop(): void {
      stopped = true;
      if (timer) {
        clearTimeoutFn(timer);
        timer = undefined;
      }
    },
    isRunning: () => inFlight,
  };
}
