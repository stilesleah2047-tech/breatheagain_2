// src/admin-auth.js — HTTP Basic Auth for admin routes
const basicAuth = require('basic-auth');

function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function requireAdmin(req, res, next) {
  const expectedUser = process.env.ADMIN_USER;
  const expectedPass = process.env.ADMIN_PASS;
  if (!expectedUser || !expectedPass || expectedPass === 'change-me-to-a-long-random-string') {
    return res.status(503).send('Admin not configured. Set ADMIN_USER and ADMIN_PASS in .env');
  }
  const creds = basicAuth(req);
  if (!creds || !timingSafeEqual(creds.name, expectedUser) || !timingSafeEqual(creds.pass, expectedPass)) {
    res.set('WWW-Authenticate', 'Basic realm="Breathe Again Admin"');
    return res.status(401).send('Authentication required.');
  }
  next();
}

module.exports = { requireAdmin };
