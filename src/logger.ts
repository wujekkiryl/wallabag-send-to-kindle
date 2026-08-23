export type LogLevel = "debug" | "info" | "warn" | "error";

const LEVELS: Record<LogLevel, number> = {
  debug: 0,
  info: 1,
  warn: 2,
  error: 3,
};

const REDACT_KEY_PATTERN = /password|secret|token/i;
const REDACTED = "[REDACTED]";

export type LogFields = Record<string, unknown>;

export interface Logger {
  debug(msg: string, fields?: LogFields): void;
  info(msg: string, fields?: LogFields): void;
  warn(msg: string, fields?: LogFields): void;
  error(msg: string, fields?: LogFields): void;
}

function redact(fields: LogFields | undefined): LogFields | undefined {
  if (!fields) return fields;
  const out: LogFields = {};
  for (const [key, value] of Object.entries(fields)) {
    out[key] = REDACT_KEY_PATTERN.test(key) ? REDACTED : value;
  }
  return out;
}

export function createLogger(
  minLevel: LogLevel,
  outSink: (line: string) => void = (line) => console.log(line),
  errSink: (line: string) => void = (line) => console.error(line),
): Logger {
  const minRank = LEVELS[minLevel];

  function write(sink: (line: string) => void, level: LogLevel, msg: string, fields?: LogFields): void {
    if (LEVELS[level] < minRank) return;
    const line = JSON.stringify({
      ts: new Date().toISOString(),
      level,
      msg,
      ...redact(fields),
    });
    sink(line);
  }

  return {
    debug: (msg, fields) => write(outSink, "debug", msg, fields),
    info: (msg, fields) => write(outSink, "info", msg, fields),
    warn: (msg, fields) => write(errSink, "warn", msg, fields),
    error: (msg, fields) => write(errSink, "error", msg, fields),
  };
}
