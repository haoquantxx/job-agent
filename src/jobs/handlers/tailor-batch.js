'use strict';

const { tailorApplication } = require('../../services/tailor');

async function handleTailorJob(job) {
  const payload = job?.payload || {};
  return tailorApplication({
    job: payload.job,
    profile: payload.profile,
    candidate: payload.candidate || {},
    allowPartialRequirements: payload.allowPartialRequirements !== false,
  });
}

module.exports = { handleTailorJob };
