'use strict';

const { publicConfig } = require('./config');

const PRODUCT = 'job-agent';
const joinedUsers = new Set();
const lastJoinState = new Map();

let fetchImpl = (...args) => fetch(...args);
let deleteBackendForTests = null;

function setFetchForTests(fn) {
  fetchImpl = typeof fn === 'function' ? fn : (...args) => fetch(...args);
}

function setDeleteBackendForTests(fn) {
  deleteBackendForTests = typeof fn === 'function' ? fn : null;
}

function resetWaitlistMemory() {
  joinedUsers.clear();
  lastJoinState.clear();
}

async function joinWaitlist({ accessToken, userId, product = PRODUCT }) {
  const cfg = publicConfig();
  if (!cfg.authConfigured) {
    const error = new Error('The waitlist isn\'t open yet.');
    error.status = 503;
    error.code = 'WAITLIST_NOT_CONFIGURED';
    throw error;
  }
  if (!accessToken || !userId) {
    const error = new Error('Sign in to join the waitlist.');
    error.status = 401;
    throw error;
  }
  if (product !== PRODUCT) {
    const error = new Error('Unknown product.');
    error.status = 400;
    throw error;
  }

  const response = await fetchImpl(`${cfg.supabaseUrl}/rest/v1/rpc/join_waitlist`, {
    method: 'POST',
    headers: {
      apikey: cfg.anonKey,
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ p_product: product }),
    signal: AbortSignal.timeout(8000),
  });

  if (response.status === 401 || response.status === 403) {
    const error = new Error('Sign in to join the waitlist.');
    error.status = 401;
    throw error;
  }
  if (!response.ok) {
    const error = new Error('The waitlist isn\'t open yet.');
    error.status = response.status >= 500 ? 503 : 400;
    throw error;
  }

  const already = joinedUsers.has(userId);
  joinedUsers.add(userId);
  const state = already ? 'already_on_list' : 'added';
  lastJoinState.set(userId, state);
  return { ok: true, state };
}

function waitlistStateFor(userId) {
  if (!userId) return null;
  return lastJoinState.get(userId) || null;
}

async function deleteAccount({ accessToken } = {}) {
  if (deleteBackendForTests) {
    return deleteBackendForTests({ accessToken });
  }
  const endpoint = String(process.env.ACCOUNT_DELETE_URL || '').trim();
  if (!endpoint || !accessToken) {
    const error = new Error('Account deletion isn\'t available yet.');
    error.status = 503;
    error.code = 'ACCOUNT_DELETE_UNAVAILABLE';
    throw error;
  }
  const response = await fetchImpl(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ confirm: 'DELETE' }),
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) {
    const error = new Error('Account deletion isn\'t available yet.');
    error.status = 503;
    error.code = 'ACCOUNT_DELETE_UNAVAILABLE';
    throw error;
  }
  return { ok: true };
}

module.exports = {
  PRODUCT,
  setFetchForTests,
  setDeleteBackendForTests,
  resetWaitlistMemory,
  joinWaitlist,
  waitlistStateFor,
  deleteAccount,
};
