import { describe, expect, it, vi } from "vitest";
import { createMailer, SmtpError } from "./mailer.js";

function baseOpts(transportFactory: any) {
  return {
    host: "smtp.example.com",
    port: 587,
    secure: false,
    user: "user",
    password: "pass",
    from: "sender@example.com",
    transportFactory,
  };
}

describe("createMailer", () => {
  it("resolves only after the transporter's sendMail resolves", async () => {
    const sendMail = vi.fn().mockResolvedValue({ messageId: "1" });
    const mailer = createMailer(baseOpts(() => ({ sendMail })));

    await mailer.sendEpub({
      to: "me@kindle.com",
      subject: "My Article",
      filename: "entry-1.epub",
      buffer: Buffer.from("epub-bytes"),
    });

    expect(sendMail).toHaveBeenCalledWith({
      from: "sender@example.com",
      to: "me@kindle.com",
      subject: "My Article",
      text: "Sent by wallabag-send-to-kindle.",
      attachments: [{ filename: "entry-1.epub", content: Buffer.from("epub-bytes") }],
    });
  });

  it("always includes a non-empty text body alongside the attachment", async () => {
    // Regression guard: with only an attachment and no body, nodemailer
    // collapses the message to a single non-multipart part instead of
    // multipart/mixed, and Amazon's Send-to-Kindle then reports
    // "E009 - No Attachment" because it finds no attachment part at all.
    const sendMail = vi.fn().mockResolvedValue({ messageId: "1" });
    const mailer = createMailer(baseOpts(() => ({ sendMail })));

    await mailer.sendEpub({
      to: "me@kindle.com",
      subject: "My Article",
      filename: "entry-1.epub",
      buffer: Buffer.from("epub-bytes"),
    });

    const call = sendMail.mock.calls[0]?.[0];
    expect(typeof call.text).toBe("string");
    expect(call.text.length).toBeGreaterThan(0);
  });

  it("wraps a rejected sendMail as SmtpError and propagates it", async () => {
    const sendMail = vi.fn().mockRejectedValue(new Error("smtp connection refused"));
    const mailer = createMailer(baseOpts(() => ({ sendMail })));

    await expect(
      mailer.sendEpub({
        to: "me@kindle.com",
        subject: "My Article",
        filename: "entry-1.epub",
        buffer: Buffer.from("epub-bytes"),
      }),
    ).rejects.toBeInstanceOf(SmtpError);
  });

  it("constructs the transport once via the injected factory with the given SMTP options", () => {
    const transportFactory = vi.fn().mockReturnValue({ sendMail: vi.fn() });
    createMailer(baseOpts(transportFactory));

    expect(transportFactory).toHaveBeenCalledWith({
      host: "smtp.example.com",
      port: 587,
      secure: false,
      auth: { user: "user", pass: "pass" },
    });
  });
});
