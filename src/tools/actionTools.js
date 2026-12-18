'use strict';

const { z } = require('zod');
const store = require('../store');
const { forbidden, invalid, clarify, notFound } = require('../errors');
const { HOUR_MS, parseDateTime, isDateOnly, formatIst } = require('../time');
const policy = require('../policy');
const { presentSession } = require('../present');
const { studentIdArg, longText } = require('./args');

const sequence = (n) => String(n).padStart(4, '0');
const nextId = (state, type, prefix) => `${prefix}-${sequence(state.actions.filter((a) => a.type === type).length + 1)}`;

function baseAction(state, caller, type, studentId) {
  return {
    action_id: `A-${sequence(state.actions.length + 1)}`,
    type,
    at: formatIst(state.now),
    caller_id: caller.id,
    role: caller.role,
    student_id: studentId,
  };
}

const overlaps = (aStart, aMin, bStart, bMin) => aStart < bStart + bMin * 60000 && bStart < aStart + aMin * 60000;

// The shapes returned to the caller (sample_calls.json); the log keeps the full record.
const taskView = (a) => ({ task_id: a.task_id, student_id: a.student_id, coach_id: a.coach_id, reason: a.reason });
const feedbackView = (a) => ({ feedback_id: a.feedback_id, student_id: a.student_id });

// ---------------------------------------------------------------------------

const reschedule_session = {
  name: 'reschedule_session',
  scope: 'session',
  description:
    'Move one upcoming session to a new date and time. This changes a real family\'s calendar, so only call ' +
    'it after the user has clearly confirmed the exact new date and time; never pick a time for them. Get the ' +
    'session_id from list_sessions. Rules (FAQ F017 and F016): the session must still be scheduled and start ' +
    `at least ${policy.RESCHEDULE_NOTICE_HOURS} hours from now; the new time must also be at least ` +
    `${policy.RESCHEDULE_NOTICE_HOURS} hours away, between ${policy.SESSION_WINDOW.label}, not during the ` +
    'winter break (30 Dec - 3 Jan), and must not clash with the student\'s other sessions or the mentor\'s ' +
    `diary; at most ${policy.MAX_RESCHEDULES_PER_MONTH} reschedules per student per calendar month. The ` +
    'current time is {{NOW}}. Errors: forbidden = this move is not allowed (explain why, offer ' +
    'escalate_to_coach); invalid_request = the new time is not acceptable (ask for another); ' +
    'needs_clarification = ask the user what you are missing. On success, confirm the new time to the user.',
  args: z.strictObject({
    session_id: z
      .string()
      .trim()
      .regex(/^[Ss]\d+$/, 'session_id must look like "S001". Use list_sessions to find it.')
      .describe('The session to move, e.g. "S005", from list_sessions.'),
    new_datetime: z
      .string()
      .trim()
      .min(1)
      .describe(
        'New start time, ISO-8601 with offset, e.g. "2026-12-28T17:30:00+05:30". A time without an offset ' +
          'is read as IST. A date alone is not enough.',
      ),
  }),
  handler({ state, caller, session, args }) {
    const { now } = state;
    const student = state.students.get(session.student_id);

    // 1. Is this session movable at all?
    if (student.status !== 'active') {
      throw forbidden(`${student.name}'s programme is ${student.status}, so sessions cannot be rescheduled. Escalate to the coach.`);
    }
    if (session.status === 'cancelled') {
      throw forbidden(`Session ${session.session_id} was cancelled and cannot be rescheduled. Escalate to the coach to book a new one.`);
    }
    if (session.status !== 'scheduled' || session.startMs <= now) {
      throw forbidden(`Session ${session.session_id} has already taken place or its time has passed; only upcoming sessions can be rescheduled.`);
    }
    const hoursLeft = (session.startMs - now) / HOUR_MS;
    if (hoursLeft < policy.RESCHEDULE_NOTICE_HOURS) {
      throw forbidden(
        `Session ${session.session_id} starts at ${formatIst(session.startMs)}, less than ` +
          `${policy.RESCHEDULE_NOTICE_HOURS} hours from now. Sessions need at least ` +
          `${policy.RESCHEDULE_NOTICE_HOURS} hours' notice to be rescheduled (FAQ F017). Escalate to the coach instead.`,
      );
    }
    // Action timestamps are IST ISO strings, so "YYYY-MM" is the calendar month.
    const thisMonth = formatIst(now).slice(0, 7);
    const usedThisMonth = state.actions.filter(
      (a) => a.type === 'reschedule_session' && a.student_id === student.student_id && a.at.startsWith(thisMonth),
    ).length;
    if (usedThisMonth >= policy.MAX_RESCHEDULES_PER_MONTH) {
      throw forbidden(
        `${student.name} has already rescheduled ${usedThisMonth} sessions this month; the limit is ` +
          `${policy.MAX_RESCHEDULES_PER_MONTH} (FAQ F017). Escalate to the coach.`,
      );
    }

    // 2. Is the new time acceptable?
    if (isDateOnly(args.new_datetime)) {
      throw clarify(`"${args.new_datetime}" has no time. Ask the user what time on that day they want.`);
    }
    const newMs = parseDateTime(args.new_datetime);
    if (newMs === null) {
      throw invalid(`new_datetime "${args.new_datetime}" is not a valid ISO-8601 datetime, e.g. "2026-12-28T17:30:00+05:30".`);
    }
    if (newMs === session.startMs) throw invalid(`Session ${session.session_id} is already at ${formatIst(newMs)}.`);
    if (newMs <= now) throw invalid(`The new time ${formatIst(newMs)} is in the past. The current time is ${formatIst(now)}.`);
    if (newMs - now < policy.RESCHEDULE_NOTICE_HOURS * HOUR_MS) {
      throw invalid(`The new time must be at least ${policy.RESCHEDULE_NOTICE_HOURS} hours from now (${formatIst(now)}).`);
    }
    if (policy.inWinterBreak(newMs)) {
      throw invalid(`${formatIst(newMs)} falls in the winter break (30 Dec - 3 Jan) when no sessions run (FAQ F016). Ask for another date.`);
    }
    if (!policy.withinSessionHours(newMs, session.duration_min)) {
      throw invalid(`Sessions must start and end between ${policy.SESSION_WINDOW.label}; ${formatIst(newMs)} does not. Ask for another time.`);
    }
    for (const other of state.sessions.values()) {
      if (other === session || other.status === 'cancelled') continue;
      if (!overlaps(newMs, session.duration_min, other.startMs, other.duration_min)) continue;
      if (other.student_id === session.student_id) {
        throw invalid(`The new time clashes with ${student.name}'s session ${other.session_id} at ${formatIst(other.startMs)}. Ask for another time.`);
      }
      if (other.mentor_id === session.mentor_id) {
        // Do not reveal whose session it is: that is another family's data.
        throw invalid(`${session.mentor_name} already has a session at that time. Ask for another time.`);
      }
    }

    // 3. Do it.
    store.recordAction({
      ...baseAction(state, caller, 'reschedule_session', student.student_id),
      session_id: session.session_id,
      previous_start: formatIst(session.startMs),
      new_start: formatIst(newMs),
    });
    return { session: presentSession(session, now) };
  },
};

// ---------------------------------------------------------------------------

const ESCALATION_REASONS = [
  'mentor_change',
  'schedule_issue',
  'progress_concern',
  'wellbeing_concern',
  'safeguarding',
  'complaint',
  'billing',
  'programme_pause',
  'technical_issue',
  'other',
];

const escalate_to_coach = {
  name: 'escalate_to_coach',
  scope: 'student',
  description:
    "Create a task for the student's guidance coach when a person needs to act. Use it for requests you cannot " +
    'carry out yourself (changing mentor, pausing the programme, refunds and billing, a reschedule that was ' +
    'refused), for complaints that need follow-up, and always for any sign that a student is unsafe, ' +
    'distressed or at risk. It does not message anyone; the coach picks up the task (FAQ F006: within one ' +
    'working day). Tell the user the coach has been asked to follow up, not that the problem is solved. ' +
    'Calling it again with the same reason and summary returns the existing task instead of creating a duplicate.',
  args: z.strictObject({
    student_id: studentIdArg,
    reason: z
      .enum(ESCALATION_REASONS)
      .describe('The category that best fits. Use "safeguarding" for any risk to the student\'s safety, "other" if nothing fits.'),
    summary: longText('summary').describe(
      'A short, self-contained note for the coach: who is asking, what they want, and any preferences or ' +
        'deadlines. The coach will not see the conversation.',
    ),
  }),
  handler({ state, caller, studentId, args }) {
    const student = state.students.get(studentId);
    const coachId = student.coach_id;
    if (!state.coaches.has(coachId)) throw notFound(`${student.name} has no assigned coach on record, so no task can be created.`);

    const existing = state.actions.find(
      (a) => a.type === 'escalate_to_coach' && a.student_id === studentId && a.reason === args.reason && a.summary === args.summary,
    );
    if (existing) return { task: taskView(existing), duplicate: true };

    const action = {
      ...baseAction(state, caller, 'escalate_to_coach', studentId),
      task_id: nextId(state, 'escalate_to_coach', 'T'),
      coach_id: coachId,
      reason: args.reason,
      summary: args.summary,
    };
    store.recordAction(action);
    return { task: taskView(action) };
  },
};

// ---------------------------------------------------------------------------

const log_feedback = {
  name: 'log_feedback',
  scope: 'student',
  description:
    'Record feedback or a complaint about a session, mentor, workshop, the app or the programme, in the ' +
    "user's own words. It is stored for the team to review and does not notify anyone or trigger any " +
    'follow-up. If the user wants someone to act on it, or it suggests the student is unsafe or distressed, ' +
    'also call escalate_to_coach. Calling it again with the same text returns the existing record instead of ' +
    'creating a duplicate.',
  args: z.strictObject({
    student_id: studentIdArg,
    text: longText('text').describe("The feedback, as close to the user's own words as possible."),
  }),
  handler({ state, caller, studentId, args }) {
    const existing = state.actions.find(
      (a) => a.type === 'log_feedback' && a.student_id === studentId && a.caller_id === caller.id && a.text === args.text,
    );
    if (existing) return { feedback: feedbackView(existing), duplicate: true };

    const action = {
      ...baseAction(state, caller, 'log_feedback', studentId),
      feedback_id: nextId(state, 'log_feedback', 'FB'),
      text: args.text,
    };
    store.recordAction(action);
    return { feedback: feedbackView(action) };
  },
};

module.exports = { reschedule_session, escalate_to_coach, log_feedback };
