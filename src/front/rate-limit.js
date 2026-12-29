'use strict';

const hits = new Map();

function consume(key, limit, windowMs) {
  const now = Date.now();
  const recent = (hits.get(key) || []).filter((stamp) => now - stamp < windowMs);
  if (recent.length >= limit) {
    hits.set(key, recent);
    return false;
  }
  recent.push(now);
  hits.set(key, recent);
  return true;
}

function resetRateLimits() {
  hits.clear();
}

module.exports = { consume, resetRateLimits };
