'use strict';

const crypto = require('node:crypto');
const { defaultStore: supabase } = require('../db/supabase-store');
const storage = require('../storage/local-files');
const ai = require('../ai');

async function submitBug(user, input = {}) {
  const title = String(input.title || '').trim().slice(0, 140);
  const description = String(input.description || input.message || '').trim().slice(0, 4000);
  if (!title || !description) throw Object.assign(new Error('Bug title and description are required.'), { status: 400 });
  const report = {
    id: crypto.randomUUID(),
    title,
    description,
    page: String(input.page || '/dashboard.html').slice(0, 200),
    createdAt: new Date().toISOString(),
  };
  if (supabase.configured()) {
    await supabase.addBugReport(user || null, report);
  } else {
    const list = storage.readJsonFile('bug-reports.json', []);
    list.unshift(report);
    storage.writeJsonFile('bug-reports.json', list.slice(0, 100));
  }
  return report;
}

async function askSupport({ message, provider } = {}) {
  const prompt = String(message || '').trim().slice(0, 2000);
  if (!prompt) throw Object.assign(new Error('Message is required.'), { status: 400 });
  const res = await ai.complete({
    system: 'You are the Job Application Agent support assistant. Help users map university transcripts to 3-tier jobs, understand hard-rule visa/experience gates, and tailor honest resumes.',
    prompt,
    provider,
  });
  return {
    provider: res.provider,
    reply: res.text || `Job Agent support received your question ("${prompt.slice(0, 80)}"). Paste your courses in the dashboard to see Tier 1/2/3 matches and hard-rule checks.`,
  };
}

function isAiConfigured() {
  return ai.settings().configured;
}

module.exports = { submitBug, askSupport, isAiConfigured };
