'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { CASES, INJECTION } = require('./hard-rules-gate.cases');
const { runGateEval } = require('./hard-rules-gate.eval');

const printed = [];
const summary = runGateEval({
  print: (line) => {
    printed.push(line);
    console.log(line);
  },
});

test('golden eval prints every case and does not leak case text', () => {
  assert.equal(summary.cases, CASES.length);
  assert.equal(summary.skipped, 0);
  assert.equal(summary.pass + summary.fail, CASES.length);
  assert.equal(printed.length, CASES.length + summary.fail + 1);
  const output = printed.join('\n');
  assert.equal(output.includes(INJECTION), false);
  assert.equal(/\bgoogle\b/i.test(output), false);
  for (const caseDef of CASES) {
    assert.equal(output.includes(caseDef.job.description), false);
  }
});

for (const outcome of summary.outcomes) {
  test(outcome.id, () => {
    assert.equal(
      outcome.status,
      'pass',
      `${outcome.id}: ${outcome.reportedRule} (actual=${outcome.actual}, expected=${outcome.expect}${outcome.paired ? `, paired=${outcome.paired}` : ''})`
    );
  });
}

test('golden-eval-no-skips', () => {
  assert.equal(summary.skipped, 0);
  assert.equal(summary.outcomes.length, CASES.length);
  assert.equal(new Set(CASES.map((caseDef) => caseDef.id)).size, CASES.length);
});
