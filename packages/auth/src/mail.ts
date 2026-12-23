import nodemailer from "nodemailer";

export interface PlatformSmtpConfig {
  readonly host: string;
  readonly port: number;
  readonly from: string;
}

export async function sendPlatformMail(
  smtp: PlatformSmtpConfig,
  input: { readonly to: string; readonly subject: string; readonly text: string },
): Promise<void> {
  const transporter = nodemailer.createTransport({
    host: smtp.host,
    port: smtp.port,
    secure: false,
  });
  await transporter.sendMail({
    from: smtp.from,
    to: input.to,
    subject: input.subject,
    text: input.text,
  });
}
