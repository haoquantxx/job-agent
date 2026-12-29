'use strict';

const { publicConfig } = require('./config');

function requestOrigin(req) {
  const origin = String(req.headers.origin || '').trim();
  if (origin) return origin;
  const referer = String(req.headers.referer || '').trim();
  if (!referer) return '';
  try {
    return new URL(referer).origin;
  } catch {
    return '';
  }
}

function hostnameOf(value) {
  try {
    return new URL(value).hostname;
  } catch {
    return '';
  }
}

function isLocalHost(hostname) {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1';
}

function originAllowed(req) {
  const origin = requestOrigin(req);
  if (!origin) return false;
  let parsed;
  try {
    parsed = new URL(origin);
  } catch {
    return false;
  }

  const cfg = publicConfig();
  if (cfg.appBaseUrl) {
    try {
      if (parsed.origin === new URL(cfg.appBaseUrl).origin) return true;
    } catch {
      // Fall through to the local-dev allowance.
    }
  }

  const requestHost = String(req.headers.host || '').split(':')[0];
  const dev = !cfg.appBaseUrl || isLocalHost(hostnameOf(cfg.appBaseUrl)) || isLocalHost(requestHost);
  return dev && isLocalHost(parsed.hostname);
}

module.exports = { originAllowed, requestOrigin };
