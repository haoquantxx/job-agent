'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const http = require('node:http');

const auth = require('../src/front/auth');
const waitlist = require('../src/front/waitlist');
const { server, startServer } = require('../src/server');

const PUBLIC = path.resolve(__dirname, '../public');

function listen() {
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve(server.address().port));
  });
}

function request(port, { method = 'GET', pathname = '/', headers = {}, body } = {}) {
  const nextHeaders = { ...headers };
  if (method === 'POST' && !nextHeaders.origin && !nextHeaders.Origin) {
    nextHeaders.origin = `http://127.0.0.1:${port}`;
  }
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1',
      port,
      path: pathname,
      method,
      headers: nextHeaders,
    }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        resolve({
          status: res.statusCode,
          headers: res.headers,
          body: Buffer.concat(chunks).toString('utf8'),
        });
      });
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

function cookieHeader(setCookie) {
  const list = Array.isArray(setCookie) ? setCookie : setCookie ? [setCookie] : [];
  return list.map((item) => item.split(';')[0]).join('; ');
}

function readPublic(rel) {
  return fs.readFileSync(path.join(PUBLIC, rel), 'utf8');
}

function walk(dir, files = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, files);
    else files.push(full);
  }
  return files;
}

let port;

test.before(async () => {
  port = await listen();
});

test.after(() => {
  server.close();
});

test('public routes render the waitlist front and keep legal pages unlinked from the home page', async () => {
  const routes = [
    ['/', 'Tailored resumes, built from your courses.'],
    ['/signup?product=job-agent&intent=waitlist', 'Create a free account'],
    ['/signin?product=job-agent&intent=waitlist', 'Sign in'],
    ['/forgot-password', 'Reset your password'],
    ['/reset-password', 'Choose a new password'],
    ['/privacy', 'being finalised'],
    ['/terms', 'being finalised'],
    ['/contact', 'Contact'],
    ['/account', 'Delete my account'],
  ];
  for (const [pathname, needle] of routes) {
    const res = await request(port, { pathname });
    assert.equal(res.status, 200, pathname);
    assert.match(res.body, new RegExp(needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  }

  const home = await request(port, { pathname: '/' });
  assert.match(home.body, /Join the waitlist/);
  assert.match(home.body, /\/signup\?product=job-agent&amp;intent=waitlist/);
  assert.match(home.body, /Turn your transcript into a tailored resume and cover letter for each job you can realistically apply for\./);
  assert.match(home.body, /job agent is in development\. Creating an account adds you to the waitlist\./);
  assert.match(home.body, /href="\/privacy"/);
  assert.match(home.body, /href="\/terms"/);
  assert.match(home.body, /href="\/contact"/);
  assert.match(home.body, /Privacy policy/);
  assert.match(home.body, /Terms of use/);

  const signup = await request(port, { pathname: '/signup' });
  assert.match(signup.body, /By signing up you agree to the/);
  assert.match(signup.body, /href="\/terms"/);
  assert.match(signup.body, /href="\/privacy"/);

  const account = await request(port, { pathname: '/account' });
  assert.match(account.body, /Forgot password\?/);

  const missingApi = await request(port, { pathname: '/api/waitlist' });
  assert.equal(missingApi.status, 404);

  const signedOut = await request(port, { pathname: '/waitlist/confirmed' });
  assert.equal(signedOut.status, 302);
  assert.match(signedOut.headers.location, /\/signin/);

  assert.match(home.body, /Can I use it now\?/);
  assert.match(home.body, /Not yet\. You can join the waitlist now\./);
  assert.doesNotMatch(home.body, /hear when it opens|tell you when it opens/);
  assert.match(home.body, /aria-controls="site-menu"/);
});

test('sign-in and sign-up headers swap the account action', async () => {
  const signin = await request(port, { pathname: '/signin' });
  assert.match(signin.body, /Create account/);
  assert.doesNotMatch(signin.body, />Sign in<\/span><\/a>\s*<a class="btn btn-primary"/);

  const signup = await request(port, { pathname: '/signup' });
  assert.match(signup.body, />Sign in</);
  assert.doesNotMatch(signup.body, /Create account/);
});

test('waitlist POST calls join_waitlist on the server with the user token', async () => {
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_ANON_KEY = 'anon-test-key';
  process.env.APP_BASE_URL = 'http://127.0.0.1';
  waitlist.resetWaitlistMemory();

  const calls = [];
  const fakeFetch = async (url, options = {}) => {
    calls.push({ url: String(url), options });
    if (String(url).includes('/auth/v1/token?grant_type=password')) {
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({
          access_token: 'user-access-token',
          refresh_token: 'user-refresh-token',
          user: { id: 'user-1', email: 'sam@example.com' },
        }),
      };
    }
    if (String(url).includes('/auth/v1/user')) {
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ id: 'user-1', email: 'sam@example.com' }),
      };
    }
    if (String(url).includes('/rest/v1/rpc/join_waitlist')) {
      return { ok: true, status: 200, text: async () => '' };
    }
    return { ok: false, status: 404, text: async () => '{}' };
  };
  auth.setFetchForTests(fakeFetch);
  waitlist.setFetchForTests(fakeFetch);

  const sessionRes = await request(port, { pathname: '/auth/session' });
  const csrf = JSON.parse(sessionRes.body).csrfToken;
  let cookies = cookieHeader(sessionRes.headers['set-cookie']);

  const signin = await request(port, {
    method: 'POST',
    pathname: '/auth/signin',
    headers: {
      'content-type': 'application/json',
      cookie: cookies,
      'x-csrf-token': csrf,
    },
    body: JSON.stringify({ email: 'sam@example.com', password: 'longenough1' }),
  });
  assert.equal(signin.status, 200);
  cookies = [cookies, cookieHeader(signin.headers['set-cookie'])].filter(Boolean).join('; ');

  const first = await request(port, {
    method: 'POST',
    pathname: '/waitlist',
    headers: {
      'content-type': 'application/json',
      cookie: cookies,
      'x-csrf-token': csrf,
    },
    body: JSON.stringify({ product: 'job-agent', csrf }),
  });
  assert.equal(first.status, 200);
  assert.equal(JSON.parse(first.body).state, 'added');

  const rpc = calls.find((call) => call.url.includes('/rest/v1/rpc/join_waitlist'));
  assert.ok(rpc);
  assert.equal(rpc.options.headers.Authorization, 'Bearer user-access-token');
  assert.equal(JSON.parse(rpc.options.body).p_product, 'job-agent');
  assert.equal(JSON.parse(rpc.options.body).email, undefined);

  cookies = [cookies, cookieHeader(first.headers['set-cookie'])].filter(Boolean).join('; ');
  const second = await request(port, {
    method: 'POST',
    pathname: '/waitlist',
    headers: {
      'content-type': 'application/json',
      cookie: cookies,
      'x-csrf-token': csrf,
    },
    body: JSON.stringify({ product: 'job-agent', csrf }),
  });
  assert.equal(second.status, 200);
  assert.equal(JSON.parse(second.body).state, 'already_on_list');

  const guest = await request(port, {
    method: 'POST',
    pathname: '/waitlist',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ product: 'job-agent' }),
  });
  assert.equal(guest.status, 403);

  auth.setFetchForTests(null);
  waitlist.setFetchForTests(null);
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_ANON_KEY;
  delete process.env.APP_BASE_URL;
});

test('account delete asks for DELETE and returns an honest error until the backend exists', async () => {
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_ANON_KEY = 'anon-test-key';
  process.env.APP_BASE_URL = 'http://127.0.0.1';

  const fakeFetch = async (url) => {
    if (String(url).includes('/auth/v1/token?grant_type=password')) {
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({
          access_token: 'user-access-token',
          refresh_token: 'user-refresh-token',
          user: { id: 'user-2', email: 'sam@example.com' },
        }),
      };
    }
    if (String(url).includes('/auth/v1/user')) {
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ id: 'user-2', email: 'sam@example.com' }),
      };
    }
    return { ok: false, status: 404, text: async () => '{}' };
  };
  auth.setFetchForTests(fakeFetch);

  const sessionRes = await request(port, { pathname: '/auth/session' });
  const csrf = JSON.parse(sessionRes.body).csrfToken;
  let cookies = cookieHeader(sessionRes.headers['set-cookie']);
  const signin = await request(port, {
    method: 'POST',
    pathname: '/auth/signin',
    headers: { 'content-type': 'application/json', cookie: cookies, 'x-csrf-token': csrf },
    body: JSON.stringify({ email: 'sam@example.com', password: 'longenough1', csrf }),
  });
  cookies = [cookies, cookieHeader(signin.headers['set-cookie'])].filter(Boolean).join('; ');

  const missing = await request(port, {
    method: 'POST',
    pathname: '/account/delete',
    headers: { 'content-type': 'application/json', cookie: cookies, 'x-csrf-token': csrf },
    body: JSON.stringify({ confirm: 'please', csrf }),
  });
  assert.equal(missing.status, 400);

  const honest = await request(port, {
    method: 'POST',
    pathname: '/account/delete',
    headers: { 'content-type': 'application/json', cookie: cookies, 'x-csrf-token': csrf },
    body: JSON.stringify({ confirm: 'DELETE', csrf }),
  });
  assert.equal(honest.status, 503);
  assert.match(JSON.parse(honest.body).error, /isn't available yet/);

  auth.setFetchForTests(null);
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_ANON_KEY;
  delete process.env.APP_BASE_URL;
});

test('public pages ship no prices, placeholders, confirm markers, or other companies\' logos', () => {
  const files = walk(PUBLIC).filter((file) => {
    const rel = path.relative(PUBLIC, file);
    if (rel === 'dashboard.html' || rel === 'auth.html' || rel.startsWith('css/app.css') || rel.startsWith('css/landing.css') || rel.startsWith('css/auth.css') || rel.startsWith('js/dashboard.js') || rel.startsWith('js/landing.js') || rel.startsWith('js/auth-ui.js')) {
      return false;
    }
    return /\.(html|css|js|svg)$/.test(file);
  });
  const banned = [
    /\[PLACEHOLDER\]/,
    /\[CONFIRM\]/,
    /\$\d/,
    /\bpricing\b/i,
    /\bUpgrade Pro\b/,
    /linkedin\.com/i,
    /indeed\.com/i,
  ];
  for (const file of files) {
    const text = fs.readFileSync(file, 'utf8');
    for (const pattern of banned) {
      assert.doesNotMatch(text, pattern, `${path.relative(PUBLIC, file)} matched ${pattern}`);
    }
  }
  const home = readPublic('index.html');
  assert.doesNotMatch(home, /Simplify|Teal|Huntr|Jobright/);
  assert.match(home, /Northline Studio/);
  assert.match(home, /sample workspace/);
});

test('self-hosted Sora and Inter files are present and referenced', () => {
  const css = readPublic('css/front.css');
  assert.match(css, /Sora-Bold\.woff2/);
  assert.match(css, /Inter-Regular\.woff2/);
  for (const file of [
    'fonts/Sora-Regular.woff2',
    'fonts/Sora-SemiBold.woff2',
    'fonts/Sora-Bold.woff2',
    'fonts/Inter-Regular.woff2',
    'fonts/Inter-Medium.woff2',
    'fonts/Inter-SemiBold.woff2',
  ]) {
    assert.ok(fs.existsSync(path.join(PUBLIC, file)), file);
  }
});

test('home page does not overflow at 390, 768, 1280, and 1440', async () => {
  const measured = await measureOverflow(port);
  for (const row of measured) {
    assert.ok(row.scrollWidth <= row.clientWidth + 1, `${row.width} overflow ${row.scrollWidth} > ${row.clientWidth}`);
    assert.equal(row.sora, true, `Sora did not load at ${row.width}`);
    assert.equal(row.inter, true, `Inter did not load at ${row.width}`);
    assert.match(row.title, /job agent/);
  }
});

async function measureOverflow(port) {
  const chrome = process.env.CHROME_PATH || 'google-chrome';
  const debugPort = 9333;
  const profile = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'job-agent-chrome-'));
  const child = spawn(chrome, [
    '--headless=new',
    '--disable-gpu',
    '--no-sandbox',
    `--user-data-dir=${profile}`,
    `--remote-debugging-port=${debugPort}`,
    'about:blank',
  ], { stdio: 'ignore' });

  try {
    const version = await waitForJson(`http://127.0.0.1:${debugPort}/json/version`);
    const wsUrl = version.webSocketDebuggerUrl;
    const rows = [];
    for (const width of [390, 768, 1280, 1440]) {
      const metrics = await evaluatePage(wsUrl, `http://127.0.0.1:${port}/`, width);
      rows.push({ width, ...metrics });
    }
    return rows;
  } finally {
    child.kill('SIGKILL');
    fs.rmSync(profile, { recursive: true, force: true });
  }
}

function waitForJson(url, tries = 40) {
  return new Promise((resolve, reject) => {
    const attempt = (left) => {
      fetch(url).then((res) => res.json()).then(resolve).catch((error) => {
        if (left <= 0) reject(error);
        else setTimeout(() => attempt(left - 1), 100);
      });
    };
    attempt(tries);
  });
}

function evaluatePage(browserWs, pageUrl, width) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(browserWs);
    let id = 0;
    const pending = new Map();
    const send = (method, params = {}, sessionId) => new Promise((res, rej) => {
      const next = ++id;
      pending.set(next, { res, rej });
      ws.send(JSON.stringify({ id: next, method, params, sessionId }));
    });
    ws.addEventListener('message', (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id && pending.has(msg.id)) {
        const { res, rej } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) rej(new Error(msg.error.message));
        else res(msg.result);
      }
    });
    ws.addEventListener('error', reject);
    ws.addEventListener('open', async () => {
      try {
        const target = await send('Target.createTarget', { url: 'about:blank' });
        const attached = await send('Target.attachToTarget', { targetId: target.targetId, flatten: true });
        const sessionId = attached.sessionId;
        await send('Emulation.setDeviceMetricsOverride', {
          width,
          height: 900,
          deviceScaleFactor: 1,
          mobile: width < 800,
        }, sessionId);
        await send('Page.enable', {}, sessionId);
        await send('Page.navigate', { url: pageUrl }, sessionId);
        await send('Runtime.evaluate', {
          expression: 'document.fonts.ready.then(() => true)',
          awaitPromise: true,
        }, sessionId);
        const evaluated = await send('Runtime.evaluate', {
          expression: `({
            scrollWidth: document.documentElement.scrollWidth,
            clientWidth: document.documentElement.clientWidth,
            sora: document.fonts.check('700 32px Sora'),
            inter: document.fonts.check('400 16px Inter'),
            title: document.title
          })`,
          returnByValue: true,
          awaitPromise: true,
        }, sessionId);
        ws.close();
        resolve(evaluated.result.value);
      } catch (error) {
        ws.close();
        reject(error);
      }
    });
  });
}

async function signInAs(email, userId) {
  const fakeFetch = async (url, options = {}) => {
    if (String(url).includes('/auth/v1/token?grant_type=password')) {
      const payload = JSON.parse(options.body || '{}');
      const id = payload.email === email ? userId : 'other-user';
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({
          access_token: `token-${id}`,
          refresh_token: `refresh-${id}`,
          user: { id, email: payload.email },
        }),
      };
    }
    if (String(url).includes('/auth/v1/user')) {
      const token = String(options.headers?.Authorization || '').replace('Bearer ', '');
      const id = token.replace('token-', '') || userId;
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ id, email }),
      };
    }
    if (String(url).includes('/rest/v1/rpc/join_waitlist')) {
      return { ok: true, status: 200, text: async () => '' };
    }
    return { ok: false, status: 404, text: async () => '{}' };
  };
  auth.setFetchForTests(fakeFetch);
  waitlist.setFetchForTests(fakeFetch);
  const sessionRes = await request(port, { pathname: '/auth/session' });
  const csrf = JSON.parse(sessionRes.body).csrfToken;
  let cookies = cookieHeader(sessionRes.headers['set-cookie']);
  const signin = await request(port, {
    method: 'POST',
    pathname: '/auth/signin',
    headers: { 'content-type': 'application/json', cookie: cookies, 'x-csrf-token': csrf },
    body: JSON.stringify({ email, password: 'longenough1', csrf }),
  });
  cookies = [cookies, cookieHeader(signin.headers['set-cookie'])].filter(Boolean).join('; ');
  return { csrf, cookies, signin };
}

test('cross-origin and missing CSRF posts are rejected, and a valid delete passes the checks', async () => {
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_ANON_KEY = 'anon-test-key';
  process.env.APP_BASE_URL = 'http://127.0.0.1';
  const { csrf, cookies } = await signInAs('sam@example.com', 'user-csrf');

  const evil = await request(port, {
    method: 'POST',
    pathname: '/account/delete',
    headers: {
      'content-type': 'application/json',
      cookie: cookies,
      origin: 'https://evil.example',
      'x-csrf-token': csrf,
    },
    body: JSON.stringify({ confirm: 'DELETE', csrf }),
  });
  assert.equal(evil.status, 403);

  const missing = await request(port, {
    method: 'POST',
    pathname: '/account/delete',
    headers: { 'content-type': 'application/json', cookie: cookies },
    body: JSON.stringify({ confirm: 'DELETE' }),
  });
  assert.equal(missing.status, 403);

  const valid = await request(port, {
    method: 'POST',
    pathname: '/account/delete',
    headers: { 'content-type': 'application/json', cookie: cookies, 'x-csrf-token': csrf },
    body: JSON.stringify({ confirm: '  DELETE  ', csrf }),
  });
  assert.equal(valid.status, 503);
  assert.match(JSON.parse(valid.body).error, /isn't available yet/);

  auth.setFetchForTests(null);
  waitlist.setFetchForTests(null);
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_ANON_KEY;
  delete process.env.APP_BASE_URL;
});

test('a second account does not inherit the first account waitlist state', async () => {
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_ANON_KEY = 'anon-test-key';
  process.env.APP_BASE_URL = 'http://127.0.0.1';
  waitlist.resetWaitlistMemory();

  const first = await signInAs('one@example.com', 'user-one');
  const firstJoin = await request(port, {
    method: 'POST',
    pathname: '/waitlist',
    headers: { 'content-type': 'application/json', cookie: `${first.cookies}; ja_wl=1`, 'x-csrf-token': first.csrf },
    body: JSON.stringify({ product: 'job-agent', csrf: first.csrf }),
  });
  assert.equal(JSON.parse(firstJoin.body).state, 'added');

  const second = await signInAs('two@example.com', 'user-two');
  const secondJoin = await request(port, {
    method: 'POST',
    pathname: '/waitlist',
    headers: {
      'content-type': 'application/json',
      cookie: `${second.cookies}; ja_wl=1`,
      'x-csrf-token': second.csrf,
    },
    body: JSON.stringify({ product: 'job-agent', csrf: second.csrf }),
  });
  assert.equal(secondJoin.status, 200);
  assert.equal(JSON.parse(secondJoin.body).state, 'added');

  const status = await request(port, {
    pathname: '/waitlist/status',
    headers: { cookie: second.cookies },
  });
  assert.equal(JSON.parse(status.body).state, 'added');

  auth.setFetchForTests(null);
  waitlist.setFetchForTests(null);
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_ANON_KEY;
  delete process.env.APP_BASE_URL;
});

test('billing strings are not served when billing is off', async () => {
  delete process.env.BILLING_ENABLED;
  const pages = ['/', '/dashboard.html', '/app', '/js/dashboard.js', '/js/billing.js'];
  for (const pathname of pages) {
    const res = await request(port, { pathname });
    if (pathname === '/js/billing.js') {
      assert.equal(res.status, 404);
      continue;
    }
    assert.equal(res.status, 200, pathname);
    assert.doesNotMatch(res.body, /Upgrade Pro|Plan: Free|Plan: Pro|pricing/i);
  }
});

test('existing dashboard route still serves the workspace', async () => {
  const res = await request(port, { pathname: '/dashboard.html' });
  assert.equal(res.status, 200);
  assert.match(res.body, /Degree &amp; Resume/);
});

// startServer is exported for the app entrypoint; tests bind the shared server directly.
void startServer;
