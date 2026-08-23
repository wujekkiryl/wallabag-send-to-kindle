import { describe, expect, it } from "vitest";
import { ConfigError, loadConfig } from "./config.js";

function validEnv(overrides: Record<string, string | undefined> = {}): NodeJS.ProcessEnv {
  return {
    WALLABAG_URL: "https://wallabag.example.com",
    WALLABAG_CLIENT_ID: "client-id",
    WALLABAG_CLIENT_SECRET: "client-secret",
    WALLABAG_USERNAME: "user",
    WALLABAG_PASSWORD: "pass",
    SMTP_HOST: "smtp.example.com",
    SMTP_USER: "smtp-user",
    SMTP_PASSWORD: "smtp-pass",
    SMTP_FROM: "sender@example.com",
    KINDLE_EMAIL: "me@kindle.com",
    ...overrides,
  };
}

describe("loadConfig", () => {
  it("loads a fully valid environment and applies defaults", () => {
    const config = loadConfig(validEnv());

    expect(config.wallabagUrl).toBe("https://wallabag.example.com");
    expect(config.sourceTag).toBe("kindle");
    expect(config.sentTag).toBe("sent-to-kindle");
    expect(config.smtpPort).toBe(587);
    expect(config.smtpSecure).toBe(false);
    expect(config.pollIntervalMinutes).toBe(15);
    expect(config.maxAttachmentMb).toBe(50);
    expect(config.sendDelayMs).toBe(1000);
    expect(config.appPort).toBe(8080);
    expect(config.logLevel).toBe("info");
  });

  it("allows SENT_TAG to be explicitly empty (meaning: just remove SOURCE_TAG)", () => {
    const config = loadConfig(validEnv({ SENT_TAG: "" }));
    expect(config.sentTag).toBe("");
  });

  it("aggregates every missing required var into a single ConfigError", () => {
    let caught: unknown;
    try {
      loadConfig({});
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(ConfigError);
    const err = caught as ConfigError;
    const required = [
      "WALLABAG_URL",
      "WALLABAG_CLIENT_ID",
      "WALLABAG_CLIENT_SECRET",
      "WALLABAG_USERNAME",
      "WALLABAG_PASSWORD",
      "SMTP_HOST",
      "SMTP_USER",
      "SMTP_PASSWORD",
      "SMTP_FROM",
      "KINDLE_EMAIL",
    ];
    for (const key of required) {
      expect(err.problems.some((p) => p.includes(key))).toBe(true);
    }
    expect(err.problems.length).toBeGreaterThanOrEqual(required.length);
  });

  it("rejects a malformed URL, malformed email, non-numeric int, and invalid bool all in one pass", () => {
    let caught: unknown;
    try {
      loadConfig(
        validEnv({
          WALLABAG_URL: "not-a-url",
          KINDLE_EMAIL: "not-an-email",
          SMTP_PORT: "not-a-number",
          SMTP_SECURE: "maybe",
        }),
      );
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(ConfigError);
    const err = caught as ConfigError;
    expect(err.problems.some((p) => p.includes("WALLABAG_URL"))).toBe(true);
    expect(err.problems.some((p) => p.includes("KINDLE_EMAIL"))).toBe(true);
    expect(err.problems.some((p) => p.includes("SMTP_PORT"))).toBe(true);
    expect(err.problems.some((p) => p.includes("SMTP_SECURE"))).toBe(true);
  });

  it("rejects an explicitly empty SOURCE_TAG", () => {
    let caught: unknown;
    try {
      loadConfig(validEnv({ SOURCE_TAG: "" }));
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(ConfigError);
    expect((caught as ConfigError).problems.some((p) => p.includes("SOURCE_TAG"))).toBe(true);
  });

  it("rejects an invalid LOG_LEVEL", () => {
    let caught: unknown;
    try {
      loadConfig(validEnv({ LOG_LEVEL: "verbose" }));
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(ConfigError);
    expect((caught as ConfigError).problems.some((p) => p.includes("LOG_LEVEL"))).toBe(true);
  });
});
