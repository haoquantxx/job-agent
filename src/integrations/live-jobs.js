'use strict';

/**
 * Real-Time Public Job Board Aggregator (src/integrations/live-jobs.js).
 * Fetches real currently listed jobs right now from:
 *   1. Remotive (https://remotive.com/api/remote-jobs)
 *   2. Arbeitnow (https://www.arbeitnow.com/api/job-board-api)
 *   3. Jobicy (https://jobicy.com/api/v2/remote-jobs)
 * Plus optional Gemini Google Search Grounding when GEMINI_API_KEY is available.
 * Zero hardcoded sample jobs — every result links to a real live posting URL.
 */

const SKILL_DICTIONARY = [
  'Python', 'JavaScript', 'TypeScript', 'Java', 'C++', 'Swift', 'Go', 'Rust',
  'SQL', 'PostgreSQL', 'MySQL', 'NoSQL', 'Database', 'Schema Design', 'Data Modeling',
  'React', 'Node.js', 'REST APIs', 'GraphQL', 'Git', 'Testing', 'Docker', 'Linux',
  'AWS', 'Cloud Architecture', 'Kubernetes', 'Networking', 'Security Fundamentals',
  'Machine Learning', 'Deep Learning', 'AI', 'NLP', 'Prompt Engineering', 'Data Pipelines',
  'Statistical Analysis', 'A/B Testing', 'Regression Modeling', 'Data Visualization', 'Tableau', 'Excel',
  'Financial Modeling', 'Forecasting', 'Market Analysis', 'Pricing Strategy', 'Accounting',
  'Product Strategy', 'User Research', 'Go-To-Market', 'Stakeholder Communication', 'KPI Tracking',
  'UX Research', 'Prototyping', 'Usability Testing', 'Figma', 'Information Architecture',
  'Project Management', 'Operations', 'Marketing', 'SEO', 'Content Strategy',
];

function stripHtml(html = '') {
  return String(html || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#\d+;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractRequiredSkills(title = '', description = '', tags = []) {
  const haystack = `${title} ${tags.join(' ')} ${description}`.toLowerCase();
  const found = new Set();
  for (const tag of tags || []) {
    const clean = String(tag || '').trim();
    if (clean.length >= 2 && clean.length <= 32) found.add(clean);
  }
  for (const skill of SKILL_DICTIONARY) {
    const token = skill.toLowerCase();
    if (token.length <= 2) {
      if (new RegExp(`\\b${token.replace(/[+]/g, '\\+')}\\b`, 'i').test(haystack)) found.add(skill);
    } else if (haystack.includes(token)) {
      found.add(skill);
    }
  }
  return [...found].slice(0, 10);
}

function extractMinYears(title = '', description = '') {
  const combined = `${title} ${description}`;
  // Detect explicit senior/staff/principal/director titles if years not explicitly mentioned
  const matches = [...combined.matchAll(/\b(\d{1,2})\s*(?:\+|plus|-|\u2013|to\s+\d{1,2})?\s*(?:years?|yrs?)\s+(?:of\s+)?(?:relevant\s+|professional\s+|hands-on\s+)?(?:experience|exp)\b/gi)];
  const nums = matches.map((m) => Number(m[1])).filter((n) => n >= 1 && n <= 20);
  if (nums.length) return Math.min(...nums);
  if (/\b(principal|staff|director|vp|head of)\b/i.test(title)) return 7;
  if (/\b(senior|sr\.?|lead)\b/i.test(title)) return 5;
  return 0;
}

function inferField(title = '', tags = [], description = '') {
  const text = `${title} ${tags.join(' ')} ${description.slice(0, 400)}`.toLowerCase();
  if (/\b(software|developer|engineer|backend|frontend|fullstack|devops|sre|mobile|ios)\b/.test(text)) return 'computer-science';
  if (/\b(data|machine learning|ml|ai|analytics|scientist|bi analyst)\b/.test(text)) return 'data-ai';
  if (/\b(finance|financial|accountant|audit|investment|economist|banking)\b/.test(text)) return 'finance-business';
  if (/\b(product manager|marketing|growth|operations|strategy|business analyst)\b/.test(text)) return 'product-business';
  if (/\b(ux|ui|product designer|design|researcher)\b/.test(text)) return 'design-product';
  return 'general';
}

function normalizeJob(raw) {
  const desc = stripHtml(raw.description || '');
  const title = String(raw.title || '').trim();
  const tags = Array.isArray(raw.tags) ? raw.tags : [];
  const requiredSkills = extractRequiredSkills(title, desc, tags);
  const minYearsExperience = extractMinYears(title, desc);
  const citizensOnly =
    raw.citizensOnly === true ||
    /\b(citizens? only|us citizen|security clearance|no visa sponsorship|without sponsorship|unable to sponsor)\b/i.test(desc);

  return {
    id: String(raw.id || `${raw.source}-${title}-${raw.company}`).slice(0, 120),
    source: raw.source || 'live-board',
    title,
    company: String(raw.company || 'Company').trim(),
    location: String(raw.location || 'Remote').trim(),
    url: String(raw.url || '').trim(),
    postedAt: raw.postedAt || '',
    field: inferField(title, tags, desc),
    minYearsExperience,
    citizensOnly,
    visaRequirement: raw.visaSponsorship === true
      ? 'Visa sponsorship available'
      : citizensOnly
        ? 'Citizenship required / no visa sponsorship'
        : 'Not restricted in posting',
    requiredSkills: requiredSkills.length ? requiredSkills : ['Problem Solving', 'Communication'],
    description: desc.slice(0, 1800),
  };
}

async function fetchRemotive(query, fetchImpl) {
  const q = encodeURIComponent(query || 'software');
  const res = await fetchImpl(`https://remotive.com/api/remote-jobs?search=${q}&limit=25`, {
    signal: AbortSignal.timeout(7000),
  });
  if (!res.ok) return [];
  const data = await res.json();
  return (data.jobs || []).map((j) =>
    normalizeJob({
      id: `remotive-${j.id}`,
      source: 'Remotive',
      title: j.title,
      company: j.company_name,
      location: j.candidate_required_location || 'Remote',
      url: j.url,
      postedAt: j.publication_date,
      tags: j.tags || [j.category].filter(Boolean),
      description: j.description,
    })
  );
}

async function fetchArbeitnow(fetchImpl) {
  const res = await fetchImpl('https://www.arbeitnow.com/api/job-board-api', {
    signal: AbortSignal.timeout(7000),
  });
  if (!res.ok) return [];
  const data = await res.json();
  return (data.data || []).slice(0, 80).map((j) =>
    normalizeJob({
      id: `arbeitnow-${j.slug}`,
      source: 'Arbeitnow',
      title: j.title,
      company: j.company_name,
      location: j.location || (j.remote ? 'Remote' : 'On-site'),
      url: j.url,
      postedAt: j.created_at ? new Date(j.created_at * 1000).toISOString().slice(0, 10) : '',
      tags: j.tags || [],
      visaSponsorship: j.visa_sponsorship,
      description: j.description,
    })
  );
}

async function fetchJobicy(tag, fetchImpl) {
  const q = tag ? `&tag=${encodeURIComponent(tag)}` : '';
  const res = await fetchImpl(`https://jobicy.com/api/v2/remote-jobs?count=25${q}`, {
    signal: AbortSignal.timeout(7000),
  });
  if (!res.ok) return [];
  const data = await res.json();
  return (data.jobs || []).map((j) =>
    normalizeJob({
      id: `jobicy-${j.id}`,
      source: 'Jobicy',
      title: j.jobTitle,
      company: j.companyName,
      location: j.jobGeo || 'Remote',
      url: j.url,
      postedAt: j.pubDate || '',
      tags: [...(j.jobIndustry || []), ...(j.jobType || []), j.jobLevel].filter(Boolean),
      description: `${j.jobExcerpt || ''} ${j.jobDescription || ''}`,
    })
  );
}

function buildSearchLinks({ query, location = '' }) {
  const q = `${query} ${location}`.trim();
  const enc = encodeURIComponent(q);
  const loc = encodeURIComponent(location || '');
  return [
    { label: 'Google Jobs Search ↗', url: `https://www.google.com/search?q=${enc}+jobs&ibp=htl;jobs` },
    { label: 'LinkedIn Jobs ↗', url: `https://www.linkedin.com/jobs/search/?keywords=${encodeURIComponent(query)}&location=${loc}` },
    { label: 'Indeed Search ↗', url: `https://www.indeed.com/jobs?q=${encodeURIComponent(query)}&l=${loc}` },
  ];
}

async function searchLiveJobs({ query = '', location = '', skills = [], fetchImpl = (...args) => fetch(...args) } = {}) {
  const primaryTerm = String(query || skills[0] || 'software').trim().split(/\s+/)[0] || 'software';
  const secondaryTerm = String(skills[1] || skills[0] || '').trim().split(/\s+/)[0] || '';

  const settled = await Promise.allSettled([
    fetchRemotive(primaryTerm, fetchImpl),
    fetchJobicy(primaryTerm, fetchImpl),
    fetchArbeitnow(fetchImpl),
    ...(secondaryTerm && secondaryTerm.toLowerCase() !== primaryTerm.toLowerCase() ? [fetchRemotive(secondaryTerm, fetchImpl)] : []),
  ]);

  const seenUrls = new Set();
  const combined = [];
  const sourcesUsed = new Set();

  for (const r of settled) {
    if (r.status !== 'fulfilled') continue;
    for (const job of r.value) {
      if (!job.url || seenUrls.has(job.url)) continue;
      seenUrls.add(job.url);
      combined.push(job);
      sourcesUsed.add(job.source);
    }
  }

  // Optional location filter (keeps Remote jobs + jobs matching requested city/country)
  const loc = String(location || '').trim().toLowerCase();
  const filtered = loc
    ? combined.filter((j) => {
        const jl = `${j.location} ${j.description.slice(0, 300)}`.toLowerCase();
        return jl.includes(loc) || jl.includes('remote') || jl.includes('worldwide') || jl.includes('anywhere');
      })
    : combined;

  return {
    liveCount: filtered.length,
    sources: [...sourcesUsed],
    jobs: filtered.length ? filtered : combined,
    externalSearchLinks: buildSearchLinks({ query: query || skills.slice(0, 2).join(' ') || 'Graduate', location }),
  };
}

module.exports = { searchLiveJobs, normalizeJob, extractRequiredSkills, extractMinYears, buildSearchLinks };
