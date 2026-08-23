import { describe, expect, it } from "vitest";
import { createStatusStore } from "./status.js";

describe("createStatusStore", () => {
  it("starts with no last run and no unsent entries", () => {
    const store = createStatusStore();
    expect(store.getStatus()).toEqual({ lastRun: null, unsent: [] });
  });

  it("stores the last run summary as-is", () => {
    const store = createStatusStore();
    const run = { startedAt: "t0", finishedAt: "t1", sent: 3, failed: 1 };
    store.setLastRun(run);
    expect(store.getStatus().lastRun).toEqual(run);
  });

  it("upserts unsent entries by id and increments attempts across calls", () => {
    let tick = 0;
    const store = createStatusStore(() => `t${tick++}`);

    store.recordUnsent({ id: 42, title: "Article", url: "https://x/42", reason: "smtp_error", lastError: "Invalid login" });
    store.recordUnsent({ id: 42, title: "Article", url: "https://x/42", reason: "smtp_error", lastError: "Invalid login" });

    const [entry] = store.getStatus().unsent;
    expect(store.getStatus().unsent).toHaveLength(1);
    expect(entry?.attempts).toBe(2);
    expect(entry?.lastAttemptAt).toBe("t1");
    expect(entry?.lastError).toBe("Invalid login");
  });

  it("removes an entry from unsent once cleared", () => {
    const store = createStatusStore();
    store.recordUnsent({ id: 1, title: "A", url: "https://x/1", reason: "wallabag_error", lastError: "boom" });
    store.recordUnsent({ id: 2, title: "B", url: "https://x/2", reason: "smtp_error", lastError: "boom" });

    store.clearUnsent(1);

    const ids = store.getStatus().unsent.map((e) => e.id);
    expect(ids).toEqual([2]);
  });
});
