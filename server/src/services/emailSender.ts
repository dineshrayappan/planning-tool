import nodemailer from 'nodemailer';

export interface EmailSendResult {
  configured: boolean;
  sent: boolean;
  recipients: string[];
  error?: string;
}

export function isEmailConfigured(): boolean {
  return Boolean(
    process.env.SMTP_HOST &&
      process.env.SMTP_USER &&
      process.env.SMTP_PASS
  );
}

export async function sendAlertEmail(params: {
  to?: string[];
  subject: string;
  text: string;
  html?: string;
}): Promise<EmailSendResult> {
  const defaultList = String(process.env.ALERT_EMAIL_TO || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const recipients = Array.from(
    new Set([...(params.to || []).map((s) => s.trim()).filter(Boolean), ...defaultList])
  );

  if (!isEmailConfigured()) {
    return {
      configured: false,
      sent: false,
      recipients,
      error: 'SMTP environment variables (SMTP_HOST, SMTP_USER, SMTP_PASS) are not configured yet.',
    };
  }

  if (recipients.length === 0) {
    return {
      configured: true,
      sent: false,
      recipients: [],
      error: 'No recipient email configured (pass recipient email or set ALERT_EMAIL_TO).',
    };
  }

  try {
    const port = Number(process.env.SMTP_PORT) || 587;
    const transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port,
      secure: port === 465,
      auth: {
        user: process.env.SMTP_USER,
        pass: process.env.SMTP_PASS,
      },
    });

    await transporter.sendMail({
      from: process.env.SMTP_FROM || process.env.SMTP_USER,
      to: recipients.join(', '),
      subject: params.subject,
      text: params.text,
      html: params.html || `<p style="font-family:sans-serif;line-height:1.5">${params.text.replace(/\n/g, '<br/>')}</p>`,
    });

    return { configured: true, sent: true, recipients };
  } catch (err: any) {
    return {
      configured: true,
      sent: false,
      recipients,
      error: err?.message || 'SMTP send failed',
    };
  }
}
