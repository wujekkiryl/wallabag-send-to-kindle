import nodemailer from "nodemailer";

export interface MailTransporter {
  sendMail(options: {
    from: string;
    to: string;
    subject: string;
    text: string;
    attachments: { filename: string; content: Buffer }[];
  }): Promise<unknown>;
}

export interface TransportOptions {
  host: string;
  port: number;
  secure: boolean;
  auth: { user: string; pass: string };
}

export interface MailerOptions {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  password: string;
  from: string;
  transportFactory?: (opts: TransportOptions) => MailTransporter;
}

export interface SendEpubArgs {
  to: string;
  subject: string;
  filename: string;
  buffer: Buffer;
}

export interface Mailer {
  sendEpub(args: SendEpubArgs): Promise<void>;
}

export class SmtpError extends Error {
  constructor(
    message: string,
    public readonly cause?: unknown,
  ) {
    super(message);
    this.name = "SmtpError";
  }
}

export function createMailer(opts: MailerOptions): Mailer {
  const factory = opts.transportFactory ?? ((transportOpts: TransportOptions) => nodemailer.createTransport(transportOpts));
  const transporter = factory({
    host: opts.host,
    port: opts.port,
    secure: opts.secure,
    auth: { user: opts.user, pass: opts.password },
  });

  return {
    async sendEpub({ to, subject, filename, buffer }) {
      try {
        await transporter.sendMail({
          from: opts.from,
          to,
          subject,
          // A plain-text body is required, not cosmetic: with only a single
          // attachment and no body, nodemailer collapses the message into one
          // non-multipart part (Content-Type becomes the attachment's own
          // type) instead of multipart/mixed with a real attachment part.
          // Amazon's Send-to-Kindle ingestion then finds no attachment at all
          // and bounces with "E009 - No Attachment". A body forces the
          // proper multipart structure on every send.
          text: "Sent by wallabag-send-to-kindle.",
          attachments: [{ filename, content: buffer }],
        });
      } catch (err) {
        throw new SmtpError(`Failed to send "${filename}" to ${to}`, err);
      }
    },
  };
}
