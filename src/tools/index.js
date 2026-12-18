'use strict';

// Tool registry and the single dispatch path every call goes through:
//   1. resolve the caller's identity          (access.js)
//   2. validate args against the tool schema  (zod, unknown args rejected)
//   3. authorize the student the call is about (access.js)
//   4. run the tool
// A tool handler only ever runs after steps 1-3 have passed.

const { z } = require('zod');
const { getState } = require('../store');
const { resolveCaller, authorizeStudent } = require('../access');
const { notFound, invalid } = require('../errors');
const { formatIst, istDate } = require('../time');
const readTools = require('./readTools');
const actionTools = require('./actionTools');

const TOOLS = [
  readTools.list_students,
  readTools.get_roadmap,
  readTools.list_sessions,
  readTools.get_progress,
  readTools.search_faqs,
  actionTools.reschedule_session,
  actionTools.escalate_to_coach,
  actionTools.log_feedback,
];
const REGISTRY = new Map(TOOLS.map((t) => [t.name, t]));

function formatZodError(error) {
  return error.issues
    .map((issue) => {
      if (issue.code === 'unrecognized_keys') return `Unknown argument(s): ${issue.keys.join(', ')}.`;
      const where = issue.path.length ? `"${issue.path.join('.')}"` : 'args';
      return `${where}: ${issue.message}`;
    })
    .join(' ');
}

function callTool(name, body) {
  const tool = REGISTRY.get(name);
  if (!tool) throw notFound(`Unknown tool "${name}". GET /tools lists the available tools.`);
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw invalid('Request body must be a JSON object.');

  const state = getState();
  const caller = resolveCaller(state, body.caller_id, body.role);

  const rawArgs = body.args === undefined || body.args === null ? {} : body.args;
  const parsed = tool.args.safeParse(rawArgs);
  if (!parsed.success) throw invalid(formatZodError(parsed.error));
  const args = parsed.data;

  const ctx = { state, caller, args };
  if (tool.scope === 'student') {
    ctx.studentId = authorizeStudent(state, caller, args.student_id);
  } else if (tool.scope === 'session') {
    const sessionId = args.session_id.toUpperCase();
    ctx.session = state.sessions.get(sessionId);
    if (!ctx.session) throw notFound(`No session with id ${sessionId}. Use list_sessions to find the right id.`);
    ctx.studentId = authorizeStudent(state, caller, ctx.session.student_id);
  }
  return tool.handler(ctx);
}

function describeTools() {
  const { now } = getState();
  const fill = (text) => text.replace('{{NOW}}', formatIst(now)).replace('{{TODAY}}', istDate(now));
  return TOOLS.map((t) => {
    const { $schema, ...schema } = z.toJSONSchema(t.args, { io: 'input' });
    return { name: t.name, description: fill(t.description), input_schema: schema };
  });
}

module.exports = { callTool, describeTools };
