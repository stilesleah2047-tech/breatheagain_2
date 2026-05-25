// src/ticket.js — ticket ID generation and tier configuration
const TIERS = {
  general:   { name: 'General Entry',          amount: 100,   fixed: true,  isDonation: false },
  supporter: { name: 'Supporter',              amount: 250,   fixed: true,  isDonation: false },
  champion:  { name: 'Champion',               amount: 500,   fixed: true,  isDonation: false },
  sponsor:   { name: 'Sponsor',                amount: 1000,  fixed: false, min: 1000, isDonation: false },
  youth:     { name: 'Sponsor a Youth',        amount: 500,   fixed: false, min: 100,  isDonation: true },
  donate:    { name: 'Donation',               amount: 500,   fixed: false, min: 50,   isDonation: true },
  corp:      { name: 'Corporate Sponsorship',  amount: 5000,  fixed: false, min: 5000, isDonation: true },
};

const PREFIX = {
  general: 'GEN', supporter: 'SUP', champion: 'CHA', sponsor: 'SPN',
  youth: 'YTH', donate: 'DON', corp: 'CRP',
};

function generateId(tier) {
  const prefix = PREFIX[tier] || 'TKT';
  const stamp = Date.now().toString(36).toUpperCase().slice(-5);
  const rand = Math.random().toString(36).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4).padEnd(4, 'X');
  return `BA-${prefix}-${stamp}${rand}`;
}

function validateOrder({ tier, amount }) {
  const cfg = TIERS[tier];
  if (!cfg) return { ok: false, error: 'Invalid ticket tier' };
  let finalAmount = Number(amount);
  if (!Number.isFinite(finalAmount) || finalAmount <= 0) {
    return { ok: false, error: 'Invalid amount' };
  }
  if (cfg.fixed) {
    finalAmount = cfg.amount;
  } else {
    if (finalAmount < cfg.min) {
      return { ok: false, error: `Minimum amount for ${cfg.name} is ${cfg.min} Bob` };
    }
  }
  return {
    ok: true,
    amount: Math.round(finalAmount),
    tierName: cfg.name,
    isDonation: cfg.isDonation,
  };
}

function validatePhone(p) {
  const clean = String(p || '').replace(/\s|-/g, '');
  return /^(?:\+254|254|0)?(7|1)\d{8}$/.test(clean);
}

module.exports = { TIERS, generateId, validateOrder, validatePhone };
