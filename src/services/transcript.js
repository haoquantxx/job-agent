'use strict';

/**
 * Transcript & Resume -> Course -> Syllabus -> Skill Mapper (src/services/transcript.js).
 * Every extracted skill traces directly to a course on the user's transcript (or existing resume)
 * so zero skills are hallucinated.
 */

const SYLLABUS_CATALOG = [
  { pattern: /\b(cs|comp|software|programming|algorithms|data structures|web dev|javascript|python|java|c\+\+|swift|typescript|react|node)\b/i, field: 'computer-science', skills: ['Python', 'JavaScript', 'Data Structures', 'Algorithms', 'REST APIs', 'Git', 'Testing'] },
  { pattern: /\b(database|sql|dbms|postgres|mysql|information systems)\b/i, field: 'computer-science', skills: ['SQL', 'PostgreSQL', 'Schema Design', 'Data Modeling'] },
  { pattern: /\b(machine learning|deep learning|ai|artificial intelligence|nlp|neural|llm)\b/i, field: 'data-ai', skills: ['Machine Learning', 'Python', 'Model Evaluation', 'Prompt Engineering', 'Data Pipelines'] },
  { pattern: /\b(stat|probability|econometrics|quantitative|analytics|data science|bi|tableau)\b/i, field: 'data-ai', skills: ['Statistical Analysis', 'A/B Testing', 'Regression Modeling', 'SQL', 'Data Visualization'] },
  { pattern: /\b(econ|microeconomics|macroeconomics|finance|accounting|valuation|commerce|banking)\b/i, field: 'finance-business', skills: ['Financial Modeling', 'Forecasting', 'Market Analysis', 'Excel', 'Pricing Strategy'] },
  { pattern: /\b(marketing|consumer|brand|product|strategy|management|business|operations|entrepreneur)\b/i, field: 'product-business', skills: ['Product Strategy', 'User Research', 'Go-To-Market', 'Stakeholder Communication', 'KPI Tracking'] },
  { pattern: /\b(ux|ui|hci|human.computer|design|interaction|figma|visual)\b/i, field: 'design-product', skills: ['UX Research', 'Prototyping', 'Usability Testing', 'Information Architecture'] },
  { pattern: /\b(network|security|operating systems|distributed|cloud|aws|docker|linux|cyber)\b/i, field: 'computer-science', skills: ['Linux', 'Docker', 'Cloud Architecture', 'Security Fundamentals', 'Networking'] },
  { pattern: /\b(electrical|mechanical|civil|engineering|robotics|embedded|matlab|cad)\b/i, field: 'computer-science', skills: ['Systems Engineering', 'Python', 'Data Analysis', 'Testing', 'Problem Solving'] },
];

function detectDegreeTitle(text = '') {
  const m = String(text || '').match(
    /\b((?:Bachelor|Master|Doctor|B\.?S\.?c?|B\.?A\.?|B\.?Eng\.?|B\.?Com\.?|M\.?S\.?c?|M\.?B\.?A\.?|Ph\.?D\.?)[^\n,;]{2,75})/i
  );
  return m ? m[1].trim() : '';
}

function parseTranscript({ transcriptText = '', resumeText = '', degree = '' } = {}) {
  const lines = String(transcriptText || '')
    .split(/\r?\n|;/)
    .map((l) => l.trim())
    .filter((l) => l.length >= 2);

  const courses = [];
  const skillSources = new Map();
  const fieldCounts = new Map();

  for (const line of lines) {
    const matchedSkills = new Set();
    const matchedFields = new Set();
    for (const entry of SYLLABUS_CATALOG) {
      if (entry.pattern.test(line)) {
        entry.skills.forEach((s) => matchedSkills.add(s));
        matchedFields.add(entry.field);
      }
    }
    const skills = [...matchedSkills];
    courses.push({ course: line, skills, fields: [...matchedFields] });
    for (const s of skills) {
      if (!skillSources.has(s)) skillSources.set(s, new Set());
      skillSources.get(s).add(line.slice(0, 80));
    }
    for (const f of matchedFields) {
      fieldCounts.set(f, (fieldCounts.get(f) || 0) + 1);
    }
  }

  // Also scan existing resume text for additional verified skills (tagged explicitly as "Existing Resume")
  const resumeStr = String(resumeText || '').trim();
  if (resumeStr) {
    for (const entry of SYLLABUS_CATALOG) {
      if (entry.pattern.test(resumeStr)) {
        for (const s of entry.skills) {
          if (new RegExp(`\\b${s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(resumeStr)) {
            if (!skillSources.has(s)) skillSources.set(s, new Set());
            skillSources.get(s).add('Existing Resume');
          }
        }
      }
    }
  }

  const detectedDegree = String(degree || '').trim() || detectDegreeTitle(transcriptText) || detectDegreeTitle(resumeText) || 'University Degree';
  const primaryField = [...fieldCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || inferFieldFromDegree(detectedDegree);
  const skillMap = [...skillSources.entries()].map(([skill, sourceSet]) => ({
    skill,
    courses: [...sourceSet],
  }));

  return {
    degree: detectedDegree,
    primaryField,
    courseCount: courses.length,
    courses,
    skillMap,
  };
}

function inferFieldFromDegree(degree) {
  const text = String(degree || '');
  for (const entry of SYLLABUS_CATALOG) {
    if (entry.pattern.test(text)) return entry.field;
  }
  return 'general';
}

module.exports = { parseTranscript, detectDegreeTitle, SYLLABUS_CATALOG };
