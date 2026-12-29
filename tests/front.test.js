'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const http = require('node:http');

const auth = require('../src/front/auth');
const waitlist = require('../src/front/waitlist');
const rateLimit = require('../src/front/rate-limit');
const { server, startServer } = require('../src/server');

const PUBLIC = path.resolve(__dirname, '../public');

function listen() {
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve(server.address().port));
  });
}

function request(port, { method = 'GET', pathname = '/', headers = {}, body } = {}) {
  const nextHeaders = { ...headers };
  if (method === 'POST' && nextHeaders.origin === undefined && nextHeaders.Origin === undefined) {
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
  ];
  for (const [pathname, needle] of routes) {
    const res = await request(port, { pathname });
    assert.equal(res.status, 200, pathname);
    assert.match(res.body, new RegExp(needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  }

  const home = await request(port, { pathname: '/' });
  assert.match(home.body, /Join the waitlist/);
  assert.match(home.body, /\/signup\?product=job-agent&amp;intent=waitlist/);
  assert.match(home.body, /You'll turn your transcript into a tailored resume and cover letter for each job you can realistically apply for\./);
  assert.match(home.body, /You'll upload your transcript, see live jobs in three tiers, and get a resume and cover letter drafted for each\. You'll apply yourself\. Join the waitlist\./);
  assert.match(home.body, /job agent will read your courses and map them to skills\./);
  assert.match(home.body, /Live jobs will be sorted into best match for your degree/);
  assert.match(home.body, /job agent is in development\. Upload your transcript and, if you like, your resume\./);
  assert.match(home.body, /It will map your courses to skills, find live jobs, sort the ones you can realistically apply for into three tiers, and draft a resume and cover letter for each job you pick\./);
  assert.match(home.body, /You review every document and apply yourself\. Join the waitlist\./);
  assert.match(home.body, /you review and send it yourself\./);
  assert.match(home.body, /you review them and apply yourself\./);
  assert.doesNotMatch(home.body, /It maps your courses to skills/);
  assert.doesNotMatch(home.body, /Creating an account adds you to the waitlist\./);
  assert.match(home.body, /href="\/privacy"/);
  assert.match(home.body, /href="\/terms"/);
  assert.match(home.body, /href="\/contact"/);
  assert.match(home.body, /Privacy policy/);
  assert.match(home.body, /Terms of use/);

  const signup = await request(port, { pathname: '/signup' });
  assert.match(signup.body, /Sign-up is 16\+\./);
  assert.match(signup.body, /By creating an account you agree to the/);
  assert.match(signup.body, /href="\/terms"/);
  assert.match(signup.body, /href="\/privacy"/);
  assert.match(signup.body, /I'm 16 or older/);
  assert.doesNotMatch(signup.body, /Sign out/);
  assert.match(signup.body, /Create account/);

  const account = await request(port, { pathname: '/account' });
  assert.equal(account.status, 302);
  assert.match(account.headers.location, /\/signin/);

  const privacy = await request(port, { pathname: '/privacy' });
  assert.match(privacy.body, /Sign in/);
  assert.match(privacy.body, /Create account/);
  assert.doesNotMatch(privacy.body, /Sign out/);

  const missingApi = await request(port, { pathname: '/api/waitlist' });
  assert.equal(missingApi.status, 404);

  const signedOut = await request(port, { pathname: '/waitlist/confirmed?state=already' });
  assert.equal(signedOut.status, 302);
  assert.match(signedOut.headers.location, /\/signin/);

  assert.match(home.body, /Can I use job agent now\?/);
  assert.match(home.body, /Built from what you studied\./);
  assert.match(home.body, /What's built, and why it matters/);
  assert.match(home.body, /Sample/);
  assert.doesNotMatch(home.body, /Resume Genius|15–60|17%/);
  assert.match(home.body, /Built so far, not open to the public yet\./);
  assert.match(home.body, /Hard requirements flagged first\./);
  assert.match(home.body, /plain text: paste it in or upload a \.txt file\. Word, PDF and image uploads are coming soon\./);
  assert.match(home.body, /Coming soon/);
  assert.doesNotMatch(home.body, /Coming next/);
  assert.match(home.body, /Word, PDF and photo or screenshot uploads\./);
  assert.match(home.body, /Today the job agent reads plain text only \(paste or a \.txt file\)\./);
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
  assert.match(signup.body, /Create account/);
  assert.doesNotMatch(signup.body, /Sign out/);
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
  assert.equal(JSON.parse(second.body).already, true);
  assert.equal(JSON.parse(first.body).already, false);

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
  assert.match(home, /Sample/);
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

test('home page does not overflow at 360, 390, 768, 1280, and 1440', async () => {
  const measured = await measureOverflow(port);
  for (const row of measured) {
    assert.ok(row.scrollWidth <= row.clientWidth + 1, `${row.width} overflow ${row.scrollWidth} > ${row.clientWidth}`);
    assert.equal(row.sora, true, `Sora did not load at ${row.width}`);
    assert.equal(row.inter, true, `Inter did not load at ${row.width}`);
    assert.match(row.title, /job agent/);
    if (row.width === 390) {
      assert.ok(row.headerScrollWidth <= row.headerClientWidth + 1, `header overflow ${row.headerScrollWidth} > ${row.headerClientWidth}`);
    }
    if (row.width === 1280 || row.width === 1440) {
      assert.ok(row.visualHeight + 1 >= row.copyHeight, `${row.width} visual ${row.visualHeight} < copy ${row.copyHeight}`);
    }
  }
  const fold = measured.find((row) => row.width === 390);
  assert.ok(fold.visualBottom <= 844, `hero visual ends at ${fold.visualBottom}`);
  assert.equal(fold.resumeHidden, true);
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
    for (const width of [360, 390, 768, 1280, 1440]) {
      const metrics = await evaluatePage(wsUrl, `http://127.0.0.1:${port}/`, width, width === 390 ? 844 : 900);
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

function evaluatePage(browserWs, pageUrl, width, height = 900) {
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
          height,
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
            title: document.title,
            headerScrollWidth: document.querySelector('.site-header').scrollWidth,
            headerClientWidth: document.querySelector('.site-header').clientWidth,
            copyHeight: document.querySelector('.hero-copy').getBoundingClientRect().height,
            visualHeight: document.querySelector('.hero-stage').getBoundingClientRect().height,
            visualBottom: document.querySelector('.hero-stage').getBoundingClientRect().bottom,
            resumeHidden: getComputedStyle(document.querySelector('.ja-resume')).display === 'none'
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
  let deleteCalls = 0;
  waitlist.setDeleteBackendForTests(async ({ accessToken }) => {
    deleteCalls += 1;
    assert.equal(accessToken, 'token-user-csrf');
    return { ok: true };
  });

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
  assert.equal(deleteCalls, 0);

  const missing = await request(port, {
    method: 'POST',
    pathname: '/account/delete',
    headers: { 'content-type': 'application/json', cookie: cookies },
    body: JSON.stringify({ confirm: 'DELETE' }),
  });
  assert.equal(missing.status, 403);
  assert.equal(deleteCalls, 0);

  const wrong = await request(port, {
    method: 'POST',
    pathname: '/account/delete',
    headers: { 'content-type': 'application/json', cookie: cookies, 'x-csrf-token': 'wrong-token' },
    body: JSON.stringify({ confirm: 'DELETE', csrf: 'wrong-token' }),
  });
  assert.equal(wrong.status, 403);
  assert.equal(deleteCalls, 0);

  const valid = await request(port, {
    method: 'POST',
    pathname: '/account/delete',
    headers: { 'content-type': 'application/json', cookie: cookies, 'x-csrf-token': csrf },
    body: JSON.stringify({ confirm: '  DELETE  ', csrf }),
  });
  assert.equal(valid.status, 200);
  assert.equal(deleteCalls, 1);

  waitlist.setDeleteBackendForTests(null);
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
  const pages = ['/', '/js/billing.js', '/api/billing/status', '/api/billing/checkout'];
  for (const pathname of pages) {
    const res = await request(port, {
      pathname,
      method: pathname.includes('checkout') ? 'POST' : 'GET',
      headers: pathname.includes('checkout') ? { 'content-type': 'application/json' } : {},
      body: pathname.includes('checkout') ? '{}' : undefined,
    });
    if (pathname === '/') {
      assert.equal(res.status, 200);
      assert.doesNotMatch(res.body, /Upgrade Pro|Plan: Free|Plan: Pro|pricing/i);
      continue;
    }
    assert.equal(res.status, 404, pathname);
  }
});

test('app and dashboard routes stay closed on this waitlist site', async () => {
  for (const pathname of ['/app', '/app/workspace', '/dashboard', '/dashboard.html', '/js/dashboard.js']) {
    const res = await request(port, { pathname });
    if (pathname === '/js/dashboard.js') {
      assert.equal(res.status, 404);
      continue;
    }
    assert.equal(res.status, 302, pathname);
    assert.equal(res.headers.location, '/');
  }
});

test('sign-up requires the 16+ confirmation', async () => {
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_ANON_KEY = 'anon-test-key';
  process.env.APP_BASE_URL = 'http://127.0.0.1';
  let signupCalls = 0;
  auth.setFetchForTests(async (url) => {
    if (String(url).includes('/auth/v1/signup')) signupCalls += 1;
    return { ok: true, status: 200, text: async () => JSON.stringify({ user: { id: 'new-user' } }) };
  });
  const sessionRes = await request(port, { pathname: '/auth/session' });
  const csrf = JSON.parse(sessionRes.body).csrfToken;
  const cookies = cookieHeader(sessionRes.headers['set-cookie']);
  const denied = await request(port, {
    method: 'POST',
    pathname: '/signup',
    headers: { 'content-type': 'application/json', cookie: cookies, 'x-csrf-token': csrf },
    body: JSON.stringify({ email: 'sam@example.com', password: 'longenough1', csrf }),
  });
  assert.equal(denied.status, 400);
  assert.equal(signupCalls, 0);
  const allowed = await request(port, {
    method: 'POST',
    pathname: '/signup',
    headers: { 'content-type': 'application/json', cookie: cookies, 'x-csrf-token': csrf },
    body: JSON.stringify({ email: 'sam@example.com', password: 'longenough1', age: true, csrf }),
  });
  assert.equal(allowed.status, 200);
  assert.equal(signupCalls, 1);
  auth.setFetchForTests(null);
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_ANON_KEY;
  delete process.env.APP_BASE_URL;
});

test('sign-up confirm joins the waitlist only when intent=waitlist is carried through', async () => {
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_ANON_KEY = 'anon-test-key';
  process.env.APP_BASE_URL = 'http://127.0.0.1';
  waitlist.resetWaitlistMemory();
  let joinCalls = 0;
  const redirects = [];
  const fakeFetch = async (url, options = {}) => {
    if (String(url).includes('/auth/v1/signup')) {
      redirects.push(JSON.parse(options.body || '{}').options?.emailRedirectTo || '');
      return { ok: true, status: 200, text: async () => JSON.stringify({ user: { id: 'confirm-user' } }) };
    }
    if (String(url).includes('/auth/v1/verify')) {
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({
          access_token: 'confirm-access',
          refresh_token: 'confirm-refresh',
          user: { id: 'confirm-user', email: 'sam@example.com' },
        }),
      };
    }
    if (String(url).includes('/auth/v1/user')) {
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ id: 'confirm-user', email: 'sam@example.com' }),
      };
    }
    if (String(url).includes('/rest/v1/rpc/join_waitlist')) {
      joinCalls += 1;
      return { ok: true, status: 200, text: async () => '' };
    }
    return { ok: false, status: 404, text: async () => '{}' };
  };
  auth.setFetchForTests(fakeFetch);
  waitlist.setFetchForTests(fakeFetch);

  const sessionRes = await request(port, { pathname: '/auth/session' });
  const csrf = JSON.parse(sessionRes.body).csrfToken;
  const cookies = cookieHeader(sessionRes.headers['set-cookie']);
  const plain = await request(port, {
    method: 'POST',
    pathname: '/signup',
    headers: { 'content-type': 'application/json', cookie: cookies, 'x-csrf-token': csrf },
    body: JSON.stringify({ email: 'plain@example.com', password: 'longenough1', age: true, csrf }),
  });
  assert.equal(plain.status, 200);
  assert.equal(redirects.at(-1), 'http://127.0.0.1/auth/confirm');

  const plainConfirm = await request(port, { pathname: '/auth/confirm?token_hash=plain-hash&type=signup' });
  assert.equal(plainConfirm.status, 302);
  assert.equal(joinCalls, 0);

  const waitlistSignup = await request(port, {
    method: 'POST',
    pathname: '/signup',
    headers: { 'content-type': 'application/json', cookie: cookies, 'x-csrf-token': csrf },
    body: JSON.stringify({ email: 'wait@example.com', password: 'longenough1', age: true, intent: 'waitlist', csrf }),
  });
  assert.equal(waitlistSignup.status, 200);
  assert.equal(redirects.at(-1), 'http://127.0.0.1/auth/confirm?intent=waitlist');

  const waitlistConfirm = await request(port, { pathname: '/auth/confirm?token_hash=wait-hash&type=signup&intent=waitlist' });
  assert.equal(waitlistConfirm.status, 302);
  assert.equal(joinCalls, 1);

  auth.setFetchForTests(null);
  waitlist.setFetchForTests(null);
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_ANON_KEY;
  delete process.env.APP_BASE_URL;
});

test('email confirm and recovery use the token hash flow', async () => {
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_ANON_KEY = 'anon-test-key';
  process.env.APP_BASE_URL = 'http://127.0.0.1';
  const seen = [];
  auth.setFetchForTests(async (url, options = {}) => {
    seen.push({ url: String(url), body: options.body ? JSON.parse(options.body) : null });
    if (String(url).includes('/auth/v1/verify')) {
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({
          access_token: 'confirm-access',
          refresh_token: 'confirm-refresh',
          user: { id: 'confirm-user', email: 'sam@example.com' },
        }),
      };
    }
    if (String(url).includes('/auth/v1/user')) {
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ id: 'confirm-user', email: 'sam@example.com' }),
      };
    }
    return { ok: false, status: 404, text: async () => '{}' };
  });

  const signupConfirm = await request(port, { pathname: '/auth/confirm?token_hash=signup-hash&type=signup' });
  assert.equal(signupConfirm.status, 302);
  assert.equal(signupConfirm.headers.location, '/waitlist/confirmed');
  assert.match(String(signupConfirm.headers['set-cookie']), /ja_at=/);
  assert.deepEqual(seen.find((call) => call.url.includes('/verify')).body, { token_hash: 'signup-hash', type: 'signup' });

  const recovery = await request(port, { pathname: '/auth/confirm?token_hash=recover-hash&type=recovery' });
  assert.equal(recovery.status, 302);
  assert.equal(recovery.headers.location, '/reset-password');
  const cookies = cookieHeader(recovery.headers['set-cookie']);
  const resetPage = await request(port, { pathname: '/reset-password', headers: { cookie: cookies } });
  const csrf = (resetPage.body.match(/name="csrf-token" content="([^"]+)"/) || [])[1];
  const reset = await request(port, {
    method: 'POST',
    pathname: '/auth/reset',
    headers: { 'content-type': 'application/json', cookie: cookies, 'x-csrf-token': csrf },
    body: JSON.stringify({ password: 'longenough1', csrf }),
  });
  assert.equal(reset.status, 200);

  auth.setFetchForTests(null);
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_ANON_KEY;
  delete process.env.APP_BASE_URL;
});

test('waitlist posts are rate limited per user', async () => {
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_ANON_KEY = 'anon-test-key';
  process.env.APP_BASE_URL = 'http://127.0.0.1';
  waitlist.resetWaitlistMemory();
  rateLimit.resetRateLimits();
  const { csrf, cookies } = await signInAs('limit@example.com', 'user-limit');
  let last;
  for (let i = 0; i < 6; i += 1) {
    last = await request(port, {
      method: 'POST',
      pathname: '/waitlist',
      headers: { 'content-type': 'application/json', cookie: cookies, 'x-csrf-token': csrf },
      body: JSON.stringify({ product: 'job-agent', csrf }),
    });
  }
  assert.equal(last.status, 429);
  auth.setFetchForTests(null);
  waitlist.setFetchForTests(null);
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_ANON_KEY;
  delete process.env.APP_BASE_URL;
});

test('sign-up goes through POST /signup and never calls Supabase from the browser', async () => {
  const script = readPublic('js/auth-pages.js');
  assert.match(script, /post\('\/signup'/);
  assert.doesNotMatch(script, /\/auth\/signup|supabase\.co|\/auth\/v1/);
  assert.doesNotMatch(readPublic('signup.html'), /supabase\.co|\/auth\/v1/);

  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_ANON_KEY = 'anon-test-key';
  process.env.APP_BASE_URL = 'http://127.0.0.1';
  let signupCalls = 0;
  auth.setFetchForTests(async (url) => {
    if (String(url).includes('/auth/v1/signup')) signupCalls += 1;
    return { ok: true, status: 200, text: async () => JSON.stringify({ user: { id: 'new-user' } }) };
  });
  const sessionRes = await request(port, { pathname: '/auth/session' });
  const csrf = JSON.parse(sessionRes.body).csrfToken;
  const cookies = cookieHeader(sessionRes.headers['set-cookie']);

  const evil = await request(port, {
    method: 'POST',
    pathname: '/signup',
    headers: {
      'content-type': 'application/json',
      cookie: cookies,
      origin: 'https://evil.example',
      'x-csrf-token': csrf,
    },
    body: JSON.stringify({ email: 'sam@example.com', password: 'longenough1', age: true, csrf }),
  });
  assert.equal(evil.status, 403);
  assert.equal(signupCalls, 0);

  const missingCsrf = await request(port, {
    method: 'POST',
    pathname: '/signup',
    headers: { 'content-type': 'application/json', cookie: cookies },
    body: JSON.stringify({ email: 'sam@example.com', password: 'longenough1', age: true }),
  });
  assert.equal(missingCsrf.status, 403);
  assert.equal(signupCalls, 0);

  const legacy = await request(port, {
    method: 'POST',
    pathname: '/auth/signup',
    headers: { 'content-type': 'application/json', cookie: cookies, 'x-csrf-token': csrf },
    body: JSON.stringify({ email: 'sam@example.com', password: 'longenough1', age: true, csrf }),
  });
  assert.equal(legacy.status, 404);
  assert.equal(signupCalls, 0);

  auth.setFetchForTests(null);
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_ANON_KEY;
  delete process.env.APP_BASE_URL;
});

test('plain sign-in does not join the waitlist, and waitlist sign-up does', async () => {
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_ANON_KEY = 'anon-test-key';
  process.env.APP_BASE_URL = 'http://127.0.0.1';
  waitlist.resetWaitlistMemory();
  let joinCalls = 0;
  const fakeFetch = async (url, options = {}) => {
    if (String(url).includes('/auth/v1/token?grant_type=password')) {
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({
          access_token: 'signin-access',
          refresh_token: 'signin-refresh',
          user: { id: 'signin-user', email: 'sam@example.com' },
        }),
      };
    }
    if (String(url).includes('/auth/v1/signup')) {
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({
          access_token: 'signup-access',
          refresh_token: 'signup-refresh',
          user: { id: 'signup-user', email: 'new@example.com' },
        }),
      };
    }
    if (String(url).includes('/auth/v1/user')) {
      const token = String(options.headers?.Authorization || '');
      const id = token.includes('signup-access') ? 'signup-user' : 'signin-user';
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ id, email: 'sam@example.com' }),
      };
    }
    if (String(url).includes('/rest/v1/rpc/join_waitlist')) {
      joinCalls += 1;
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
    body: JSON.stringify({ email: 'sam@example.com', password: 'longenough1', intent: 'waitlist', csrf }),
  });
  assert.equal(signin.status, 200);
  assert.equal(joinCalls, 0);
  cookies = [cookies, cookieHeader(signin.headers['set-cookie'])].filter(Boolean).join('; ');
  const status = await request(port, { pathname: '/waitlist/status', headers: { cookie: cookies } });
  assert.equal(JSON.parse(status.body).state, null);

  const signupSession = await request(port, { pathname: '/auth/session' });
  const signupCsrf = JSON.parse(signupSession.body).csrfToken;
  const signupCookies = cookieHeader(signupSession.headers['set-cookie']);
  const signup = await request(port, {
    method: 'POST',
    pathname: '/signup',
    headers: { 'content-type': 'application/json', cookie: signupCookies, 'x-csrf-token': signupCsrf },
    body: JSON.stringify({
      email: 'new@example.com',
      password: 'longenough1',
      age: true,
      intent: 'waitlist',
      csrf: signupCsrf,
    }),
  });
  assert.equal(signup.status, 200);
  assert.equal(JSON.parse(signup.body).joined, true);
  assert.equal(joinCalls, 1);

  const script = readPublic('js/auth-pages.js');
  assert.match(script, /showJoinPanel/);
  assert.doesNotMatch(script, /get\('state'\)/);
  assert.match(readPublic('signin.html'), /data-join-waitlist/);
  assert.match(readPublic('signin.html'), /Join the waitlist/);
  assert.match(readPublic('css/front.css'), /\[hidden\] \{ display: none !important; \}/);

  auth.setFetchForTests(null);
  waitlist.setFetchForTests(null);
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_ANON_KEY;
  delete process.env.APP_BASE_URL;
});

test('confirmed page uses the server waitlist state and ignores ?state=', async () => {
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_ANON_KEY = 'anon-test-key';
  process.env.APP_BASE_URL = 'http://127.0.0.1';
  waitlist.resetWaitlistMemory();
  const { cookies } = await signInAs('state@example.com', 'user-state');

  const spoofed = await request(port, {
    pathname: '/waitlist/confirmed?state=already',
    headers: { cookie: cookies },
  });
  assert.equal(spoofed.status, 200);
  assert.match(spoofed.body, /data-waitlist-state=""/);
  assert.doesNotMatch(spoofed.body, /data-waitlist-state="already"/);
  assert.match(spoofed.body, /data-state="join"/);

  auth.setFetchForTests(null);
  waitlist.setFetchForTests(null);
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_ANON_KEY;
  delete process.env.APP_BASE_URL;
});

test('auth confirm shows success only when Supabase verify succeeds', async () => {
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_ANON_KEY = 'anon-test-key';
  process.env.APP_BASE_URL = 'http://127.0.0.1';
  auth.setFetchForTests(async (url) => {
    if (String(url).includes('/auth/v1/verify')) {
      return { ok: false, status: 401, text: async () => JSON.stringify({ error: 'invalid' }) };
    }
    return { ok: false, status: 404, text: async () => '{}' };
  });

  const failed = await request(port, { pathname: '/auth/confirm?token_hash=bad-hash&type=signup' });
  assert.equal(failed.status, 400);
  assert.match(failed.body, /This link did not work/);
  assert.match(failed.body, /missing or expired/);
  assert.doesNotMatch(String(failed.headers['set-cookie'] || ''), /ja_at=/);
  assert.equal(failed.headers.location, undefined);

  const missing = await request(port, { pathname: '/auth/confirm?type=signup' });
  assert.equal(missing.status, 400);
  assert.match(missing.body, /This link did not work/);

  auth.setFetchForTests(null);
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_ANON_KEY;
  delete process.env.APP_BASE_URL;
});

test('plain sign-up and sign-in omit the waitlist claim, and intent=waitlist shows it', async () => {
  const plainSignup = await request(port, { pathname: '/signup' });
  assert.equal(plainSignup.status, 200);
  assert.doesNotMatch(plainSignup.body, /Creating an account adds you to the job agent waitlist\./);
  assert.doesNotMatch(plainSignup.body, /Join the waitlist/);

  const waitlistSignup = await request(port, { pathname: '/signup?product=job-agent&intent=waitlist' });
  assert.equal(waitlistSignup.status, 200);
  assert.match(waitlistSignup.body, /Creating an account adds you to the job agent waitlist\./);

  const plainSignin = await request(port, { pathname: '/signin' });
  assert.equal(plainSignin.status, 200);
  assert.doesNotMatch(plainSignin.body, /Sign in to join the job agent waitlist\./);
  assert.doesNotMatch(plainSignin.body, /Join the waitlist/);

  const waitlistSignin = await request(port, { pathname: '/signin?product=job-agent&intent=waitlist' });
  assert.equal(waitlistSignin.status, 200);
  assert.match(waitlistSignin.body, /Sign in to join the job agent waitlist\./);
});

// startServer is exported for the app entrypoint; tests bind the shared server directly.
void startServer;
