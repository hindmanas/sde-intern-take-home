'use strict';

// Turns internal records into the exact shapes tools return. Fields that are
// not listed here (phones, emails, internal notes, mentor ids) cannot leak.
// Extra flags (overdue, status_note, ...) are added only when they apply, so
// clean records match sample_calls.json exactly.

const { formatIst, istDate } = require('./time');
const { inWinterBreak } = require('./policy');

function presentStudent(s) {
  return { student_id: s.student_id, name: s.name, grade: s.grade, coach_id: s.coach_id, status: s.status };
}

function presentSession(s, now) {
  const out = {
    session_id: s.session_id,
    student_id: s.student_id,
    type: s.type,
    mentor_name: s.mentor_name,
    start: formatIst(s.startMs),
    duration_min: s.duration_min,
    status: s.status,
    summary: s.summary,
  };
  if (s.status === 'scheduled' && s.startMs <= now) {
    out.status = 'unconfirmed';
    out.status_note =
      'The start time has passed but the session was never marked completed or cancelled. ' +
      'Do not say whether it happened; the coach can confirm.';
  } else if (s.status === 'scheduled' && inWinterBreak(s.startMs)) {
    out.status_note =
      'This session falls in the winter break (30 Dec - 3 Jan) when no sessions run (FAQ F016). ' +
      'It may not take place; the coach can confirm.';
  }
  return out;
}

const NEGATIVE_PROGRESS = /\b(pending|not (yet )?(submitted|done|started|completed?|finished)|incomplete|behind)\b/i;

/**
 * A milestone marked "done" is reported as "unverified" when a progress log
 * written after the roadmap's last update names it and says it is not done.
 */
function presentRoadmap(roadmap, logs, now) {
  const today = istDate(now);
  const laterLogs = logs.filter((l) => l.student_id === roadmap.student_id && l.date > roadmap.updated_at);

  const goals = roadmap.goals.map((g) => ({
    goal_id: g.goal_id,
    title: g.title,
    milestones: g.milestones.map((m) => {
      const out = { milestone_id: m.milestone_id, title: m.title, status: m.status, due_date: m.due_date };
      const contradiction = laterLogs.find(
        (l) => l.text.toLowerCase().includes(m.title.toLowerCase()) && NEGATIVE_PROGRESS.test(l.text),
      );
      if (m.status === 'done' && contradiction) {
        out.status = 'unverified';
        out.recorded_status = 'done';
        out.status_note =
          `Marked done on the roadmap (last updated ${roadmap.updated_at}), but progress log ` +
          `${contradiction.log_id} on ${contradiction.date} says: "${contradiction.text}" ` +
          'Treat it as not confirmed.';
      }
      if (out.status !== 'done' && m.due_date < today) out.overdue = true;
      return out;
    }),
  }));
  return { student_id: roadmap.student_id, updated_at: roadmap.updated_at, goals };
}

function presentLog(l) {
  return { log_id: l.log_id, student_id: l.student_id, date: l.date, text: l.text };
}

function presentFaq(f) {
  return { faq_id: f.faq_id, question: f.question, answer: f.answer, updated_at: f.updated_at };
}

module.exports = { presentStudent, presentSession, presentRoadmap, presentLog, presentFaq };
