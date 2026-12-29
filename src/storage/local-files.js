'use strict';

const fs = require('node:fs');
const path = require('node:path');

const DATA_DIR = path.resolve(__dirname, '../../temp');

function readJsonFile(filename, fallback = []) {
  const full = path.join(DATA_DIR, path.basename(filename));
  try {
    return JSON.parse(fs.readFileSync(full, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJsonFile(filename, data) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const full = path.join(DATA_DIR, path.basename(filename));
  const tmp = `${full}.tmp.${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, full);
  return full;
}

module.exports = { readJsonFile, writeJsonFile };
