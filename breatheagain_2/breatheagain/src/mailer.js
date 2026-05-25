// src/mailer.js — sends the e-ticket email with inline QR code
const nodemailer = require('nodemailer');
const QRCode = require('qrcode');

const transporter = nodemailer.createTransport({
  host: process.env.SMTP_HOST,
  port: Number(process.env.SMTP_PORT || 465),
  secure: String(process.env.SMTP_SECURE || 'true') === 'true',

  connectionTimeout: 10000,
  greetingTimeout: 10000,
  socketTimeout: 15000,
  
  auth: {
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASS,
  },
});

transporter.verify((error, success) => {
  if (error) {
    console.error('[mailer] SMTP connection failed:', error.message);
  } else {
    console.log('[mailer] SMTP server is ready');
  }
});

const EVENT = {
  name: process.env.EVENT_NAME || 'Youth, Breathe Again',
  date: process.env.EVENT_DATE || 'Saturday, 30 May 2026',
  time: process.env.EVENT_TIME || '1:00 PM – 9:00 PM',
  venue: process.env.EVENT_VENUE || 'YHub Center, USIU Road',
};

function isConfigured() {
  return !!(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);
}

async function buildQRDataURL(text) {
  return QRCode.toDataURL(text, {
    errorCorrectionLevel: 'H',
    margin: 1,
    width: 240,
    color: { dark: '#0a1628', light: '#f0e6d2' },
  });
}

function ticketEmailHTML(ticket, qrDataUrl, publicUrl) {
  const lookup = `${publicUrl}/t/${ticket.id}`;
  if (ticket.isDonation) {
    return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${EVENT.name} — Thank You</title></head>
    <body style="margin:0;padding:30px 10px;background:#0a1628;font-family:Georgia,serif;color:#f0e6d2;">
      <table align="center" width="100%" style="max-width:520px;margin:0 auto;background:linear-gradient(160deg,#12233f,#060f1d);border:2px solid #c9a961;border-radius:8px;">
        <tr><td style="padding:32px;">
          <h1 style="font-style:italic;color:#c9a961;font-size:32px;margin:0 0 6px;text-align:center;">Thank you.</h1>
          <p style="text-align:center;color:rgba(240,230,210,0.7);font-size:13px;letter-spacing:0.18em;text-transform:uppercase;margin:0 0 24px;">Your contribution matters</p>
          <p style="font-size:15px;line-height:1.6;">Dear ${escapeHtml(ticket.name)},</p>
          <p style="font-size:15px;line-height:1.6;">We received your generous gift of <b style="color:#c9a961;">${ticket.amount.toLocaleString()} Bob</b> toward the ${EVENT.name} initiative. Every shilling supports a young person to be seen, heard, and helped.</p>
          <p style="font-size:13px;color:rgba(240,230,210,0.6);margin-top:18px;">M-PESA Ref: <b>${ticket.mpesaReceipt || '—'}</b><br/>Reference: ${ticket.id}</p>
        </td></tr>
      </table>
    </body></html>`;
  }
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${EVENT.name} — Your Ticket</title></head>
  <body style="margin:0;padding:30px 10px;background:#0a1628;font-family:Georgia,serif;color:#f0e6d2;">
    <table align="center" width="100%" style="max-width:520px;margin:0 auto;background:linear-gradient(160deg,#12233f,#060f1d);border:2px solid #c9a961;border-radius:8px;">
      <tr><td style="padding:32px;">
        <div style="text-align:center;border-bottom:1px dashed rgba(201,169,97,0.4);padding-bottom:18px;margin-bottom:22px;">
          <div style="font-style:italic;color:#c9a961;font-size:32px;line-height:1;">${EVENT.name}.</div>
          <div style="font-size:10px;letter-spacing:0.32em;color:rgba(240,230,210,0.5);text-transform:uppercase;margin-top:8px;">A conversation on mental health</div>
        </div>

        <p style="font-size:14px;line-height:1.6;margin:0 0 20px;">You're in, ${escapeHtml(ticket.name.split(' ')[0])}. Show this ticket at the door — the QR code is your entry.</p>

        <table width="100%" style="margin:18px 0;">
          <tr>
            <td style="vertical-align:middle;">
              <div style="margin-bottom:10px;"><span style="font-size:10px;letter-spacing:0.24em;text-transform:uppercase;color:rgba(240,230,210,0.5);">Holder</span><br/><span style="font-size:15px;color:#f0e6d2;">${escapeHtml(ticket.name)}</span></div>
              <div style="margin-bottom:10px;"><span style="font-size:10px;letter-spacing:0.24em;text-transform:uppercase;color:rgba(240,230,210,0.5);">Ticket</span><br/><span style="font-style:italic;color:#c9a961;font-size:18px;">${escapeHtml(ticket.tierName)}</span></div>
              <div style="margin-bottom:10px;"><span style="font-size:10px;letter-spacing:0.24em;text-transform:uppercase;color:rgba(240,230,210,0.5);">When</span><br/><span style="font-size:14px;color:#f0e6d2;">${EVENT.date}<br/>${EVENT.time}</span></div>
              <div><span style="font-size:10px;letter-spacing:0.24em;text-transform:uppercase;color:rgba(240,230,210,0.5);">Where</span><br/><span style="font-size:14px;color:#f0e6d2;">${EVENT.venue}</span></div>
            </td>
            <td width="130" align="right" style="vertical-align:middle;">
              <div style="background:#f0e6d2;padding:8px;border-radius:6px;display:inline-block;">
                <img src="${qrDataUrl}" alt="QR" width="120" height="120" style="display:block;"/>
              </div>
            </td>
          </tr>
        </table>

        <div style="border-top:1px dashed rgba(201,169,97,0.4);padding-top:14px;margin-top:14px;text-align:center;font-family:monospace;color:rgba(240,230,210,0.7);letter-spacing:0.18em;font-size:12px;">
          ${ticket.id}
        </div>
        <div style="text-align:center;margin-top:8px;font-size:11px;color:rgba(240,230,210,0.5);">
          M-PESA Ref: ${ticket.mpesaReceipt || '—'} • ${ticket.amount.toLocaleString()} Bob
        </div>

        <p style="text-align:center;margin:24px 0 0;font-size:12px;">
          <a href="${lookup}" style="color:#c9a961;text-decoration:none;border-bottom:1px solid #c9a961;">View ticket online</a>
        </p>
      </td></tr>
    </table>
    <p style="text-align:center;color:rgba(240,230,210,0.4);font-size:11px;letter-spacing:0.2em;text-transform:uppercase;margin-top:18px;font-family:sans-serif;">
      Curated with care • Nairobi • MMXXVI
    </p>
  </body></html>`;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}

async function sendTicketEmail(ticket, publicUrl) {
  if (!isConfigured()) {
    console.warn('[mailer] SMTP not configured, skipping email for', ticket.id);
    return { sent: false, reason: 'smtp-not-configured' };
  }
  if (!ticket.email) {
  return { sent: false, reason: 'no-email' };
}

const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

if (!emailRegex.test(ticket.email)) {
  return { sent: false, reason: 'invalid-email' };
}

  const qrDataUrl = await buildQRDataURL(ticket.id);
  const html = ticketEmailHTML(ticket, qrDataUrl, publicUrl);
  const text = ticket.isDonation
  ? `Thank you for supporting ${EVENT.name}. Ref: ${ticket.id}`
  : `
${EVENT.name}

Ticket Holder: ${ticket.name}
Ticket Type: ${ticket.tierName}

Date: ${EVENT.date}
Time: ${EVENT.time}
Venue: ${EVENT.venue}

Ticket ID: ${ticket.id}

M-PESA Ref: ${ticket.mpesaReceipt || 'N/A'}

View Ticket:
${publicUrl}/t/${ticket.id}
`;
  const fromName = process.env.SMTP_FROM_NAME || EVENT.name;
  const fromEmail = process.env.SMTP_FROM || process.env.SMTP_USER;

  try {

  const info = await transporter.sendMail({
    from: `"${fromName}" <${fromEmail}>`,
    to: ticket.email,
    subject: ticket.isDonation
      ? `Thank you for your gift — ${EVENT.name}`
      : `Your ticket to ${EVENT.name} — ${ticket.id}`,
    html,
    text,
  });

  console.log('[mailer] Email sent:', info.messageId);

  return {
    sent: true,
    messageId: info.messageId,
  };

} catch (err) {

  console.error(
    '[mailer] Failed to send email:',
    err.message
  );

  return {
    sent: false,
    reason: 'smtp-send-failed',
    error: err.message,
  };
}
}

module.exports = { sendTicketEmail, isConfigured };
