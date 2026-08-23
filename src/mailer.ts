import nodemailer from "nodemailer";

export interface MailTransporter {
  sendMail(options: {
    from: string;
    to: string;
    subject: string;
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
          attachments: [{ filename, content: buffer }],
        });
      } catch (err) {
        throw new SmtpError(`Failed to send "${filename}" to ${to}`, err);
      }
    },
  };
}
