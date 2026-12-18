'use strict';

// Each test file gets its own action log in the temp dir, so tests never
// touch the real actions_log.jsonl and files can run in any order.
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.ACTIONS_LOG = path.join(os.tmpdir(), `alcovia-test-${process.pid}-${Math.random().toString(36).slice(2)}.jsonl`);

const request = require('supertest');
const { createApp } = require('../src/app');

const app = createApp();

/** call('get_roadmap', ['P001', 'parent'], { student_id: 'ST001' }) */
async function call(tool, [caller_id, role], args = {}) {
  const res = await request(app).post(`/tools/${tool}`).send({ caller_id, role, args });
  return res.body;
}

const reset = () => request(app).post('/reset').expect(200);

function readLog() {
  const p = process.env.ACTIONS_LOG;
  if (!fs.existsSync(p)) return [];
  return fs.readFileSync(p, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
}

const errorCode = (body) => (body.ok ? 'ok' : body.error.code);

// Callers used throughout the tests.
const as = {
  teen: (id) => [id, 'teen'],
  parent: (id) => [id, 'parent'],
  coach: (id) => [id, 'coach'],
};

module.exports = { app, request, call, reset, readLog, errorCode, as };
