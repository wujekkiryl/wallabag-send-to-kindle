/**
 * Renders an Error's message together with its `.cause` chain (e.g. the real
 * network/SMTP error nodemailer or fetch wraps), so logs and /status show the
 * actual failure instead of a generic wrapper message.
 */
export function describeError(err: unknown): string {
  if (!(err instanceof Error)) return String(err);

  const parts = [err.message];
  const seen = new Set<unknown>([err]);
  let current: unknown = (err as Error & { cause?: unknown }).cause;

  while (current instanceof Error && !seen.has(current)) {
    parts.push(current.message);
    seen.add(current);
    current = (current as Error & { cause?: unknown }).cause;
  }

  return parts.join(": ");
}
