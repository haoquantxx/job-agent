'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { loadEnv } = require('./lib/config');
loadEnv();

const { sendJson } = require('./lib/http');
const api = require('./api/routes');

const PUBLIC = path.resolve(__dirname, '../public');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
};
const ALLOW = new Set([
  'index.html', 'dashboard.html', 'auth.html', 'privacy.html', 'terms.html',
  'css/landing.css', 'css/app.css', 'css/auth.css',
  'js/landing.js', 'js/dashboard.js', 'js/auth-ui.js',
]);

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host || '127.0.0.1:8790'}`);
    if (url.pathname === '/signin' || url.pathname === '/signup') {
      res.writeHead(302, { location: `/auth.html?mode=${url.pathname.slice(1)}`, 'cache-control': 'no-store' });
      return res.end();
    }
    if (url.pathname.startsWith('/api/')) {
      return await api.handle(req, res, url);
    }
    const rel = url.pathname === '/' ? 'index.html' : url.pathname === '/app' ? 'dashboard.html' : url.pathname.replace(/^\//, '');
    if (!ALLOW.has(rel)) return sendJson(res, 404, { error: 'Not found.' });
    const content = await fs.promises.readFile(path.join(PUBLIC, rel));
    res.writeHead(200, {
      'content-type': MIME[path.extname(rel)] || 'application/octet-stream',
      'x-content-type-options': 'nosniff',
      'cache-control': 'no-cache',
    });
    res.end(content);
  } catch (error) {
    sendJson(res, error.status || 500, { error: error.message || 'Server error.' });
  }
});

const host = process.env.HOST || '127.0.0.1';
const port = Number(process.env.PORT || 8790);

function startServer() {
  server.listen(port, host, () => console.log(`Job Agent listening at http://${host}:${port}`));
  return server;
}

if (require.main === module) startServer();
module.exports = { server, startServer };
