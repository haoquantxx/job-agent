'use strict';

const isJwt = (token) => typeof token === 'string' && token.split('.').length === 3;

function createSupabaseStore({
  url = process.env.SUPABASE_URL || '',
  anonKey = process.env.SUPABASE_ANON_KEY || '',
  serviceRoleKey = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || '',
  fetchImpl = (...args) => fetch(...args),
} = {}) {
  const baseUrl = String(url).replace(/\/+$/, '');

  function configured() {
    return Boolean(baseUrl && anonKey);
  }

  async function request(table, { method = 'GET', query = '', body = null, jwt = '', useServiceRole = false } = {}) {
    if (!configured()) return { ok: false, configured: false, data: null };
    const apiKey = useServiceRole && serviceRoleKey ? serviceRoleKey : anonKey;
    const bearer = useServiceRole && serviceRoleKey ? serviceRoleKey : (jwt || anonKey);
    const headers = { apikey: apiKey, 'Content-Type': 'application/json', Prefer: 'return=representation' };
    if (isJwt(bearer)) headers.Authorization = `Bearer ${bearer}`;
    const res = await fetchImpl(`${baseUrl}/rest/v1/${table}${query}`, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    return { ok: res.ok, status: res.status, configured: true, data: text ? JSON.parse(text) : null };
  }

  async function authRequest(endpoint, { method = 'POST', body = null, accessToken = '' } = {}) {
    if (!configured()) return { ok: false, configured: false, data: null };
    const headers = { apikey: anonKey, 'Content-Type': 'application/json' };
    if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
    const res = await fetchImpl(`${baseUrl}/auth/v1/${endpoint}`, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    return { ok: res.ok, status: res.status, configured: true, data: text ? JSON.parse(text) : null };
  }

  return {
    configured,
    authSignup: (email, password) => authRequest('signup', { body: { email, password } }),
    authSignin: (email, password) => authRequest('token?grant_type=password', { body: { email, password } }),
    authGetUser: (accessToken) => authRequest('user', { method: 'GET', accessToken }),
    async getSubscription(user) {
      if (!user?.id) return null;
      const res = await request('subscriptions', {
        query: `?user_id=eq.${encodeURIComponent(user.id)}&select=*&limit=1`,
        jwt: user.accessToken || '',
      });
      return Array.isArray(res.data) ? res.data[0] || null : null;
    },
    async saveSubscription(userId, customerId, subscriptionId, status) {
      return request('subscriptions', {
        method: 'POST',
        query: '?on_conflict=user_id',
        useServiceRole: true,
        body: {
          user_id: userId,
          stripe_customer_id: customerId,
          stripe_subscription_id: subscriptionId,
          status,
          updated_at: new Date().toISOString(),
        },
      });
    },
    async addBugReport(user, { title, description, page = '/dashboard.html' }) {
      return request('bug_reports', {
        method: 'POST',
        jwt: user?.accessToken || '',
        body: { user_id: user?.id || null, title, description, page },
      });
    },
  };
}

const defaultStore = createSupabaseStore();
module.exports = { createSupabaseStore, defaultStore };
