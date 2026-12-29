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
const { originAllowed } = require('./front/guard');
const rateLimit = require('./front/rate-limit');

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

function billingEnabled() {
  return String(process.env.BILLING_ENABLED || '') === '1';
}

function escapeAttr(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;');
}

function requestHasWaitlistIntent(req) {
  try {
    const url = new URL(req.url, 'http://127.0.0.1');
    return url.searchParams.get('intent') === 'waitlist';
  } catch {
    return false;
  }
}

async function prepareHtml(req, rel) {
  let html = await fs.promises.readFile(safePublicPath(rel), 'utf8');
  const csrf = auth.ensureCsrf(req);
  if (!html.includes('name="csrf-token"')) {
    html = html.replace('</head>', `<meta name="csrf-token" content="${escapeAttr(csrf)}"></head>`);
  }
  const session = await auth.readSession(req);
  const authLinks = session.user
    ? '<a class="header-signin" href="/account">Account</a><button class="btn btn-ghost" type="button" data-signout><span>Sign out</span></button>'
    : '<a class="header-signin" href="/signin?product=job-agent&amp;intent=waitlist">Sign in</a><a class="header-signin" href="/signup?product=job-agent&amp;intent=waitlist">Create account</a>';
  html = html.replace(/<div class="header-actions" data-header-auth>[\s\S]*?<\/div>/, `<div class="header-actions" data-header-auth>${authLinks}</div>`);
  if (rel === 'signup.html' || rel === 'signin.html') {
    const waitlistIntent = requestHasWaitlistIntent(req);
    if (rel === 'signup.html') {
      html = html.replace('<!--waitlist-claim-->', waitlistIntent
        ? '<p class="auth-sub">Creating an account adds you to the job agent waitlist.</p>'
        : '');
    } else {
      html = html.replace('<!--waitlist-claim-->', waitlistIntent
        ? '<p class="auth-sub">Sign in to join the job agent waitlist.</p>'
        : '');
    }
    if (!waitlistIntent) {
      html = html.replace(/<div class="form-stack" data-join-panel hidden>[\s\S]*?<\/div>/, '');
    }
  }
  if (rel === 'waitlist-confirmed.html') {
    const state = session.user ? waitlist.waitlistStateFor(session.user.id) : '';
    const view = state === 'already_on_list' ? 'already' : state === 'added' ? 'new' : '';
    html = html.replace('data-waitlist-state=""', `data-waitlist-state="${view}"`);
  }
  const cookies = [];
  if (!auth.parseCookies(req.headers.cookie).ja_csrf) cookies.push(auth.csrfCookie(req, csrf));
  if (auth.parseCookies(req.headers.cookie).ja_wl) cookies.push(auth.clearWaitlistCookie(req));
  return { html, cookies };
}

async function sendFile(req, res, rel, { cache = 'no-cache' } = {}) {
  const filePath = safePublicPath(rel);
  if (!filePath) return sendJson(res, 404, { error: 'Not found.' });
  if ((rel === 'js/billing.js' || rel === 'js/dashboard.js' || rel === 'dashboard.html' || rel === 'css/app.css') && !billingEnabled()) {
    return sendJson(res, 404, { error: 'Not found.' });
  }
  if (rel === 'js/dashboard.js' || rel === 'dashboard.html') {
    return sendJson(res, 404, { error: 'Not found.' });
  }
  if (rel.endsWith('.html')) {
    const prepared = await prepareHtml(req, rel);
    const headers = {
      'content-type': MIME['.html'],
      'x-content-type-options': 'nosniff',
      'cache-control': 'no-store',
    };
    if (prepared.cookies.length) headers['set-cookie'] = prepared.cookies;
    res.writeHead(200, headers);
    res.end(prepared.html);
    return;
  }
  const content = await fs.promises.readFile(filePath);
  res.writeHead(200, {
    'content-type': MIME[path.extname(filePath)] || 'application/octet-stream',
    'x-content-type-options': 'nosniff',
    'cache-control': cache,
  });
  res.end(content);
}

function rejectUnsafePost(req, res, body) {
  if (!originAllowed(req)) {
    sendJson(res, 403, { error: 'Request origin is not allowed.' });
    return true;
  }
  if (!auth.csrfOk(req, body || {})) {
    sendJson(res, 403, { error: 'Refresh the page and try again.', code: 'CSRF' });
    return true;
  }
  return false;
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

async function sendConfirmError(req, res, message) {
  const prepared = await prepareHtml(req, 'confirm-error.html');
  const html = prepared.html.replace('data-confirm-error=""', `data-confirm-error="${escapeAttr(message)}"`)
    .replace('<!--confirm-error-->', escapeAttr(message));
  const headers = {
    'content-type': MIME['.html'],
    'x-content-type-options': 'nosniff',
    'cache-control': 'no-store',
  };
  if (prepared.cookies.length) headers['set-cookie'] = prepared.cookies;
  res.writeHead(400, headers);
  res.end(html);
}

async function handleFrontApi(req, res, url) {
  const route = `${req.method} ${url.pathname}`;

  if (route === 'GET /auth/session') {
    const session = await auth.readSession(req);
    const setCookies = [];
    if (!auth.parseCookies(req.headers.cookie).ja_csrf) {
      setCookies.push(auth.csrfCookie(req, session.csrf));
    }
    if (auth.parseCookies(req.headers.cookie).ja_wl) setCookies.push(auth.clearWaitlistCookie(req));
    if (session.rotated) {
      setCookies.push(...auth.setSessionCookies(req, session.rotated, session.csrf));
    }
    return sendJsonCookies(res, 200, {
      configured: session.configured,
      user: session.user,
      csrfToken: session.csrf,
      billingEnabled: billingEnabled(),
      product: 'job-agent',
    }, setCookies);
  }

  if (route === 'GET /waitlist/status') {
    const session = await auth.readSession(req);
    if (!session.user) return sendJson(res, 401, { error: 'Sign in to join the waitlist.', code: 'AUTH_REQUIRED' });
    return sendJson(res, 200, { ok: true, state: waitlist.waitlistStateFor(session.user.id) });
  }

  if (route === 'POST /auth/signup') {
    return sendJson(res, 404, { error: 'Not found.' });
  }

  if (route === 'POST /signup') {
    const body = await readJson(req);
    if (rejectUnsafePost(req, res, body)) return;
    try {
      const result = await auth.signUp({
        email: body.email,
        password: body.password,
        ageConfirmed: body.age === true || body.age === 'true' || body.age === 'on',
        intent: body.intent === 'waitlist' ? 'waitlist' : '',
      });
      const csrf = auth.ensureCsrf(req);
      const waitlistIntent = body.intent === 'waitlist';
      if (result.session) {
        let joined = false;
        if (waitlistIntent && result.session.user?.id) {
          try {
            await waitlist.joinWaitlist({
              accessToken: result.session.accessToken,
              userId: result.session.user.id,
              product: 'job-agent',
            });
            joined = true;
          } catch {
            joined = false;
          }
        }
        return sendJsonCookies(res, 200, {
          ok: true,
          user: { email: result.session.user?.email || body.email },
          joined,
          next: joined ? '/waitlist/confirmed' : (waitlistIntent ? '/signup?product=job-agent&intent=waitlist' : '/account'),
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
    if (rejectUnsafePost(req, res, body)) return;
    try {
      const session = await auth.signIn({ email: body.email, password: body.password });
      const csrf = auth.ensureCsrf(req);
      return sendJsonCookies(res, 200, {
        ok: true,
        user: { email: session.user?.email || body.email },
        next: body.intent === 'waitlist' ? '/signin?product=job-agent&intent=waitlist' : '/account',
      }, auth.setSessionCookies(req, session, csrf));
    } catch (error) {
      return sendJson(res, error.status || 500, { error: error.message, code: error.code });
    }
  }

  if (route === 'POST /auth/signout') {
    const body = await readJson(req).catch(() => ({}));
    if (rejectUnsafePost(req, res, body)) return;
    const session = await auth.readSession(req);
    await auth.signOut(session.accessToken);
    return sendJsonCookies(res, 200, { ok: true }, auth.clearSessionCookies(req));
  }

  if (route === 'POST /auth/forgot') {
    const body = await readJson(req);
    if (rejectUnsafePost(req, res, body)) return;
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
    if (rejectUnsafePost(req, res, body)) return;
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
    if (rejectUnsafePost(req, res, body)) return;
    const session = await auth.readSession(req);
    if (!session.user || !session.accessToken) {
      return sendJson(res, 401, { error: 'Sign in to join the waitlist.', code: 'AUTH_REQUIRED' });
    }
    const ip = String(req.socket.remoteAddress || 'unknown');
    if (!rateLimit.consume(`waitlist-ip:${ip}`, 5, 15 * 60 * 1000) || !rateLimit.consume(`waitlist-user:${session.user.id}`, 5, 15 * 60 * 1000)) {
      return sendJson(res, 429, { error: 'Too many waitlist requests. Try again later.' });
    }
    try {
      const result = await waitlist.joinWaitlist({
        accessToken: session.accessToken,
        userId: session.user.id,
        product: body.product || 'job-agent',
      });
      const setCookies = [auth.clearWaitlistCookie(req)];
      if (session.rotated) setCookies.push(...auth.setSessionCookies(req, session.rotated, session.csrf));
      return sendJsonCookies(res, 200, {
        ok: true,
        already: result.state === 'already_on_list',
        state: result.state,
        email: session.user.email,
      }, setCookies);
    } catch (error) {
      return sendJson(res, error.status || 500, { error: error.message, code: error.code });
    }
  }

  if (route === 'POST /account/delete') {
    const body = await readJson(req);
    if (rejectUnsafePost(req, res, body)) return;
    const session = await auth.readSession(req);
    if (!session.user) {
      return sendJson(res, 401, { error: 'Sign in to manage this account.', code: 'AUTH_REQUIRED' });
    }
    if (rejectUnsafePost(req, res, body)) return;
    if (String(body.confirm || '').trim() !== 'DELETE') {
      return sendJson(res, 400, { error: 'Type DELETE to confirm.' });
    }
    try {
      await waitlist.deleteAccount({ accessToken: session.accessToken });
      return sendJson(res, 200, { ok: true });
    } catch (error) {
      return sendJson(res, error.status || 503, { error: error.message, code: error.code });
    }
  }

  return false;
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host || '127.0.0.1:8790'}`);

    if (url.pathname === '/api/waitlist' || url.pathname.startsWith('/api/waitlist/')) {
      return sendJson(res, 404, { error: 'Not found.' });
    }

    if (url.pathname === '/api/billing' || url.pathname.startsWith('/api/billing/')) {
      if (!billingEnabled()) return sendJson(res, 404, { error: 'Not found.' });
    }

    if (url.pathname === '/app' || url.pathname.startsWith('/app/') || url.pathname === '/dashboard' || url.pathname === '/dashboard.html') {
      const session = await auth.readSession(req);
      return redirect(res, session.user ? '/waitlist/confirmed' : '/');
    }

    if (url.pathname === '/auth/confirm') {
      try {
        const session = await auth.verifyTokenHash({
          tokenHash: url.searchParams.get('token_hash'),
          type: url.searchParams.get('type'),
        });
        const csrf = auth.ensureCsrf(req);
        const type = url.searchParams.get('type');
        const waitlistIntent = url.searchParams.get('intent') === 'waitlist';
        if ((type === 'signup' || type === 'email') && waitlistIntent) {
          try {
            if (session.user?.id) {
              await waitlist.joinWaitlist({
                accessToken: session.accessToken,
                userId: session.user.id,
                product: 'job-agent',
              });
            }
          } catch {
            // Confirmed page shows the server state, or a join button if the join did not land.
          }
        }
        const next = type === 'recovery' ? '/reset-password' : '/waitlist/confirmed';
        return redirect(res, next, auth.setSessionCookies(req, session, csrf));
      } catch (error) {
        return await sendConfirmError(req, res, error.message || 'This link is missing or expired.');
      }
    }

    if (url.pathname.startsWith('/api/')) {
      return await api.handle(req, res, url);
    }

    if (
      url.pathname === '/auth/session' ||
      url.pathname.startsWith('/auth/') ||
      (req.method === 'POST' && url.pathname === '/signup') ||
      url.pathname === '/waitlist' ||
      url.pathname === '/waitlist/status' ||
      url.pathname === '/account/delete'
    ) {
      const handled = await handleFrontApi(req, res, url);
      if (handled !== false) return handled;
    }

    if (url.pathname === '/favicon.ico') {
      return await sendFile(req, res, 'brand/favicon.ico', { cache: 'public, max-age=86400' });
    }

    if (STATIC_PREFIXES.some((prefix) => url.pathname.startsWith(prefix))) {
      const rel = url.pathname.replace(/^\//, '');
      if (rel.includes('..')) return sendJson(res, 404, { error: 'Not found.' });
      return await sendFile(req, res, rel, { cache: 'public, max-age=86400' });
    }

    if (url.pathname === '/waitlist/confirmed') {
      const session = await auth.readSession(req);
      if (!session.user) {
        return redirect(res, '/signin?product=job-agent&intent=waitlist');
      }
      return await sendFile(req, res, 'waitlist-confirmed.html');
    }

    if (url.pathname === '/account') {
      const session = await auth.readSession(req);
      if (!session.user) return redirect(res, '/signin?product=job-agent&intent=waitlist&next=/account');
      return await sendFile(req, res, 'account.html');
    }

    const page = PAGE_ROUTES[url.pathname];
    if (page) return await sendFile(req, res, page);

    if (url.pathname === '/index.html') return await sendFile(req, res, 'index.html');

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
