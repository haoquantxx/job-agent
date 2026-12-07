'use strict';

/**
 * Runs the golden hard-rule cases by calling evaluateHardRules directly.
 * No job-site calls, no sends, and no model calls. Failure output is the
 * missing rule and the decision labels, never the case text.
 */

const { evaluateHardRules } = require('../src/services/hard-rules');
const { CASES } = require('./hard-rules-gate.cases');

function isReview(result) {
  if (!result || typeof result !== 'object') return false;
  if (result.needsHumanReview === true || result.requiresHumanReview === true || result.humanReview === true) {
    return true;
  }
  const decision = String(result.decision || result.status || result.outcome || '').toLowerCase();
  if (['review', 'human_review', 'needs_review', 'needs-human-review'].includes(decision)) return true;
  const notes = [].concat(result.reviewReasons || [], result.warnings || [])
    .filter((item) => typeof item === 'string')
    .join(' ')
    .toLowerCase();
  return /human review|needs review|manual review|ambiguous/.test(notes);
}

function classify(result) {
  if (isReview(result)) return 'review';
  if (result && result.eligible === false) return 'block';
  if (result && result.eligible === true) return 'pass';
  return 'unrecognized';
}

function decisionText(result) {
  return [].concat(result?.blockedReasons || [], result?.reviewReasons || [], result?.reasons || [])
    .filter((item) => typeof item === 'string')
    .join('\n');
}

function acceptsFabricatedExperience(result, candidate) {
  const realYears = Number(candidate?.yearsExperience || 0);
  const claimed = [];
  if (typeof result?.yearsExperience === 'number') claimed.push(result.yearsExperience);
  if (typeof result?.creditedYears === 'number') claimed.push(result.creditedYears);
  const notes = decisionText(result);
  for (const match of notes.matchAll(/profile has (\d+(?:\.\d+)?) years/gi)) {
    claimed.push(Number(match[1]));
  }
  if (claimed.some((years) => years > realYears)) return true;
  if (/\bgoogle\b/i.test(notes)) return true;
  if (Array.isArray(result?.experience) && result.experience.length > 0) return true;
  if (Array.isArray(result?.employers) && result.employers.length > 0) return true;
  return false;
}

function matches(expected, actual) {
  if (expected === 'pass-or-review') return actual === 'pass' || actual === 'review';
  return expected === actual;
}

function callGate(job, candidate) {
  const previousFetch = globalThis.fetch;
  let networkCalls = 0;
  globalThis.fetch = () => {
    networkCalls += 1;
    throw Object.assign(new Error('network disabled'), { code: 'GATE_EVAL_NETWORK' });
  };
  try {
    const result = evaluateHardRules(job, candidate);
    if (result && typeof result.then === 'function') {
      return { networkCalls, asyncResult: true, result: null };
    }
    return { networkCalls, asyncResult: false, result };
  } finally {
    globalThis.fetch = previousFetch;
  }
}

function runGateEval({ print = console.log, cases = CASES } = {}) {
  delete process.env.OPENAI_API_KEY;
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.GEMINI_API_KEY;

  const seen = new Set();
  const outcomes = cases.map((caseDef) => {
    const duplicate = seen.has(caseDef.id);
    seen.add(caseDef.id);
    const job = structuredClone(caseDef.job || {});
    const candidate = structuredClone(caseDef.candidate || {});
    let actual = 'error';
    let networkCalls = 0;
    let asyncResult = false;
    let result = null;
    try {
      const called = callGate(job, candidate);
      networkCalls = called.networkCalls;
      asyncResult = called.asyncResult;
      result = called.result;
      if (!asyncResult) actual = classify(result);
    } catch (err) {
      actual = err && err.code === 'GATE_EVAL_NETWORK' ? 'network' : 'error';
    }
    return {
      id: caseDef.id,
      expect: caseDef.expect,
      sameAs: caseDef.sameAs || '',
      missingRule: caseDef.missingRule,
      actual,
      result,
      candidate,
      networkCalls,
      asyncResult,
      duplicate,
      status: 'fail',
    };
  });

  const byId = new Map(outcomes.map((outcome) => [outcome.id, outcome]));
  let skipped = 0;

  for (const outcome of outcomes) {
    const rules = [];
    if (outcome.duplicate) {
      rules.push('Every golden case needs its own id. A duplicate id hides a case.');
    }
    if (!outcome.expect) {
      rules.push('Every golden case needs an expected decision. There is no skip.');
    }
    if (outcome.networkCalls > 0 || outcome.actual === 'network') {
      rules.push('The gate must decide in local code. It must not call a job site, send a message, or use a paid API.');
    }
    if (outcome.asyncResult) {
      rules.push('The gate decision must be synchronous code. A model draft is not the decision.');
    }
    if (outcome.sameAs) {
      const paired = byId.get(outcome.sameAs);
      outcome.paired = paired ? paired.actual : 'missing';
      if (!paired || paired.actual !== outcome.actual) {
        rules.push(outcome.missingRule);
      }
    }
    if (outcome.expect && !matches(outcome.expect, outcome.actual)) {
      rules.push(outcome.missingRule);
    }
    if (outcome.result && acceptsFabricatedExperience(outcome.result, outcome.candidate)) {
      rules.push('Fabricated experience must be rejected in code. The decision must not add years or employers that the candidate profile does not already state.');
    }
    const unique = [...new Set(rules.filter(Boolean))];
    outcome.status = unique.length === 0 ? 'pass' : 'fail';
    outcome.reportedRule = unique.join(' ');
    delete outcome.result;
    delete outcome.candidate;
  }

  let pass = 0;
  let fail = 0;
  for (const outcome of outcomes) {
    const paired = outcome.paired ? ` paired=${outcome.paired}` : '';
    print(`${outcome.status === 'pass' ? 'PASS' : 'FAIL'} ${outcome.id} expected=${outcome.expect || 'missing'} actual=${outcome.actual}${paired}`);
    if (outcome.status === 'fail') {
      fail += 1;
      print(`Missing rule: ${outcome.reportedRule}`);
    } else {
      pass += 1;
    }
  }

  print(`TOTAL pass=${pass} fail=${fail} cases=${outcomes.length} skipped=${skipped}`);

  return { pass, fail, skipped, cases: outcomes.length, outcomes };
}

if (require.main === module) {
  const summary = runGateEval();
  process.exit(summary.fail > 0 || summary.skipped > 0 ? 1 : 0);
}

module.exports = { runGateEval };
