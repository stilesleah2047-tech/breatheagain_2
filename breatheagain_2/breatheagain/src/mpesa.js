// src/mpesa.js — Safaricom Daraja API client (OAuth + STK Push)
const axios = require('axios');

const BASE_URLS = {
  sandbox: 'https://sandbox.safaricom.co.ke',
  production: 'https://api.safaricom.co.ke',
};

const env = process.env.MPESA_ENV || 'sandbox';
const base = BASE_URLS[env];
const CONSUMER_KEY = process.env.MPESA_CONSUMER_KEY;
const CONSUMER_SECRET = process.env.MPESA_CONSUMER_SECRET;
const SHORTCODE = process.env.MPESA_SHORTCODE;
const PASSKEY = process.env.MPESA_PASSKEY;
const CALLBACK_URL = process.env.MPESA_CALLBACK_URL;
const ACCOUNT_REF = process.env.MPESA_ACCOUNT_REF || 'BREATHE';

let cachedToken = null;
let tokenExpiresAt = 0;

async function getAccessToken() {
  try {
    // Token is valid for 3600s
    if (cachedToken && Date.now() < tokenExpiresAt - 5 * 60 * 1000) {
      return cachedToken;
    }

    const auth = Buffer.from(
      `${CONSUMER_KEY}:${CONSUMER_SECRET}`
    ).toString('base64');

    const res = await axios.get(
      `${base}/oauth/v1/generate?grant_type=client_credentials`,
      {
        headers: {
          Authorization: `Basic ${auth}`,
        },
        timeout: 10000,
      }
    );

    cachedToken = res.data.access_token;

    tokenExpiresAt =
      Date.now() + Number(res.data.expires_in || 3600) * 1000;

    return cachedToken;

  } catch (err) {

    console.error(
      'M-Pesa OAuth Error:',
      err.response?.data || err.message
    );

    throw new Error('Failed to get M-Pesa access token');
  }
}

function buildPassword() {
  const now = new Date();
  const pad = n => String(n).padStart(2, '0');
  const timestamp =
    now.getFullYear().toString() +
    pad(now.getMonth() + 1) +
    pad(now.getDate()) +
    pad(now.getHours()) +
    pad(now.getMinutes()) +
    pad(now.getSeconds());
  const password = Buffer.from(`${SHORTCODE}${PASSKEY}${timestamp}`).toString('base64');
  return { password, timestamp };
}

function normalizePhone(p) {
  const clean = String(p).replace(/\D/g, '');

  let formatted = clean;

  if (clean.startsWith('0')) {
    formatted = '254' + clean.slice(1);
  } else if (clean.startsWith('7') || clean.startsWith('1')) {
    formatted = '254' + clean;
  }

  if (!/^254[17]\d{8}$/.test(formatted)) {
    throw new Error('Invalid Kenyan phone number');
  }

  return formatted;
}
async function stkPush({ phone, amount, accountReference, description }) {

  // Validate inputs
  if (!phone) {
    throw new Error('Phone number is required');
  }

  if (!amount || Number(amount) <= 0) {
    throw new Error('Invalid amount');
  }

  const token = await getAccessToken();
  const { password, timestamp } = buildPassword();
  const partyA = normalizePhone(phone);

  const payload = {
    BusinessShortCode: SHORTCODE,
    Password: password,
    Timestamp: timestamp,
    TransactionType: 'CustomerPayBillOnline',
    Amount: Math.round(Number(amount)),
    PartyA: partyA,
    PartyB: SHORTCODE,
    PhoneNumber: partyA,
    CallBackURL: CALLBACK_URL,
    AccountReference: (accountReference || ACCOUNT_REF).slice(0, 12),
    TransactionDesc: (description || 'Event ticket').slice(0, 13),
  };

  const res = await axios.post(
    `${base}/mpesa/stkpush/v1/processrequest`,
    payload,
    { headers: { Authorization: `Bearer ${token}` }, timeout: 20000 }
  );
console.log('STK PUSH REQUEST:', payload);
console.log('STK PUSH RESPONSE:', res.data);
  // Successful response shape:
  // { MerchantRequestID, CheckoutRequestID, ResponseCode: '0', ResponseDescription, CustomerMessage }
  return res.data;
}
async function stkQuery(checkoutRequestId) {

  const token = await getAccessToken();

  const { password, timestamp } = buildPassword();

  const payload = {
    BusinessShortCode: SHORTCODE,
    Password: password,
    Timestamp: timestamp,
    CheckoutRequestID: checkoutRequestId,
  };

  const res = await axios.post(
    `${base}/mpesa/stkpushquery/v1/query`,
    payload,
    {
      headers: {
        Authorization: `Bearer ${token}`,
      },
      timeout: 20000,
    }
  );

  return res.data;
}
/**
 * Parse Safaricom's callback body. Shape:
 * {
 *   Body: {
 *     stkCallback: {
 *       MerchantRequestID, CheckoutRequestID,
 *       ResultCode, ResultDesc,
 *       CallbackMetadata?: { Item: [{Name, Value}, ...] }
 *     }
 *   }
 * }
 */
function parseCallback(body) {
  const cb = body?.Body?.stkCallback;
  if (!cb) return null;

  const result = {
    merchantRequestId: cb.MerchantRequestID,
    checkoutRequestId: cb.CheckoutRequestID,
    resultCode: Number(cb.ResultCode),
    resultDesc: cb.ResultDesc,
    receipt: null,
    amount: null,
    phone: null,
    transactionDate: null,
    success: Number(cb.ResultCode) === 0,
  };

  if (cb.CallbackMetadata?.Item) {
    for (const { Name, Value } of cb.CallbackMetadata.Item) {
      if (Name === 'MpesaReceiptNumber') result.receipt = Value;
      else if (Name === 'Amount') result.amount = Value;
      else if (Name === 'PhoneNumber') result.phone = String(Value);
      else if (Name === 'TransactionDate') result.transactionDate = Value;
    }
  }
  return result;
}

function isConfigured() {
  return !!(CONSUMER_KEY && CONSUMER_SECRET && SHORTCODE && PASSKEY && CALLBACK_URL);
}

module.exports = {
  stkPush,
  stkQuery,
  parseCallback,
  normalizePhone,
  getAccessToken,
  isConfigured,
  env,
};
