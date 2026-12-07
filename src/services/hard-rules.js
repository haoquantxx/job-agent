'use strict';

/**
 * Deterministic Hard-Rule Gate (src/services/hard-rules.js).
 * "The model proposes, code decides" — blocks ineligible jobs BEFORE the user wastes time applying.
 */

function evaluateHardRules(job, candidate = {}) {
  const blockedReasons = [];
  const yearsExperience = Number(candidate.yearsExperience || 0);
  const needsVisaSponsorship = Boolean(candidate.needsVisaSponsorship);

  const minYears = Number(job.minYearsExperience || 0);
  if (minYears > 0 && yearsExperience < minYears) {
    const gap = minYears - yearsExperience;
    if (gap >= 2 || (yearsExperience === 0 && minYears >= 3)) {
      blockedReasons.push(
        `Experience hard rule: requires ${minYears}+ years of experience (your profile has ${yearsExperience} years).`
      );
    }
  }

  const text = `${job.visaRequirement || ''} ${job.description || ''}`.toLowerCase();
  const citizensOnly = /\b(citizens? only|us citizen|security clearance required|no visa sponsorship|must not require sponsorship)\b/i.test(text) || job.citizensOnly === true;
  if (needsVisaSponsorship && citizensOnly) {
    blockedReasons.push('Visa hard rule: posting requires citizenship or does not sponsor work visas.');
  }

  return {
    eligible: blockedReasons.length === 0,
    blockedReasons,
  };
}

module.exports = { evaluateHardRules };
