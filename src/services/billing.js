'use strict';

const stripe = require('../integrations/payments/stripe');
const { defaultStore: supabase } = require('../db/supabase-store');

async function getBillingStatus(user) {
  const sub = supabase.configured() ? await supabase.getSubscription(user) : null;
  const status = sub?.status || 'inactive';
  return { status, paid: ['active', 'trialing'].includes(status) };
}

async function startCheckout(user, { priceId, origin } = {}) {
  const base = origin || process.env.APP_BASE_URL || 'http://127.0.0.1:8790';
  return stripe.createCheckoutSession({
    priceId: priceId || process.env.STRIPE_PRICE_ID || '',
    successUrl: `${base}/dashboard.html?checkout=success`,
    cancelUrl: `${base}/dashboard.html?checkout=cancelled`,
    customerEmail: user?.email || '',
    userId: user?.id || '',
  });
}

async function handleWebhook(raw, signature) {
  if (!stripe.verifyWebhook(raw, signature)) {
    throw Object.assign(new Error('Invalid Stripe signature.'), { status: 400 });
  }
  const event = JSON.parse(raw);
  const obj = event.data?.object || {};
  if (['checkout.session.completed', 'customer.subscription.updated', 'customer.subscription.deleted'].includes(event.type)) {
    const userId = obj.metadata?.user_id || obj.client_reference_id;
    const status = event.type === 'checkout.session.completed' ? 'active' : (obj.status || (event.type.endsWith('deleted') ? 'canceled' : 'active'));
    if (userId && supabase.configured()) {
      await supabase.saveSubscription(userId, String(obj.customer || ''), String(obj.subscription || obj.id || ''), String(status));
    }
  }
  return { received: true };
}

function isSupabaseConfigured() {
  return supabase.configured();
}

module.exports = { getBillingStatus, startCheckout, handleWebhook, isSupabaseConfigured };
