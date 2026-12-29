'use strict';

/**
 * 3-Tier Knowledge-Based Job Matcher (src/services/matcher.js).
 * Supports BOTH real live jobs (via src/integrations/live-jobs.js) and deterministic offline test jobs.
 */

const { evaluateHardRules } = require('./hard-rules');
const { searchLiveJobs } = require('../integrations/live-jobs');

const SAMPLE_JOBS = [
  {
    id: 'job-1',
    source: 'Sample',
    title: 'Junior Software Engineer',
    company: 'Northstar Labs',
    location: 'Remote',
    url: 'https://remotive.com',
    field: 'computer-science',
    minYearsExperience: 0,
    citizensOnly: false,
    visaRequirement: 'Visa sponsorship available',
    requiredSkills: ['Python', 'JavaScript', 'SQL', 'Git', 'REST APIs'],
    description: 'Build backend APIs and clean web tools with mentorship.',
  },
  {
    id: 'job-2',
    source: 'Sample',
    title: 'Product Data Analyst (Career Pathway)',
    company: 'Harbor Commerce',
    location: 'Remote',
    url: 'https://remotive.com',
    field: 'data-ai',
    minYearsExperience: 0,
    citizensOnly: false,
    visaRequirement: 'Open to international graduates',
    requiredSkills: ['SQL', 'Statistical Analysis', 'A/B Testing', 'Python', 'KPI Tracking'],
    description: 'Analyze user funnels, run experiments, and advise product teams.',
  },
  {
    id: 'job-3',
    source: 'Sample',
    title: 'Associate Product Manager',
    company: 'Fieldwork AI',
    location: 'Remote',
    url: 'https://remotive.com',
    field: 'product-business',
    minYearsExperience: 0,
    citizensOnly: false,
    visaRequirement: 'Sponsorship considered',
    requiredSkills: ['Product Strategy', 'User Research', 'SQL', 'KPI Tracking', 'Stakeholder Communication'],
    description: 'Bridge engineering, customers, and analytics to ship workflow tools.',
  },
  {
    id: 'job-4',
    source: 'Sample',
    title: 'Staff Security Architect (Hard-Rule Blocked Example)',
    company: 'Federal Defense Corp',
    location: 'Washington, DC',
    url: 'https://remotive.com',
    field: 'computer-science',
    minYearsExperience: 10,
    citizensOnly: true,
    visaRequirement: 'US citizens only; no visa sponsorship',
    requiredSkills: ['Security Fundamentals', 'Cloud Architecture', 'Linux', 'Networking'],
    description: 'Lead 10+ year enterprise security programs. Citizens only.',
  },
];

function matchJobs({ profile, candidate = {}, jobs = SAMPLE_JOBS } = {}) {
  const skillLookup = new Map(
    (profile?.skillMap || []).map((entry) => [entry.skill.toLowerCase(), entry])
  );

  const results = jobs.map((job) => {
    const hardRules = evaluateHardRules(job, candidate);
    const checklist = (job.requiredSkills || []).map((reqSkill) => {
      const lower = reqSkill.toLowerCase();
      const exact = skillLookup.get(lower);
      if (exact) {
        return { requirement: reqSkill, status: 'met', courses: exact.courses };
      }
      const firstWord = lower.split(/\s+/)[0];
      const partial = firstWord.length >= 3
        ? [...skillLookup.values()].find(
            (entry) => entry.skill.toLowerCase().includes(firstWord) || lower.includes(entry.skill.toLowerCase().split(/\s+/)[0])
          )
        : null;
      if (partial) {
        return { requirement: reqSkill, status: 'partially_met', courses: partial.courses };
      }
      return { requirement: reqSkill, status: 'not_met', courses: [] };
    });

    const metCount = checklist.filter((c) => c.status === 'met').length;
    const partialCount = checklist.filter((c) => c.status === 'partially_met').length;
    const total = Math.max(1, checklist.length);
    const score = Math.round(((metCount + partialCount * 0.5) / total) * 100);

    let tier = 3;
    let tierReason = 'Adjacent / stretch role you could grow into using partial coursework overlap.';
    if (job.field === profile?.primaryField && (score >= 35 || metCount >= 2)) {
      tier = 1;
      tierReason = `Best match to your degree (${profile.degree}) with ${metCount}/${total} requirements directly traced to your courses.`;
    } else if (score >= 25 || metCount >= 1) {
      tier = 2;
      tierReason = `Career pathway using skills you learned in university (${metCount} met, ${partialCount} partial) outside your primary degree title.`;
    }

    return {
      ...job,
      tier,
      tierReason,
      matchScore: score,
      checklist,
      hardRules,
    };
  });

  return {
    eligible: results.filter((r) => r.hardRules.eligible).sort((a, b) => a.tier - b.tier || b.matchScore - a.matchScore),
    blocked: results.filter((r) => !r.hardRules.eligible).sort((a, b) => b.matchScore - a.matchScore),
  };
}

async function searchAndMatchLiveJobs({ profile, candidate = {}, location = '', query = '' } = {}) {
  const skills = (profile?.skillMap || []).map((s) => s.skill);
  const fieldQueryMap = {
    'computer-science': 'software developer',
    'data-ai': 'data analyst',
    'finance-business': 'finance analyst',
    'product-business': 'product marketing',
    'design-product': 'product designer',
  };
  const searchQuery = String(query || '').trim() || fieldQueryMap[profile?.primaryField] || skills[0] || 'software';
  const live = await searchLiveJobs({ query: searchQuery, location, skills });
  const sourceJobs = live.jobs.length ? live.jobs : SAMPLE_JOBS;
  const matched = matchJobs({ profile, candidate, jobs: sourceJobs });

  return {
    liveMode: live.jobs.length > 0,
    totalScanned: sourceJobs.length,
    sources: live.sources.length ? live.sources : ['Offline Fallback'],
    externalSearchLinks: live.externalSearchLinks,
    eligible: matched.eligible.slice(0, 18),
    blocked: matched.blocked.slice(0, 8),
  };
}

module.exports = { matchJobs, searchAndMatchLiveJobs, SAMPLE_JOBS };
