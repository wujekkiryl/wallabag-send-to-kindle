import { describe, expect, it } from "vitest";
import { createLogger } from "./logger.js";

function collector() {
  const lines: string[] = [];
  return { sink: (line: string) => lines.push(line), lines };
}

describe("createLogger", () => {
  it("redacts fields whose key looks like a secret", () => {
    const out = collector();
    const logger = createLogger("debug", out.sink, out.sink);

    logger.info("auth.token_refreshed", {
      access_token: "abc123",
      client_secret: "shh",
      refresh_token: "def456",
      password: "hunter2",
      entryId: 42,
    });

    expect(out.lines).toHaveLength(1);
    const parsed = JSON.parse(out.lines[0] ?? "{}");
    expect(parsed.access_token).toBe("[REDACTED]");
    expect(parsed.client_secret).toBe("[REDACTED]");
    expect(parsed.refresh_token).toBe("[REDACTED]");
    expect(parsed.password).toBe("[REDACTED]");
    expect(parsed.entryId).toBe(42);
    expect(out.lines[0]).not.toContain("abc123");
    expect(out.lines[0]).not.toContain("hunter2");
  });

  it("filters out messages below the configured level", () => {
    const out = collector();
    const logger = createLogger("warn", out.sink, out.sink);

    logger.debug("should not appear");
    logger.info("should not appear either");
    logger.warn("should appear");

    expect(out.lines).toHaveLength(1);
    expect(JSON.parse(out.lines[0] ?? "{}").msg).toBe("should appear");
  });

  it("includes a timestamp and level on every line", () => {
    const out = collector();
    const logger = createLogger("debug", out.sink, out.sink);

    logger.error("something.failed");

    const parsed = JSON.parse(out.lines[0] ?? "{}");
    expect(parsed.level).toBe("error");
    expect(() => new Date(parsed.ts).toISOString()).not.toThrow();
  });

  it("routes warn/error to the error sink and debug/info to the out sink", () => {
    const outLines: string[] = [];
    const errLines: string[] = [];
    const logger = createLogger("debug", (l) => outLines.push(l), (l) => errLines.push(l));

    logger.info("info-msg");
    logger.warn("warn-msg");
    logger.error("error-msg");

    expect(outLines).toHaveLength(1);
    expect(errLines).toHaveLength(2);
  });
});
