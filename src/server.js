'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { loadEnv } = require('./lib/config');
loadEnv();

const { sendJson, readJson } = require('./lib/http');
const api = require('./api/routes');
const auth = require('./front/auth');
const waitlist = require('./front/waitlist');
const { publicConfig } = require('./front/config');

const PUBLIC = path.resolve(__dirname, '../public');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
};

const PAGE_ROUTES = {
  '/': 'index.html',
  '/signin': 'signin.html',
  '/signup': 'signup.html',
  '/forgot-password': 'forgot-password.html',
  '/reset-password': 'reset-password.html',
  '/check-email': 'check-email.html',
  '/verify-email': 'verify-email.html',
  '/waitlist/confirmed': 'waitlist-confirmed.html',
  '/account': 'account.html',
  '/privacy': 'privacy.html',
  '/terms': 'terms.html',
  '/contact': 'contact.html',
  '/app': 'dashboard.html',
  '/dashboard.html': 'dashboard.html',
  '/auth.html': 'signin.html',
  '/privacy.html': 'privacy.html',
  '/terms.html': 'terms.html',
};

const STATIC_PREFIXES = ['/css/', '/js/', '/fonts/', '/brand/'];

function safePublicPath(rel) {
  const resolved = path.resolve(PUBLIC, rel);
  if (!resolved.startsWith(PUBLIC + path.sep) && resolved !== PUBLIC) return null;
  return resolved;
}

async function sendFile(res, rel, { cache = 'no-cache' } = {}) {
  const filePath = safePublicPath(rel);
  if (!filePath) return sendJson(res, 404, { error: 'Not found.' });
  const content = await fs.promises.readFile(filePath);
  res.writeHead(200, {
    'content-type': MIME[path.extname(filePath)] || 'application/octet-stream',
    'x-content-type-options': 'nosniff',
    'cache-control': cache,
  });
  res.end(content);
}

function redirect(res, location, cookies = []) {
  const headers = { location, 'cache-control': 'no-store' };
  if (cookies.length) headers['set-cookie'] = cookies;
  res.writeHead(302, headers);
  res.end();
}

function sendJsonCookies(res, status, value, cookies = []) {
  const headers = {};
  if (cookies.length) headers['set-cookie'] = cookies;
  sendJson(res, status, value, headers);
}

function wantsHtml(req) {
  return String(req.headers.accept || '').includes('text/html');
}

async function handleFrontApi(req, res, url) {
  const route = `${req.method} ${url.pathname}`;

  if (route === 'GET /auth/session') {
    const session = await auth.readSession(req);
    const setCookies = [];
    if (!auth.parseCookies(req.headers.cookie).ja_csrf) {
      setCookies.push(`ja_csrf=${encodeURIComponent(session.csrf)}; Path=/; SameSite=Lax; Max-Age=${60 * 60 * 24 * 7}`);
    }
    if (session.rotated) {
      setCookies.push(...auth.setSessionCookies(req, session.rotated, session.csrf));
    }
    return sendJsonCookies(res, 200, {
      configured: session.configured,
      user: session.user,
      csrfToken: session.csrf,
      billingEnabled: publicConfig().billingEnabled,
      product: 'job-agent',
    }, setCookies);
  }

  if (route === 'POST /auth/signup') {
    const body = await readJson(req);
    if (!auth.csrfOk(req, body) && auth.parseCookies(req.headers.cookie).ja_csrf) {
      return sendJson(res, 403, { error: 'Refresh the page and try again.' });
    }
    try {
      const result = await auth.signUp({ email: body.email, password: body.password });
      const csrf = auth.ensureCsrf(req);
      if (result.session) {
        return sendJsonCookies(res, 200, {
          ok: true,
          user: { email: result.session.user?.email || body.email },
          next: '/waitlist/confirmed',
        }, auth.setSessionCookies(req, result.session, csrf));
      }
      return sendJson(res, 200, {
        ok: true,
        needsConfirmation: true,
        next: '/check-email?flow=signup',
      });
    } catch (error) {
      return sendJson(res, error.status || 500, { error: error.message, code: error.code });
    }
  }

  if (route === 'POST /auth/signin') {
    const body = await readJson(req);
    try {
      const session = await auth.signIn({ email: body.email, password: body.password });
      const csrf = auth.ensureCsrf(req);
      return sendJsonCookies(res, 200, {
        ok: true,
        user: { email: session.user?.email || body.email },
        next: '/waitlist/confirmed',
      }, auth.setSessionCookies(req, session, csrf));
    } catch (error) {
      return sendJson(res, error.status || 500, { error: error.message, code: error.code });
    }
  }

  if (route === 'POST /auth/signout') {
    const session = await auth.readSession(req);
    await auth.signOut(session.accessToken);
    return sendJsonCookies(res, 200, { ok: true }, auth.clearSessionCookies(req));
  }

  if (route === 'POST /auth/forgot') {
    const body = await readJson(req);
    try {
      if (!publicConfig().authConfigured) {
        return sendJson(res, 503, { error: 'Sign-in isn\'t open yet.', code: 'AUTH_NOT_CONFIGURED' });
      }
      await auth.requestPasswordReset(body.email);
      return sendJson(res, 200, {
        ok: true,
        message: 'Password reset isn\'t open to the public yet.',
      });
    } catch (error) {
      return sendJson(res, error.status || 500, { error: error.message });
    }
  }

  if (route === 'POST /auth/reset') {
    const body = await readJson(req);
    try {
      const session = await auth.readSession(req);
      const token = body.accessToken || session.accessToken;
      await auth.updatePassword({ accessToken: token, password: body.password });
      return sendJson(res, 200, { ok: true });
    } catch (error) {
      return sendJson(res, error.status || 500, { error: error.message, code: error.code });
    }
  }

  if (route === 'POST /waitlist') {
    const body = await readJson(req);
    const session = await auth.readSession(req);
    if (!session.user || !session.accessToken) {
      return sendJson(res, 401, { error: 'Sign in to join the waitlist.', code: 'AUTH_REQUIRED' });
    }
    if (!auth.csrfOk(req, body)) {
      return sendJson(res, 403, { error: 'Refresh the page and try again.', code: 'CSRF' });
    }
    try {
      const cookies = parseWaitlistCookie(req);
      const result = await waitlist.joinWaitlist({
        accessToken: session.accessToken,
        userId: session.user.id,
        product: body.product || 'job-agent',
      });
      const state = cookies ? 'already_on_list' : result.state;
      const setCookies = [
        `ja_wl=1; Path=/; SameSite=Lax; Max-Age=${60 * 60 * 24 * 365}${publicConfig().appBaseUrl.startsWith('https://') ? '; Secure' : ''}`,
      ];
      if (session.rotated) setCookies.push(...auth.setSessionCookies(req, session.rotated, session.csrf));
      return sendJsonCookies(res, 200, { ok: true, state, email: session.user.email }, setCookies);
    } catch (error) {
      return sendJson(res, error.status || 500, { error: error.message, code: error.code });
    }
  }

  if (route === 'POST /account/delete') {
    const body = await readJson(req);
    const session = await auth.readSession(req);
    if (!session.user) {
      return sendJson(res, 401, { error: 'Sign in to manage this account.', code: 'AUTH_REQUIRED' });
    }
    if (!auth.csrfOk(req, body)) {
      return sendJson(res, 403, { error: 'Refresh the page and try again.', code: 'CSRF' });
    }
    if (String(body.confirm || '') !== 'DELETE') {
      return sendJson(res, 400, { error: 'Type DELETE to confirm.' });
    }
    try {
      await waitlist.deleteAccount();
      return sendJson(res, 200, { ok: true });
    } catch (error) {
      return sendJson(res, error.status || 503, { error: error.message, code: error.code });
    }
  }

  return false;
}

function parseWaitlistCookie(req) {
  return auth.parseCookies(req.headers.cookie).ja_wl === '1';
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host || '127.0.0.1:8790'}`);

    if (url.pathname === '/api/waitlist' || url.pathname.startsWith('/api/waitlist/')) {
      return sendJson(res, 404, { error: 'Not found.' });
    }

    if (url.pathname.startsWith('/api/')) {
      return await api.handle(req, res, url);
    }

    if (
      url.pathname === '/auth/session' ||
      url.pathname.startsWith('/auth/') ||
      url.pathname === '/waitlist' ||
      url.pathname === '/account/delete'
    ) {
      const handled = await handleFrontApi(req, res, url);
      if (handled !== false) return handled;
    }

    if (url.pathname === '/favicon.ico') {
      return await sendFile(res, 'brand/favicon.ico', { cache: 'public, max-age=86400' });
    }

    if (STATIC_PREFIXES.some((prefix) => url.pathname.startsWith(prefix))) {
      const rel = url.pathname.replace(/^\//, '');
      if (rel.includes('..')) return sendJson(res, 404, { error: 'Not found.' });
      return await sendFile(res, rel, { cache: 'public, max-age=86400' });
    }

    if (url.pathname === '/waitlist/confirmed') {
      const session = await auth.readSession(req);
      const preview = url.searchParams.get('state');
      if (!session.user && preview !== 'new' && preview !== 'already') {
        return redirect(res, '/signin?product=job-agent&intent=waitlist');
      }
      return await sendFile(res, 'waitlist-confirmed.html');
    }

    if (url.pathname === '/account') {
      return await sendFile(res, 'account.html');
    }

    const page = PAGE_ROUTES[url.pathname];
    if (page) return await sendFile(res, page);

    if (url.pathname === '/index.html') return await sendFile(res, 'index.html');

    return sendJson(res, 404, { error: 'Not found.' });
  } catch (error) {
    if (error && error.code === 'ENOENT') return sendJson(res, 404, { error: 'Not found.' });
    sendJson(res, error.status || 500, { error: error.message || 'Server error.' });
  }
});

const host = process.env.HOST || '127.0.0.1';
const port = Number(process.env.PORT || 8790);

function startServer(listenPort = port, listenHost = host) {
  server.listen(listenPort, listenHost, () => {
    if (require.main === module) {
      console.log(`Job Agent listening at http://${listenHost}:${listenPort}`);
    }
  });
  return server;
}

if (require.main === module) startServer();

module.exports = { server, startServer };
