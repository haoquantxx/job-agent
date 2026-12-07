'use strict';

/**
 * Per-Job Tailored Resume & Cover Letter Generator (src/services/tailor.js).
 * Combines the user's REAL existing resume + verified transcript coursework + the REAL live job posting.
 * Strictly traces every claimed skill back to actual courses or existing resume — zero fabricated experience.
 */

const ai = require('../ai');
const { evaluateHardRules } = require('./hard-rules');

function extractResumeHighlights(resumeText = '') {
  const lines = String(resumeText || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const headerLines = lines.slice(0, 3);
  const bulletLines = lines.filter((l) => /^[-•*]\s+/.test(l) || l.length > 45).slice(0, 8);
  return { headerLines, bulletLines };
}

async function tailorApplication({
  job,
  profile,
  resumeText = '',
  candidate = {},
  allowPartialRequirements = true,
} = {}) {
  const gate = evaluateHardRules(job, candidate);
  if (!gate.eligible) {
    throw Object.assign(
      new Error(`Blocked by hard rules: ${gate.blockedReasons.join(' ')}`),
      { status: 422, blockedReasons: gate.blockedReasons }
    );
  }

  const matchedSkills = (profile?.skillMap || []).map((s) => `${s.skill} (from: ${s.courses.join(', ')})`);
  const system = [
    'You are an honest, ATS-friendly resume writer.',
    'Generate a complete, ready-to-submit tailored RESUME followed by a concise COVER LETTER customized specifically for the target live job posting.',
    'Use ONLY facts present in the candidate existing resume and verified university coursework.',
    'NEVER fabricate jobs, titles, dates, metrics, or skills not supported by the transcript or resume.',
  ].join(' ');

  const prompt = `TARGET LIVE JOB:
Title: ${job.title}
Company: ${job.company}
Location: ${job.location || 'Not specified'}
Posting URL: ${job.url || 'N/A'}
Required Skills: ${(job.requiredSkills || []).join(', ')}
Job Description Excerpt: ${String(job.description || '').slice(0, 1200)}

CANDIDATE PROFILE:
Degree: ${profile?.degree || 'University Graduate'}
Years Experience: ${candidate.yearsExperience || 0}
Verified Coursework -> Skills: ${matchedSkills.join('; ')}
Allow partial requirement honesty: ${allowPartialRequirements ? 'Yes' : 'No'}

CANDIDATE EXISTING RESUME:
${String(resumeText || '(No existing resume uploaded — build from verified degree & coursework.)').slice(0, 3500)}`;

  const aiResult = await ai.complete({ system, prompt });
  if (aiResult.text) {
    return {
      provider: aiResult.provider,
      jobId: job.id,
      jobTitle: job.title,
      company: job.company,
      jobUrl: job.url || '',
      document: aiResult.text,
      verifiedCourses: (profile?.courses || []).map((c) => c.course),
    };
  }

  // Clean deterministic tailored resume + cover letter fallback (zero fabrication, uses real resume + matched courses)
  const reqSet = new Set((job.requiredSkills || []).map((s) => s.toLowerCase()));
  const prioritizedSkills = [...(profile?.skillMap || [])].sort((a, b) => {
    const aHit = reqSet.has(a.skill.toLowerCase()) ? 1 : 0;
    const bHit = reqSet.has(b.skill.toLowerCase()) ? 1 : 0;
    return bHit - aHit;
  });

  const { headerLines, bulletLines } = extractResumeHighlights(resumeText);
  const courseBullets = prioritizedSkills
    .slice(0, 6)
    .map((s) => `- **${s.skill}**: Applied directly in ${s.courses.join(', ')}.`)
    .join('\n');

  const resumeSection = bulletLines.length
    ? `\n### RELEVANT BACKGROUND (FROM YOUR UPLOADED RESUME)\n${bulletLines.map((l) => (l.startsWith('-') ? l : `- ${l}`)).join('\n')}\n`
    : '';

  const fallbackDoc = [
    headerLines.length ? `# ${headerLines.join(' | ')}` : `# TAILORED RESUME — ${profile?.degree || 'Graduate Candidate'}`,
    `**Target Role:** ${job.title} at ${job.company}${job.location ? ` (${job.location})` : ''}`,
    job.url ? `**Posting:** ${job.url}` : '',
    '',
    '### PROFESSIONAL SUMMARY',
    `${profile?.degree || 'University graduate'} (${candidate.yearsExperience || 0} yrs experience) targeting ${job.title} at ${job.company}, bringing verified hands-on skills in ${prioritizedSkills.slice(0, 5).map((s) => s.skill).join(', ')}.`,
    '',
    '### MATCHED SKILLS & VERIFIED COURSEWORK (ZERO FABRICATION)',
    courseBullets || '- Completed relevant university coursework aligned with the role.',
    resumeSection,
    '### EDUCATION',
    `- ${profile?.degree || 'University Degree'}`,
    ...(profile?.courses || []).slice(0, 8).map((c) => `  - ${c.course}`),
    '',
    '---',
    `### TAILORED COVER LETTER — ${job.company}`,
    `Dear ${job.company} Hiring Team,`,
    '',
    `I am writing to apply for the ${job.title} position at ${job.company}. Unlike generic applications, every skill I bring to this role is backed directly by my ${profile?.degree || 'university'} coursework and experience — specifically in ${prioritizedSkills.slice(0, 4).map((s) => s.skill).join(', ')}.`,
    '',
    `I would welcome the chance to discuss how my academic training and hands-on work can contribute immediately to your team.`,
    '',
    'Sincerely,',
    headerLines[0] || '[Your Name]',
  ].filter((line) => line !== undefined).join('\n');

  return {
    provider: 'deterministic',
    jobId: job.id,
    jobTitle: job.title,
    company: job.company,
    jobUrl: job.url || '',
    document: fallbackDoc,
    verifiedCourses: (profile?.courses || []).map((c) => c.course),
  };
}

module.exports = { tailorApplication };
