import type { LogLevel } from "./logger.js";

export interface Config {
  wallabagUrl: string;
  wallabagClientId: string;
  wallabagClientSecret: string;
  wallabagUsername: string;
  wallabagPassword: string;
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  smtpUser: string;
  smtpPassword: string;
  smtpFrom: string;
  kindleEmail: string;
  sourceTag: string;
  sentTag: string;
  pollIntervalMinutes: number;
  maxAttachmentMb: number;
  sendDelayMs: number;
  appPort: number;
  logLevel: LogLevel;
}

export class ConfigError extends Error {
  constructor(public readonly problems: string[]) {
    super(`Invalid configuration:\n- ${problems.join("\n- ")}`);
    this.name = "ConfigError";
  }
}

const LOG_LEVELS: LogLevel[] = ["debug", "info", "warn", "error"];
const EMAIL_PATTERN = /^\S+@\S+\.\S+$/;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const problems: string[] = [];

  function str(key: string, opts: { required?: boolean; default?: string } = {}): string {
    const raw = env[key];
    if (raw === undefined) {
      if (opts.required) {
        problems.push(`${key} is required`);
        return "";
      }
      return opts.default ?? "";
    }
    if (opts.required && raw.trim() === "") {
      problems.push(`${key} is required`);
      return "";
    }
    return raw;
  }

  function url(key: string, opts: { required?: boolean } = {}): string {
    const value = str(key, opts);
    if (value === "") return value;
    try {
      new URL(value);
    } catch {
      problems.push(`${key} must be a valid URL (got "${value}")`);
    }
    return value;
  }

  function email(key: string, opts: { required?: boolean } = {}): string {
    const value = str(key, opts);
    if (value === "") return value;
    if (!EMAIL_PATTERN.test(value)) {
      problems.push(`${key} must look like an email address (got "${value}")`);
    }
    return value;
  }

  function int(key: string, defaultValue: number): number {
    const raw = env[key];
    if (raw === undefined) return defaultValue;
    const parsed = Number(raw);
    if (!Number.isFinite(parsed) || !Number.isInteger(parsed) || parsed <= 0) {
      problems.push(`${key} must be a positive integer (got "${raw}")`);
      return defaultValue;
    }
    return parsed;
  }

  function bool(key: string, defaultValue: boolean): boolean {
    const raw = env[key];
    if (raw === undefined) return defaultValue;
    if (raw.toLowerCase() === "true") return true;
    if (raw.toLowerCase() === "false") return false;
    problems.push(`${key} must be "true" or "false" (got "${raw}")`);
    return defaultValue;
  }

  function logLevel(key: string, defaultValue: LogLevel): LogLevel {
    const raw = env[key];
    if (raw === undefined) return defaultValue;
    if ((LOG_LEVELS as string[]).includes(raw)) return raw as LogLevel;
    problems.push(`${key} must be one of ${LOG_LEVELS.join(", ")} (got "${raw}")`);
    return defaultValue;
  }

  const config: Config = {
    wallabagUrl: url("WALLABAG_URL", { required: true }),
    wallabagClientId: str("WALLABAG_CLIENT_ID", { required: true }),
    wallabagClientSecret: str("WALLABAG_CLIENT_SECRET", { required: true }),
    wallabagUsername: str("WALLABAG_USERNAME", { required: true }),
    wallabagPassword: str("WALLABAG_PASSWORD", { required: true }),
    smtpHost: str("SMTP_HOST", { required: true }),
    smtpPort: int("SMTP_PORT", 587),
    smtpSecure: bool("SMTP_SECURE", false),
    smtpUser: str("SMTP_USER", { required: true }),
    smtpPassword: str("SMTP_PASSWORD", { required: true }),
    smtpFrom: email("SMTP_FROM", { required: true }),
    kindleEmail: email("KINDLE_EMAIL", { required: true }),
    sourceTag: str("SOURCE_TAG", { default: "kindle" }),
    sentTag: str("SENT_TAG", { default: "sent-to-kindle" }),
    pollIntervalMinutes: int("POLL_INTERVAL_MINUTES", 15),
    maxAttachmentMb: int("MAX_ATTACHMENT_MB", 50),
    sendDelayMs: int("SEND_DELAY_MS", 1000),
    appPort: int("APP_PORT", 8080),
    logLevel: logLevel("LOG_LEVEL", "info"),
  };

  if (config.sourceTag.trim() === "") {
    problems.push("SOURCE_TAG must not be empty (it identifies the work queue)");
  }

  if (problems.length > 0) {
    throw new ConfigError(problems);
  }

  return config;
}
