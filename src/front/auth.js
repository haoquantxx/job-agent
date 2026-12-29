'use strict';

const crypto = require('node:crypto');
const { publicConfig } = require('./config');

const COOKIE_ACCESS = 'ja_at';
const COOKIE_REFRESH = 'ja_rt';
const COOKIE_CSRF = 'ja_csrf';
const GENERIC_SIGNIN = 'Email or password is incorrect.';
const MIN_PASSWORD = 10;

let fetchImpl = (...args) => fetch(...args);

function setFetchForTests(fn) {
  fetchImpl = typeof fn === 'function' ? fn : (...args) => fetch(...args);
}

function parseCookies(header = '') {
  const out = {};
  String(header || '')
    .split(';')
    .map((part) => part.trim())
    .filter(Boolean)
    .forEach((part) => {
      const i = part.indexOf('=');
      if (i < 0) return;
      out[decodeURIComponent(part.slice(0, i))] = decodeURIComponent(part.slice(i + 1));
    });
  return out;
}

function cookieSecure(req) {
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
  if (proto === 'https') return true;
  const base = publicConfig().appBaseUrl;
  return base.startsWith('https://');
}

function serializeCookie(name, value, { req, httpOnly = true, maxAge = 60 * 60 * 24 * 7, sameSite = 'Lax' } = {}) {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    'Path=/',
    `SameSite=${sameSite}`,
    `Max-Age=${maxAge}`,
  ];
  if (httpOnly) parts.push('HttpOnly');
  if (cookieSecure(req)) parts.push('Secure');
  return parts.join('; ');
}

function clearCookie(name, req, httpOnly = true, sameSite = 'Lax') {
  return serializeCookie(name, '', { req, httpOnly, maxAge: 0, sameSite });
}

function csrfCookie(req, token) {
  return serializeCookie(COOKIE_CSRF, token, { req, httpOnly: true, sameSite: 'Strict' });
}

function clearWaitlistCookie(req) {
  return clearCookie('ja_wl', req, false, 'Lax');
}

function passwordOk(password) {
  const value = String(password || '');
  return value.length >= MIN_PASSWORD && /[A-Za-z]/.test(value) && /[0-9]/.test(value);
}

function emailOk(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || '').trim());
}

async function supabaseAuth(pathname, { method = 'POST', body, accessToken } = {}) {
  const cfg = publicConfig();
  if (!cfg.authConfigured) {
    const error = new Error('Sign-in isn\'t open yet.');
    error.status = 503;
    error.code = 'AUTH_NOT_CONFIGURED';
    throw error;
  }
  const headers = {
    apikey: cfg.anonKey,
    Authorization: `Bearer ${accessToken || cfg.anonKey}`,
    'Content-Type': 'application/json',
  };
  const response = await fetchImpl(`${cfg.supabaseUrl}/auth/v1/${pathname}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(8000),
  });
  let data = null;
  const text = await response.text();
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { raw: text };
    }
  }
  return { ok: response.ok, status: response.status, data };
}

function sessionFromAuth(data) {
  if (!data || !data.access_token) return null;
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token || '',
    user: data.user || null,
  };
}

async function fetchUser(accessToken) {
  if (!accessToken) return null;
  const result = await supabaseAuth('user', { method: 'GET', accessToken });
  if (!result.ok || !result.data?.id) return null;
  return result.data;
}

async function refreshSession(refreshToken) {
  if (!refreshToken) return null;
  const result = await supabaseAuth('token?grant_type=refresh_token', {
    body: { refresh_token: refreshToken },
  });
  if (!result.ok) return null;
  return sessionFromAuth(result.data);
}

function csrfToken(req) {
  const cookies = parseCookies(req.headers.cookie);
  return cookies[COOKIE_CSRF] || '';
}

function ensureCsrf(req) {
  return csrfToken(req) || crypto.randomBytes(24).toString('base64url');
}

function csrfOk(req, body = {}) {
  const expected = csrfToken(req);
  const got = String(req.headers['x-csrf-token'] || body.csrf || '');
  if (!expected || !got) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(got);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function setSessionCookies(req, session, csrf) {
  const cookies = [
    serializeCookie(COOKIE_ACCESS, session.accessToken, { req, httpOnly: true, maxAge: 60 * 60 }),
    csrfCookie(req, csrf),
  ];
  if (session.refreshToken) {
    cookies.push(serializeCookie(COOKIE_REFRESH, session.refreshToken, { req, httpOnly: true }));
  }
  return cookies;
}

function clearSessionCookies(req) {
  return [
    clearCookie(COOKIE_ACCESS, req, true),
    clearCookie(COOKIE_REFRESH, req, true),
    clearCookie(COOKIE_CSRF, req, true, 'Strict'),
    clearWaitlistCookie(req),
  ];
}

async function readSession(req) {
  const cfg = publicConfig();
  if (!cfg.authConfigured) return { configured: false, user: null, accessToken: '', csrf: ensureCsrf(req) };
  const cookies = parseCookies(req.headers.cookie);
  let accessToken = cookies[COOKIE_ACCESS] || '';
  let refreshToken = cookies[COOKIE_REFRESH] || '';
  let user = accessToken ? await fetchUser(accessToken) : null;
  let rotated = null;
  if (!user && refreshToken) {
    const refreshed = await refreshSession(refreshToken);
    if (refreshed?.accessToken) {
      user = refreshed.user || (await fetchUser(refreshed.accessToken));
      accessToken = refreshed.accessToken;
      refreshToken = refreshed.refreshToken || refreshToken;
      rotated = { accessToken, refreshToken, user };
    }
  }
  return {
    configured: true,
    user: user ? { id: user.id, email: user.email || '' } : null,
    accessToken: user ? accessToken : '',
    refreshToken,
    csrf: ensureCsrf(req),
    rotated,
  };
}

async function verifyTokenHash({ tokenHash, type }) {
  const allowed = new Set(['signup', 'recovery', 'email_change', 'email']);
  if (!tokenHash || !allowed.has(type)) {
    const error = new Error('This link is missing or expired.');
    error.status = 400;
    throw error;
  }
  const result = await supabaseAuth('verify', {
    body: { token_hash: tokenHash, type },
  });
  const session = sessionFromAuth(result.data);
  if (!result.ok || !session) {
    const error = new Error('This link is missing or expired.');
    error.status = 400;
    throw error;
  }
  return session;
}

async function signUp({ email, password, ageConfirmed, intent }) {
  if (ageConfirmed !== true) {
    const error = new Error('Confirm that you are 16 or older.');
    error.status = 400;
    throw error;
  }
  if (!emailOk(email)) {
    const error = new Error('Enter a valid email.');
    error.status = 400;
    throw error;
  }
  if (!passwordOk(password)) {
    const error = new Error('Use at least 10 characters, with a letter and a number.');
    error.status = 400;
    throw error;
  }
  const cfg = publicConfig();
  const confirmUrl = intent === 'waitlist'
    ? `${cfg.appBaseUrl}/auth/confirm?intent=waitlist`
    : `${cfg.appBaseUrl}/auth/confirm`;
  const result = await supabaseAuth('signup', {
    body: {
      email: String(email).trim().toLowerCase(),
      password,
      options: { emailRedirectTo: confirmUrl },
    },
  });
  if (result.status === 429) {
    const error = new Error('Too many attempts. Try again later.');
    error.status = 429;
    throw error;
  }
  if (!result.ok) {
    const error = new Error('Could not create the account.');
    error.status = 400;
    throw error;
  }
  return {
    session: sessionFromAuth(result.data),
    needsConfirmation: !result.data?.access_token,
    user: result.data?.user || result.data || null,
  };
}

async function signIn({ email, password }) {
  if (!emailOk(email) || !password) {
    const error = new Error(GENERIC_SIGNIN);
    error.status = 401;
    throw error;
  }
  const result = await supabaseAuth('token?grant_type=password', {
    body: { email: String(email).trim().toLowerCase(), password },
  });
  if (result.status === 429) {
    const error = new Error('Too many attempts. Try again later.');
    error.status = 429;
    throw error;
  }
  const session = sessionFromAuth(result.data);
  if (!result.ok || !session) {
    const error = new Error(GENERIC_SIGNIN);
    error.status = 401;
    throw error;
  }
  return session;
}

async function signOut(accessToken) {
  if (!accessToken || !publicConfig().authConfigured) return;
  try {
    await supabaseAuth('logout', { accessToken });
  } catch {
    // Local cookies are cleared even if the auth service is unreachable.
  }
}

async function requestPasswordReset(email) {
  if (!emailOk(email)) {
    const error = new Error('Enter a valid email.');
    error.status = 400;
    throw error;
  }
  const cfg = publicConfig();
  await supabaseAuth('recover', {
    body: {
      email: String(email).trim().toLowerCase(),
      redirect_to: `${cfg.appBaseUrl}/auth/confirm`,
    },
  });
  return { ok: true };
}

async function updatePassword({ accessToken, password }) {
  if (!passwordOk(password)) {
    const error = new Error('Use at least 10 characters, with a letter and a number.');
    error.status = 400;
    throw error;
  }
  if (!accessToken) {
    const error = new Error('This reset link is missing or expired.');
    error.status = 400;
    throw error;
  }
  const result = await supabaseAuth('user', {
    method: 'PUT',
    accessToken,
    body: { password },
  });
  if (!result.ok) {
    const error = new Error('This reset link is missing or expired.');
    error.status = 400;
    throw error;
  }
  return { ok: true };
}

async function exchangeCode(code) {
  const result = await supabaseAuth('token?grant_type=pkce', {
    body: { auth_code: code },
  });
  if (result.ok) return sessionFromAuth(result.data);
  const fallback = await supabaseAuth('verify', {
    body: { type: 'signup', token_hash: code },
  });
  if (!fallback.ok) return null;
  return sessionFromAuth(fallback.data);
}

module.exports = {
  COOKIE_ACCESS,
  COOKIE_REFRESH,
  COOKIE_CSRF,
  GENERIC_SIGNIN,
  setFetchForTests,
  parseCookies,
  publicConfig,
  passwordOk,
  emailOk,
  csrfOk,
  ensureCsrf,
  csrfCookie,
  clearWaitlistCookie,
  setSessionCookies,
  clearSessionCookies,
  readSession,
  signUp,
  verifyTokenHash,
  signIn,
  signOut,
  requestPasswordReset,
  updatePassword,
  exchangeCode,
  fetchUser,
};
