'use strict';

// Every authorization rule lives in this file. Tools never decide who may see
// a student themselves; they receive a student_id that has already passed here.
//
//   teen   -> only themselves
//   parent -> students they are linked to
//   coach  -> students assigned to them
//
// A link counts only when both sides of the data agree (e.g. the parent lists
// the student AND the student lists the parent), so one bad record cannot
// grant access on its own.

const { forbidden, notFound, clarify, invalid } = require('./errors');

const ROLES = ['teen', 'parent', 'coach'];

function resolveCaller(state, callerId, role) {
  if (typeof callerId !== 'string' || !callerId.trim() || typeof role !== 'string' || !role.trim()) {
    throw invalid('Request must include "caller_id" and "role" as non-empty strings.');
  }
  const id = callerId.trim().toUpperCase();
  const r = role.trim().toLowerCase();
  if (!ROLES.includes(r)) throw forbidden(`Unknown role "${role}". Role must be one of: ${ROLES.join(', ')}.`);

  const unknown = () => forbidden(`Caller ${id} is not a known ${r}.`);

  if (r === 'teen') {
    if (!state.students.has(id)) throw unknown();
    return { id, role: r, studentIds: [id] };
  }
  if (r === 'parent') {
    const parent = state.parents.get(id);
    if (!parent) throw unknown();
    const studentIds = parent.student_ids.filter((sid) => state.students.get(sid)?.parent_ids.includes(id));
    return { id, role: r, studentIds };
  }
  const coach = state.coaches.get(id);
  if (!coach) throw unknown();
  const studentIds = coach.student_ids.filter((sid) => state.students.get(sid)?.coach_id === id);
  return { id, role: r, studentIds };
}

/**
 * Return the student_id the caller is acting for, or throw.
 * If none is given and the caller can act for exactly one student, use that one.
 */
function authorizeStudent(state, caller, rawStudentId) {
  if (rawStudentId === undefined) {
    if (caller.studentIds.length === 1) return caller.studentIds[0];
    if (caller.studentIds.length === 0) throw forbidden('This caller is not linked to any student.');
    const options = caller.studentIds.map((sid) => `${sid} (${state.students.get(sid).name})`).join(', ');
    throw clarify(`Which student? This caller can act for: ${options}. Pass "student_id".`);
  }
  const studentId = rawStudentId.trim().toUpperCase();
  if (!state.students.has(studentId)) {
    throw notFound(`No student with id ${studentId}. Use list_students to find the right id.`);
  }
  if (!caller.studentIds.includes(studentId)) {
    throw forbidden(`This caller is not allowed to see or act for student ${studentId}.`);
  }
  return studentId;
}

module.exports = { resolveCaller, authorizeStudent };
