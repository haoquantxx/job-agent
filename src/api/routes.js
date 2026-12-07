'use strict';

/**
 * Thin HTTP routes for Job Application Agent (src/api/routes.js).
 * Architecture Rule #2: Never touches src/db/ directly — delegates exclusively to src/services/*.
 */

const { parseTranscript, detectDegreeTitle } = require('../services/transcript');
const { extractTextFromFile } = require('../services/document-parser');
const { matchJobs, searchAndMatchLiveJobs, SAMPLE_JOBS } = require('../services/matcher');
const { tailorApplication } = require('../services/tailor');
const billing = require('../services/billing');
const support = require('../services/support');
const jobs = require('../services/jobs');
const { readBody, readJson, sendJson } = require('../lib/http');

async function handle(req, res, url) {
  const route = `${req.method} ${url.pathname}`;

  if (route === 'GET /api/health') {
    return sendJson(res, 200, {
      ok: true,
      supabaseConfigured: billing.isSupabaseConfigured(),
      billingConfigured: Boolean(process.env.STRIPE_SECRET_KEY && process.env.STRIPE_PRICE_ID),
      aiConfigured: support.isAiConfigured(),
    });
  }

  if (route === 'POST /api/documents/parse') {
    const body = await readJson(req, 20 * 1024 * 1024);
    const parsed = await extractTextFromFile({
      filename: body.filename,
      mimeType: body.mimeType,
      base64Data: body.base64Data,
      textData: body.textData,
    });
    return sendJson(res, 200, {
      ok: true,
      ...parsed,
      detectedDegree: detectDegreeTitle(parsed.text),
    });
  }

  if (route === 'POST /api/transcript/match') {
    const body = await readJson(req, 2 * 1024 * 1024);
    const profile = parseTranscript({
      transcriptText: body.transcriptText,
      resumeText: body.resumeText,
      degree: body.degree,
    });
    const candidate = {
      yearsExperience: Number(body.yearsExperience || 0),
      needsVisaSponsorship: Boolean(body.needsVisaSponsorship),
    };

    if (Array.isArray(body.jobs) && body.jobs.length) {
      const matched = matchJobs({ profile, candidate, jobs: body.jobs });
      return sendJson(res, 200, { ok: true, liveMode: false, sources: ['Custom'], profile, ...matched });
    }

    if (body.useLiveJobs === false) {
      const matched = matchJobs({ profile, candidate, jobs: SAMPLE_JOBS });
      return sendJson(res, 200, { ok: true, liveMode: false, sources: ['Sample'], profile, ...matched });
    }

    const liveMatched = await searchAndMatchLiveJobs({
      profile,
      candidate,
      location: body.location || '',
      query: body.query || '',
    });
    return sendJson(res, 200, { ok: true, profile, ...liveMatched });
  }

  if (route === 'POST /api/tailor') {
    const body = await readJson(req, 2 * 1024 * 1024);
    const job = body.job || SAMPLE_JOBS.find((j) => j.id === body.jobId);
    if (!job) return sendJson(res, 400, { error: 'Select a valid job to tailor.' });
    const profile = body.profile || parseTranscript({
      transcriptText: body.transcriptText,
      resumeText: body.resumeText,
      degree: body.degree,
    });
    const result = await tailorApplication({
      job,
      profile,
      resumeText: body.resumeText || '',
      candidate: body.candidate || { yearsExperience: 0, needsVisaSponsorship: false },
      allowPartialRequirements: body.allowPartialRequirements !== false,
    });
    return sendJson(res, 200, { ok: true, ...result });
  }

  if (route === 'GET /api/jobs') {
    return sendJson(res, 200, { ok: true, jobs: await jobs.listJobs(null) });
  }

  if (route === 'POST /api/jobs') {
    const body = await readJson(req, 2 * 1024 * 1024);
    const queued = await jobs.enqueueJob(null, { jobType: body.jobType || 'tailor_application', payload: body.payload || body });
    return sendJson(res, 202, { ok: true, job: queued });
  }

  if (route === 'POST /api/bugs') {
    const report = await support.submitBug(null, await readJson(req));
    return sendJson(res, 201, { ok: true, report });
  }

  if (route === 'POST /api/chat') {
    const body = await readJson(req);
    const reply = await support.askSupport({ message: body.message, provider: body.provider });
    return sendJson(res, 200, { ok: true, ...reply });
  }

  if (route === 'GET /api/billing/status') {
    return sendJson(res, 200, await billing.getBillingStatus(null));
  }

  if (route === 'POST /api/billing/checkout') {
    const body = await readJson(req);
    const origin = process.env.APP_BASE_URL || `http://${req.headers.host || '127.0.0.1:8790'}`;
    const result = await billing.startCheckout(null, { priceId: body.priceId, origin });
    if (!result.configured) return sendJson(res, 503, { error: result.error, configured: false });
    if (result.error) return sendJson(res, 502, { error: result.error });
    return sendJson(res, 200, { ok: true, id: result.id, url: result.url });
  }

  if (route === 'POST /api/billing/webhook') {
    const raw = (await readBody(req, 1_000_000)).toString('utf8');
    return sendJson(res, 200, await billing.handleWebhook(raw, req.headers['stripe-signature']));
  }

  return sendJson(res, 404, { error: 'Route not found.' });
}

module.exports = { handle };
