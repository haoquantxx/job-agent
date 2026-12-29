'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { parseTranscript, detectDegreeTitle } = require('../src/services/transcript');
const { extractTextFromFile } = require('../src/services/document-parser');
const { evaluateHardRules } = require('../src/services/hard-rules');
const { matchJobs, SAMPLE_JOBS } = require('../src/services/matcher');
const { tailorApplication } = require('../src/services/tailor');
const { normalizeJob, extractRequiredSkills, extractMinYears, buildSearchLinks, searchLiveJobs } = require('../src/integrations/live-jobs');
const jobs = require('../src/services/jobs');
const worker = require('../src/worker');

test('parseTranscript maps courses and resume skills with zero hallucination', () => {
  const profile = parseTranscript({
    degree: 'B.S. Computer Science',
    transcriptText: 'CS101 Algorithms\nCS220 Database Systems\nSTAT210 Statistical Analysis',
    resumeText: 'Built a Docker and Linux deployment pipeline.',
  });
  assert.equal(profile.courseCount, 3);
  assert.equal(profile.primaryField, 'computer-science');
  const sqlSkill = profile.skillMap.find((s) => s.skill === 'SQL');
  assert.ok(sqlSkill);
  assert.ok(sqlSkill.courses.some((c) => c.includes('CS220')));
  const dockerSkill = profile.skillMap.find((s) => s.skill === 'Docker');
  assert.ok(dockerSkill);
  assert.ok(dockerSkill.courses.includes('Existing Resume'));
  assert.equal(detectDegreeTitle('Official Transcript\nBachelor of Computer Science (Hons)\n2025'), 'Bachelor of Computer Science (Hons)');
});

test('extractTextFromFile parses plain text & base64 uploads and rejects empty payloads', async () => {
  const direct = await extractTextFromFile({ filename: 'courses.txt', textData: '  CS101 Python  ' });
  assert.equal(direct.text, 'CS101 Python');
  assert.equal(direct.method, 'plain-text');

  const b64 = Buffer.from('Bachelor of Data Science\nSTAT201 Regression Modeling', 'utf8').toString('base64');
  const parsed = await extractTextFromFile({ filename: 'transcript.txt', mimeType: 'text/plain', base64Data: b64 });
  assert.match(parsed.text, /Regression Modeling/);
  assert.equal(parsed.method, 'utf8');

  await assert.rejects(
    () => extractTextFromFile({ filename: 'empty.pdf', base64Data: '' }),
    (err) => err.status === 400
  );
});

test('live-jobs normalizer parses HTML descriptions, experience years, visa flags, and search links', async () => {
  const normalized = normalizeJob({
    id: 'r-42',
    source: 'Remotive',
    title: 'Senior Python Backend Engineer',
    company: 'Acme Cloud',
    location: 'Remote - US',
    url: 'https://remotive.com/remote-jobs/software-dev/acme-42',
    tags: ['Python', 'SQL'],
    description: '<p>Requires 6+ years of experience with PostgreSQL &amp; Docker. US citizens only.</p>',
  });
  assert.equal(normalized.minYearsExperience, 6);
  assert.equal(normalized.citizensOnly, true);
  assert.ok(normalized.requiredSkills.includes('Python'));
  assert.ok(normalized.requiredSkills.includes('PostgreSQL'));
  assert.equal(extractMinYears('Junior Analyst', 'Great for new graduates'), 0);
  assert.ok(extractRequiredSkills('Data Engineer', 'Experience with Python, SQL, and AWS', []).includes('AWS'));

  const links = buildSearchLinks({ query: 'data analyst', location: 'Sydney' });
  assert.equal(links.length, 3);
  assert.match(links[0].url, /google\.com\/search/);

  // Mocked live board aggregator test (no external network required in unit test)
  const fakeFetch = async (url) => {
    if (String(url).includes('remotive.com')) {
      return {
        ok: true,
        json: async () => ({
          jobs: [
            {
              id: 1,
              title: 'Junior Software Developer',
              company_name: 'Orbit',
              candidate_required_location: 'Worldwide',
              url: 'https://remotive.com/remote-jobs/1',
              tags: ['JavaScript', 'SQL'],
              description: '<p>Entry-level developer working with REST APIs and SQL.</p>',
            },
          ],
        }),
      };
    }
    return { ok: true, json: async () => ({ jobs: [], data: [] }) };
  };
  const live = await searchLiveJobs({ query: 'software', skills: ['JavaScript'], fetchImpl: fakeFetch });
  assert.equal(live.jobs.length, 1);
  assert.equal(live.sources[0], 'Remotive');
});

test('evaluateHardRules blocks 10+ year roles for fresh grads and citizens-only roles for visa applicants', () => {
  const blocked = evaluateHardRules(SAMPLE_JOBS[3], { yearsExperience: 0, needsVisaSponsorship: true });
  assert.equal(blocked.eligible, false);
  assert.equal(blocked.blockedReasons.length, 2);

  const allowed = evaluateHardRules(SAMPLE_JOBS[0], { yearsExperience: 0, needsVisaSponsorship: true });
  assert.equal(allowed.eligible, true);
});

test('matchJobs separates eligible Tier 1/2/3 roles from hard-rule blocked roles', () => {
  const profile = parseTranscript({
    degree: 'B.S. Computer Science',
    transcriptText: 'CS101 Programming\nCS220 SQL Database\nSTAT210 A/B Testing\nECON205 Product Strategy',
  });
  const { eligible, blocked } = matchJobs({ profile, candidate: { yearsExperience: 0, needsVisaSponsorship: true } });
  assert.equal(eligible.length, 3);
  assert.equal(blocked.length, 1);
  assert.equal(eligible[0].tier, 1);
});

test('tailorApplication refuses hard-rule blocked jobs with 422 and incorporates real uploaded resume highlights', async () => {
  const profile = parseTranscript({ degree: 'B.S. CS', transcriptText: 'CS101 Programming\nCS220 SQL' });
  await assert.rejects(
    () => tailorApplication({ job: SAMPLE_JOBS[3], profile, candidate: { yearsExperience: 0, needsVisaSponsorship: true } }),
    (err) => err.status === 422
  );
  const tailored = await tailorApplication({
    job: SAMPLE_JOBS[0],
    profile,
    resumeText: 'Alex Chen\nalex@example.com\n- Built a real-time SQL analytics dashboard for university lab tracking 500 students.',
    candidate: { yearsExperience: 0, needsVisaSponsorship: true },
  });
  assert.ok(tailored.document.length > 40);
  assert.match(tailored.document, /Alex Chen|analytics dashboard|SQL/i);
});

test('worker.runOnce() processes queued tailoring jobs cleanly', async () => {
  const profile = parseTranscript({ degree: 'B.S. CS', transcriptText: 'CS101 Programming' });
  await jobs.enqueueJob({ id: 'u1' }, { payload: { job: SAMPLE_JOBS[0], profile, candidate: { yearsExperience: 0 } } });
  const outcome = await worker.runOnce();
  assert.equal(outcome.processed, true);
  assert.equal(outcome.status, 'completed');
});

test('Architecture Rule #2, Supabase RLS, and drag-and-drop dashboard UI are intact', () => {
  const routes = fs.readFileSync(path.resolve(__dirname, '../src/api/routes.js'), 'utf8');
  assert.doesNotMatch(routes, /\.\.\/db\//);
  const sql = fs.readFileSync(path.resolve(__dirname, '../supabase/schema.sql'), 'utf8');
  for (const t of ['profiles', 'subscriptions', 'job_applications', 'agent_jobs', 'bug_reports']) {
    assert.match(sql, new RegExp(`alter table public\\.${t} enable row level security`, 'i'));
    assert.match(sql, new RegExp(`alter table public\\.${t} force row level security`, 'i'));
  }
  const dashboard = fs.readFileSync(path.resolve(__dirname, '../public/dashboard.html'), 'utf8');
  assert.match(dashboard, /id="transcript-dropzone"/);
  assert.match(dashboard, /id="resume-dropzone"/);
  assert.match(dashboard, /id="live-meta"/);
  assert.match(dashboard, /id="external-links"/);
});
