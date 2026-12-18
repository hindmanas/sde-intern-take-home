'use strict';

// Argument schemas shared by several tools.

const { z } = require('zod');
const { parseDate } = require('../time');

const studentIdArg = z
  .string()
  .trim()
  .regex(/^[Ss][Tt]\d+$/, 'student_id must look like "ST001". Use list_students to look up an id from a name.')
  .optional()
  .describe(
    'The student\'s id, e.g. "ST001", from list_students. May be omitted only when the user can act for ' +
      'exactly one student (a teen, or a parent with one child); otherwise the tool asks which student.',
  );

const dateArg = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'must be a date in YYYY-MM-DD format') // shows up in the JSON schema
  .refine((v) => parseDate(v) !== null, 'must be a real calendar date, e.g. 2026-11-30');

const longText = (what) =>
  z.string().trim().min(1, `${what} must not be empty`).max(2000, `${what} must be at most 2000 characters`);

module.exports = { studentIdArg, dateArg, longText };
