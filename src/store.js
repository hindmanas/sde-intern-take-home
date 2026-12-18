'use strict';

// Loads data/ into memory, cleans it once, and owns every write.
//
// The JSON files are never modified. Mutations (reschedules, tasks, feedback)
// are appended to actions_log.jsonl and replayed on startup, so state survives
// a restart and POST /reset only has to truncate the log and reload.

const fs = require('fs');
const path = require('path');
const { parseDateTime, parseDate } = require('./time');

const ROOT = path.resolve(__dirname, '..');
const DATA_DIR = process.env.DATA_DIR || path.join(ROOT, 'data');
const LOG_PATH = process.env.ACTIONS_LOG || path.join(ROOT, 'actions_log.jsonl');

const readJson = (file) => JSON.parse(fs.readFileSync(path.join(DATA_DIR, file), 'utf8'));
const normId = (id) => (typeof id === 'string' ? id.trim().toUpperCase() : id);
const normText = (s) => (typeof s === 'string' ? s.trim().replace(/\s+/g, ' ') : s);
const emptyToNull = (s) => (typeof s === 'string' && s.trim() !== '' ? s.trim() : null);

let state = null;

/** "17/12/2026" -> "2026-12-17". DD/MM is assumed (Indian convention; see README). */
function normalizeLogDate(raw) {
  if (parseDate(raw)) return raw.trim();
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(raw).trim());
  return m ? parseDate(`${m[3]}-${m[2]}-${m[1]}`) : null;
}

function load() {
  const meta = readJson('meta.json');
  const now = parseDateTime(meta.now);
  if (now === null) throw new Error(`meta.json "now" is not a valid datetime: ${meta.now}`);

  // Phones, emails and joined_on are deliberately not loaded: no tool returns them.
  const students = new Map();
  for (const s of readJson('students.json')) {
    students.set(normId(s.student_id), {
      student_id: normId(s.student_id),
      name: normText(s.name), // ST011 is stored as " aarav khanna"
      grade: s.grade,
      coach_id: normId(s.coach_id),
      parent_ids: (s.parent_ids || []).map(normId),
      status: s.status,
    });
  }

  const parents = new Map();
  for (const p of readJson('parents.json')) {
    parents.set(normId(p.parent_id), { parent_id: normId(p.parent_id), student_ids: (p.student_ids || []).map(normId) });
  }

  const coaches = new Map();
  for (const c of readJson('coaches.json')) {
    coaches.set(normId(c.coach_id), { coach_id: normId(c.coach_id), student_ids: (c.student_ids || []).map(normId) });
  }

  // internal_note is never loaded: it holds private mentor notes and, in S010,
  // a prompt injection. No code path can leak what is not in memory.
  const sessions = new Map();
  for (const s of readJson('sessions.json')) {
    const id = normId(s.session_id);
    const startMs = parseDateTime(s.start); // some starts are UTC ("Z"), most +05:30
    if (sessions.has(id) || startMs === null) continue; // S057 appears twice
    sessions.set(id, {
      session_id: id,
      student_id: normId(s.student_id),
      mentor_id: normId(s.mentor_id),
      mentor_name: normText(s.mentor_name),
      type: s.type,
      startMs,
      duration_min: s.duration_min,
      status: s.status,
      summary: emptyToNull(s.summary_for_family),
    });
  }

  const progress = [];
  for (const l of readJson('progress_logs.json')) {
    const date = normalizeLogDate(l.date);
    if (!date) continue;
    // L010 is filed under "st003", so ids are normalized too.
    progress.push({ log_id: l.log_id, student_id: normId(l.student_id), date, text: normText(l.text) });
  }

  const roadmaps = new Map();
  for (const r of readJson('roadmaps.json')) roadmaps.set(normId(r.student_id), r);

  // FAQs that repeat a question are versions of one answer (F002/F017, F003/F018):
  // only the most recently updated one is kept.
  const latestByQuestion = new Map();
  for (const f of readJson('faqs.json')) {
    const key = f.question.trim().toLowerCase();
    const prev = latestByQuestion.get(key);
    if (!prev || f.updated_at > prev.updated_at) latestByQuestion.set(key, f);
  }
  const faqs = [...latestByQuestion.values()];

  state = { now, students, parents, coaches, sessions, progress, roadmaps, faqs, actions: [] };
  replayLog();
  return state;
}

function replayLog() {
  if (!fs.existsSync(LOG_PATH)) return;
  const lines = fs.readFileSync(LOG_PATH, 'utf8').split('\n').filter((l) => l.trim());
  for (const line of lines) applyAction(JSON.parse(line));
}

function applyAction(action) {
  if (action.type === 'reschedule_session') {
    const session = state.sessions.get(action.session_id);
    if (session) session.startMs = parseDateTime(action.new_start);
  }
  state.actions.push(action);
}

/** Persist an action, then apply it to in-memory state. */
function recordAction(action) {
  fs.appendFileSync(LOG_PATH, JSON.stringify(action) + '\n');
  applyAction(action);
}

function reset() {
  fs.writeFileSync(LOG_PATH, '');
  return load();
}

function getState() {
  return state || load();
}

module.exports = { getState, load, reset, recordAction, LOG_PATH };
