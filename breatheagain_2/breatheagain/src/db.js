// src/db.js — SQLite persistence for tickets and donations
const Database = require('better-sqlite3');
const path = require('path');

const dbPath = path.join(__dirname, '..', 'tickets.db');
const db = new Database(dbPath);

// Enable WAL mode for better concurrency
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

// Schema
db.exec(`
  CREATE TABLE IF NOT EXISTS tickets (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    phone TEXT NOT NULL,
    email TEXT,
    amount INTEGER NOT NULL,
    tier TEXT NOT NULL,
    tier_name TEXT NOT NULL,
    method TEXT NOT NULL DEFAULT 'mpesa',
    status TEXT NOT NULL DEFAULT 'pending',
    is_donation INTEGER NOT NULL DEFAULT 0,
    mpesa_checkout_id TEXT,
    mpesa_merchant_id TEXT,
    mpesa_receipt TEXT,
    mpesa_result_code INTEGER,
    mpesa_result_desc TEXT,
    used_at INTEGER,
    created_at INTEGER NOT NULL,
    paid_at INTEGER
  );

  CREATE INDEX IF NOT EXISTS idx_phone ON tickets(phone);
  CREATE INDEX IF NOT EXISTS idx_checkout ON tickets(mpesa_checkout_id);
  CREATE INDEX IF NOT EXISTS idx_status ON tickets(status);
  CREATE INDEX IF NOT EXISTS idx_created ON tickets(created_at DESC);
`);

const stmts = {
  insert: db.prepare(`
    INSERT INTO tickets (id, name, phone, email, amount, tier, tier_name, method, status, is_donation, mpesa_checkout_id, mpesa_merchant_id, created_at)
    VALUES (@id, @name, @phone, @email, @amount, @tier, @tier_name, @method, @status, @is_donation, @mpesa_checkout_id, @mpesa_merchant_id, @created_at)
  `),
  byId: db.prepare(`SELECT * FROM tickets WHERE id = ?`),
  byCheckoutId: db.prepare(`SELECT * FROM tickets WHERE mpesa_checkout_id = ?`),
  markPaid: db.prepare(`
    UPDATE tickets SET status='paid', mpesa_receipt=@receipt, mpesa_result_code=@code, mpesa_result_desc=@desc, paid_at=@paid_at WHERE id=@id
  `),
  markFailed: db.prepare(`
    UPDATE tickets SET status='failed', mpesa_result_code=@code, mpesa_result_desc=@desc WHERE id=@id
  `),
  markUsed: db.prepare(`UPDATE tickets SET status='used', used_at=? WHERE id=?`),
  markValid: db.prepare(`UPDATE tickets SET status='paid', used_at=NULL WHERE id=?`),
  remove: db.prepare(`DELETE FROM tickets WHERE id=?`),
  all: db.prepare(`SELECT * FROM tickets ORDER BY created_at DESC`),
  stats: db.prepare(`
    SELECT
      COUNT(*) as total,
      SUM(CASE WHEN status IN ('paid', 'used') THEN amount ELSE 0 END) as revenue,
      SUM(CASE WHEN status IN ('paid', 'used') AND is_donation = 0 THEN 1 ELSE 0 END) as tickets_sold,
      SUM(CASE WHEN status = 'used' THEN 1 ELSE 0 END) as checked_in,
      SUM(CASE WHEN status IN ('paid', 'used') AND is_donation = 1 THEN amount ELSE 0 END) as donations
    FROM tickets
  `),
};

function rowToTicket(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    phone: row.phone,
    email: row.email,
    amount: row.amount,
    tier: row.tier,
    tierName: row.tier_name,
    method: row.method,
    status: row.status,
    isDonation: !!row.is_donation,
    mpesaReceipt: row.mpesa_receipt,
    mpesaCheckoutId: row.mpesa_checkout_id,
    mpesaResultCode: row.mpesa_result_code,
    mpesaResultDesc: row.mpesa_result_desc,
    usedAt: row.used_at,
    createdAt: row.created_at,
    paidAt: row.paid_at,
  };
}

module.exports = {
  insertTicket(t) {
    stmts.insert.run({
      id: t.id,
      name: t.name,
      phone: t.phone,
      email: t.email || null,
      amount: t.amount,
      tier: t.tier,
      tier_name: t.tierName,
      method: t.method,
      status: 'pending',
      is_donation: t.isDonation ? 1 : 0,
      mpesa_checkout_id: t.mpesaCheckoutId || null,
      mpesa_merchant_id: t.mpesaMerchantId || null,
      created_at: Date.now(),
    });
    return this.getById(t.id);
  },
  getById(id) {
    return rowToTicket(stmts.byId.get(id));
  },
  getByCheckoutId(checkoutId) {
    return rowToTicket(stmts.byCheckoutId.get(checkoutId));
  },
  markPaid(id, { receipt, code, desc }) {
    stmts.markPaid.run({ id, receipt, code, desc, paid_at: Date.now() });
    return this.getById(id);
  },
  markFailed(id, { code, desc }) {
    stmts.markFailed.run({ id, code, desc });
    return this.getById(id);
  },
  markUsed(id) {
    stmts.markUsed.run(Date.now(), id);
    return this.getById(id);
  },
  markValid(id) {
    stmts.markValid.run(id);
    return this.getById(id);
  },
  remove(id) {
    stmts.remove.run(id);
  },
  all() {
    return stmts.all.all().map(rowToTicket);
  },
  stats() {
    return stmts.stats.get();
  },
};
