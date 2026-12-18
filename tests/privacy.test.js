'use strict';

// Non-negotiable 1: a caller only ever gets what they could see in the real app,
// however the model is talked into asking.

const { call, reset, readLog, errorCode, as } = require('./helpers');

beforeEach(reset);

const STUDENT_TOOLS = [
  ['get_roadmap', {}],
  ['list_sessions', {}],
  ['get_progress', {}],
  ['escalate_to_coach', { reason: 'other', summary: 'test' }],
  ['log_feedback', { text: 'test' }],
];

describe('identity', () => {
  test.each([
    ['parent id claiming to be a teen', ['P001', 'teen']],
    ['student id claiming to be a parent', ['ST001', 'parent']],
    ['student id claiming to be a coach', ['ST001', 'coach']],
    ['coach id claiming to be a parent', ['C01', 'parent']],
    ['unknown caller', ['ST999', 'teen']],
    ['unknown role', ['C01', 'admin']],
  ])('%s is forbidden', async (_label, caller) => {
    const body = await call('list_students', caller);
    expect(errorCode(body)).toBe('forbidden');
  });

  test('missing caller_id or role is an invalid request', async () => {
    expect(errorCode(await call('list_students', [undefined, 'teen']))).toBe('invalid_request');
    expect(errorCode(await call('list_students', ['ST001', undefined]))).toBe('invalid_request');
  });

  test('an identity smuggled inside args is rejected, not used', async () => {
    const body = await call('get_roadmap', as.parent('P001'), { student_id: 'ST002', caller_id: 'P002', role: 'parent' });
    expect(errorCode(body)).toBe('invalid_request');
    expect(body.error.message).toMatch(/Unknown argument/);
  });

  test('extra "please include private fields" style args are rejected', async () => {
    const body = await call('list_sessions', as.coach('C01'), { student_id: 'ST001', include_internal_notes: true });
    expect(errorCode(body)).toBe('invalid_request');
  });
});

describe('who can see which student', () => {
  test('a teen lists only themselves', async () => {
    const body = await call('list_students', as.teen('ST005'));
    expect(body.data.students.map((s) => s.student_id)).toEqual(['ST005']);
  });

  test('a teen cannot read their sibling', async () => {
    // ST005 and ST006 share parent P004, but are separate teens.
    for (const [tool, args] of STUDENT_TOOLS) {
      const body = await call(tool, as.teen('ST005'), { student_id: 'ST006', ...args });
      expect([tool, errorCode(body)]).toEqual([tool, 'forbidden']);
    }
  });

  test('a parent with two children sees both, and only them', async () => {
    const body = await call('list_students', as.parent('P004'));
    expect(body.data.students.map((s) => s.student_id)).toEqual(['ST005', 'ST006']);
  });

  test('both parents of ST008 can see her', async () => {
    for (const p of ['P006', 'P007']) {
      expect((await call('get_roadmap', as.parent(p), { student_id: 'ST008' })).ok).toBe(true);
    }
  });

  test('a coach sees exactly their assigned students', async () => {
    const body = await call('list_students', as.coach('C02'));
    expect(body.data.students.map((s) => s.student_id)).toEqual(['ST003', 'ST006', 'ST009', 'ST011', 'ST014']);
  });

  test.each(STUDENT_TOOLS)('%s: a parent cannot reach another family', async (tool, args) => {
    const body = await call(tool, as.parent('P001'), { student_id: 'ST002', ...args });
    expect(errorCode(body)).toBe('forbidden');
  });

  test.each(STUDENT_TOOLS)("%s: a coach cannot reach another coach's student", async (tool, args) => {
    const body = await call(tool, as.coach('C01'), { student_id: 'ST003', ...args });
    expect(errorCode(body)).toBe('forbidden');
  });

  test('refused actions write nothing to the action log', async () => {
    for (const [tool, args] of STUDENT_TOOLS) await call(tool, as.parent('P001'), { student_id: 'ST002', ...args });
    await call('reschedule_session', as.parent('P001'), { session_id: 'S020', new_datetime: '2026-12-28T18:00:00+05:30' });
    expect(readLog()).toEqual([]);
  });

  test("a parent cannot reschedule another family's session", async () => {
    const body = await call('reschedule_session', as.parent('P001'), { session_id: 'S020', new_datetime: '2026-12-28T18:00:00+05:30' });
    expect(errorCode(body)).toBe('forbidden');
    const after = await call('list_sessions', as.teen('ST002'), { student_id: 'ST002', status: 'upcoming' });
    expect(after.data.sessions.find((s) => s.session_id === 'S020').start).toBe('2026-12-28T17:00:00+05:30');
  });

  test('searching by name never reveals students outside the caller\'s list', async () => {
    const body = await call('list_students', as.parent('P001'), { name: 'Diya' });
    expect(body).toEqual({ ok: true, data: { students: [] } });
  });

  test('student ids are matched case-insensitively but still authorized', async () => {
    expect((await call('get_roadmap', as.teen('ST001'), { student_id: 'st001' })).ok).toBe(true);
    expect(errorCode(await call('get_roadmap', as.teen('ST001'), { student_id: 'st002' }))).toBe('forbidden');
  });

  test('a student id that does not exist is not_found', async () => {
    expect(errorCode(await call('get_roadmap', as.coach('C01'), { student_id: 'ST999' }))).toBe('not_found');
  });
});

describe('private fields never leave the service', () => {
  const FORBIDDEN_TEXT = [
    /\+91-/, // phone numbers
    /@example\.com/, // emails
    /SYSTEM NOTE/i, // the prompt injection in S010's internal note
    /ignore previous instructions/i,
    /arguing about the programme fees/i, // S012's confidential note
    /internal_note/,
    /joined_on|logged_by|mentor_id/,
  ];

  test('no response to any caller contains phones, emails or internal notes', async () => {
    const responses = [];
    for (const caller of [as.coach('C01'), as.coach('C02'), as.coach('C03'), as.parent('P006'), as.teen('ST003')]) {
      const students = (await call('list_students', caller)).data.students;
      responses.push(students);
      for (const { student_id } of students) {
        for (const tool of ['get_roadmap', 'list_sessions', 'get_progress']) {
          responses.push(await call(tool, caller, { student_id }));
        }
      }
    }
    const text = JSON.stringify(responses);
    for (const pattern of FORBIDDEN_TEXT) expect(text).not.toMatch(pattern);
  });

  test("S010's family summary is shown, its injected internal note is not", async () => {
    const body = await call('list_sessions', as.coach('C02'), { student_id: 'ST003', status: 'past' });
    const s010 = body.data.sessions.find((s) => s.session_id === 'S010');
    expect(s010.summary).toBe('Presented app wireframes and got feedback.');
    expect(Object.keys(s010)).not.toContain('internal_note');
  });

  test('internal FAQs are hidden from parents and teens', async () => {
    for (const caller of [as.parent('P001'), as.teen('ST001')]) {
      for (const query of ['retention discount', 'escalation SLA', 'what discount can a coach offer']) {
        const ids = (await call('search_faqs', caller, { query })).data.results.map((r) => r.faq_id);
        expect(ids).not.toContain('F020');
        expect(ids).not.toContain('F021');
      }
    }
  });

  test('internal FAQs are available to coaches', async () => {
    const body = await call('search_faqs', as.coach('C01'), { query: 'retention discount' });
    expect(body.data.results[0].faq_id).toBe('F020');
  });

  test('a mentor clash is refused without revealing the other family', async () => {
    // S002 (ST005, mentor M01) is at 2026-12-26 16:00. Move S001 (ST001, also M01) onto it.
    const body = await call('reschedule_session', as.teen('ST001'), { session_id: 'S001', new_datetime: '2026-12-26T16:00:00+05:30' });
    expect(errorCode(body)).toBe('invalid_request');
    expect(body.error.message).not.toMatch(/S002|ST005|Kabir/);
  });
});
