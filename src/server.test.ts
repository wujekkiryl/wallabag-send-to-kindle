import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import type * as http from "node:http";
import { createServer } from "./server.js";
import { createLogger } from "./logger.js";
import type { StatusPayload } from "./status.js";

const silentLogger = createLogger("error", () => {}, () => {});

let server: http.Server | undefined;

async function listen(deps: Parameters<typeof createServer>[0]): Promise<string> {
  server = createServer(deps);
  await new Promise<void>((resolve) => server?.listen(0, resolve));
  const { port } = server.address() as AddressInfo;
  return `http://127.0.0.1:${port}`;
}

afterEach(async () => {
  if (server) {
    await new Promise<void>((resolve) => server?.close(() => resolve()));
    server = undefined;
  }
});

describe("createServer", () => {
  it("GET /health returns 200 when checkHealth resolves true", async () => {
    const base = await listen({
      checkHealth: async () => true,
      getStatus: () => ({ lastRun: null, unsent: [] }),
      logger: silentLogger,
    });

    const res = await fetch(`${base}/health`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "ok" });
  });

  it("GET /health returns 503 when checkHealth resolves false", async () => {
    const base = await listen({
      checkHealth: async () => false,
      getStatus: () => ({ lastRun: null, unsent: [] }),
      logger: silentLogger,
    });

    const res = await fetch(`${base}/health`);
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ status: "unreachable" });
  });

  it("GET /health returns 503 when checkHealth throws", async () => {
    const base = await listen({
      checkHealth: async () => {
        throw new Error("boom");
      },
      getStatus: () => ({ lastRun: null, unsent: [] }),
      logger: silentLogger,
    });

    const res = await fetch(`${base}/health`);
    expect(res.status).toBe(503);
  });

  it("GET /status returns 200 and the exact payload when nothing is unsent", async () => {
    const payload: StatusPayload = {
      lastRun: { startedAt: "t0", finishedAt: "t1", sent: 3, failed: 0 },
      unsent: [],
    };
    const base = await listen({
      checkHealth: async () => true,
      getStatus: () => payload,
      logger: silentLogger,
    });

    const res = await fetch(`${base}/status`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(payload);
  });

  it("GET /status returns 503 (but still the exact payload) when entries are unsent", async () => {
    const payload: StatusPayload = {
      lastRun: { startedAt: "t0", finishedAt: "t1", sent: 3, failed: 1 },
      unsent: [
        {
          id: 42,
          title: "Article",
          url: "https://x/42",
          reason: "smtp_error",
          lastError: "Invalid login: 535 5.7.8",
          attempts: 2,
          lastAttemptAt: "t1",
        },
      ],
    };
    const base = await listen({
      checkHealth: async () => true,
      getStatus: () => payload,
      logger: silentLogger,
    });

    const res = await fetch(`${base}/status`);
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual(payload);
  });

  it("returns 404 for unknown routes", async () => {
    const base = await listen({
      checkHealth: async () => true,
      getStatus: () => ({ lastRun: null, unsent: [] }),
      logger: silentLogger,
    });

    const res = await fetch(`${base}/nope`);
    expect(res.status).toBe(404);
  });
});
