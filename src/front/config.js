'use strict';

function trimSlash(value) {
  return String(value || '').trim().replace(/\/+$/, '');
}

function publicConfig() {
  const supabaseUrl = trimSlash(process.env.SUPABASE_URL);
  const anonKey = String(process.env.SUPABASE_ANON_KEY || '').trim();
  const appBaseUrl = trimSlash(process.env.APP_BASE_URL);
  const billingEnabled = String(process.env.BILLING_ENABLED || '0') === '1';
  return {
    supabaseUrl,
    anonKey,
    appBaseUrl,
    billingEnabled,
    authConfigured: Boolean(supabaseUrl && anonKey && appBaseUrl),
    product: 'job-agent',
    productName: 'job agent',
  };
}

module.exports = { publicConfig };
