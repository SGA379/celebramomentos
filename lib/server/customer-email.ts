// Emails to one customer that answer something they did: a reply to their contact message, a link to choose a
// new password. Sent with the same SMTP settings as the order confirmation (lib/server/order-email.ts).
//
// Only the production site writes to customers. Local development and previews use the same database, so there
// the email goes to ORDER_EMAIL_TEST_RECIPIENT (marked as a test) or nowhere.
import nodemailer from "nodemailer";
import { emailSiteUrl, escapeHtml, smtpConfig, testRecipient } from "./order-email";

// "disabled": SMTP is not set up. "test_mode": not the production site and no test inbox.
export type CustomerEmailResult = "sent" | "disabled" | "test_mode" | "failed";
type Mail = { subject: string; text: string; html: string };

export async function sendCustomerEmail(to: string, mail: Mail): Promise<CustomerEmailResult> {
  const config = smtpConfig();
  if (!config) return "disabled";
  const production = process.env.VERCEL_ENV === "production";
  const recipient = production ? to : testRecipient();
  if (!recipient) return "test_mode";
  try {
    const transport = nodemailer.createTransport({ host: config.host, port: config.port, secure: config.secure, auth: config.auth, connectionTimeout: 10_000, socketTimeout: 15_000 });
    await transport.sendMail({ from: config.from, to: recipient, ...mail, subject: `${production ? "" : "[PRUEBA] "}${mail.subject}` });
    return "sent";
  } catch (error) {
    // The address, the text and the credentials are never logged.
    console.error("Customer email failed", { reason: error instanceof Error ? error.message.replace(/\S+@\S+/g, "<address>").slice(0, 200) : "unknown" });
    return "failed";
  }
}

const paragraphs = (text: string) => text.trim().split(/\n{2,}/).map((part) => `<p style="margin:0 0 14px;font-size:15px;line-height:1.6;color:#182443">${escapeHtml(part).replace(/\n/g, "<br>")}</p>`).join("");

// The look of the order confirmation, for a short text. `extra` is HTML made here, never customer text.
function page(title: string, body: string, site: string, extra = "") {
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${escapeHtml(title)}</title></head>
<body style="margin:0;padding:0;background:#fffaf5"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#fffaf5"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;font-family:Arial,Helvetica,sans-serif">
<tr><td align="center" style="padding:8px 0 20px"><a href="${site}" style="text-decoration:none"><img src="${site}/images/logo.png" width="56" height="56" alt="Celebra Momentos" style="display:block;border:0;border-radius:50%"></a></td></tr>
<tr><td style="background:#ffffff;border:1px solid #eadbd3;border-radius:20px;padding:32px 28px"><h1 style="margin:0 0 18px;font-size:22px;line-height:1.3;color:#182443">${escapeHtml(title)}</h1>${body}${extra}</td></tr>
<tr><td align="center" style="padding:20px 12px;font-size:12px;color:#737b90"><a href="${site}" style="color:#737b90">${escapeHtml(site.replace(/^https?:\/\//, ""))}</a></td></tr>
</table></td></tr></table></body></html>`;
}

export function buildContactReplyEmail(input: { name: string; subject: string; question: string; reply: string }, site = emailSiteUrl()): Mail {
  const greeting = `Hola ${input.name.trim()}:`;
  const contact = `${site}/contact`;
  return {
    subject: `Re: ${input.subject.replace(/\s+/g, " ").trim()}`,
    text: `${greeting}\n\n${input.reply.trim()}\n\nCelebra Momentos\n\nPara escribirnos de nuevo: ${contact}\n\n— Tu mensaje —\n${input.question.trim()}\n`,
    html: page("Respuesta a tu mensaje", paragraphs(`${greeting}\n\n${input.reply}\n\nCelebra Momentos`), site, `<p style="margin:18px 0 0;font-size:13px;color:#737b90">Para escribirnos de nuevo: <a href="${contact}" style="color:#c93a50;font-weight:bold">contacto</a>.</p><div style="margin-top:22px;padding:14px 16px;border-left:4px solid #eadbd3;background:#fffaf5;font-size:13px;line-height:1.6;color:#737b90"><strong>Tu mensaje</strong><br>${escapeHtml(input.question.trim()).replace(/\n/g, "<br>")}</div>`),
  };
}

export function buildPasswordResetEmail(link: string, site = emailSiteUrl()): Mail {
  const body = "Hemos recibido una solicitud para elegir una nueva contraseña en Celebra Momentos.\n\nEl enlace funciona una sola vez y caduca en una hora.";
  const ignore = "Si no lo has pedido tú, no hagas nada: tu contraseña sigue siendo la misma.";
  return {
    subject: "Elige una nueva contraseña · Celebra Momentos",
    text: `${body}\n\n${link}\n\n${ignore}\n`,
    html: page("Elige una nueva contraseña", paragraphs(body), site, `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 22px"><tr><td style="border-radius:999px;background:#182443"><a href="${escapeHtml(link)}" style="display:inline-block;padding:13px 24px;font-size:14px;font-weight:bold;color:#ffffff;text-decoration:none">Elegir contraseña</a></td></tr></table>${paragraphs(ignore)}`),
  };
}
