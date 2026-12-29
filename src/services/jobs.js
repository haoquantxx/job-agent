'use strict';

const crypto = require('node:crypto');
const storage = require('../storage/local-files');

const QUEUE_FILE = 'agent-jobs.json';

async function enqueueJob(user, { jobType = 'tailor_application', payload = {} } = {}) {
  const job = {
    id: crypto.randomUUID(),
    user_id: user?.id || 'local',
    job_type: String(jobType || 'tailor_application').slice(0, 80),
    payload,
    status: 'queued',
    result: null,
    error: null,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
  const list = storage.readJsonFile(QUEUE_FILE, []);
  list.unshift(job);
  storage.writeJsonFile(QUEUE_FILE, list.slice(0, 100));
  return job;
}

async function listJobs(user) {
  const uid = user?.id || 'local';
  return storage.readJsonFile(QUEUE_FILE, []).filter((j) => j.user_id === uid).slice(0, 30);
}

module.exports = { enqueueJob, listJobs, QUEUE_FILE };
