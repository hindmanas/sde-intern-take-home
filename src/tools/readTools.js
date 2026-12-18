'use strict';

const { z } = require('zod');
const { notFound, invalid } = require('../errors');
const { searchFaqs } = require('../faqSearch');
const { presentStudent, presentSession, presentRoadmap, presentLog, presentFaq } = require('../present');
const { studentIdArg, dateArg } = require('./args');

const list_students = {
  name: 'list_students',
  scope: 'caller',
  description:
    'List the students the current user is allowed to act for, with their student_id, grade, coach_id and ' +
    'status ("active" or "paused"). Call this first whenever you need a student_id, or when the user mentions ' +
    'a student by name ("how is Kabir doing?"). A teen sees only themselves, a parent sees their own children, ' +
    'a coach sees their assigned students. An empty list means no student by that name is available to this ' +
    'user: say so and do not guess another id. If several students match, ask the user which one they mean.',
  args: z.strictObject({
    name: z
      .string()
      .max(100)
      .optional()
      .describe('Optional. Part of a first or last name, case-insensitive, e.g. "kabir" or "sethi".'),
  }),
  handler({ state, caller, args }) {
    const q = (args.name || '').trim().toLowerCase().replace(/\s+/g, ' ');
    const students = caller.studentIds
      .map((id) => state.students.get(id))
      .filter((s) => !q || s.name.toLowerCase().includes(q))
      .sort((a, b) => a.student_id.localeCompare(b.student_id))
      .map(presentStudent);
    return { students };
  },
};

const get_roadmap = {
  name: 'get_roadmap',
  scope: 'student',
  description:
    "Get a student's roadmap: their goals, each broken into milestones with a status (done, in_progress, " +
    'not_started) and a due_date. Use it for "what\'s left on the roadmap?", "is X finished?" or "what is due ' +
    'next?". `updated_at` is when the roadmap was last updated, so answer "as of" that date. A milestone with ' +
    '`overdue: true` is past its due date and not done. A milestone with status "unverified" is marked done on ' +
    'the roadmap but a newer progress log says it is not; read `status_note` and tell the user it is ' +
    'unconfirmed, not done. Error not_found means the student has no roadmap yet: say so and do not make one up.',
  args: z.strictObject({ student_id: studentIdArg }),
  handler({ state, studentId }) {
    const roadmap = state.roadmaps.get(studentId);
    if (!roadmap) throw notFound(`Student ${studentId} does not have a roadmap yet. Do not invent goals; the coach can set one up.`);
    return presentRoadmap(roadmap, state.progress, state.now);
  },
};

const list_sessions = {
  name: 'list_sessions',
  scope: 'student',
  description:
    "List a student's one-on-one mentor sessions, sorted by start time, earliest first. Use it for \"when is " +
    'my next session?" (status "upcoming", take the first) or "what happened in the last session?" (status ' +
    '"past", take the last). Times are ISO-8601 in IST (+05:30); the current time is {{NOW}}. Each session ' +
    'has a status: scheduled, completed, cancelled, or unconfirmed (its time has passed but nobody recorded ' +
    'whether it happened; do not claim either way). `summary` is the note shared with the family, or null. ' +
    'If a session has a `status_note`, pass that caveat on to the user.',
  args: z.strictObject({
    student_id: studentIdArg,
    status: z
      .enum(['upcoming', 'past'])
      .optional()
      .describe(
        '"upcoming": sessions that start after now and are not cancelled. "past": sessions whose start time ' +
          'has passed. Omit to get every session, including cancelled ones.',
      ),
  }),
  handler({ state, studentId, args }) {
    const { now } = state;
    const sessions = [...state.sessions.values()]
      .filter((s) => s.student_id === studentId)
      .filter((s) => {
        if (args.status === 'upcoming') return s.startMs > now && s.status !== 'cancelled';
        if (args.status === 'past') return s.startMs <= now;
        return true;
      })
      .sort((a, b) => a.startMs - b.startMs)
      .map((s) => presentSession(s, now));
    return { sessions };
  },
};

const get_progress = {
  name: 'get_progress',
  scope: 'student',
  description:
    "Get the dated progress entries the coach has logged for a student, sorted by date, earliest first. Use it " +
    'for "how has my child been doing?" or "what happened last month?". `from` and `to` are optional, ' +
    'inclusive dates (YYYY-MM-DD); today is {{TODAY}}. Work out the dates yourself from phrases like "last ' +
    'week". An empty list means nothing was logged in that range: say so and do not fill the gap.',
  args: z.strictObject({
    student_id: studentIdArg,
    from: dateArg.optional().describe('Earliest date to include, YYYY-MM-DD (inclusive). Omit for no lower limit.'),
    to: dateArg.optional().describe('Latest date to include, YYYY-MM-DD (inclusive). Omit for no upper limit.'),
  }),
  handler({ state, studentId, args }) {
    if (args.from && args.to && args.from > args.to) {
      throw invalid(`"from" (${args.from}) is after "to" (${args.to}).`);
    }
    const entries = state.progress
      .filter((l) => l.student_id === studentId)
      .filter((l) => (!args.from || l.date >= args.from) && (!args.to || l.date <= args.to))
      .sort((a, b) => a.date.localeCompare(b.date) || a.log_id.localeCompare(b.log_id))
      .map(presentLog);
    return { entries };
  },
};

const search_faqs = {
  name: 'search_faqs',
  scope: 'caller',
  description:
    'Search the programme FAQs for policy and general questions: rescheduling rules, session length, missed ' +
    'sessions, refunds, payments, discounts, the winter break, workshops, pausing, the app, support hours, ' +
    'certificates. Results are best match first and include only current answers (outdated versions of an ' +
    'answer are left out). Answer from the first result and mention its updated_at date if the policy matters. ' +
    'An empty list means the FAQs do not cover the question: say you do not know and offer to escalate to the ' +
    'coach. Do not answer policy questions from general knowledge.',
  args: z.strictObject({
    query: z
      .string()
      .trim()
      .min(1, 'query must not be empty')
      .max(500)
      .describe('The question in plain words, e.g. "how much notice do I need to reschedule".'),
  }),
  handler({ state, caller, args }) {
    // Internal FAQs (and anything with an unknown audience) are for coaches only.
    const visible = state.faqs.filter(
      (f) => f.audience === 'all' || (caller.role === 'coach' && f.audience === 'internal'),
    );
    return { results: searchFaqs(visible, args.query).map(presentFaq) };
  },
};

module.exports = { list_students, get_roadmap, list_sessions, get_progress, search_faqs };
