import type { Config } from "./config.js";
import { describeError } from "./errors.js";
import type { Logger } from "./logger.js";
import type { Mailer } from "./mailer.js";
import { SmtpError } from "./mailer.js";
import type { LastRun, StatusStore } from "./status.js";
import type { WallabagClient } from "./wallabag.js";
import { AuthError, RefreshRejectedError, WallabagApiError } from "./wallabag.js";

export type ProcessorConfig = Pick<
  Config,
  "sourceTag" | "sentTag" | "maxAttachmentMb" | "sendDelayMs" | "kindleEmail"
>;

export interface ProcessorDeps {
  wallabag: WallabagClient;
  mailer: Mailer;
  status: StatusStore;
  logger: Logger;
  config: ProcessorConfig;
  sleep?: (ms: number) => Promise<void>;
  now?: () => string;
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Amazon's Send-to-Kindle shows the attachment's filename (not the email
// subject or the EPUB's own metadata) as the document title in the Kindle
// library, so this needs to be the article title, not `entry-${id}`.
// Strips control characters (including CR/LF, which would otherwise let a
// crafted article title inject extra MIME headers) and filesystem-unsafe
// characters, and falls back to a generic name if nothing usable remains.
export function sanitizeFilename(title: string): string {
  const cleaned = title
    .replace(/[\x00-\x1f\x7f/\\:*?"<>|]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120)
    .trim();
  return cleaned || "article";
}

function classifyError(err: unknown): string {
  if (err instanceof SmtpError) return "smtp_error";
  if (err instanceof WallabagApiError || err instanceof AuthError || err instanceof RefreshRejectedError) {
    return "wallabag_error";
  }
  return "unknown_error";
}

export async function runTick(deps: ProcessorDeps): Promise<LastRun> {
  const nowFn = deps.now ?? (() => new Date().toISOString());
  const sleepFn = deps.sleep ?? defaultSleep;

  const startedAt = nowFn();
  const entries = await deps.wallabag.listByTag(deps.config.sourceTag);
  deps.logger.info("tick.started", { found: entries.length, tag: deps.config.sourceTag });

  let sent = 0;
  let failed = 0;

  for (const entry of entries) {
    deps.logger.info("entry.processing", { id: entry.id, title: entry.title });
    try {
      const { buffer, sizeBytes } = await deps.wallabag.downloadEpub(entry.id);
      const maxBytes = deps.config.maxAttachmentMb * 1024 * 1024;

      if (sizeBytes > maxBytes) {
        const lastError = `Attachment is ${(sizeBytes / (1024 * 1024)).toFixed(1)}MB, exceeds MAX_ATTACHMENT_MB (${deps.config.maxAttachmentMb}MB)`;
        deps.status.recordUnsent({ id: entry.id, title: entry.title, url: entry.url, reason: "too_large", lastError });
        failed++;
        deps.logger.warn("entry.skipped", { id: entry.id, reason: "too_large", sizeBytes });
        continue;
      }

      await deps.mailer.sendEpub({
        to: deps.config.kindleEmail,
        subject: entry.title,
        filename: `${sanitizeFilename(entry.title)}.epub`,
        buffer,
      });

      // Tagging only happens after SMTP has accepted the message. Any failure
      // above this point never reaches here, so SOURCE_TAG is left in place
      // for the next tick's retry as a natural consequence of ordering.
      if (deps.config.sentTag) {
        await deps.wallabag.addTag(entry.id, deps.config.sentTag);
      }
      const sourceTagId = deps.wallabag.findTagId(entry, deps.config.sourceTag);
      if (sourceTagId !== undefined) {
        await deps.wallabag.removeTag(entry.id, sourceTagId);
      }

      deps.status.clearUnsent(entry.id);
      sent++;
      deps.logger.info("entry.sent", { id: entry.id, title: entry.title, sizeBytes });
    } catch (err) {
      failed++;
      const reason = classifyError(err);
      const lastError = describeError(err);
      deps.status.recordUnsent({ id: entry.id, title: entry.title, url: entry.url, reason, lastError });
      deps.logger.error("entry.failed", { id: entry.id, reason, error: lastError });
    } finally {
      await sleepFn(deps.config.sendDelayMs);
    }
  }

  const finishedAt = nowFn();
  const lastRun: LastRun = { startedAt, finishedAt, sent, failed };
  deps.status.setLastRun(lastRun);
  deps.logger.info("tick.finished", { ...lastRun });
  return lastRun;
}
