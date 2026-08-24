import { describe, expect, it, vi } from "vitest";
import { runTick, sanitizeFilename, type ProcessorConfig } from "./processor.js";
import { SmtpError } from "./mailer.js";
import { WallabagApiError, type WallabagEntry } from "./wallabag.js";
import { createStatusStore } from "./status.js";
import { createLogger } from "./logger.js";

const silentLogger = createLogger("error", () => {}, () => {});

function entry(id: number, tags: { id: number; label: string; slug: string }[] = [{ id: 100 + id, label: "kindle", slug: "kindle" }]): WallabagEntry {
  return { id, title: `Entry ${id}`, url: `https://example.com/${id}`, tags };
}

function baseConfig(overrides: Partial<ProcessorConfig> = {}): ProcessorConfig {
  return {
    sourceTag: "kindle",
    sentTag: "sent-to-kindle",
    maxAttachmentMb: 50,
    sendDelayMs: 1000,
    kindleEmail: "me@kindle.com",
    ...overrides,
  };
}

function fakeWallabag(entries: WallabagEntry[]) {
  return {
    ensureToken: vi.fn(),
    isReachable: vi.fn(),
    listByTag: vi.fn().mockResolvedValue(entries),
    downloadEpub: vi.fn().mockResolvedValue({ buffer: Buffer.from("epub"), sizeBytes: 10 }),
    addTag: vi.fn().mockResolvedValue(undefined),
    removeTag: vi.fn().mockResolvedValue(undefined),
    findTagId: (e: WallabagEntry, label: string) => e.tags.find((t) => t.label === label)?.id,
  };
}

function fakeMailer() {
  return { sendEpub: vi.fn().mockResolvedValue(undefined) };
}

const instantSleep = async () => {};

describe("runTick", () => {
  it("isolates one bad entry from the batch, leaving its SOURCE_TAG untouched", async () => {
    const entries = [entry(1), entry(2), entry(3)];
    const wallabag = fakeWallabag(entries);
    wallabag.downloadEpub.mockImplementation(async (id: number) => {
      if (id === 2) throw new WallabagApiError("boom", 500);
      return { buffer: Buffer.from("epub"), sizeBytes: 10 };
    });
    const mailer = fakeMailer();
    const status = createStatusStore();

    const result = await runTick({
      wallabag,
      mailer,
      status,
      logger: silentLogger,
      config: baseConfig(),
      sleep: instantSleep,
    });

    expect(result.sent).toBe(2);
    expect(result.failed).toBe(1);
    expect(wallabag.removeTag).not.toHaveBeenCalledWith(2, expect.anything());
    expect(status.getStatus().unsent.map((e) => e.id)).toEqual([2]);
    expect(status.getStatus().unsent[0]?.reason).toBe("wallabag_error");
  });

  it("skips attachments over MAX_ATTACHMENT_MB with reason too_large, without sending or tagging", async () => {
    const entries = [entry(1)];
    const wallabag = fakeWallabag(entries);
    wallabag.downloadEpub.mockResolvedValue({ buffer: Buffer.alloc(0), sizeBytes: 60 * 1024 * 1024 });
    const mailer = fakeMailer();
    const status = createStatusStore();

    const result = await runTick({
      wallabag,
      mailer,
      status,
      logger: silentLogger,
      config: baseConfig({ maxAttachmentMb: 50 }),
      sleep: instantSleep,
    });

    expect(result.sent).toBe(0);
    expect(result.failed).toBe(1);
    expect(mailer.sendEpub).not.toHaveBeenCalled();
    expect(wallabag.addTag).not.toHaveBeenCalled();
    expect(wallabag.removeTag).not.toHaveBeenCalled();
    expect(status.getStatus().unsent[0]?.reason).toBe("too_large");
    expect(status.getStatus().unsent[0]?.lastError).toContain("60.0MB");
  });

  it("leaves SOURCE_TAG in place when SMTP fails, classifying the reason as smtp_error", async () => {
    const entries = [entry(1)];
    const wallabag = fakeWallabag(entries);
    const mailer = fakeMailer();
    mailer.sendEpub.mockRejectedValue(new SmtpError('Failed to send "entry-1.epub" to me@kindle.com', new Error("Invalid login: 535 5.7.8")));
    const status = createStatusStore();

    const result = await runTick({
      wallabag,
      mailer,
      status,
      logger: silentLogger,
      config: baseConfig(),
      sleep: instantSleep,
    });

    expect(result.failed).toBe(1);
    expect(wallabag.addTag).not.toHaveBeenCalled();
    expect(wallabag.removeTag).not.toHaveBeenCalled();
    expect(status.getStatus().unsent[0]?.reason).toBe("smtp_error");
    expect(status.getStatus().unsent[0]?.lastError).toBe(
      'Failed to send "entry-1.epub" to me@kindle.com: Invalid login: 535 5.7.8',
    );
  });

  it("adds SENT_TAG then removes SOURCE_TAG when SENT_TAG is set", async () => {
    const entries = [entry(1)];
    const wallabag = fakeWallabag(entries);
    const mailer = fakeMailer();
    const status = createStatusStore();
    const callOrder: string[] = [];
    wallabag.addTag.mockImplementation(async () => {
      callOrder.push("addTag");
    });
    wallabag.removeTag.mockImplementation(async () => {
      callOrder.push("removeTag");
    });

    await runTick({
      wallabag,
      mailer,
      status,
      logger: silentLogger,
      config: baseConfig({ sentTag: "sent-to-kindle" }),
      sleep: instantSleep,
    });

    expect(callOrder).toEqual(["addTag", "removeTag"]);
    expect(wallabag.addTag).toHaveBeenCalledWith(1, "sent-to-kindle");
    expect(wallabag.removeTag).toHaveBeenCalledWith(1, 101);
  });

  it("only removes SOURCE_TAG (no addTag) when SENT_TAG is empty", async () => {
    const entries = [entry(1)];
    const wallabag = fakeWallabag(entries);
    const mailer = fakeMailer();
    const status = createStatusStore();

    await runTick({
      wallabag,
      mailer,
      status,
      logger: silentLogger,
      config: baseConfig({ sentTag: "" }),
      sleep: instantSleep,
    });

    expect(wallabag.addTag).not.toHaveBeenCalled();
    expect(wallabag.removeTag).toHaveBeenCalledWith(1, 101);
  });

  it("clears a previously-unsent entry once it succeeds on a later tick", async () => {
    const entries = [entry(1)];
    const wallabag = fakeWallabag(entries);
    const mailer = fakeMailer();
    const status = createStatusStore();
    status.recordUnsent({ id: 1, title: "Entry 1", url: "https://example.com/1", reason: "smtp_error", lastError: "boom" });

    await runTick({
      wallabag,
      mailer,
      status,
      logger: silentLogger,
      config: baseConfig(),
      sleep: instantSleep,
    });

    expect(status.getStatus().unsent).toEqual([]);
  });

  it("waits SEND_DELAY_MS between every entry, success or failure alike", async () => {
    const entries = [entry(1), entry(2)];
    const wallabag = fakeWallabag(entries);
    wallabag.downloadEpub.mockImplementation(async (id: number) => {
      if (id === 2) throw new Error("boom");
      return { buffer: Buffer.from("epub"), sizeBytes: 10 };
    });
    const mailer = fakeMailer();
    const status = createStatusStore();
    const sleep = vi.fn().mockResolvedValue(undefined);

    await runTick({ wallabag, mailer, status, logger: silentLogger, config: baseConfig(), sleep });

    expect(sleep).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledWith(1000);
  });

  it("sends with a filename derived from the article title, not the entry id", async () => {
    const entries = [{ ...entry(1), title: "Yes you can measure engineering" }];
    const wallabag = fakeWallabag(entries);
    const mailer = fakeMailer();
    const status = createStatusStore();

    await runTick({ wallabag, mailer, status, logger: silentLogger, config: baseConfig(), sleep: instantSleep });

    expect(mailer.sendEpub).toHaveBeenCalledWith(
      expect.objectContaining({ filename: "Yes you can measure engineering.epub" }),
    );
  });
});

describe("sanitizeFilename", () => {
  it("passes a normal title through unchanged (aside from the extension)", () => {
    expect(sanitizeFilename("9 theses on AI")).toBe("9 theses on AI");
  });

  it("replaces filesystem/MIME-unsafe characters with spaces", () => {
    expect(sanitizeFilename('A/B\\C:D*E?F"G<H>I|J')).toBe("A B C D E F G H I J");
  });

  it("strips control characters, including CR/LF that could inject MIME headers", () => {
    expect(sanitizeFilename("Evil\r\nBcc: attacker@example.com")).toBe("Evil Bcc attacker@example.com");
  });

  it("collapses runs of whitespace and trims", () => {
    expect(sanitizeFilename("  too   much   space  ")).toBe("too much space");
  });

  it("truncates very long titles", () => {
    const long = "x".repeat(300);
    expect(sanitizeFilename(long).length).toBeLessThanOrEqual(120);
  });

  it("falls back to a generic name when nothing usable remains", () => {
    expect(sanitizeFilename("")).toBe("article");
    expect(sanitizeFilename("   ")).toBe("article");
    expect(sanitizeFilename("///")).toBe("article");
  });
});
