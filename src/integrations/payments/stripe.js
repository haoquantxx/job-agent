'use strict';

const crypto = require('node:crypto');

async function createCheckoutSession({
  secretKey = process.env.STRIPE_SECRET_KEY || '',
  priceId = process.env.STRIPE_PRICE_ID || '',
  successUrl = 'http://127.0.0.1:8790/dashboard.html?checkout=success',
  cancelUrl = 'http://127.0.0.1:8790/dashboard.html?checkout=cancelled',
  customerEmail = '',
  userId = '',
} = {}) {
  if (!secretKey || !priceId) {
    return { configured: false, error: 'Stripe is not configured (missing STRIPE_SECRET_KEY or STRIPE_PRICE_ID).' };
  }
  const params = new URLSearchParams({
    mode: 'subscription',
    success_url: successUrl,
    cancel_url: cancelUrl,
    'line_items[0][price]': priceId,
    'line_items[0][quantity]': '1',
  });
  if (customerEmail) params.set('customer_email', customerEmail);
  if (userId) params.set('client_reference_id', userId);

  const res = await fetch('https://api.stripe.com/v1/checkout/sessions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${secretKey}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: params.toString(),
  });
  const data = await res.json();
  if (!res.ok) return { configured: true, error: data?.error?.message || `Stripe API error (${res.status})` };
  return { configured: true, id: data.id, url: data.url };
}

function verifyWebhook(rawBody, signatureHeader, secret = process.env.STRIPE_WEBHOOK_SECRET || '') {
  if (!secret || !signatureHeader) return false;
  const parts = Object.fromEntries(String(signatureHeader).split(',').map((p) => p.split('=')));
  if (!parts.t || !parts.v1) return false;
  const expected = crypto.createHmac('sha256', secret).update(`${parts.t}.${rawBody}`).digest('hex');
  return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(parts.v1));
}

module.exports = { createCheckoutSession, verifyWebhook };
