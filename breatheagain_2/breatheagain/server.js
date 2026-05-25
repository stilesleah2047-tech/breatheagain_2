// server.js — Youth, Breathe Again ticketing backend
require('dotenv').config();

const express = require('express');
const path = require('path');
const rateLimit = require('express-rate-limit');

const db = require('./src/db');
const mpesa = require('./src/mpesa');
const mailer = require('./src/mailer');
const tickets = require('./src/ticket');
const { requireAdmin } = require('./src/admin-auth');

const app = express();
const PORT = Number(process.env.PORT || 3000);
const PUBLIC_URL = process.env.PUBLIC_URL || `http://localhost:${PORT}`;

// Trust Cloudflare proxy — needed for correct req.ip behind cloudflared
app.set('trust proxy', 1);

app.use(express.json({ limit: '128kb' }));
app.use(express.urlencoded({ extended: false }));

// Static frontend
app.use(express.static(path.join(__dirname, 'public'), {
  index: 'index.html',
  extensions: ['html'],
}));

// Rate-limit payment initiation (protects against abuse / runaway STK push spam)
const payLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 6,             // 6 requests per minute per IP
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many payment attempts. Please wait a minute and try again.' },
});

// ============== HEALTH ==============
app.get('/api/health', (req, res) => {
  res.json({
    ok: true,
    mpesaConfigured: mpesa.isConfigured(),
    mailerConfigured: mailer.isConfigured(),
    env: mpesa.env,
    time: new Date().toISOString(),
  });
});

// ============== INITIATE PAYMENT ==============
app.post('/api/initiate-payment', payLimiter, async (req, res) => {
  try {
    const { name, phone, email, tier, amount, method } = req.body || {};

    if (!name || !String(name).trim()) {
      return res.status(400).json({ error: 'Name is required' });
    }
    if (!tickets.validatePhone(phone)) {
      return res.status(400).json({ error: 'Invalid Kenyan phone number' });
    }
    const validated = tickets.validateOrder({ tier, amount });
    if (!validated.ok) return res.status(400).json({ error: validated.error });

    if (method !== 'mpesa') {
      return res.status(400).json({ error: 'Only M-PESA is currently supported. Card support coming soon.' });
    }

    if (!mpesa.isConfigured()) {
      return res.status(503).json({ error: 'Payment provider not configured on server.' });
    }

    const ticketId = tickets.generateId(tier);
    const normPhone = mpesa.normalizePhone(phone);

    // Trigger STK push to the customer's phone
    let stkRes;
    try {
      stkRes = await mpesa.stkPush({
        phone: normPhone,
        amount: validated.amount,
        accountReference: ticketId.slice(-10), // Daraja limits this to 12 chars
        description: validated.isDonation ? 'Donation' : 'Ticket',
      });
    } catch (e) {
      console.error('[stk-push] failed:', e.response?.data || e.message);
      return res.status(502).json({ error: 'Could not reach M-PESA. Please try again.' });
    }

    if (String(stkRes.ResponseCode) !== '0') {
      return res.status(502).json({ error: stkRes.ResponseDescription || 'STK push failed' });
    }

    // Save pending ticket
    const ticket = db.insertTicket({
      id: ticketId,
      name: String(name).trim(),
      phone: normPhone,
      email: email ? String(email).trim() : null,
      amount: validated.amount,
      tier,
      tierName: validated.tierName,
      method,
      isDonation: validated.isDonation,
      mpesaCheckoutId: stkRes.CheckoutRequestID,
      mpesaMerchantId: stkRes.MerchantRequestID,
    });

    res.json({
      ok: true,
      ticketId: ticket.id,
      checkoutRequestId: stkRes.CheckoutRequestID,
      message: stkRes.CustomerMessage || 'Check your phone for the M-PESA prompt.',
    });
  } catch (e) {
    console.error('[initiate-payment] error:', e);
    res.status(500).json({ error: 'Server error. Please try again.' });
  }
});

// ============== POLL PAYMENT STATUS ==============
// Frontend polls this every ~3s while waiting for the customer to enter their PIN
app.get('/api/payment-status/:id', (req, res) => {
  const t = db.getById(req.params.id);
  if (!t) return res.status(404).json({ error: 'Ticket not found' });
  res.json({
    id: t.id,
    status: t.status,
    isDonation: t.isDonation,
    amount: t.amount,
    tierName: t.tierName,
    mpesaReceipt: t.mpesaReceipt,
    resultDesc: t.mpesaResultDesc,
  });
});

// ============== SAFARICOM CALLBACK ==============
// Safaricom POSTs here after the customer responds to the STK prompt.
// We acknowledge with 200 + ResultCode 0 ALWAYS so Safaricom doesn't retry endlessly.
app.post('/api/mpesa-callback', async (req, res) => {
  try {
    const parsed = mpesa.parseCallback(req.body);
    if (!parsed) {
      console.warn('[callback] could not parse body:', JSON.stringify(req.body).slice(0, 500));
      return res.json({ ResultCode: 0, ResultDesc: 'Accepted' });
    }

    const ticket = db.getByCheckoutId(parsed.checkoutRequestId);
    if (!ticket) {
      console.warn('[callback] no ticket for checkout id', parsed.checkoutRequestId);
      return res.json({ ResultCode: 0, ResultDesc: 'Accepted' });
    }

    // Idempotency: already finalised
    if (ticket.status === 'paid' || ticket.status === 'used') {
      return res.json({ ResultCode: 0, ResultDesc: 'Already processed' });
    }

    if (parsed.success) {
      const updated = db.markPaid(ticket.id, {
        receipt: parsed.receipt,
        code: parsed.resultCode,
        desc: parsed.resultDesc,
      });
      console.log(`[callback] PAID ${updated.id} ref=${parsed.receipt}`);

      // Fire-and-forget email (don't block the callback response)
      mailer.sendTicketEmail(updated, PUBLIC_URL)
        .then(r => console.log(`[mailer] ${updated.id}:`, r))
        .catch(e => console.error(`[mailer] ${updated.id} failed:`, e.message));
    } else {
      db.markFailed(ticket.id, { code: parsed.resultCode, desc: parsed.resultDesc });
      console.log(`[callback] FAILED ${ticket.id}: ${parsed.resultDesc}`);
    }

    res.json({ ResultCode: 0, ResultDesc: 'Accepted' });
  } catch (e) {
    console.error('[callback] error:', e);
    // Still acknowledge — Safaricom will keep retrying otherwise
    res.json({ ResultCode: 0, ResultDesc: 'Accepted' });
  }
});

// ============== PUBLIC TICKET LOOKUP ==============
// /t/:id — anyone with the link can view (low risk, ID is high-entropy)
app.get('/t/:id', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'ticket.html'));
});

app.get('/api/ticket/:id', (req, res) => {
  const t = db.getById(req.params.id);
  if (!t) return res.status(404).json({ error: 'Not found' });
  // Only return public-safe fields
  res.json({
    id: t.id,
    name: t.name,
    tierName: t.tierName,
    amount: t.amount,
    isDonation: t.isDonation,
    status: t.status,
    mpesaReceipt: t.mpesaReceipt,
    paidAt: t.paidAt,
    event: {
      name: process.env.EVENT_NAME,
      date: process.env.EVENT_DATE,
      time: process.env.EVENT_TIME,
      venue: process.env.EVENT_VENUE,
    },
  });
});

// ============== ADMIN ROUTES (Basic Auth) ==============
app.get('/admin', requireAdmin, (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'admin.html'));
});
app.get('/admin.html', requireAdmin, (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'admin.html'));
});

app.get('/api/admin/tickets', requireAdmin, (req, res) => {
  res.json({ tickets: db.all(), stats: db.stats() });
});

app.post('/api/admin/ticket/:id/check-in', requireAdmin, (req, res) => {
  const t = db.getById(req.params.id);
  if (!t) return res.status(404).json({ error: 'Not found' });
  if (t.status !== 'paid') return res.status(400).json({ error: `Cannot check in ticket with status: ${t.status}` });
  const updated = db.markUsed(t.id);
  res.json({ ok: true, ticket: updated });
});

app.post('/api/admin/ticket/:id/uncheck', requireAdmin, (req, res) => {
  const t = db.getById(req.params.id);
  if (!t) return res.status(404).json({ error: 'Not found' });
  const updated = db.markValid(t.id);
  res.json({ ok: true, ticket: updated });
});

app.post('/api/admin/ticket/:id/resend', requireAdmin, async (req, res) => {
  const t = db.getById(req.params.id);
  if (!t) return res.status(404).json({ error: 'Not found' });
  if (t.status !== 'paid' && t.status !== 'used') {
    return res.status(400).json({ error: 'Ticket not paid yet' });
  }
  try {
    const r = await mailer.sendTicketEmail(t, PUBLIC_URL);
    res.json({ ok: true, ...r });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.delete('/api/admin/ticket/:id', requireAdmin, (req, res) => {
  db.remove(req.params.id);
  res.json({ ok: true });
});

app.get('/api/admin/export.csv', requireAdmin, (req, res) => {
  const all = db.all();
  const headers = ['ID', 'Name', 'Phone', 'Email', 'Tier', 'Amount', 'Status', 'M-PESA Ref', 'Created', 'Paid', 'Used'];
  const rows = all.map(t => [
    t.id, t.name, t.phone, t.email || '', t.tierName, t.amount, t.status,
    t.mpesaReceipt || '',
    new Date(t.createdAt).toISOString(),
    t.paidAt ? new Date(t.paidAt).toISOString() : '',
    t.usedAt ? new Date(t.usedAt).toISOString() : '',
  ]);
  const csv = [headers, ...rows].map(r =>
    r.map(c => `"${String(c).replace(/"/g, '""')}"`).join(',')
  ).join('\n');
  res.set('Content-Type', 'text/csv');
  res.set('Content-Disposition', `attachment; filename="breathe-again-${new Date().toISOString().slice(0, 10)}.csv"`);
  res.send(csv);
});

// ============== START ==============
app.listen(PORT, '127.0.0.1', () => {
  console.log(`╔══════════════════════════════════════════════════════════╗`);
  console.log(`║  Youth, Breathe Again — ticketing server`);
  console.log(`║  Listening on http://127.0.0.1:${PORT}`);
  console.log(`║  Public URL:   ${PUBLIC_URL}`);
  console.log(`║  M-PESA:       ${mpesa.env} (${mpesa.isConfigured() ? 'configured' : 'NOT configured'})`);
  console.log(`║  Mailer:       ${mailer.isConfigured() ? 'configured' : 'NOT configured'}`);
  console.log(`╚══════════════════════════════════════════════════════════╝`);
});

// Graceful shutdown
process.on('SIGTERM', () => process.exit(0));
process.on('SIGINT', () => process.exit(0));
